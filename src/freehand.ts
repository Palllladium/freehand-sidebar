import { rasterData } from './temp-image';
export interface FreehandConnection {
  origin: string;
  token: string;
  stale?: boolean;
}

interface StateResponse {
  version: string;
  model?: string;
  projects: ProjectResponse[];
  no_project: ProjectResponse;
}

interface ProjectResponse {
  name: string;
  path?: string | null;
  sessions: (FreehandSession & { asked?: number })[];
  archived?: number;
  missing?: boolean;
}

export function parseSignInLink(value: string): FreehandConnection {
  const parsed = /^http:\/\/(?:127\.0\.0\.1|localhost):([1-9][0-9]{0,4})\/\?token=([A-Za-z0-9_-]+)$/.exec(value.trim());
  if (!parsed || Number(parsed[1]) > 65535) {
    throw new Error('Use the local sign-in URL printed by Freehand.');
  }
  return { origin: `http://127.0.0.1:${parsed[1]}`, token: parsed[2] };
}

export class FreehandError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

async function request(connection: FreehandConnection, route: string, signal: AbortSignal,
  body?: Record<string, unknown>, accept = 'application/json'): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${connection.origin}${route}`, {
      headers: { Authorization: `Bearer ${connection.token}`, Accept: accept,
        ...(body && { 'Content-Type': 'application/json' }) },
      method: body ? 'POST' : 'GET',
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal,
    });
  } catch {
    if (signal.aborted && signal.reason?.name === 'TimeoutError') throw timeoutError();
    throw new FreehandError('Could not reach the Freehand server on localhost.', 0);
  }
  if (response.status === 403) {
    await response.body?.cancel();
    throw new FreehandError('Freehand rejected the sign-in link. Reconnect with the current link.', 403);
  }
  if (!response.ok) {
    const error = await response.json().catch(() => undefined) as { error?: string; code?: string } | undefined;
    const message = typeof error?.error === 'string'
      ? error.error.replaceAll(connection.token, '[redacted]').slice(0, 400)
      : `Freehand returned HTTP ${response.status}.`;
    throw new FreehandError(message, response.status, error?.code);
  }
  return response;
}

export async function json<T>(connection: FreehandConnection, route: string, body?: Record<string, unknown>, timeout = 8000): Promise<T> {
  return readJson<T>(connection, route, AbortSignal.timeout(timeout), body);
}

function timeoutError() {
  return new FreehandError('Freehand took too long to respond. The server may still be working.', 408, 'timeout');
}

async function readJson<T>(connection: FreehandConnection, route: string, signal: AbortSignal, body?: Record<string, unknown>) {
  const response = await request(connection, route, signal, body);
  try { return await response.json() as T; } catch {
    if (signal.aborted && signal.reason?.name === 'TimeoutError') throw timeoutError();
    throw new Error('Freehand returned an invalid response.');
  }
}

export async function readOverview(connection: FreehandConnection): Promise<FreehandOverview> {
  const state = await json<StateResponse>(connection, '/api/state');

  try {
    if (typeof state.version !== 'string') {
      throw new Error();
    }
    return {
      version: state.version,
      model: typeof state.model === 'string' ? state.model : '',
      ...(state.projects.some(project => project.path && !project.missing) && {
        projects: state.projects.flatMap(project => project.path && !project.missing ? [{ name: project.name, path: project.path }] : []),
      }),
      ...(state.projects.some(project => project.archived) && {
        archiveProjects: state.projects.flatMap(project => project.archived && project.path ? [project.path] : []),
      }),
      groups: [...state.projects, state.no_project].map(({ name, path, sessions, missing }) => ({
        ...(missing && { missing: true }),
        name,
        ...(path !== undefined && { path }),
        sessions: sessions.map(({ id, title, busy, updated, asked, pinned }) => ({
          id, title, busy, ...(typeof updated === 'number' && Number.isFinite(updated) && { updated }),
          ...(typeof asked === 'number' && Number.isFinite(asked) && { activityAt: asked }),
          ...(pinned === true && { pinned }),
        })),
      })).filter(group => group.sessions.length > 0),
    };
  } catch {
    throw new Error('Freehand returned an incompatible session list.');
  }
}

function sessionRoute(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(id)) {
    throw new Error('Invalid Freehand session ID.');
  }
  return `/api/sessions/${id}`;
}

// The byte offset is in Freehand's append-only journal, not the size of the
// rendered Markdown. Keep ordinary chats intact for search and session outline.
const fullHistoryLimit = 12 * 1024 * 1024;
const cursor = /^[0-9]{1,12}:[0-9]{1,20}$/;
function historySignal(cancel?: AbortSignal) {
  const timeout = AbortSignal.timeout(45000);
  return cancel ? AbortSignal.any([cancel, timeout]) : timeout;
}

export async function readConversation(connection: FreehandConnection, id: string, cancel?: AbortSignal) {
  const path = sessionRoute(id);
  const signal = historySignal(cancel);
  const read = (suffix: string) => readJson<FreehandConversation>(connection, path + suffix, signal);
  // Freehand can return history_changed if a busy journal changed during all
  // three of its snapshot attempts. Retry the read only, never the user's turn.
  const recent = await read('?history=recent').catch(error => {
    if (error instanceof FreehandError && error.code === 'history_changed' && !signal.aborted) return read('?history=recent');
    throw error;
  });
  if (!recent.older || !cursor.test(recent.older) || Number(recent.older.split(':')[1]) > fullHistoryLimit) return recent;
  try { return await read(''); }
  catch (error) {
    if (!cancel?.aborted && error instanceof FreehandError && (error.code === 'timeout' || error.code === 'history_changed')) return recent;
    throw error;
  }
}

export async function readEarlier(connection: FreehandConnection, id: string, before: string, cancel?: AbortSignal) {
  if (!cursor.test(before)) throw new Error('Invalid history cursor.');
  const route = `${sessionRoute(id)}?history=recent&before=${encodeURIComponent(before)}`;
  const page = await readJson<HistoryPage>(connection, route, historySignal(cancel));
  if (!Array.isArray(page.history) || (page.older && (!cursor.test(page.older) ||
      Number(page.older.split(':')[0]) >= Number(before.split(':')[0])))) throw new Error('Invalid history page.');
  return page;
}

// A fresh snapshot can start later as new turns arrive. Preserve previously
// loaded turns only at a matching boundary, never across a rewind or a gap.
export function retainEarlier(next: FreehandConversation, previous?: FreehandConversation): FreehandConversation {
  if (!next.older || previous?.state.id !== next.state.id) return next;
  const first = next.history.find(e => e.type === 'user' && e.n !== undefined);
  if (!first) return next;
  const at = previous.history.findIndex(e => e.type === 'user' && e.n === first.n && e.at === first.at && e.text === first.text);
  if (at <= 0) return next;
  return { ...next, older: previous.older, history: previous.history.slice(0, at).concat(next.history) };
}

export const createSession = (connection: FreehandConnection, cwd: string | null) =>
  json<{ id: string }>(connection, '/api/sessions', cwd === null ? { no_project: true } : { cwd }, 20000);

export const setFolderTrust = (connection: FreehandConnection, cwd: string, trusted: boolean) =>
  json(connection, '/api/trust', { cwd, trusted });

export const answerQuestions = (connection: FreehandConnection, session: string, id: string, answers: string[] | null) =>
  json(connection, `${sessionRoute(session)}/answer`, { id, answers });

export const sendMessage = (connection: FreehandConnection, id: string, text: string, mode?: 'steer' | 'queue', images?: FreehandImage[]) =>
  json(connection, `${sessionRoute(id)}/message`, { text, mode, ...(images?.length && { images }) });

export async function searchSessions(connection: FreehandConnection, query: string): Promise<FreehandSession[]> {
  const search = await json<{ hits: FreehandSession[] }>(connection, `/api/search?${new URLSearchParams({ q: query })}`);
  return search.hits;
}

export async function archiveSessions(connection: FreehandConnection, paths: string[]): Promise<FreehandSession[]> {
  const projects = new Set([null, ...paths]);
  const archived = await Promise.all([...projects].map(path => json<{ hits: FreehandSession[] }>(connection,
    `/api/archived?${new URLSearchParams(path ? { path } : { no_project: '1' })}`)));
  return archived.flatMap(result => result.hits).sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
}

export const flagSession = (connection: FreehandConnection, id: string, name: 'archived' | 'pinned', on: boolean) =>
  json(connection, `${sessionRoute(id)}/flag`, { name, on });

export const renameSession = (connection: FreehandConnection, id: string, title: string) =>
  json<{ state: FreehandSessionState }>(connection, `${sessionRoute(id)}/title`, { title });

export const findFiles = (connection: FreehandConnection, cwd: string, query: string) =>
  json<{ files: string[] }>(connection, `/api/files?${new URLSearchParams({ cwd, q: query })}`, undefined, 15000);

export const readFileInfo = (connection: FreehandConnection, id: string, path: string) =>
  json<{ path: string }>(connection, `${sessionRoute(id)}/file-info?${new URLSearchParams({ path })}`);

export async function readTurnOutcome(connection: FreehandConnection, id: string) {
  const { items } = await json<{ items: { id: string; status: string; summary?: string; busy?: boolean }[] }>(connection, '/api/workbench/tasks');
  return items.find(item => item.id === id && !item.busy);
}

export const readCommands = (connection: FreehandConnection, session: string, cwd: string) =>
  json<{ commands: FreehandCommand[] }>(connection, `/api/commands?${new URLSearchParams({ session, cwd })}`);

export const withdraw = (connection: FreehandConnection, id: string, queueId: string) =>
  json<{ state: FreehandSessionState }>(connection, `${sessionRoute(id)}/unqueue`, { queue_id: queueId });

export async function readReplyImage(connection: FreehandConnection, id: string, path: string) {
  const route = `${sessionRoute(id)}/file?${new URLSearchParams({ path })}`;
  const response = await request(connection, route, AbortSignal.timeout(10000), undefined, 'image/*');
  const length = Number(response.headers.get('content-length'));
  if (!length || length > 20_000_000) {
    await response.body?.cancel();
    throw new Error('Invalid image size.');
  }
  return rasterData(Buffer.from(await response.arrayBuffer()));
}

export async function readSessionImage(connection: FreehandConnection, id: string, name: string, picture: string,
  folder: 'images' | 'queued-images'): Promise<FreehandImage> {
  // Accept any server-assigned name; reject only traversal/control characters. The
  // server's 404 decides whether a picture exists (upstream naming is pre-1.0 and moving).
  if (!picture || picture.length > 255 || /[\\/\x00-\x1f]/.test(picture)) throw new Error('Invalid attachment name.');
  const response = await request(connection, `${sessionRoute(id)}/${folder}/${encodeURIComponent(picture)}`,
    AbortSignal.timeout(8000), undefined, 'image/*');
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > 4_000_000) throw new Error('The image exceeds Freehand’s attachment limit.');
  return { name, data: data.toString('base64') };
}

export function readChanges(connection: FreehandConnection, id: string, commit?: string, to?: string) {
  const query = new URLSearchParams();
  if (commit) query.set('commit', commit);
  if (to) query.set('to', to);
  return json<FreehandChanges>(connection, `${sessionRoute(id)}/changes?${query}`, undefined, 25000);
}

export const rewindPreview = (connection: FreehandConnection, id: string, n: number) =>
  json<{ files: FreehandChange[]; off?: string }>(connection, `${sessionRoute(id)}/rewind-preview?n=${n}`, undefined, 25000);

export const undoLatest = (connection: FreehandConnection, id: string) =>
  json<{ files: { path: string }[] }>(connection, `${sessionRoute(id)}/undo`, {}, 45000);

export const rewindSession = (connection: FreehandConnection, id: string, n: number, what: 'conversation' | 'code' | 'both') =>
  json<FreehandConversation & { text?: string; pictures?: string[] }>(connection, `${sessionRoute(id)}/rewind`, { n, what }, 45000);

export const interrupt = (connection: FreehandConnection, id: string) =>
  json(connection, `${sessionRoute(id)}/interrupt`, {});

export const stopDaemon = (connection: FreehandConnection) => json(connection, '/api/shutdown', {});

export const configureSession = (connection: FreehandConnection, id: string, key: 'model' | 'reasoning_effort', value: string) =>
  json<{ state: FreehandSessionState }>(connection, `${sessionRoute(id)}/config`, { key, value });

export async function readModels(connection: FreehandConnection, id: string): Promise<FreehandModels> {
  const result = await json<FreehandModels>(connection, `${sessionRoute(id)}/models`, undefined, 25000);
  return { models: result.models.filter(model => typeof model === 'string'), efforts: result.efforts ?? {} };
}

export async function readUsage(connection: FreehandConnection, fresh = false): Promise<FreehandUsage | undefined> {
  const result = await json<{ items: (FreehandUsage & { state: string; service: string })[] }>(
    connection, `/api/workbench/limits${fresh ? '?fresh=1' : ''}`, undefined, 45000);
  const chatgpt = result.items.find(item => /^chatgpt\b/i.test(item.service));
  if (chatgpt?.state === 'ok' && chatgpt.windows?.length) {
    return { plan: chatgpt.plan, windows: chatgpt.windows, ...(chatgpt.checked && { checked: chatgpt.checked }) };
  }
  if (chatgpt?.state === 'signed_out') throw new Error('The WSL Codex CLI is signed out of ChatGPT.');
  if (chatgpt?.state === 'missing') throw new Error('Freehand could not find the WSL Codex CLI.');
  if (chatgpt?.state === 'error') throw new Error('Freehand could not read ChatGPT Usage from the WSL Codex CLI.');
}

export async function streamEvents(connection: FreehandConnection, id: string, signal: AbortSignal,
  onEvent: (event: FreehandEvent) => void, after?: number): Promise<void> {
  const deadline = new AbortController();
  let timer = setTimeout(() => deadline.abort(), 8000);
  const resume = Number.isSafeInteger(after) && after! >= 0 ? `?after=${after}` : '';
  const response = await request(connection, `${sessionRoute(id)}/events${resume}`,
    AbortSignal.any([signal, deadline.signal]), undefined, 'text/event-stream').finally(() => clearTimeout(timer));
  if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
    await response.body?.cancel();
    throw new Error('Freehand returned an invalid event stream.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  timer = setTimeout(() => deadline.abort(), 50000);
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) return;
      clearTimeout(timer);
      // Freehand sends a heartbeat even while the model is quiet.
      timer = setTimeout(() => deadline.abort(), 50000);
      buffer += decoder.decode(value, { stream: true });
      let end = /\r?\n\r?\n/.exec(buffer);
      while (end) {
        const data = buffer.slice(0, end.index).split(/\r?\n/)
          .filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
        buffer = buffer.slice(end.index + end[0].length);
        if (data) {
          try {
            onEvent(JSON.parse(data) as FreehandEvent);
          } catch (error) {
            // One malformed event must not tear down the whole stream. Only parse
            // failures are skipped; errors from the callback still propagate.
            if (!(error instanceof SyntaxError)) throw error;
          }
        }
        end = /\r?\n\r?\n/.exec(buffer);
      }
    }
  } catch (error) {
    if (deadline.signal.aborted && !signal.aborted) throw new Error('Freehand stopped sending stream heartbeats.', { cause: error });
    throw error;
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => undefined);
  }
}

export const branchSession = (connection: FreehandConnection, id: string, n: number) =>
  json<{ id: string }>(connection, `${sessionRoute(id)}/branch`, { n }, 45000);

export async function exportSession(connection: FreehandConnection, id: string, format: 'html' | 'md') {
  const response = await request(connection, `${sessionRoute(id)}/export?format=${format}`,
    AbortSignal.timeout(45000), undefined, '*/*');
  return new Uint8Array(await response.arrayBuffer());
}

export async function tasks(connection: FreehandConnection) {
  const result = await json<{ items: ActivityRow[] }>(connection, '/api/workbench/tasks');
  return result.items.map(({ id, title, busy, updated, model, doing, input, output, commands, status, service }) =>
    ({ id, title, busy, updated, model, doing, input, output, commands, status, service }));
}

export const trashSession = (connection: FreehandConnection, id: string) =>
  json(connection, `${sessionRoute(id)}/delete`, {});

export const newWorktree = (connection: FreehandConnection, cwd: string, branch: string) =>
  json<{ id: string }>(connection, '/api/sessions', { cwd, worktree: { branch } }, 140000);
