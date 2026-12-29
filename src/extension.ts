import { compatibility, compatibilityPage, fetchAdvisories, parseAdvisories } from './compatibility';
import { runtimeUpdates } from './runtime';
import { localImagePath } from './local-image';
import { materializePdfs } from './temp-pdf';
import { tempImage } from './temp-image';
import { setTimeout as delay } from 'node:timers/promises';
import { posix } from 'node:path';
import * as vscode from 'vscode';
import { codeFence, decodeText, MAX_IMAGE_BYTES, MAX_MESSAGE_WITH_FILES, MAX_TEXT_BYTES, messageWithFiles } from './attachments';
import {
  answerQuestions, json, trashSession, newWorktree, branchSession, exportSession, tasks, archiveSessions, configureSession, createSession, findFiles, flagSession, FreehandConnection, FreehandError, interrupt,
  parseSignInLink, readChanges, readCommands, readConversation, readEarlier, retainEarlier, readFileInfo, readModels, readOverview, readReplyImage, readSessionImage, readTurnOutcome, readUsage, renameSession,
  rewindPreview, rewindSession, searchSessions, sendMessage, setFolderTrust, stopDaemon, streamEvents, undoLatest, withdraw,
} from './freehand';
import { diffHunks } from './changes';
import { render } from './panel';
import { initialLayout, validLayout, WorkspaceLayout } from './workspace';
import { isRequest } from './requests';
import { projectScripts, settingsRequest } from './settings';
import { login } from './accounts';
import { markdownAnchorLine, sourceReference } from './source-reference';
import { completeHistory, lastTurn } from './turn-outcome';
import { localModels, wslExecutable, checkProject, connectToWsl, findLocalSource, shutDownWsl, toWindowsPath, toWslPath, WslSettings } from './wsl';

export function activate(context: vscode.ExtensionContext) {
  const sidebar = context.extension.packageJSON.version as string;
  let connection: FreehandConnection | undefined;
  let manual = false;
  let staleNotice = false;
  const updates = runtimeUpdates(context.globalState, sidebar);
  function updateMode(isManual = manual) {
    const config = vscode.workspace.getConfiguration('freehandSidebar');
    if (isManual || !config.get('managedRuntime', false)) return 'external';
    return config.get('runtimeUpdates', false) ? 'automatic' : 'pinned';
  }
  let pendingBulletin: ReturnType<typeof fetchAdvisories> | undefined;
  async function checkCompatibility(interactive: boolean) {
    const version = connection && shared.overview?.version;
    if (!version) {
      if (interactive && await vscode.window.showInformationMessage('No connected Freehand server.', 'Compatibility guide')) {
        await vscode.env.openExternal(vscode.Uri.parse(compatibilityPage));
      }
      return;
    }
    const cache = context.globalState.get<{ at: number; items: unknown }>('compatibility.v1');
    const age = cache ? Date.now() - cache.at : Infinity;
    let rows;
    try {
      if (!interactive && cache && age >= 0 && age < 86400000) {
        rows = parseAdvisories(cache.items);
      } else {
        pendingBulletin ??= fetchAdvisories().finally(() => { pendingBulletin = undefined; });
        rows = await pendingBulletin;
        await context.globalState.update('compatibility.v1', { at: Date.now(), items: rows });
      }
    } catch {
      if (interactive) void vscode.window.showWarningMessage('Could not check the public compatibility bulletin.');
      return;
    }
    if (!connection || shared.overview?.version !== version) return;
    const notice = compatibility(rows, sidebar, version);
    if (!interactive && (!notice || context.globalState.get('lastAdvisory') === notice.key)) return;
    if (notice) await context.globalState.update('lastAdvisory', notice.key);
    const action = notice ? 'View issue' : 'Compatibility guide';
    const selected = notice && notice.phase !== 'fixed'
      ? await vscode.window.showWarningMessage(notice.message, action)
      : await vscode.window.showInformationMessage(notice?.message ?? 'No published advisory for this pair. This is not a compatibility guarantee.', action);
    if (selected === action) await vscode.env.openExternal(vscode.Uri.parse(notice?.url ?? compatibilityPage));
  }
  function automaticCheck() {
    if (connection && updateMode() === 'automatic') void updates.check().catch(() => undefined);
    if (vscode.workspace.getConfiguration('freehandSidebar').get('compatibilityAlerts', false)) {
      void checkCompatibility(false).catch(() => undefined);
    }
  }
  const dailyCheck = setInterval(automaticCheck, 86400000);
  dailyCheck.unref();
  context.subscriptions.push({ dispose: () => clearInterval(dailyCheck) });
  context.subscriptions.push(vscode.commands.registerCommand('freehandSidebar.checkCompatibility', () => checkCompatibility(true)));
  let view: vscode.WebviewView | undefined;
  let autoStart = true;
  let settingsBusy = false;
  const replyModels = new Map(context.workspaceState.get<[string, string][]>('replyModels', []));
  const diffDocuments = new Map<string, string>();
  let diffNumber = 0;
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('freehand-diff', {
    provideTextDocumentContent: uri => diffDocuments.get(uri.toString()) ?? '',
  }));

  function diffDocument(name: string, value: string) {
    const uri = vscode.Uri.from({ scheme: 'freehand-diff', path: `/${++diffNumber}/${name}` });
    diffDocuments.set(uri.toString(), value);
    return uri;
  }

  context.subscriptions.push(vscode.workspace.onDidCloseTextDocument(document => {
    if (document.uri.scheme === 'freehand-diff') diffDocuments.delete(document.uri.toString());
  }));

  async function reviewChanges(active: FreehandConnection, id: string, commit?: string, to?: string, path?: string) {
    const result = await readChanges(active, id, commit, to);
    if (!result.files.length) { void vscode.window.showInformationMessage(result.off || 'No changes in this checkpoint.'); return; }
    const choices = result.files.map((file, index) => ({
      label: file.path, description: `${file.status}  +${file.added} −${file.deleted}`, file, index,
    }));
    const whole = { label: 'Open unified patch', description: result.cut ? 'Freehand truncated this patch' : 'All files', index: -1 };
    type Choice = typeof whole | (typeof choices)[number];
    const selected: Choice | undefined = choices.find(choice => choice.file.path === path) ??
      await vscode.window.showQuickPick<Choice>([whole, ...choices], { title: 'Freehand checkpoint changes' });
    if (!selected) return;
    const sections = result.patch.split(/(?=^diff --git )/m).filter(Boolean);
    if (selected.index >= 0 && !result.cut && sections.length === result.files.length) {
      const { index } = selected;
      const file = result.files[index];
      const hunks = diffHunks(sections[index]);
      if (hunks) {
        const name = file.path.split('/').at(-1) || 'checkpoint';
        await vscode.commands.executeCommand('vscode.diff', diffDocument(name, hunks.before), diffDocument(name, hunks.after),
          `${file.path} (Freehand checkpoint excerpts)`);
        return;
      }
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(diffDocument('checkpoint.diff', sections[index])));
      return;
    }
    const patch = result.patch + (result.cut ? '\n\n[Patch truncated by Freehand]\n' : '');
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(diffDocument('checkpoint.diff', patch)));
  }

  async function recoverOutcome(active: FreehandConnection, conversation: FreehandConversation, liveOutcome?: FreehandEvent) {
    const last = lastTurn(conversation.history);
    if (!last || conversation.state.busy || conversation.state.elsewhere) return conversation;
    let outcome = liveOutcome;
    if (!outcome && !last.answered && !last.reported) {
      const task = await readTurnOutcome(active, conversation.state.id).catch(() => undefined);
      if (task?.status) outcome = { type: 'turn_end', status: task.status, summary: task.summary };
    }
    return completeHistory(conversation, outcome);
  }

  let layout = initialLayout();
  let shared: Partial<FreehandViewState> = {};
  let connecting: Promise<void> | undefined;
  let overviewJob: { active: FreehandConnection; request: Promise<FreehandOverview> } | undefined;
  let profiles: { at: number; pending: Promise<unknown> } | undefined;
  const panes = new Map<number, ReturnType<typeof createPane>>();
  const current = () => panes.get(layout.active)!;
  const busy = () => !!connecting || settingsBusy || [...panes.values()].some(p => p.state.working);
  const storageKey = 'chatWorkspace.v1';
  interface SavedLayout { scope: string; layout: WorkspaceLayout; sessions: [number, string][] }
  let saved = context.workspaceState.get<SavedLayout>(storageKey);
  function remember() {
    if (manual || !shared.connected || !shared.scope) return;
    const sessions: [number, string][] = [];
    for (const [key, pane] of panes) {
      const id = pane.session;
      if (id) sessions.push([key, id]);
    }
    const next = { scope: shared.scope, layout: structuredClone(layout), sessions };
    if (JSON.stringify(next) === JSON.stringify(saved)) return;
    saved = next;
    void context.workspaceState.update(storageKey, next);
  }
  function setLayout(next: WorkspaceLayout, opening?: number) {
    layout = next;
    for (const [key, pane] of panes) {
      if (next.rows.some(row => row.key === key)) continue;
      pane.dispose();
      panes.delete(key);
    }
    for (const { key } of next.rows) {
      if (panes.has(key)) continue;
      const pane = createPane(key);
      panes.set(key, pane);
      // A direct split is immediately followed by open/new. No session picker
      // is needed unless the user cancels or the request fails.
      if (key !== opening) pane.publish({});
    }
  }
  function showLayout() { void view?.webview.postMessage({ type: 'layout', layout }); }
  function reveal(key: number) {
    const row = layout.rows.find(r => r.key === key);
    if (!row) return;
    row.collapsed = false;
    layout.active = key;
    if (layout.maximized !== key) layout.maximized = undefined;
    showLayout();
    remember();
    panes.get(key)?.post({ type: 'focus' });
  }
  // Coalesce simultaneous idle events, not explicit refreshes or mutations.
  function idleOverview(active: FreehandConnection) {
    if (overviewJob?.active === active) return overviewJob.request;
    const request = readOverview(active).finally(() => {
      if (overviewJob?.request === request) overviewJob = undefined;
    });
    overviewJob = { active, request };
    return request;
  }
  async function updateOverview(active: FreehandConnection) {
    const overview = await readOverview(active);
    if (active === connection) broadcast({ overview });
  }
  function broadcast(patch: Partial<FreehandViewState>) {
    shared = { ...shared, ...patch };
    for (const pane of panes.values()) pane.publish(patch);
  }
  function invalidateModels() {
    profiles = undefined;
    for (const pane of panes.values()) pane.invalidateModels();
  }
  // Cache only successful path translations, never project checks or trust.
  const folderPaths = new Map<string, { at: number; pending: Promise<string> }>();
  function workspacePath(settings: WslSettings, path: string) {
    const key = JSON.stringify([settings.distro, settings.user, path]);
    const hit = folderPaths.get(key);
    if (hit && Date.now() - hit.at < 60000) return hit.pending;
    if (folderPaths.size >= 32) folderPaths.clear();
    const pending = toWslPath(settings, path);
    folderPaths.set(key, { at: Date.now(), pending });
    void pending.catch(() => { if (folderPaths.get(key)?.pending === pending) folderPaths.delete(key); });
    return pending;
  }
  function connections(active: FreehandConnection) {
    if (!profiles || Date.now() - profiles.at > 60000) {
      const pending = settingsRequest(active, { action: 'connections' });
      profiles = { at: Date.now(), pending };
      void pending.catch(() => { if (profiles?.pending === pending) profiles = undefined; });
    }
    return profiles.pending;
  }
  function disconnect(status: string, clear = false) {
    connection = undefined;
    profiles = undefined;
    folderPaths.clear();
    broadcast({ connected: false, streaming: false, usageChecked: false, usageLoading: false, status });
    for (const pane of panes.values()) pane.reset(clear);
  }
  function connect(candidate?: FreehandConnection) {
    if (!connecting) connecting = start(candidate).finally(() => { connecting = undefined; });
    return connecting;
  }
  async function start(candidate?: FreehandConnection) {
    const previousScope = shared.scope;
    disconnect(candidate ? 'Connecting…' : 'Starting Freehand in WSL…', !!candidate);
    const runtime = updateMode(!!candidate) === 'automatic' ? updates.plan() : undefined;
    const active = candidate ?? await connectToWsl({ ...wslSettings(), runtime });
    // WSL can print its sign-in URL before Windows forwards the new localhost port.
    let overview: FreehandOverview | undefined;
    for (let attempt = 0; ; attempt++) {
      try { overview = await readOverview(active); break; }
      catch (error) {
        if (candidate || attempt >= 11 || !(error instanceof FreehandError) || error.status !== 0) throw error;
        await delay(350);
      }
    }
    connection = active;
    manual = Boolean(candidate);
    const { distro, user } = wslSettings();
    const scope = JSON.stringify([vscode.env.remoteName, vscode.workspace.workspaceFolders?.map(f => f.uri.toString()),
      manual ? active.origin : [distro, user]]);
    const restore = !manual && !previousScope && saved?.scope === scope && validLayout(saved.layout) ? saved : undefined;
    if (restore) {
      layout = structuredClone(restore.layout);
      showLayout();
      setLayout(layout);
    }
    if (previousScope && previousScope !== scope) for (const pane of panes.values()) pane.reset(true);
    broadcast({ connected: true, overview, scope, environment: manual ? undefined : 'WSL', status: '', usageAt: undefined, usage: undefined, usageChecked: false, usageLoading: false, usageError: undefined });
    if (active.stale && !staleNotice) {
      staleNotice = true;
      void vscode.window.showInformationMessage('Freehand is still using an older server for active work. After work finishes, reload the VS Code window to use the new build.');
    }
    if (runtime && overview.version) {
      void updates.connected(runtime, overview.version).catch(() => undefined);
      if (!active.stale && runtime.target !== runtime.fallback && overview.version === runtime.fallback) {
        void vscode.window.showWarningMessage(`Freehand ${runtime.target} was not installed. Still using ${runtime.fallback}. Check uv and package access in WSL.`);
      }
    }
    automaticCheck();
    if (!manual) void current().handle({ type: 'usage' });
    const ids = new Map(restore?.sessions);
    await Promise.all([...panes].map(([key, pane]) => {
      const id = ids.get(key) ?? pane.session;
      if (id) return pane.open(active, id).catch(pane.report);
    }));
    remember();
  }

  function createPane(key: number) {
    let stream: AbortController | undefined;
    let disposed = false;
    let opening: string | undefined;
    let matches: FreehandSession[] = [];
    let searchSequence = 0;
    let discovery: { session: string; pending: Promise<FreehandModels> } | undefined;
    let modelChoices: { session: string; models: FreehandModels; at: number } | undefined;
    let projectChoices = new Map<string, string | null>();
    let state: FreehandViewState = {
      connected: false, streaming: false, working: false, revision: 0, status: 'Connecting to Freehand…', ...shared,
    };

    function post(message: object) {
      if (!disposed) void view?.webview.postMessage({ ...message, pane: key });
    }

    let initialized = false;
    function publish(patch: Partial<FreehandViewState>) {
      state = { ...state, ...('status' in patch ? { statusKind: undefined } : {}), ...patch };
      // Status and SSE changes must not clone the full timeline across the extension boundary.
      if (!initialized && state.working && !state.conversation) return;
      if (!initialized || 'revision' in patch || !Object.keys(patch).length) {
        initialized = true;
        // The host retains the latest overview. Back to Sessions sends a fresh
        // full state, so chats do not need a copy of every project and row.
        post({ type: 'state', state: state.conversation ? { ...state, overview: undefined } : state });
        return;
      }
      if (state.conversation && 'overview' in patch) {
        if (Object.keys(patch).length === 1) return;
        patch = { ...patch, overview: undefined };
      }
      post({ type: 'patch', patch: { ...patch, statusKind: state.statusKind,
        ...('conversation' in patch && { conversation: { state: patch.conversation?.state } }) } });
    }

    // Freehand's timeline omits historical model IDs. Only label turns we actually observed.
    function setConversation(conversation?: FreehandConversation, observedModel?: string) {
      if (conversation) {
        const { history, state: session } = conversation;
        const last = lastTurn(history);
        const at = last?.user.at;
        if (observedModel && last?.answered && at && !session.busy) {
          replyModels.set(`${session.id}:${at}`, observedModel);
          if (replyModels.size > 500) replyModels.delete(replyModels.keys().next().value!);
          void context.workspaceState.update('replyModels', [...replyModels]);
        }
        let model: string | undefined;
        for (const event of history) {
          if (event.type === 'user' && event.n !== undefined) model = replyModels.get(`${session.id}:${event.at}`);
          if (event.type === 'assistant' || event.type === 'finish') event.replyModel = model;
        }
      }
      if (disposed) return;
      const changed = conversation?.state.id !== state.conversation?.state.id;
      publish({ conversation, revision: state.revision + 1 });
      if (changed) remember();
      if (conversation) {
        for (const event of conversation.history) loadFullSummary(event);
      }
    }

    let earlierJob: symbol | undefined;
    const pendingSummaries = new Set<string>();
    function loadFullSummary(event: FreehandEvent) {
      const active = connection;
      const id = state.conversation?.state.id;
      if (!active || !id || event.type !== 'changes' || event.files?.length !== 200 || !event.commit || !event.to) return;
      const { commit, to } = event;
      const key = `${id}:${commit}:${to}`;
      if (pendingSummaries.has(key)) return;
      pendingSummaries.add(key);
      void readChanges(active, id, commit, to).then(({ files }) => {
        if (connection === active && id === state.conversation?.state.id && files.length >= 200) {
          post({ type: 'fullSummary', id, commit, to, files });
        }
      }).catch(() => {
        // Older checkpoints may have expired. Keep the explicitly labelled journal preview.
      }).finally(() => pendingSummaries.delete(key));
    }

    function updateConversation(patch: Partial<FreehandSessionState>) {
      if (state.conversation && (!patch.id || patch.id === state.conversation.state.id)) {
        publish({ conversation: { ...state.conversation, state: { ...state.conversation.state, ...patch } } });
      }
    }

    function stopWatching() {
      opening = undefined;
      earlierJob = undefined;
      stream?.abort();
      stream = undefined;
      state.streaming = false;
    }

    function report(error: unknown) {
      publish({ status: error instanceof Error ? error.message : 'Freehand request failed.', statusKind: 'warning' });
    }

    async function openConversation(active: FreehandConnection, id: string, retry = true) {
      if (disposed || active !== connection) return;
      for (const [other, pane] of panes) {
        if (other !== key && pane.session === id) { reveal(other); return; }
      }
      stopWatching();
      opening = id;
      if (discovery?.session !== id) discovery = undefined;
      if (modelChoices?.session !== id) modelChoices = undefined;
      const watcher = new AbortController();
      stream = watcher;
      const conversation = await readConversation(active, id, watcher.signal).then(data => recoverOutcome(active, data)).catch(error => {
        if (watcher.signal.aborted) return;
        if (stream === watcher) stopWatching();
        throw error;
      });
      if (!conversation || watcher.signal.aborted) return;
      if (conversation.state.id !== id) { stopWatching(); throw new Error('Freehand returned a different chat.'); }
      opening = undefined;
      setConversation(conversation);
      let turnRevision = 0;
      let liveOutcome: FreehandEvent | undefined;
      let lastUser: number | undefined;
      let observedModel: string | undefined;

      async function reload() {
        const position = turnRevision;
        const outcome = liveOutcome;
        try {
          const [updated, overview] = await Promise.all([
            readConversation(active, id, watcher.signal).then(data => recoverOutcome(active, data, outcome)),
            idleOverview(active).catch(() => undefined),
          ]);
          if (watcher.signal.aborted || position !== turnRevision) return;
          setConversation(retainEarlier(updated, state.conversation), observedModel);
          observedModel = undefined;
          if (overview && overview !== shared.overview) broadcast({ overview });
        } catch (error) {
          if (!watcher.signal.aborted) report(error);
        }
      }

      void streamEvents(active, id, watcher.signal, event => {
        if (watcher.signal.aborted) return;
        if (event.type === 'hello') {
          // If the server's event ring expired it supplies a replacement snapshot.
          if (event.state?.id === id && event.snapshot && Array.isArray(event.snapshot.history)) {
            setConversation(retainEarlier({ ...event.snapshot, state: event.state }, state.conversation));
          }
          publish({ streaming: true, status: '' });
          if (event.state) {
            updateConversation(event.state);
            if (conversation.state.busy !== event.state.busy) void reload();
          }
          return;
        }
        if (event.type === 'deleted') {
          stopWatching();
          setConversation();
          publish({ status: 'This Freehand session was deleted.' });
          void readOverview(active).then(overview => { if (connection === active) broadcast({ overview }); }, report);
          return;
        }
        if (event.state) updateConversation(event.state);
        if (event.type === 'external' && event.done) void reload();
        if (event.type === 'user' || event.type === 'model_call') {
          turnRevision++;
          if (event.type === 'user' && (event.n === undefined || lastUser !== event.n)) {
            liveOutcome = undefined;
            lastUser = event.n;
          }
          if (event.type === 'model_call') {
            observedModel = state.conversation?.state.model;
            publish({ status: '' });
          }
          updateConversation({ busy: true });
        }
        if (event.type === 'turn_end') {
          liveOutcome = event;
          if ((!view?.visible || !vscode.window.state.focused)
            && vscode.workspace.getConfiguration('freehandSidebar').get('notifyWhenDone', true)) {
            const label = event.status === 'replied' || event.status === 'done' ? 'Reply ready' : 'Turn ended';
            void vscode.window.showInformationMessage(`Freehand · ${label} · ${state.conversation?.state.title || id}`,
              'View chat').then(async choice => {
              if (!choice || connection !== active) return;
              if (disposed) return;
              reveal(key);
              await vscode.commands.executeCommand('freehandSidebar.sessions.focus');
              if (state.conversation?.state.id !== id) await handle({ type: 'task', id });
            });
          }
        }
        if (event.type === 'interrupt') liveOutcome = { type: 'turn_end', status: 'interrupted' };
        if (event.type === 'retry') {
          const count = event.attempt ? ` ${event.attempt}${event.max_retries ? '/' + event.max_retries : ''}` : '';
          const wait = event.wait_s ? ` in ${Math.ceil(event.wait_s)}s` : '';
          publish({ status: `Retry${count}${wait} · ${event.reason || 'Waiting for the model'}` });
        }
        if (event.type === 'retry_end' || event.type === 'turn_end' || event.type === 'idle') publish({ status: '' });
        if (event.type === 'idle') void reload();
        if (event.problem) publish({ status: event.problem, statusKind: 'warning' });
        post({ type: 'event', id, event });
        loadFullSummary(event);
      }, conversation.state.busy ? conversation.seq : undefined).then(() => {
        if (!watcher.signal.aborted) throw new Error('Freehand closed the event stream.');
      }).catch(async error => {
        if (watcher.signal.aborted) return;
        publish({ streaming: false, status: 'Freehand connection interrupted…' });
        if (!retry) { report(error); return; }
        await delay(600, undefined, { signal: watcher.signal }).catch(() => undefined);
        if (watcher.signal.aborted || state.working) return;
        try {
          await openConversation(active, id, false);
        } catch (failure) {
          if (disposed || connection !== active || state.working || stream) return;
          try {
            if (manual) throw failure;
            await connect();
          } catch (recovery) { report(recovery); }
        }
      });
    }

    async function openSource(active: FreehandConnection, session: FreehandSessionState, raw: string) {
      const reference = sourceReference(raw, true);
      if (!reference) throw new Error('Freehand supplied an invalid file link.');
      const settings = wslSettings();
      const path = /^[A-Za-z]:\//.test(reference.path) ? await toWslPath(settings, reference.path) : reference.path;
      const lookup = async (value: string) => {
        try { return (await readFileInfo(active, session.id, value)).path; }
        catch (error) {
          if (!(error instanceof FreehandError) || ![400, 404].includes(error.status)) throw error;
        }
      };
      let file = await lookup(path);
      if (!file && !posix.isAbsolute(path) && session.project && session.project !== session.cwd) {
        file = await lookup(posix.resolve(session.project, path));
      }
      if (!file && !path.includes('/')) {
        const roots = [...new Set([session.cwd, session.project].filter((root): root is string => !!root && root !== '/' && posix.isAbsolute(root)))];
        const candidates = await findLocalSource(settings, roots, path);
        const results = [...new Set((await Promise.all(candidates.map(lookup))).filter((match): match is string => !!match))];
        if (results.length > 1) {
          file = await vscode.window.showQuickPick(results, { title: `Open ${path}`, placeHolder: 'Choose the file path' });
          if (!file) return;
        } else file = results[0];
      }
      if (!file) throw new Error(`Freehand could not find or allow this file: ${path}. Session folder: ${session.cwd}`);
      const uri = vscode.Uri.file(await toWindowsPath(settings, file));
      let document: vscode.TextDocument | undefined;
      try { document = await vscode.workspace.openTextDocument(uri); }
      catch {
        await vscode.commands.executeCommand('revealFileInOS', uri);
      }
      let missingAnchor = false;
      if (document) {
        const section = reference.anchor ? markdownAnchorLine(document, reference.anchor) : undefined;
        missingAnchor = !!reference.anchor && section === undefined;
        const position = document.validatePosition(new vscode.Position(section ?? (reference.line - 1), reference.column - 1));
        await vscode.window.showTextDocument(document, { selection: new vscode.Range(position, position) });
      }
      const target = reference.anchor ? `${file}#${reference.anchor}` : file;
      post({ type: 'sourceLocated', reference: raw, path: target });
      if (missingAnchor) publish({ status: `Opened ${file}, but section #${reference.anchor} was not found.`, statusKind: 'warning' });
      else publish({ status: target });
    }

    async function projects() {
      const folders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file');
      const editor = vscode.window.activeTextEditor;
      const currentFolder = (editor && vscode.workspace.getWorkspaceFolder(editor.document.uri)) ?? (folders.length === 1 ? folders[0] : undefined);
      const settings = wslSettings();
      const choices: FreehandProjectChoice[] = [{ id: 'scratch', label: 'Conversation', detail: 'Its own folder' }];
      const paths = new Map<string, string | null>([['scratch', null]]);
      const seen = new Set<string>();
      const translated = await Promise.allSettled(folders.map(folder => workspacePath(settings, folder.uri.fsPath)));
      for (const [index, folder] of folders.entries()) {
        const path = translated[index];
        if (path.status !== 'fulfilled') continue;
        const id = `workspace:${index}`;
        paths.set(id, path.value);
        if (seen.has(path.value)) continue;
        seen.add(path.value);
        choices.push({ id, label: folder.name, detail: folder.uri.fsPath, path: path.value, current: folder.uri.toString() === currentFolder?.uri.toString() });
      }
      for (const project of state.overview?.projects ?? []) {
        if (seen.has(project.path)) continue;
        const id = `freehand:${choices.length}`;
        paths.set(id, project.path);
        seen.add(project.path);
        choices.push({ id, label: project.name, detail: project.path, path: project.path });
      }
      projectChoices = paths;
      return choices;
    }

    async function newConversation(active: FreehandConnection, selection?: string) {
      let cwd: string | null | undefined;
      if (selection === 'browse') {
        const [folder] = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Start a Freehand chat here' }) ?? [];
        if (!folder) return;
        cwd = await toWslPath(wslSettings(), folder.fsPath);
      } else if (selection) {
        cwd = projectChoices.get(selection);
        if (cwd === undefined) throw new Error('Choose a project from the current list.');
      } else {
        const editor = vscode.window.activeTextEditor;
        const folders = (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file');
        const current = (editor && vscode.workspace.getWorkspaceFolder(editor.document.uri)) ?? (folders.length === 1 ? folders[0] : undefined);
        if (current?.uri.scheme === 'file') cwd = await workspacePath(wslSettings(), current.uri.fsPath);
        else {
          const choices = await projects();
          if (choices.length === 1 && !folders.length) cwd = null;
          else {
            post({ type: 'projects', choices, open: true });
            return;
          }
        }
      }
      if (disposed || active !== connection) return;
      await checkProject(wslSettings(), cwd);
      let result: { id: string };
      try { result = await createSession(active, cwd); }
      catch (error) {
        if (!(error instanceof FreehandError) || error.code !== 'needs_trust' || cwd === null) throw error;
        const choice = await vscode.window.showWarningMessage('Trust this folder’s Freehand instructions and skills?',
          { modal: true, detail: cwd }, 'Trust Folder', 'Continue Without Trust');
        if (!choice) return;
        await setFolderTrust(active, cwd, choice === 'Trust Folder');
        result = await createSession(active, cwd);
      }
      await openConversation(active, result.id);
      post({ type: 'focus' });
    }

    function listed(id: string) {
      return state.conversation?.state.id === id || matches.some(row => row.id === id)
        || state.overview?.groups.some(group => group.sessions.some(row => row.id === id));
    }


    const writes = new Set(['saveAdvanced', 'saveScripts', 'restore', 'saveSkill', 'removeSkill', 'saveServer', 'removeServer',
      'useAccount', 'activate', 'removeConnection', 'addConnection', 'modelList', 'signIn', 'checkLogin']);
    function resetModels() {
      modelChoices = undefined;
      discovery = undefined;
      post({ type: 'modelsChanged' });
    }
    async function handle(request: FreehandRequest) {
      if (disposed) return;
      if (request.type === 'dismissStatus') {
        if (state.statusKind === 'warning' && state.status === request.status) publish({ status: '' });
        return;
      }
      if (request.type === 'earlier') {
        const active = connection, session = state.conversation, watcher = stream;
        const revision = state.revision;
        if (!active || !session?.older || revision !== request.revision || earlierJob) return;
        const id = session.state.id, before = session.older;
        const job = earlierJob = Symbol();
        const currentPage = () => !disposed && active === connection && earlierJob === job && revision === state.revision
          && state.conversation?.state.id === id && state.conversation.older === before;
        try {
          const page = await readEarlier(active, id, before, watcher?.signal);
          if (!currentPage()) return;
          // Merge into the latest state, not the pre-request busy/queue state.
          const current = state.conversation!;
          state.conversation = { ...current, older: page.older, history: page.history.concat(current.history) };
          post({ type: 'earlier', id, revision, before, page });
          for (const event of page.history) loadFullSummary(event);
        } catch (error) {
          if (currentPage()) { post({ type: 'earlier', id, revision, before }); report(error); }
        } finally { if (earlierJob === job) earlierJob = undefined; }
        return;
      }
      if (request.type === 'replyImage') {
        const { id, seq, src } = request;
        const path = localImagePath(src);
        const active = connection;
        let url: string | undefined;
        if (path && active && id === state.conversation?.state.id) {
          try {
            url = await readReplyImage(active, id, path);
          } catch (error) {
            if (!manual && active === connection && vscode.workspace.isTrusted && error instanceof FreehandError && error.status === 404) {
              url = await tempImage(path).catch(() => undefined);
            }
          }
        }
        post({ type: 'replyImage', id, seq, url: active === connection && id === state.conversation?.state.id ? url : undefined });
        return;
      }
      if (request.type === 'runtimeSettings') {
        await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:palllladium.freehand-sidebar runtime');
        return;
      }
      if (request.type === 'runtimeIssue') {
        const info = updates.status(updateMode(), shared.overview?.version ?? '');
        if (info.issue) await vscode.env.openExternal(vscode.Uri.parse(`https://github.com/Palllladium/freehand-sidebar/issues/${info.issue}`));
        return;
      }
      if (request.type === 'settings') {
        const { seq, operation } = request;
        const active = connection;
        const write = writes.has(operation.action);
        if (!active || (write && settingsBusy)) {
          post({ type: 'settingsResult', seq, error: 'Freehand is unavailable or still processing settings.' });
          return;
        }
        if (write) settingsBusy = true;
        try {
          const result = operation.action === 'connections' ? await connections(active)
            : operation.action === 'localModels' ? await localModels(wslSettings(), operation.port)
            : operation.action === 'signIn' || operation.action === 'checkLogin'
              ? await login(active, operation.service, operation.action === 'signIn',
                url => vscode.env.openExternal(vscode.Uri.parse(url)))
              : await settingsRequest(active, operation, state.conversation?.state, wslSettings());
          if (operation.action === 'health' && result) {
            const info = result as HealthInfo;
            const mode = updateMode();
            if (mode === 'automatic') {
              const check = updates.check(operation.refresh).catch(() => undefined);
              if (operation.refresh) await check;
            }
            info.runtime = updates.status(mode, info.version);
          }
          if (active === connection && ['activate', 'removeConnection', 'addConnection', 'useAccount', 'modelList', 'saveAdvanced', 'checkLogin'].includes(operation.action)) invalidateModels();
          if (['restore', 'activate', 'useAccount'].includes(operation.action) && active === connection) {
            await updateOverview(active);
            for (const pane of panes.values()) pane.post({ type: 'sessionsChanged' });
          }
          if (active !== connection) throw new Error('Connection changed. Reopen settings.');
          post({ type: 'settingsResult', seq, result });
        } catch (error) {
          post({ type: 'settingsResult', seq, error: ['tools', 'saveServer', 'addConnection', 'context', 'discover'].includes(operation.action)
            ? 'Request failed. Check the name, address, credentials and service availability.' : error instanceof Error ? error.message : 'Settings request failed.' });
        } finally {
          if (write) settingsBusy = false;
        }
        return;
      }
      if (request.type === 'copyCode') {
        try {
          await vscode.env.clipboard.writeText(request.text);
          post({ type: 'copied', id: request.id, ok: true });
        } catch {
          post({ type: 'copied', id: request.id, ok: false });
        }
        return;
      }
      if (request.type === 'attachFiles') {
        const session = state.conversation?.state;
        if (!session) return;
        const picked = await Promise.resolve(vscode.window.showOpenDialog({ canSelectMany: true, openLabel: 'Attach to Freehand' }))
          .catch(error => { report(error); return undefined; });
        if (!picked?.length) return;
        const files: FreehandFile[] = [];
        const images: FreehandImage[] = [];
        const failures: string[] = [];
        for (const uri of picked.slice(0, 20)) {
          const name = uri.path.split('/').at(-1)?.slice(0, 255) || 'Attachment';
          try {
            if (uri.scheme !== 'file') throw new Error();
            const stats = await vscode.workspace.fs.stat(uri);
            const image = /\.(png|jpe?g|gif|webp)$/i.test(name);
            if (image && stats.size <= MAX_IMAGE_BYTES && images.length < 8) {
              images.push({ name, data: Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('base64') });
              continue;
            }
            const text = !image && !/\.pdf$/i.test(name) && stats.size <= MAX_TEXT_BYTES ? decodeText(await vscode.workspace.fs.readFile(uri)) : undefined;
            files.push(text !== undefined ? { name, text } : { name, path: await toWslPath(wslSettings(), uri.fsPath) });
          } catch { failures.push(name); }
        }
        post({ type: 'attach', session: session.id, images, files, failures, truncated: picked.length > 20 });
        return;
      }
      if (request.type === 'search' || request.type === 'files' || request.type === 'models' || request.type === 'commands' || request.type === 'projects') {
        const active = connection;
        const session = state.conversation?.state;
        if (!active) return;
        try {
          if (request.type === 'search') {
            const sequence = ++searchSequence;
            const results = request.query.trim() ? await searchSessions(active, request.query) :
              await archiveSessions(active, state.overview?.archiveProjects ?? []);
            if (connection !== active || sequence !== searchSequence) return;
            matches = results;
            post({ type: 'search', query: request.query, results });
          } else if (request.type === 'files' && session) {
            const { files } = await findFiles(active, session.cwd, request.query);
            if (state.conversation?.state.id === session.id && connection === active) {
              post({ type: 'files', query: request.query, results: files });
            }
          } else if (request.type === 'projects') {
            const choices = await projects();
            if (connection === active) post({ type: 'projects', choices });
          } else if (request.type === 'commands' && session) {
            const { commands } = await readCommands(active, session.id, session.cwd);
            if (state.conversation?.state.id === session.id && connection === active) post({ type: 'commands', session: session.id, commands });
          } else if (request.type === 'models' && session) {
            if (modelChoices?.session === session.id && Date.now() - modelChoices.at < 60000) {
              post({ type: 'models', session: session.id, ...modelChoices.models });
              return;
            }
            if (discovery?.session === session.id) return;
            const pending = readModels(active, session.id);
            discovery = { session: session.id, pending };
            try {
              const models = await pending;
              if (discovery?.pending === pending && state.conversation?.state.id === session.id && connection === active) {
                modelChoices = { session: session.id, models, at: Date.now() };
                post({ type: 'models', session: session.id, ...models });
              }
            } catch (error) {
              if (discovery?.pending === pending) throw error;
            } finally { if (discovery?.pending === pending) discovery = undefined; }
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Freehand could not load data.';
          if (connection === active) post({ type: request.type, session: session?.id,
            query: 'query' in request ? request.query : undefined, error: message });
        }
        return;
      }
      if (request.type === 'usage') {
        const active = connection;
        if (!active || state.usageLoading || (!request.fresh && state.usageAt && Date.now() - state.usageAt < 60000)) return;
        broadcast({ usageLoading: true, usageError: undefined });
        try {
          const usage = await readUsage(active, request.fresh);
          if (connection === active) broadcast({ usage, usageChecked: true, usageAt: usage?.checked ? usage.checked * 1000 : Date.now() });
        } catch (error) {
          if (connection === active) {
            broadcast({ usageError: error instanceof Error ? error.message : 'Could not load subscription limits.' });
          }
        } finally {
          if (connection === active) broadcast({ usageLoading: false });
        }
        return;
      }
      if (request.type === 'ready') {
        publish({});
        if (state.working || !autoStart) return;
        if (connection) {
          if (state.conversation && !stream) {
            await openConversation(connection, state.conversation.state.id).catch(report);
          }
          return;
        }
      } else if (state.working) {
        if (request.type === 'send') post({ type: 'sendFailed' });
        return;
      }

      const startedOn = connection;
      publish({ working: true, status: '' });
      try {
        if (request.type === 'reconnect' && connection && state.conversation) {
          try { await openConversation(connection, state.conversation.state.id); return; }
          catch (error) { if (manual) throw error; }
        }
        if (request.type === 'ready' || request.type === 'reconnect') {
          autoStart = true;
          await connect();
          return;
        }
        if (request.type === 'manual') {
          const link = await vscode.window.showInputBox({
            title: 'Connect to a running Freehand server', prompt: 'Paste the localhost sign-in URL.',
            password: true, ignoreFocusOut: true,
          });
          if (link !== undefined) {
            autoStart = true;
            if (connecting || settingsBusy || [...panes].some(([other, pane]) => other !== key && pane.state.working)) throw new Error('Wait for other panes to finish their requests.');
            await connect(parseSignInLink(link));
          }
          return;
        }
        if (!connection) throw new Error('Connect to Freehand first.');
        const active = connection;
        if (request.type === 'refresh' || request.type === 'sessions') {
          const id = state.conversation?.state.id;
          if (request.type === 'sessions') {
            stopWatching();
            setConversation();
          }
          try { await updateOverview(active); }
          catch (error) {
            if (manual || !(error instanceof FreehandError) || ![0, 403].includes(error.status)) throw error;
            await connect();
            return;
          }
          if (request.type === 'refresh' && id) await openConversation(active, id);
        } else if (request.type === 'preview') {
          if (state.conversation?.state.id !== request.id ||
            !state.conversation.history.some(event => event.type === 'user' && event.pictures?.includes(request.picture))) return;
          const image = await readSessionImage(active, request.id, request.picture, request.picture, 'images');
          post({ type: 'preview', id: request.id, image });
        } else if (request.type === 'trash') {
          if (!listed(request.id)) return;
          const chat = await readConversation(active, request.id);
          const choice = await vscode.window.showWarningMessage('Move this chat to Freehand trash?',
            { modal: true, detail: chat.state.title || request.id }, 'Move to Trash');
          if (!choice || active !== connection) return;
          await trashSession(active, request.id);
          for (const pane of panes.values()) pane.removeChat(request.id);
          await updateOverview(active);
          for (const pane of panes.values()) pane.post({ type: 'sessionsChanged' });
        } else if (request.type === 'worktree' || request.type === 'runScript') {
          const session = state.conversation?.state;
          if (!session || request.id !== session.id) return;
          if (!vscode.workspace.isTrusted) throw new Error('Trust this VS Code workspace first.');
          if (request.type === 'worktree') {
            const branch = await vscode.window.showInputBox({ title: 'New worktree chat',
              prompt: `New branch from HEAD in ${session.cwd}. Uncommitted edits stay here.` });
            if (!branch?.trim()) return;
            await checkProject(wslSettings(), session.cwd);
            const created = await newWorktree(active, session.cwd, branch.trim());
            await openConversation(active, created.id);
            await updateOverview(active);
          } else {
            const project = await projectScripts(active, session.id);
            const item = project.items[request.index];
            if (!item) throw new Error('Reopen the project to refresh scripts.');
            const run = await vscode.window.showWarningMessage('Run this project command in WSL?',
              { modal: true, detail: `${session.cwd}\n\n${item.command}` }, 'Run');
            if (!run) return;
            const { distro, user } = wslSettings();
            const terminal = vscode.window.createTerminal({ name: item.name, shellPath: wslExecutable(),
              shellArgs: [...(distro ? ['-d', distro] : []), ...(user ? ['-u', user] : []),
                '--cd', session.cwd, '--exec', '/bin/bash', '-lc', item.command] });
            terminal.show();
          }
        } else if (request.type === 'task') {
          if ((await tasks(active)).some(item => item.id === request.id)) await openConversation(active, request.id);
        } else if (request.type === 'branch') {
          if (state.conversation?.state.id !== request.id) return;
          const result = await branchSession(active, request.id, request.n);
          await openConversation(active, result.id);
          await updateOverview(active);
          post({ type: 'focus' });
        } else if (request.type === 'export') {
          if (!listed(request.id)) return;
          const file = await vscode.window.showSaveDialog({
            title: 'Export Freehand chat', filters: { [request.format === 'md' ? 'Markdown' : 'HTML']: [request.format] },
            saveLabel: 'Export chat',
          });
          if (!file) return;
          if (!file.path.toLowerCase().endsWith('.' + request.format)) throw new Error(`Choose a .${request.format} file.`);
          await vscode.workspace.fs.writeFile(file, await exportSession(active, request.id, request.format));
          publish({ status: `Saved ${file.fsPath}` });
        } else if (request.type === 'open') {
          if (![...panes.values()].some(pane => pane.listed(request.id))) return;
          await openConversation(active, request.id);
        } else if (request.type === 'new') {
          await newConversation(active, request.project);
        } else if (request.type === 'archive' || request.type === 'pin' || request.type === 'rename') {
          if (!listed(request.id)) return;
          if (request.type === 'rename') {
            const value = await vscode.window.showInputBox({ title: 'Rename Freehand session', prompt: 'Enter a new title' });
            if (!value?.trim()) return;
            const result = await renameSession(active, request.id, value.trim());
            for (const pane of panes.values()) if (pane.session === request.id) pane.updateConversation(result.state);
          } else {
            await flagSession(active, request.id, request.type === 'archive' ? 'archived' : 'pinned',
              request.type === 'archive' ? request.archived : request.pinned);
            if (request.type === 'archive' && request.archived) {
              for (const pane of panes.values()) pane.removeChat(request.id);
            }
          }
          await updateOverview(active);
          for (const pane of panes.values()) pane.post({ type: 'sessionsChanged' });
        } else {
          const session = state.conversation?.state;
          if (!session) throw new Error('Open a Freehand session first.');
          if (request.type === 'openSource') {
            await openSource(active, session, request.reference);
          } else if (request.type === 'answer') {
            // A non-blocking question may start a new turn, including on explicit skip.
            const pending = session.questions?.find(q => q.id === request.id);
            if (!pending || (request.answers !== null && request.answers.length !== pending.questions.length)) return;
            await checkProject(wslSettings(), session.project ?? session.cwd);
            const current = state.conversation?.state;
            if (disposed || connection !== active || !state.streaming || current?.id !== session.id || current.stopping
              || current.elsewhere || !current.questions?.some(q => q.id === request.id)) return;
            await answerQuestions(active, session.id, request.id, request.answers);
          } else if (request.type === 'send') {
            if (!state.streaming || session.elsewhere || session.stopping) throw new Error('Wait until the session is ready.');
            const settings = wslSettings();
            await checkProject(settings, session.project ?? session.cwd);
            if (manual && request.files?.some(file => 'pdf' in file)) throw new Error('Use the paperclip for PDFs with a manually connected server.');
            const attachments = await materializePdfs(request.files ?? [], path => toWslPath(settings, path));
            const text = messageWithFiles(request.text, attachments);
            if (text.length > MAX_MESSAGE_WITH_FILES) throw new Error('The message and attached text exceed 400,000 characters.');
            const current = state.conversation?.state;
            if (disposed || connection !== active || !state.streaming || current?.id !== session.id || current.elsewhere || current.stopping) throw new Error('Wait until the session is ready.');
            updateConversation({ busy: true });
            try { await sendMessage(active, session.id, text, request.mode, request.images); }
            catch (error) {
              const refreshed = await readConversation(active, session.id).catch(() => undefined);
              if (refreshed) setConversation(refreshed);
              else updateConversation({ busy: false });
              throw error;
            }
            post({ type: 'sent', text: request.text });
          } else if (request.type === 'stop' && session.busy) {
            await interrupt(active, session.id);
          } else if (request.type === 'withdraw') {
            const queued = session.queued_messages?.find(item => item.id === request.id);
            if (!queued) return;
            const images = await Promise.all((queued.images ?? []).map(image =>
              readSessionImage(active, session.id, image.name, image.picture, 'queued-images')));
            updateConversation((await withdraw(active, session.id, queued.id)).state);
            post({ type: 'insertDraft', session: session.id, text: queued.text, images });
          } else if (request.type === 'newModel') {
            if (session.id !== request.session || session.busy || session.elsewhere || settingsBusy) return;
            const profiles = await settingsRequest(active, { action: 'connections' }) as ModelProfile[];
            const profile = profiles.find(row => row.id === request.connection);
            if (!profile || profile.id === (session.connection || 'current') || ![profile.model, ...profile.models].includes(request.model))
              throw new Error('Connection changed. Reopen the model picker.');
            const confirmed = await vscode.window.showWarningMessage(`Make ${profile.name} · ${request.model} the Freehand default?`,
              { modal: true, detail: 'Start a blank chat without sharing history or draft. ' +
                'This changes the default for all new chats, even if creation fails. Folder: ' + (session.project || 'New standalone workspace') }, 'Make default and start chat');
            if (!confirmed || connection !== active || state.conversation?.state.id !== session.id || state.conversation.state.busy || settingsBusy) return;
            if (session.project) await checkProject(wslSettings(), session.project);
            if (connection !== active || state.conversation?.state.id !== session.id || state.conversation.state.busy || settingsBusy) return;
            settingsBusy = true;
            try {
              await json(active, '/api/workbench/connection', { operation: 'activate', id: profile.id, model: request.model });
              invalidateModels();
              const created = await createSession(active, session.project || null);
              await openConversation(active, created.id);
              await updateOverview(active);
            } finally { settingsBusy = false; }
          } else if (request.type === 'configure') {
            if (session.id !== request.session) return;
            const offered = request.key === 'model' ? modelChoices?.session === session.id && modelChoices.models.models.includes(request.value)
              : session.efforts?.includes(request.value);
            if (!session.busy && !session.elsewhere && offered) {
              if (request.key === 'model' && session.context_tokens) {
                const result = await json<{metadata?: {context_window?: number}}>(active,
                  '/api/workbench/model-metadata?model=' + encodeURIComponent(request.value)).catch(() => undefined);
                const size = result?.metadata?.context_window;
                if ((!size || size < (session.context_window || session.context_tokens)) && !await vscode.window.showWarningMessage(
                  size ? `This model lists a smaller context (${size.toLocaleString()} tokens).` : 'New context size unknown.',
                  { modal: true, detail: 'Freehand may need to compact the chat. The model may also become the default for this connection.' }, 'Switch model')) return;
              }
              if (state.conversation?.state.id !== session.id || state.conversation.state.busy) return;
              updateConversation((await configureSession(active, session.id, request.key, request.value)).state);
            } else {
              publish({ status: 'The requested setting is not currently offered for this session.', statusKind: 'warning' });
            }
          } else if (request.type === 'changes') {
            await reviewChanges(active, session.id, request.commit, request.to, request.path);
          } else if (request.type === 'undo' && request.session === session.id && !session.busy && !session.elsewhere) {
            const preview = await rewindPreview(active, session.id, request.n);
            if (preview.off || !preview.files.length) throw new Error(preview.off || 'No changes left to undo.');
            if (preview.files.some(file => file.conflict)) throw new Error('Later edits conflict with this undo. Review the files first.');
            const detail = preview.files.map(file => file.path).join('\n').slice(0, 1700);
            const choice = await vscode.window.showWarningMessage('Undo the last file changes and keep the chat?',
              { modal: true, detail }, 'Undo');
            if (!choice) return;
            const current = await readChanges(active, session.id);
            const latest = lastTurn((await readConversation(active, session.id)).history);
            if (current.commit !== request.commit || latest?.user.n !== request.n || state.conversation?.state.busy) {
              throw new Error('This checkpoint is no longer the latest. Refresh the chat.');
            }
            const result = await undoLatest(active, session.id);
            post({ type: 'undone', id: session.id, commit: request.commit });
            publish({ status: `Undo complete. Restored ${result.files.length} file(s).` });
          } else if (request.type === 'rewind' && !session.busy && !session.elsewhere) {
            const preview = await rewindPreview(active, session.id, request.n);
            const files = preview.files.map(file => `${file.status}  ${file.path}`).join('\n');
            const detail = preview.off || files.slice(0, 1700) || 'No file changes found.';
            const options = preview.off ? ['Conversation only'] : ['Conversation only', 'Files only', 'Conversation and files'];
            const choice = await vscode.window.showWarningMessage('Rewind to before this message?', { modal: true, detail }, ...options);
            if (!choice) return;
            const result = await rewindSession(active, session.id, request.n, choice === 'Conversation only' ? 'conversation' : choice === 'Files only' ? 'code' : 'both');
            const pictures = await Promise.allSettled((result.pictures ?? []).map(picture =>
              readSessionImage(active, session.id, picture, picture, 'images')));
            await openConversation(active, session.id);
            const images = pictures.flatMap(picture => picture.status === 'fulfilled' ? [picture.value] : []);
            if (result.text || images.length) post({ type: 'insertDraft', session: session.id, text: result.text, images });
            if (images.length < pictures.length) report(new Error('Some images from the rewound message could not be restored.'));
          }
        }
      } catch (error) {
        if (request.type === 'send') post({ type: 'sendFailed' });
        if (error instanceof FreehandError && error.status === 403 && !disposed && connection === startedOn) disconnect('Freehand access denied.');
        report(error);
      } finally {
        publish({ working: false });
      }
    }

    return {
      get state() { return state; },
      get session() { return opening ?? state.conversation?.state.id; },
      removeChat(id: string) {
        if (state.conversation?.state.id === id || opening === id) { stopWatching(); setConversation(); }
      },
      post, publish, report, handle, listed, stopWatching, updateConversation, open: openConversation, invalidateModels: resetModels,
      reset(clear: boolean) {
        stopWatching();
        matches = []; projectChoices.clear(); searchSequence++; discovery = undefined; modelChoices = undefined;
        if (clear) setConversation();
      },
      dispose() { disposed = true; stopWatching(); },
    };
  }

  setLayout(layout);
  context.subscriptions.push(vscode.commands.registerCommand('freehandSidebar.addSelection', async () => {
    const editor = vscode.window.activeTextEditor;
    const target = current();
    const session = target.state.conversation?.state;
    if (!editor || editor.selection.isEmpty || !session) {
      void vscode.window.showInformationMessage('Select text in an editor and open a Freehand chat first.');
      return;
    }
    const text = editor.document.getText(editor.selection);
    if (text.length > 64_000) { void vscode.window.showWarningMessage('Select up to 64,000 characters for Freehand.'); return; }
    const start = editor.selection.start.line + 1;
    const end = editor.selection.end.line + (editor.selection.end.character === 0 ? 0 : 1);
    const fence = codeFence(text);
    const path = vscode.workspace.asRelativePath(editor.document.uri, false);
    await vscode.commands.executeCommand('freehandSidebar.sessions.focus');
    target.post({ type: 'insertDraft', session: session.id,
      text: `${path}:${start}-${Math.max(start, end)}\n${fence}${editor.document.languageId}\n${text}\n${fence}` });
  }));

  context.subscriptions.push(vscode.commands.registerCommand('freehandSidebar.find', async () => {
    await vscode.commands.executeCommand('freehandSidebar.sessions.focus');
    current().post({ type: 'find' });
  }));
  context.subscriptions.push(vscode.commands.registerCommand('freehandSidebar.connectByUrl', async () => {
    await current().handle({ type: 'manual' });
    if (connection) await vscode.commands.executeCommand('freehandSidebar.sessions.focus');
  }));
  context.subscriptions.push(vscode.commands.registerCommand('freehandSidebar.stopServer', async () => {
    if (!connection || manual || busy()) {
      void vscode.window.showInformationMessage('A Freehand background server connection is required.');
      return;
    }
    const { publish, report } = current();
    publish({ working: true });
    try {
      await stopDaemon(connection);
      autoStart = false;
      disconnect('Freehand stopped.', true);
    } catch (error) {
      report(error);
      void vscode.window.showErrorMessage(current().state.status);
    } finally {
      publish({ working: false });
    }
  }));
  context.subscriptions.push(vscode.commands.registerCommand('freehandSidebar.shutdownWsl', async () => {
    if (busy()) return;
    const { publish } = current();
    publish({ working: true });
    try {
      const choice = await vscode.window.showWarningMessage('Shut down WSL?', {
        modal: true, detail: 'This immediately stops all WSL distributions and running Linux processes, including terminals and Freehand requests.',
      }, 'Shut Down WSL');
      if (choice !== 'Shut Down WSL') return;
      await shutDownWsl();
      autoStart = false;
      disconnect('WSL shut down.', true);
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : 'Could not shut down WSL.');
    } finally {
      publish({ working: false });
    }
  }));
  function stopWatching() { for (const pane of panes.values()) pane.stopWatching(); }
  context.subscriptions.push({ dispose: stopWatching });
  context.subscriptions.push(vscode.window.registerWebviewViewProvider('freehandSidebar.sessions', {
    resolveWebviewView(current) {
      view = current;
      const output = vscode.Uri.joinPath(context.extensionUri, 'out');
      current.webview.options = { enableScripts: true, localResourceRoots: [output] };
      current.webview.html = render(current.webview.asWebviewUri(vscode.Uri.joinPath(output, 'view.js')),
        current.webview.cspSource, sidebar);
      const listener = current.webview.onDidReceiveMessage((message: unknown) => {
        if (current !== view || !message || typeof message !== 'object' || !('type' in message)) return;
        if (message.type === 'layout' && 'layout' in message && validLayout(message.layout)) {
          if (!connection) { showLayout(); return; }
          const next = message.layout;
          if ([...panes].some(([key, pane]) => pane.state.working && !next.rows.some(r => r.key === key))) {
            showLayout(); return;
          }
          setLayout(next, 'opening' in message && typeof message.opening === 'number' ? message.opening : undefined);
          remember();
          return;
        }
        if (!isRequest(message)) return;
        if (message.type === 'ready') {
          showLayout();
          for (const pane of panes.values()) void pane.handle(message);
          return;
        }
        if (!('pane' in message) || typeof message.pane !== 'number') return;
        const pane = panes.get(message.pane);
        if (!pane) return;
        // An event may arrive after a chat switch; never apply it to the new occupant.
        if (['earlier', 'send', 'answer', 'stop', 'withdraw', 'changes', 'rewind', 'attachFiles', 'openSource'].includes(message.type)
            && (!('target' in message) || !pane.session || message.target !== pane.session)) {
          if (message.type === 'send') pane.post({ type: 'sendFailed' });
          return;
        }
        void pane.handle(message);
      });
      current.onDidDispose(() => {
        listener.dispose();
        if (view === current) {
          stopWatching();
          view = undefined;
        }
      });
    },
  }, { webviewOptions: { retainContextWhenHidden: true } }));
}

function wslSettings(): WslSettings {
  const config = vscode.workspace.getConfiguration('freehandSidebar');
  return {
    managed: config.get('managedRuntime', false),
    distro: config.get('wslDistro', ''),
    user: config.get('wslUser', ''),
    launcher: config.get('wslLauncher', ''),
    launcherArgs: config.get('wslLauncherArgs', ''),
    projectChecks: config.get('wslProjectChecks', {}),
    legacyCheck: config.get('leanMountCheck', false),
  };
}
