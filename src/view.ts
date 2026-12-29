import { ReadingPosition, readingPosition, restoreReading } from './scroll-position';
import { workspace, PaneControls, ChatView } from './workspace-view';
import { setupOutline } from './outline';
import { contextUsage, modelOptions, projectColor } from './choices';
import { markdown } from './markdown';
import { setupFind } from './find';
import { setupSettings } from './settings-view';
import { sourceReference } from './source-reference';
import { isPdf, MAX_PDF_BYTES, droppedReferences, decodeText, MAX_IMAGE_BYTES, MAX_MESSAGE_CHARS, MAX_MESSAGE_WITH_FILES, MAX_TEXT_BYTES, messageWithFiles, quotePath } from './attachments';
import { turnNotice } from './turn-outcome';

const palette = ['Amber', 'Mint', 'Blue', 'Rose', 'Lavender'];
interface SavedView {
  colors?: [string, number][]; hiddenProjects?: string[];
  drafts?: [string, string][]; favorites?: string[]; pins?: string[]; expanded?: string[]; sort?: boolean; dock?: boolean;
}
declare function acquireVsCodeApi(): {
  postMessage(message: object): void;
  getState(): SavedView | undefined;
  setState(state: SavedView): void;
};

const api = acquireVsCodeApi();
const validateLink = markdown.validateLink;
markdown.validateLink = href => /^file:/i.test(href) ? !!sourceReference(href, true) : validateLink(href);
const drafts = new Map<string, string>(api.getState()?.drafts ?? []);
const favorites = new Set(api.getState()?.favorites ?? []);
const draftImages = new Map<string, FreehandImage[]>();
const draftFiles = new Map<string, DraftFile[]>();
const expandedGroups = new Set(api.getState()?.expanded ?? []);
const colors = new Map(api.getState()?.colors ?? []);
const hiddenProjects = new Set(api.getState()?.hiddenProjects ?? []);
const projectChanges = new EventTarget();
const pins = new Set(api.getState()?.pins ?? []);
let sortByName = Boolean(api.getState()?.sort);
let dock = Boolean(api.getState()?.dock);
const chatPositions = new Map<string, ReadingPosition>();

// Every pane shares Chromium's main thread. A keypress in any draft takes
// priority over streaming Markdown in all panes.
let typingUntil = 0;
function prioritizeInput() { typingUntil = performance.now() + 320; }

// Keep the in-memory draft current, but avoid serializing all drafts to the
// extension host on every keystroke. Flush before leaving the field or page.
let draftTimer: ReturnType<typeof setTimeout> | undefined;
function persistDrafts() {
  clearTimeout(draftTimer);
  draftTimer = undefined;
  api.setState({ colors: [...colors], hiddenProjects: [...hiddenProjects],
    drafts: [...drafts].slice(-30), favorites: [...favorites], pins: [...pins], expanded: [...expandedGroups], sort: sortByName, dock });
}
function flushDrafts() { if (draftTimer !== undefined) persistDrafts(); }
window.addEventListener('pagehide', flushDrafts);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushDrafts(); });

function mount(controls: PaneControls): ChatView {
  const { root, signal } = controls;
  const shell = root.querySelector<HTMLElement>('.pane-shell')!;
  const host = { postMessage: (message: FreehandRequest) => controls.post(message, sessionId) };
  let paused = false;
  let canSplit = true;
  let pendingHistory = false;
  let pendingEvents: FreehandEvent[] = [];
  let unread = false;
  const byId = <T extends HTMLElement = HTMLElement>(id: string) => root.getElementById(id) as T;
  const sessions = byId('sessions');
  const statusLine = byId('status');
  const dismissStatus = byId('dismiss-status');
  const log = byId('log');
  const main = root.querySelector('main')!;
  const draft = byId<HTMLTextAreaElement>('draft');
  const send = byId<HTMLButtonElement>('send');
  const queueSend = byId<HTMLButtonElement>('queue-send');
  const stop = byId<HTMLButtonElement>('stop');
  const model = byId<HTMLButtonElement>('model');
  const filter = byId<HTMLInputElement>('filter');
  const find = setupFind(root, log, draft, filter);
  const usageCard = byId('usage-card');
  const modelCard = byId('model-card');
  const modelFilter = byId<HTMLInputElement>('filter-models');
  const projectCard = byId('project-card');
  const projectButton = byId<HTMLButtonElement>('new-project');
  const sessionMenu = byId('session-menu');
  const latest = byId<HTMLButtonElement>('latest');
  const scopeKey = (key: string) => JSON.stringify([state?.scope, key]);
  function folderColor(path: string) {
    const color = colors.get(scopeKey(path));
    return color !== undefined && palette[color] ? `folder-${color}` : projectColor(path);
  }
  const outline = setupOutline(root, signal, log, main, find.search, dock, value => { dock = value; persistDrafts(); });
  let indexPosition = 0;
  let searching = false;

  const projectFilter = byId<HTMLInputElement>('project-filter');
  let profiles: ModelProfile[] = [];
  let profileTime = 0;
  let profileRequest = 0;
  let profileError = '';
  let modelsAt = 0;
  let modelLoading = false;
  let images: FreehandImage[] = [];
  let pendingImages: FreehandImage[] = [];
  let files: DraftFile[] = [];
  let pendingFiles: DraftFile[] = [];
  let readingFiles = 0;
  let projectAnchor: HTMLElement = projectButton;
  let projectOptions: FreehandProjectChoice[] | undefined;
  let projectError = '';
  let modelResults: FreehandModels | undefined;
  let modelError = '';
  let slashCommands: FreehandCommand[] | undefined;
  let slashLoading = false;
  let slashDismissed = false;
  let suggestionIndex = 0;
  let archiveMode = false;
  let searchResult: { query: string; results?: FreehandSession[]; error?: string } | undefined;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let filesTimer: ReturnType<typeof setTimeout> | undefined;
  let turns = new Set<number>();
  let renderTarget: HTMLElement | DocumentFragment = log;
  const collapsedActivity = new Set<string>();
  const copying = new Map<number, HTMLButtonElement>();
  const messageTime = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
  const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const resetDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  let state: FreehandViewState | undefined;
  let sessionId: string | undefined;
  let lastSessionId: string | undefined;
  let revision = -1;
  let copyId = 0;
  let sending = false;
  interface LiveBlock {
    type: 'text' | 'reasoning'; node: HTMLElement; text: string; boundary?: boolean;
    painted: number; tail?: Text;
  }
  let live: LiveBlock | undefined;
  let tool: { result: HTMLElement; content: HTMLElement; command: string; output: string } | undefined;
  let activityEntries: HTMLElement[] | undefined;
  let activityKey = 'start';
  let userMessages = 0;
  const sourcePaths = new Map<string, string>();

  function node(tag: string, text?: string, className?: string) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function templateIcon(id: string) {
    return byId<HTMLTemplateElement>(id).content.cloneNode(true);
  }

  function copyButton(codeText: string, label: string, description: string) {
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'secondary';
    if (label) copy.textContent = label;
    else {
      copy.classList.add('icon-button');
      copy.title = description;
      copy.append(templateIcon('copy-icon'));
    }
    copy.setAttribute('aria-label', description);
    copy.addEventListener('click', () => {
      if (codeText.length > 1_000_000) { copy.textContent = 'Too large'; return; }
      const id = ++copyId;
      copying.set(id, copy);
      copy.disabled = true;
      host.postMessage({ type: 'copyCode', id, text: codeText });
    });
    copy.dataset.label = label;
    return copy;
  }

  // The most recent idle timeline is already in the hidden chat. Reuse it only for the
  // same connection and identical server events. Live events invalidate the snapshot.
  let rendered: FreehandConversation | undefined;
  let showingSnapshot = false;
  const openingChat = byId('opening-chat');
  let queuedOpen: string | undefined;
  function openListed(id: string, button: HTMLElement) {
    if (!openingChat.hidden || controls.focusSession(id)) return;
    openingChat.hidden = false;
    main.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-busy', 'true');
    // Back to Sessions can display cached rows while the overview refreshes.
    // Wait for that request to finish rather than dropping the click.
    if (state?.working) { queuedOpen = id; return; }
    requestChat(id);
  }
  function requestChat(id: string) {
    if (!sessionId && rendered?.state.id === id && state?.connected) {
      showingSnapshot = true;
      indexPosition = main.scrollTop;
      byId('session-index').hidden = true;
      byId('chat').hidden = false;
      log.inert = true;
      byId('session-title').textContent = 'Updating · ' + rendered.state.title;
      if (chatPositions.has(id)) restoreReading(main, log, chatPositions.get(id)); else scrollToEnd();
    }
    host.postMessage({ type: 'open', id });
  }

  // A mouse drag starts with a collapsed caret. Protect it before the first
  // selectionchange, including the final host snapshot sent after idle.
  let selecting = false;
  let heldSelection = false;
  const deferredMarkdown = new Map<HTMLElement, string>();
  function readingSelection() {
    if (selecting) return true;
    // Chromium retargets mouse selections to the shadow host at document
    // level. isCollapsed can be true even with text highlighted in this pane.
    const selection = document.getSelection();
    if (!selection?.rangeCount) return false;
    const range = selection.getComposedRanges({ shadowRoots: [root] })[0];
    return !!range && !range.collapsed &&
      (log.contains(range.startContainer) || log.contains(range.endContainer));
  }
  function resumeReading() {
    heldSelection = readingSelection();
    if (paused || heldSelection) return;
    flushPending();
    for (const [target, text] of deferredMarkdown) if (target.isConnected) renderMarkdown(target, text);
    deferredMarkdown.clear();
    scheduleStreamPaint();
    scheduleLayout();
  }
  log.addEventListener('pointerdown', event => {
    if (event.button !== 0 || (event.target as Element).closest('button, summary, a')) return;
    selecting = true;
  });
  function endSelection() {
    if (!selecting) return;
    selecting = false;
    resumeReading();
  }
  window.addEventListener('pointerup', endSelection, { signal, capture: true });
  window.addEventListener('pointercancel', endSelection, { signal, capture: true });
  window.addEventListener('blur', endSelection, { signal });
  document.addEventListener('selectionchange', () => {
    if (heldSelection || deferredMarkdown.size || pendingHistory || pendingEvents.length) resumeReading();
  }, { signal });
  // Limit parallel image traffic, even on a long restored chat. Discard replies for
  // replaced nodes (e.g. a partial streaming message) and for other sessions.
  let imageSeq = 0;
  let imageSession: string | undefined;
  const imageQueue = new Set<HTMLElement>();
  const imageJobs = new Map<number, HTMLElement>();
  const visibleImages = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const item = entry.target as HTMLElement;
      if (entry.isIntersecting) imageQueue.add(item);
      else imageQueue.delete(item);
    }
    requestImages();
  }, { root: main, rootMargin: '300px' });
  function requestImages() {
    if (!sessionId || paused || signal.aborted) return;
    for (const item of imageQueue) {
      if (imageJobs.size >= 2) return;
      imageQueue.delete(item);
      visibleImages.unobserve(item);
      if (!item.isConnected) continue;
      imageJobs.set(++imageSeq, item);
      host.postMessage({ type: 'replyImage', id: sessionId, seq: imageSeq, src: item.dataset.file! });
    }
  }
  function showImage(item: HTMLElement, url?: string) {
    const label = item.textContent || 'Image';
    const src = item.dataset.file!;
    const fallback = () => {
      const link = node('button', label + ' · Open file', 'source-link');
      link.title = src;
      link.onclick = () => host.postMessage({ type: 'openSource', reference: src });
      item.replaceChildren(link);
    };
    if (!url) return fallback();
    const image = new Image();
    image.alt = label;
    image.decoding = 'async';
    image.onerror = fallback;
    image.src = url;
    const button = node('button', '', 'zoom-image');
    button.title = 'View · ' + label;
    button.onclick = () => {
      const dialog = byId<HTMLDialogElement>('image-preview');
      const preview = dialog.querySelector('img')!;
      preview.src = url; preview.alt = label;
      dialog.showModal();
    };
    button.append(image);
    item.replaceChildren(button);
  }
  // Keep the entire path to each inline image connected during a stream. Even
  // removing and reinserting the same img can drop focus and restart decoding.
  // Other branches get freshly rendered Markdown, including their handlers.
  function patchImageBranches(current: Element, next: Element) {
    let before = current.firstChild;
    for (const child of [...next.childNodes]) {
      const old = before;
      before = old?.nextSibling ?? null;
      if (old instanceof Element && child instanceof Element &&
          (child.matches('.inline-image') || child.querySelector('.inline-image')) &&
          old.cloneNode(false).isEqualNode(child.cloneNode(false))) {
        if (!child.matches('.inline-image')) patchImageBranches(old, child);
      } else if (old) old.replaceWith(child);
      else current.append(child);
    }
    while (before) {
      const extra = before;
      before = before.nextSibling;
      extra.remove();
    }
  }

  function renderMarkdown(target: HTMLElement, text: string) {
    const selection = document.getSelection();
    if (selecting || (readingSelection() && selection?.containsNode(target, true))) {
      // Keep the selected text stable; flush even when the stream stops before the next chunk.
      deferredMarkdown.set(target, text);
      return;
    }
    const previous = [...target.querySelectorAll('.foldable,.code-block')];
    deferredMarkdown.delete(target);
    const pictures = target.querySelectorAll<HTMLElement>('.inline-image');
    const body = pictures.length ? document.createElement('div') : target;
    body.innerHTML = markdown.render(text);
    for (const list of body.querySelectorAll<HTMLElement>(':scope > ul, :scope > ol, .table-wrap')) {
      const count = list.matches('.table-wrap') ? list.querySelector('tbody')?.childElementCount : list.childElementCount;
      if (!count || count < 8 || list.previousElementSibling?.classList.contains('alert') || list.querySelector('.alert')) continue;
      list.classList.add('foldable', 'folded');
      const more = node('button', `Show ${count - 5} more`, 'secondary expand-items');
      more.onclick = () => more.previousElementSibling?.classList.remove('folded');
      list.after(more);
    }
    for (const block of body.querySelectorAll('.katex-block')) {
      const source = block.querySelector('annotation')?.textContent;
      if (!source) continue;
      const wrap = node('span', undefined, 'formula');
      const copy = copyButton(source, 'TeX', 'Copy LaTeX');
      copy.title = 'Copy LaTeX';
      block.replaceWith(wrap);
      wrap.append(block, copy);
    }
    for (const pre of body.querySelectorAll('pre')) {
      const code = pre.querySelector('code');
      if (!code) continue;
      const label = [...code.classList].find(name => name.startsWith('language-'))?.slice(9) || 'Code';
      const block = node('div', undefined, 'code-block');
      const bar = node('div', undefined, 'code-bar');
      const copy = copyButton(code.textContent ?? '', 'Copy', 'Copy code');
      const wrap = node('button', 'Wrap', 'secondary');
      wrap.setAttribute('aria-pressed', 'false');
      wrap.onclick = () => wrap.setAttribute('aria-pressed', String(block.classList.toggle('wrapped')));
      bar.append(node('span', label), wrap, copy);
      pre.replaceWith(block);
      block.append(bar, pre);
    }
    body.querySelectorAll('.foldable,.code-block').forEach((item, index) => {
      const prev = previous[index];
      if (prev?.matches('.foldable:not(.folded)')) item.classList.remove('folded');
      if (prev?.matches('.wrapped')) item.querySelector('button')?.click();
    });
    for (const element of body.querySelectorAll('a[href], :not(pre) > code')) {
      const href = element.getAttribute('href');
      const reference = href ?? element.textContent ?? '';
      const file = sourceReference(reference, href !== null);
      if (!file) continue;
      const destination = file.anchor ? `${file.path}#${file.anchor}` : file.path;
      const label = element.textContent || destination;
      const button = node('button', label, 'source-link');
      if (href && !file.anchor && label !== file.path && label !== reference && file.path.includes('/')) {
        button.append(node('span', ` · ${file.path}`, 'source-path'));
      }
      button.setAttribute('type', 'button');
      button.dataset.sourceReference = reference;
      button.title = sourcePaths.get(reference) ?? destination;
      button.addEventListener('click', () => host.postMessage({ type: 'openSource', reference }));
      element.replaceWith(button);
    }
    const fresh = body.querySelectorAll<HTMLElement>('.inline-image');
    if (body !== target) {
      patchImageBranches(target, body);
      for (const item of pictures) if (!target.contains(item)) {
        visibleImages.unobserve(item);
        imageQueue.delete(item);
      }
    }
    for (const item of fresh) if (target.contains(item)) visibleImages.observe(item);
    outline.changed();
  }

  for (const [id, type] of [
    ['sessions-button', 'sessions'], ['new', 'new'], ['refresh', 'refresh'], ['reconnect', 'reconnect'],
    ['retry-stream', 'reconnect'], ['manual', 'manual'], ['stop', 'stop'], ['changes', 'changes'],
  ] as const) {
    byId(id).addEventListener('click', () => host.postMessage({ type }));
  }
  dismissStatus.addEventListener('click', () => {
    if (state?.statusKind === 'warning') host.postMessage({ type: 'dismissStatus', status: state.status });
    draft.focus({ preventScroll: true });
  });
  const preferences = setupSettings({
    folderColor,
    postMessage: message => host.postMessage(message), current: () => state,
    copy: (text, description) => copyButton(text, '', description),
    skillsChanged: () => { slashCommands = undefined; },
    showBranch: (id, branch) => { if (id === sessionId) byId('branch').textContent = branch; },
  }, root, controls.key, signal);
  byId('split-existing').onclick = () => { byId('split-menu').hidePopover(); controls.split('sessions'); };
  byId('split-new').onclick = () => { byId('split-menu').hidePopover(); controls.split('new'); };
  byId('settings').addEventListener('click', () => preferences.open());
  for (const item of root.querySelectorAll<HTMLButtonElement>('[data-for]')) {
    item.onclick = () => {
      byId('more-menu').hidePopover();
      const id = item.dataset.for!;
      if (id === 'usage') usageCard.showPopover();
      else if (id === 'new-project') projectButton.click();
      else byId(id).click();
    };
  }
  byId('manage-connections').addEventListener('click', () => {
    modelCard.hidePopover();
    preferences.open('connections');
  });
  usageCard.addEventListener('toggle', () => {
    const open = usageCard.matches(':popover-open');
    byId('usage').setAttribute('aria-expanded', String(open));
    if (open) host.postMessage({ type: 'usage' });
  });
  byId('usage-refresh').addEventListener('click', () => host.postMessage({ type: 'usage', fresh: true }));

  const contextCard = byId('context-card');
  let breakdownRequest = 0;
  function loadBreakdown() {
    const id = sessionId;
    const ticket = ++breakdownRequest;
    if (!id || !contextCard.matches(':popover-open')) return;
    const list = byId('breakdown');
    list.textContent = 'Reading context…';
    const labels = { messages: 'Messages', results: 'Tool results', calls: 'Tool calls', other: 'Other items' };
    void preferences.request<Record<keyof typeof labels, number>>({ action: 'context', id }).then(totals => {
      if (ticket !== breakdownRequest || sessionId !== id) return;
      list.replaceChildren(node('strong', 'Token breakdown · Estimated'));
      for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
        if (!totals[key]) continue;
        const row = node('div', undefined, 'usage-line');
        row.append(node('span', labels[key]), node('strong', totals[key].toLocaleString()));
        list.append(row);
      }
      list.append(node('p', list.childElementCount === 1 ? 'No context estimates yet.' :
        'Based on transcript length.', 'usage-caption'));
    }, () => { if (ticket === breakdownRequest) list.textContent = 'Token breakdown unavailable. Reopen to retry.'; });
  }
  contextCard.addEventListener('toggle', loadBreakdown);

  // Popovers live in the document top layer, not the pane's coordinate space.
  // Use the triggering button's viewport rect and flip near the bottom edge.
  let sessionAnchor: HTMLElement | undefined;
  const menus = new Map<HTMLElement, () => HTMLElement | undefined>([
    [byId('more-menu'), () => byId('overflow')],
    [byId('split-menu'), () => byId('pane-split')],
    [sessionMenu, () => sessionAnchor],
    [usageCard, () => byId('usage').offsetWidth ? byId('usage') : byId('overflow')],
    [contextCard, () => byId('context')],
  ]);
  let popup: HTMLElement | undefined;
  function placeMenu(card: HTMLElement) {
    const anchor = menus.get(card)?.();
    if (!anchor?.isConnected || !anchor.offsetWidth) { card.hidePopover(); return; }
    const rect = anchor.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const height = card.scrollHeight + 2;
    const up = card === contextCard ? above >= height || above > below : below < height && above > below;
    const right = Math.max(8, Math.min(window.innerWidth - rect.right, window.innerWidth - card.offsetWidth - 8));
    card.style.setProperty('--popup-right', `${right}px`);
    card.style.setProperty('--popup-height', `${Math.max(32, up ? above : below)}px`);
    card.style.setProperty('--popup-top', up ? 'auto' : `${rect.bottom + 4}px`);
    card.style.setProperty('--popup-bottom', up ? `${window.innerHeight - rect.top + 4}px` : 'auto');
  }
  for (const card of menus.keys()) {
    card.addEventListener('beforetoggle', event => {
      if ((event as ToggleEvent).newState === 'open') {
        popup = card;
        // The size is available after the browser has promoted the popover.
        reposition();
      } else if (popup === card) popup = undefined;
    });
  }

  function placePicker(card: HTMLElement, trigger: HTMLElement, above: boolean) {
    if (!card.matches(':popover-open')) return;
    const { left, top, bottom } = trigger.getBoundingClientRect();
    const width = card.getBoundingClientRect().width;
    const edge = Math.max(8, Math.min(window.innerHeight - 355, above ? window.innerHeight - top + 6 : bottom + 6));
    card.style.setProperty('--picker-left', `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`);
    card.style.setProperty('--picker-edge', `${edge}px`);
    card.style.setProperty('--picker-height', `${Math.max(40, Math.min(620, window.innerHeight - edge - 8))}px`);
  }

  function positionPickers() {
    placePicker(modelCard, model, true);
    placePicker(projectCard, projectAnchor, false);
  }
  let pickerFrame = 0;
  function reposition() {
    if (!pickerFrame && (popup || modelCard.matches(':popover-open') || projectCard.matches(':popover-open')))
      pickerFrame = requestAnimationFrame(() => { pickerFrame = 0; positionPickers(); if (popup) placeMenu(popup); });
  }
  window.addEventListener('resize', reposition, { signal });
  const composerObserver = new ResizeObserver(reposition);
  composerObserver.observe(byId('composer'));
  composerObserver.observe(shell);
  document.getElementById('workspace')!.addEventListener('scroll', reposition, { signal, passive: true });
  main.addEventListener('scroll', () => { if (popup === sessionMenu) reposition(); }, { passive: true });

  function effortLabel(effort: string) {
    return effort === 'xhigh' ? 'Extra high' : effort.charAt(0).toUpperCase() + effort.slice(1);
  }

  function modelLabel(id: string) {
    return id.split('-').map((part, index) => !index && part === 'gpt' ? 'GPT' :
      part.charAt(0).toUpperCase() + part.slice(1)).join(id.startsWith('gpt-') ? ' ' : '-').replace(/^GPT /, 'GPT-');
  }

  function loadModels() {
    if (paused || signal.aborted || !sessionId || !state?.connected) return;
    if (!modelLoading && Date.now() - modelsAt > 60000) {
      modelLoading = true;
      host.postMessage({ type: 'models' });
    }
    if (Date.now() - profileTime < 60000) return;
    profileTime = Date.now();
    const request = ++profileRequest;
    void preferences.request<ModelProfile[]>({ action: 'connections' }).then(items => {
      if (request !== profileRequest) return;
      profiles = items;
      profileError = '';
    }, () => {
      if (request !== profileRequest) return;
      profileTime = 0;
      profileError = 'Could not refresh saved connections.';
    }).finally(() => { if (modelCard.matches(':popover-open')) renderModels(); });
  }
  modelCard.addEventListener('toggle', () => {
    const open = modelCard.matches(':popover-open');
    model.setAttribute('aria-expanded', String(open));
    if (!open) return;
    modelFilter.value = '';
    loadModels();
    renderModels();
    positionPickers();
    modelFilter.focus();
  });
  modelFilter.addEventListener('input', renderModels);
  modelFilter.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && modelFilter.value.trim()) {
      byId('model-list').querySelector<HTMLButtonElement>('button')?.click();
    }
  });
  function renderModels() {
    const list = byId('model-list');
    list.replaceChildren();
    const query = modelFilter.value.trim().toLowerCase();
    const session = state?.conversation?.state;
    if (!session) return;
    byId('model-scope').textContent = `Current: ${session.model}. Model and effort may also set defaults for this connection.`;
    const choices = modelOptions(session, modelResults?.models ?? [], profiles);
    for (const option of choices) {
      if (!option.other && favorites.delete(option.id)) { favorites.add(option.key); persistDrafts(); }
    }
    const matches = choices.filter(item => `${item.id} ${modelLabel(item.id)} ${item.label}`.toLowerCase().includes(query));
    for (const starred of [true, false]) {
      const group = matches.filter(item => favorites.has(item.key) === starred);
      if (!group.length) continue;
      list.append(node('p', starred ? 'Favorites' : 'Other models', 'picker-label'));
      for (const { id, key, label, connection, other, context, local } of group) {
        const row = node('div', undefined, 'picker-row');
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.className = 'choice picker-item';
        choice.append(templateIcon(local ? 'terminal-icon' : 'model-icon'), node('span', modelLabel(id)));
        if (other) {
          choice.append(node('small', '↗ New chat', 'new-chat-tag'));
          choice.setAttribute('aria-label', `${modelLabel(id)} · ${label} · New chat`);
        }
        choice.title = [id, label, context && `${context.toLocaleString()} tokens`, other && 'Changes default · starts a blank chat'].filter(Boolean).join(' · ');
        const current = !other && session.model === id;
        choice.disabled = Boolean(state?.working || session.busy || session.elsewhere || (!other && !current && !modelResults?.models.includes(id)));
        if (current) {
          choice.setAttribute('aria-current', 'true');
          choice.append(node('span', '✓', 'check'));
        }
        choice.addEventListener('click', () => {
          modelCard.hidePopover();
          if (other) host.postMessage({ type: 'newModel', session: session.id, connection, model: id });
          else if (!current) host.postMessage({ type: 'configure', session: session.id, key: 'model', value: id });
        });
        const star = document.createElement('button');
        star.type = 'button';
        star.className = 'icon-button';
        star.textContent = starred ? '★' : '☆';
        star.setAttribute('aria-label', `Favorite ${modelLabel(id)} · ${label}`);
        star.setAttribute('aria-pressed', String(starred));
        star.addEventListener('click', () => {
          if (starred) favorites.delete(key);
          else favorites.add(key);
          persistDrafts();
          renderModels();
          modelFilter.focus();
        });
        row.append(choice, star);
        list.append(row);
      }
    }
    if (modelLoading || modelError || profileError) list.append(node('p', [modelLoading ? 'Refreshing models…' : modelError, profileError].filter(Boolean).join(' '), 'usage-caption'));
    if (!list.childElementCount) list.append(node('p', 'No matching models.', 'usage-caption'));
    renderEffort();
  }

  function renderEffort() {
    const session = state?.conversation?.state;
    const labels = session?.efforts ?? [];
    byId('effort-box').hidden = !labels.length;
    const list = byId('effort');
    list.replaceChildren();
    for (const value of labels) {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'choice';
      choice.textContent = effortLabel(value);
      choice.disabled = Boolean(state?.working || session?.busy || session?.elsewhere);
      choice.setAttribute('aria-pressed', String(value === session?.reasoning_effort));
      choice.addEventListener('click', () => host.postMessage({ type: 'configure', session: session!.id, key: 'reasoning_effort', value }));
      list.append(choice);
    }
  }

  function updateFolders() {
    persistDrafts();
    projectChanges.dispatchEvent(new Event('change'));
  }
  projectChanges.addEventListener('change', () => {
    if (!state?.conversation) renderSessions(state?.overview);
    const project = byId('session-project');
    if (project.title) project.className = folderColor(project.title);
    if (projectCard.matches(':popover-open')) renderProjects();
  }, { signal });

  function projectOptionsButton(name: string, path: string) {
    const more = node('button', '', 'icon-button project-options');
    more.append(templateIcon('settings-icon'));
    more.title = `Project options: ${name}`;
    more.setAttribute('aria-label', more.title);
    const key = scopeKey(path);
    more.onclick = () => {
      const heading = byId('session-menu-title');
      heading.textContent = name;
      heading.title = path;
      const actions = byId('session-actions');
      const swatches = node('div', '', 'project-colors');
      const selected = colors.get(key);
      for (const [index, color] of palette.entries()) {
        const swatch = node('button', '', `folder-${index}`);
        swatch.title = color;
        swatch.setAttribute('aria-label', color);
        swatch.setAttribute('aria-pressed', String(index === selected));
        swatch.onclick = () => { colors.set(key, index); save(); };
        swatches.append(swatch);
      }
      const auto = node('button', 'Auto', 'secondary');
      auto.setAttribute('aria-pressed', String(selected === undefined));
      auto.onclick = () => { colors.delete(key); save(); };
      swatches.append(auto);
      const hide = node('button', 'Hide from projects', 'choice');
      hide.onclick = () => { hiddenProjects.add(key); save(); };
      actions.replaceChildren(node('small', 'Folder color', 'project-caption'), swatches, hide,
        node('small', 'Keeps files and chats. Restore under Hidden projects.', 'project-caption'));
      function save() {
        sessionMenu.hidePopover();
        updateFolders();
      }
      sessionAnchor = more;
      sessionMenu.showPopover();
      swatches.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus();
    };
    return more;
  }

  function pinButton(path: string) {
    const key = scopeKey(path);
    const pin = node('button', '', 'icon-button pin');
    pin.title = pins.has(key) ? 'Unpin project' : 'Pin project in Work in';
    pin.setAttribute('aria-label', pin.title);
    pin.setAttribute('aria-pressed', String(pins.has(key)));
    pin.append(templateIcon('pin-icon'));
    pin.onclick = () => {
      if (!pins.delete(key)) pins.add(key);
      updateFolders();
    };
    return pin;
  }
  function renderProjects() {
    const list = byId('project-list');
    list.replaceChildren();
    if (!projectOptions) { list.append(node('p', projectError || 'Loading projects…', 'usage-caption')); return; }
    const query = projectFilter.value.trim().toLowerCase();
    const projects = projectOptions.filter(p => (query || !p.path || !hiddenProjects.has(scopeKey(p.path))) && `${p.label} ${p.detail}`.toLowerCase().includes(query));
    const section = (p: FreehandProjectChoice) => !p.path ? 0 : pins.has(scopeKey(p.path)) ? 1 : 2;
    let last = 0;
    for (const project of projects.sort((a, b) => section(a) - section(b))) {
      if (last !== section(project)) {
        last = section(project);
        list.append(node('p', last === 1 ? 'Pinned' : 'Recent projects', 'picker-label'));
      }
      const row = node('div', '', 'picker-row');
      const choice = document.createElement('button');
      choice.className = 'choice picker-item';
      const label = node('span', project.label);
      const detail = project.path ? project.detail.replace(/[\\/][^\\/]+$/, '') : 'Start in its own folder';
      label.append(node('small', detail.length > 36 ? detail.slice(0, 9) + '…' + detail.slice(-26) : detail));
      choice.title = project.detail;
      choice.setAttribute('aria-label', `${project.label} ${project.detail}`);
      const icon = node('i', '', folderColor(project.path ?? ''));
      icon.append(templateIcon(project.path ? 'folder-icon' : 'chat-icon'));
      choice.append(icon, label);
      if (project.current) choice.setAttribute('aria-current', 'true');
      if (project.path && state?.environment) choice.append(node('small', state.environment, 'env'));
      choice.onclick = () => { projectCard.hidePopover(); host.postMessage({ type: 'new', project: project.id }); };
      row.append(choice);
      if (project.path) row.append(pinButton(project.path));
      list.append(row);
    }
    if (!projects.length) list.append(node('p', 'No matching projects.'));
  }
  projectFilter.oninput = renderProjects;
  projectCard.addEventListener('toggle', () => {
    if (projectCard.matches(':popover-open')) { projectFilter.value = ''; renderProjects(); projectFilter.focus(); }
  });
  byId('choose-folder').onclick = () => { projectCard.hidePopover(); host.postMessage({ type: 'new', project: 'browse' }); };
  for (const menu of [projectCard, modelCard]) menu.addEventListener('keydown', event => {
    if (event.isComposing || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const rows = [...menu.querySelectorAll<HTMLButtonElement>('.picker-item:not(:disabled)')];
    if (!rows.length) return;
    let index = rows.indexOf(root.activeElement as HTMLButtonElement);
    if (index < 0 && event.key === 'ArrowUp') index = 0;
    event.preventDefault();
    rows[(index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
  });
  projectFilter.onkeydown = event => {
    if (!event.isComposing && event.key === 'Enter') projectCard.querySelector<HTMLButtonElement>('.picker-item')?.click();
  };

  projectButton.addEventListener('click', event => {
    event.preventDefault();
    if (projectCard.matches(':popover-open')) { projectCard.hidePopover(); return; }
    projectAnchor = projectButton.offsetWidth ? projectButton : byId('overflow');
    projectOptions = undefined;
    projectError = '';
    renderProjects();
    projectCard.showPopover();
    positionPickers();
    host.postMessage({ type: 'projects' });
  });

  function querySessions() {
    clearTimeout(searchTimer);
    searchResult = undefined;
    const query = filter.value.trim();
    if (!searching) indexPosition = main.scrollTop;
    searching = Boolean(archiveMode || query);
    if (archiveMode || query) searchTimer = setTimeout(() => host.postMessage({ type: 'search', query }), 180);
    renderSessions(state?.overview);
    main.scrollTop = searching ? 0 : indexPosition;
  }
  filter.addEventListener('input', querySessions);
  byId('archive').addEventListener('click', () => {
    archiveMode = !archiveMode;
    byId('archive').setAttribute('aria-pressed', String(archiveMode));
    filter.placeholder = archiveMode ? 'Search archive' : 'Search sessions or projects';
    querySessions();
  });
  filter.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && filter.value.trim()) {
      sessions.querySelector<HTMLButtonElement>('.session')?.click();
    }
  });

  function sessionItem(row: FreehandSession, search: boolean) {
    const title = row.title || row.id;
    const item = node('li');
    const button = node('button', undefined, 'session');
    button.setAttribute('type', 'button');
    button.setAttribute('aria-label', title + (row.busy ? ' (running)' : ''));
    if (row.id === lastSessionId) button.setAttribute('aria-current', 'true');
    button.title = title;
    const details = node('span', undefined, 'session-result');
    details.append(node('span', title, 'session-name'));
    if (search) {
      const info = [row.project, row.archived ? 'Archived' : '', row.line].filter(Boolean).join(' · ');
      if (info) details.append(node('small', info));
    }
    button.append(templateIcon('chat-icon'), details);
    if (row.busy) {
      const indicator = node('span', undefined, 'running');
      indicator.title = 'Running';
      button.append(indicator);
    } else if (row.updated && row.updated > 0) {
      const date = new Date(row.updated * 1000);
      if (Number.isFinite(date.getTime())) {
        const time = document.createElement('time');
        time.textContent = date.toDateString() === new Date().toDateString() ? messageTime.format(date) : shortDate.format(date);
        time.dateTime = date.toISOString();
        time.className = 'session-time';
        button.append(time);
      }
    }
    button.addEventListener('click', () => openListed(row.id, button));
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'icon-button session-more';
    more.textContent = '···';
    more.setAttribute('aria-label', `Actions for ${title}`);
    more.addEventListener('click', () => {
      const heading = byId('session-menu-title');
      heading.textContent = title;
      heading.title = title;
      const actions = byId('session-actions');
      actions.replaceChildren();
      if (canSplit) {
        const below = node('button', 'Open below', 'choice');
        below.onclick = () => { sessionMenu.hidePopover(); controls.split('open', row.id); };
        actions.append(below);
      }
      const options: [string, FreehandRequest][] = [
        ['Export Markdown', { type: 'export', id: row.id, format: 'md' }],
        ['Export HTML', { type: 'export', id: row.id, format: 'html' }],
        ['Move to trash', { type: 'trash', id: row.id }],
        ['Rename', { type: 'rename', id: row.id }],
        [row.pinned ? 'Unpin' : 'Pin', { type: 'pin', id: row.id, pinned: !row.pinned }],
        [row.archived ? 'Restore from archive' : 'Archive', { type: 'archive', id: row.id, archived: !row.archived }],
      ];
      for (const [label, request] of options) {
        const action = node('button', label, 'choice');
        action.addEventListener('click', () => { sessionMenu.hidePopover(); host.postMessage(request); });
        actions.append(action);
      }
      sessionAnchor = more;
      sessionMenu.showPopover();
      actions.querySelector('button')?.focus();
    });
    item.append(button, more);
    return item;
  }

  // Populate the first screen immediately. A single observer per pane fills
  // further pages only as their edge approaches the visible sessions list.
  const nextRows = new WeakMap<Element, () => void>();
  const pageObserver = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) nextRows.get(entry.target)?.();
  }, { root: main, rootMargin: '360px 0px' });
  function appendRows(list: HTMLElement, rows: FreehandSession[], search: boolean) {
    let cursor = 0;
    const sentinel = node('li');
    sentinel.setAttribute('aria-hidden', 'true');
    function more() {
      pageObserver.unobserve(sentinel);
      sentinel.remove();
      const page = document.createDocumentFragment();
      const end = Math.min(rows.length, cursor + 36);
      while (cursor < end) page.append(sessionItem(rows[cursor++], search));
      list.append(page);
      if (cursor < rows.length) {
        list.append(sentinel);
        pageObserver.observe(sentinel);
      }
    }
    nextRows.set(sentinel, more);
    more();
  }
  function renderSessions(overview?: FreehandOverview) {
    pageObserver.disconnect();
    sessions.replaceChildren();
    if (!overview) return;
    const search = filter.value.trim();
    if (archiveMode || search) {
      const found = searchResult?.query === search ? searchResult : undefined;
      const key = search.toLowerCase();
      const local = archiveMode ? [] : overview.groups.flatMap(group => group.sessions.filter(row =>
        `${group.name} ${group.path ?? ''} ${row.title}`.toLowerCase().includes(key)).map(row => ({ ...row, project: group.path || group.name })));
      const rows = [...local, ...found?.results?.filter(row => archiveMode ? row.archived : !local.some(hit => hit.id === row.id)) ?? []];
      if (!found && !rows.length) { sessions.append(node('p', 'Searching Freehand…', 'empty-filter')); return; }
      if (!rows?.length) {
        sessions.append(node('p', found?.error || (archiveMode ? 'No archived sessions found.' : 'No matching sessions.'), 'empty-filter'));
        return;
      }
      const list = node('ul', undefined, 'sessions');
      appendRows(list, rows, true);
      sessions.append(node('h2', archiveMode ? 'Archived sessions' : 'Search results', 'group-title'), list);
      return;
    }
    if (!overview.groups.length && !overview.projects?.length) {
      const empty = node('div', undefined, 'empty');
      const mark = node('div', undefined, 'empty-icon');
      mark.append(templateIcon('chat-icon'));
      const newChat = document.createElement('button');
      newChat.type = 'button';
      newChat.className = 'secondary';
      newChat.textContent = 'Start a chat';
      newChat.addEventListener('click', () => host.postMessage({ type: 'new' }));
      empty.append(mark, node('h2', 'No recent sessions'), newChat);
      sessions.append(empty);
      return;
    }
    const hidden = (group: FreehandOverview['groups'][number]) => Boolean(group.path && hiddenProjects.has(scopeKey(group.path)));
    const recent = overview.groups.filter(group => !group.missing && !hidden(group)).flatMap(group => group.sessions.map(row => ({ row, group })))
      .reduce<{ row: FreehandSession; group: FreehandOverview['groups'][number] } | undefined>((latestRow, entry) =>
        !latestRow || (entry.row.activityAt ?? entry.row.updated ?? 0) > (latestRow.row.activityAt ?? latestRow.row.updated ?? 0)
          ? entry : latestRow, undefined);
    if (recent) {
      const { row, group } = recent;
      const resume = node('button', '', 'resume');
      resume.title = [row.title, group.path].filter(Boolean).join(' · ');
      const name = node('span', group.name, folderColor(group.path || group.name));
      name.prepend(templateIcon('folder-icon'));
      const at = row.activityAt ?? row.updated;
      resume.append(templateIcon('wave'), name, node('strong', row.title || row.id),
        node('small', at ? resetDate.format(new Date(at * 1000)) : ''), node('b', 'Resume →'));
      resume.onclick = () => openListed(row.id, resume);
      sessions.append(node('h2', 'Pick up where you left off', 'section-title'), resume);
    }
    const all = [...overview.groups];
    for (const project of overview.projects ?? []) {
      if (!all.some(group => group.path === project.path)) all.push({ ...project, sessions: [] });
    }
    const groups = all.filter(group => !hidden(group));
    const nameCounts = new Map<string, number>();
    const latest = new Map(groups.map(group => {
      nameCounts.set(group.name, (nameCounts.get(group.name) ?? 0) + 1);
      return [group, group.sessions.reduce((at, row) => Math.max(at, row.activityAt ?? row.updated ?? 0), 0)];
    }));
    const when = (group: typeof groups[number]) => latest.get(group)!;
    groups.sort((a, b) => sortByName ? a.name.localeCompare(b.name) : when(b) - when(a));
    const title = node('h2', 'Projects', 'section-title');
    const sort = document.createElement('select');
    sort.setAttribute('aria-label', 'Sort projects');
    sort.add(new Option('Recent activity', 'recent')); sort.add(new Option('Name', 'name'));
    sort.value = sortByName ? 'name' : 'recent';
    sort.onchange = () => { sortByName = sort.value === 'name'; persistDrafts(); renderSessions(overview); };
    title.append(node('small', String(groups.length)), sort);
    sessions.append(title);
    for (const group of groups) {
      const list = node('ul', undefined, 'sessions');
      const key = scopeKey(group.path ?? group.name);
      function populate() {
        if (list.childElementCount) return;
        appendRows(list, group.sessions, false);
        if (!group.sessions.length) list.append(node('li', 'No recent chats'));
      }
      const section = document.createElement('details');
      section.className = 'session-group';
      section.open = expandedGroups.has(key);
      const heading = node('summary', undefined, 'group-title');
      heading.title = group.path ?? group.name;
      const disclosure = node('span', undefined, 'disclosure');
      disclosure.append(templateIcon('chevron-icon'));
      const folder = node('i', '', folderColor(group.path || group.name));
      folder.append(templateIcon('folder-icon'));
      const duplicate = nameCounts.get(group.name)! > 1;
      heading.append(disclosure, folder, node('span', duplicate && group.path ? group.path : group.name),
        node('small', String(group.sessions.length)), node('time', when(group) ? shortDate.format(new Date(when(group) * 1000)) : ''));
      if (section.open) populate();
      section.append(heading, list);
      section.addEventListener('toggle', () => {
        if (!section.isConnected) return;
        if (section.open) { populate(); expandedGroups.add(key); }
        else expandedGroups.delete(key);
        persistDrafts();
      });
      const wrapper = node('div', '', 'project-row');
      wrapper.append(section);
      if (group.path) wrapper.append(pinButton(group.path), projectOptionsButton(group.name, group.path));
      sessions.append(wrapper);
    }
    const removed = all.filter(hidden);
    if (removed.length) {
      const section = node('details', '', 'hidden-projects');
      section.append(node('summary', `Hidden projects · ${removed.length}`));
      for (const group of removed) {
        const path = group.path!;
        const row = node('div');
        const label = node('span');
        label.append(node('bdi', path));
        label.title = path;
        const restore = node('button', 'Restore', 'secondary');
        restore.setAttribute('aria-label', `Restore ${path}`);
        restore.onclick = () => { hiddenProjects.delete(scopeKey(path)); updateFolders(); };
        row.append(label, restore);
        section.append(row);
      }
      sessions.append(section);
    }
  }

  function renderUsage(current: FreehandViewState) {
    const box = byId('usage-data');
    byId<HTMLButtonElement>('usage-refresh').disabled = Boolean(current.usageLoading);
    box.replaceChildren();
    if (current.usage) {
      const raw = current.usage.plan?.trim() ?? '';
      const plan = raw.replace(/^pro[_-]?(lite|max)$/i, 'pro $1').replace(/[_-]+/g, ' ')
        .replace(/\b[a-z]/g, initial => initial.toUpperCase());
      const caption = node('p', [plan, 'Codex CLI'].filter(Boolean).join(' · '), 'usage-caption');
      caption.title = 'Limits for the account signed in to Codex CLI in WSL, independent of the selected chat model.';
      box.append(caption);
      for (const window of current.usage.windows) {
        if (!Number.isFinite(window.used_percent)) continue;
        const name = window.minutes === 10080 ? 'Weekly limit' : window.minutes && window.minutes % 1440 === 0
          ? `${window.minutes / 1440}-day limit` : window.minutes && window.minutes % 60 === 0
            ? `${window.minutes / 60}-hour limit` : window.minutes ? `${window.minutes}-minute limit` : 'Subscription limit';
        const remaining = Math.max(0, Math.min(100, Math.round(100 - window.used_percent)));
        const row = node('div', undefined, 'usage-window');
        const line = node('div', undefined, 'usage-line');
        line.append(node('span', name), node('strong', `${remaining}% left`));
        const meter = document.createElement('progress');
        meter.className = remaining <= 10 ? 'usage-meter low' : 'usage-meter';
        meter.max = 100;
        meter.value = remaining;
        meter.setAttribute('aria-label', `${name}, remaining`);
        row.append(line, meter);
        if (window.resets_at && Number.isFinite(window.resets_at)) {
          const date = new Date(window.resets_at * 1000);
          if (Number.isFinite(date.getTime())) row.append(node('p', `Resets ${resetDate.format(date)}`, 'usage-resets'));
        }
        box.append(row);
      }
    }
    box.setAttribute('aria-busy', String(Boolean(current.usageLoading)));
    if (current.usageLoading) return;
    if (current.usageError) box.append(node('p', current.usageError));
    else if (current.usageChecked && !current.usage) box.append(node('p', 'No subscription limits reported by Freehand.'));
  }

  // The host sends the transcript before the event stream's hello. A transient
  // Reconnect bar between these two events would shift every visible message.
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  function updateConnectionFeedback(next: FreehandViewState) {
    const pending = next.connected && next.conversation && !next.streaming && !next.working;
    const feedback = byId('feedback');
    const retry = byId('retry-stream');
    if (pending && !next.status) {
      if (retryTimer !== undefined && next.conversation?.state.id === sessionId) return;
      clearTimeout(retryTimer);
      feedback.hidden = retry.hidden = true;
      retryTimer = setTimeout(() => {
        statusLine.textContent = 'Connecting to session…';
        statusLine.hidden = retry.hidden = feedback.hidden = false;
      }, 1000);
      return;
    }
    clearTimeout(retryTimer);
    retryTimer = undefined;
    statusLine.textContent = next.status;
    statusLine.hidden = !next.status;
    retry.hidden = !pending;
    feedback.hidden = !next.connected || !next.status;
  }

  function renderState(next: FreehandViewState) {
    const previous = state;
    if (sessionId && next.conversation?.state.id !== sessionId) {
      if (following) chatPositions.delete(sessionId);
      else chatPositions.set(sessionId, beforePause ?? readingPosition(main, log));
    } else if (!showingSnapshot && previous?.connected && !sessionId && next.conversation && !searching) indexPosition = main.scrollTop;
    if (!next.connected || previous?.scope !== next.scope) {
      rendered = undefined;
      imageSession = undefined;
    }
    if (showingSnapshot && (next.conversation || !next.working || !next.connected)) {
      showingSnapshot = false;
      log.inert = false;
    }
    state = next;
    const session = next.conversation?.state;
    if (!openingChat.hidden) {
      const reset = !next.connected || previous?.scope !== next.scope || !!session || next.statusKind === 'warning';
      if (reset || (previous?.working && !next.working && !queuedOpen)) {
        openingChat.hidden = true;
        queuedOpen = undefined;
        main.removeAttribute('aria-busy');
        sessions.querySelector('[aria-busy]')?.removeAttribute('aria-busy');
      } else if (queuedOpen && !next.working) {
        const id = queuedOpen;
        queuedOpen = undefined;
        requestChat(id);
      }
    }
    if (session?.id !== sessionId) unread = false;
    if (paused && previous?.conversation?.state.busy && session && !session.busy) unread = true;
    updateBadge();
    byId<HTMLButtonElement>('pane-close').disabled = next.working || sending;
    byId<HTMLButtonElement>('pane-split').disabled = !next.connected || next.working;
    root.querySelector<HTMLElement>('.topbar')!.hidden = !next.connected;
    byId('connection').classList.remove('opening-pane');
    byId('connection').hidden = next.connected;
    byId('connection-status').textContent = next.status || 'Connecting to Freehand…';
    const warning = next.statusKind === 'warning';
    byId('feedback').classList.toggle('feedback-warning', warning);
    dismissStatus.hidden = !warning;
    for (const id of ['new', 'new-project', 'refresh', 'sessions-button']) {
      byId<HTMLButtonElement>(id).disabled = next.working;
    }
    byId('sessions-button').hidden = !session;
    byId('changes').hidden = !session;
    byId<HTMLButtonElement>('changes').disabled = next.working;
    byId('reconnect').hidden = next.working;
    byId('manual').hidden = next.working;
    byId('session-index').hidden = showingSnapshot || Boolean(session) || !next.connected;
    const chatOpen = next.connected && Boolean(session);
    byId('chat').hidden = !chatOpen && !showingSnapshot;
    byId('composer').hidden = !chatOpen;
    if (!chatOpen) latest.hidden = true;
    if (!next.connected && usageCard.matches(':popover-open')) usageCard.hidePopover();
    updateConnectionFeedback(next);
    if (!session && (previous?.overview !== next.overview || previous?.conversation)) renderSessions(next.overview);
    if (previous?.usage !== next.usage || previous?.usageChecked !== next.usageChecked
      || previous?.usageLoading !== next.usageLoading || previous?.usageError !== next.usageError) renderUsage(next);

    const switched = session?.id !== sessionId;
    if (switched || previous?.connected !== next.connected) {
      if (contextCard.matches(':popover-open')) contextCard.hidePopover();
      preferences.reset();
      outline.close();
      profileRequest++;
      profiles = []; profileTime = 0; profileError = '';
      modelResults = undefined; modelsAt = 0; modelError = ''; modelLoading = false;
      byId('branch').textContent = '';
      if (session && next.connected && !paused) requestAnimationFrame(loadModels);
    }
    byId('outline').hidden = !session;
    byId('brand').hidden = Boolean(session);
    shell.classList.toggle('in-chat', !!session);
    if (switched) {
      imageSession = undefined;
      selecting = heldSelection = false;
      pendingHistory = false;
      pendingEvents = [];
      clearQuestions();
      byId<HTMLDialogElement>('image-preview').close();
      find.close(false);
      if (sessionId) {
        drafts.set(sessionId, draft.value);
        draftImages.set(sessionId, images);
        draftFiles.set(sessionId, files);
      }
      sessionId = session?.id;
      if (paused) { beforePause = sessionId ? chatPositions.get(sessionId) : undefined; following = !beforePause; }
      draft.value = sessionId ? drafts.get(sessionId) ?? '' : '';
      images = sessionId ? draftImages.get(sessionId) ?? [] : [];
      files = sessionId ? draftFiles.get(sessionId) ?? [] : [];
      pendingImages = [];
      pendingFiles = [];
      if (session && session.id !== rendered?.state.id) collapsedActivity.clear();
      slashCommands = undefined;
      sourcePaths.clear();
      slashLoading = false;
      slashDismissed = false;
      renderAttachments();
      byId('file-results').hidden = true;
      setComposerNotice('');
      if (modelCard.matches(':popover-open')) modelCard.hidePopover();
      sending = false;
      if (session && !paused && controls.active()) draft.focus({ preventScroll: true });
      else if (!session) {
        main.scrollTop = indexPosition;
        if (controls.active()) sessions.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus({ preventScroll: true });
      }
    }
    const title = byId('session-title');
    title.textContent = session ? session.title || 'New chat' : showingSnapshot ? 'Updating · ' + rendered?.state.title : 'Sessions';
    title.title = title.textContent;
    const project = byId('session-project');
    const folder = session?.project ?? (session?.project === null ? '' : session?.cwd);
    project.hidden = !folder;
    byId('project-name').textContent = folder?.split('/').filter(Boolean).at(-1) ?? '';
    project.title = folder ?? '';
    project.className = folderColor(folder ?? '');
    byId('environment').textContent = next.environment || '';
    if (!session) return;
    if (switched) {
      pageObserver.disconnect();
      sessions.replaceChildren();
    }
    lastSessionId = session.id;
    const parts: string[] = [];
    if (session.busy) parts.push(session.stopping ? 'Stopping…' : 'Working…');
    else if (session.elsewhere) parts.push('Working in another Freehand window');
    if (session.undo_off && !session.busy && !next.conversation?.history.at(-1)?.snapshot_warning) parts.push('File undo unavailable');
    byId('session-meta').title = session.undo_off ?? '';
    byId('session-meta').textContent = parts.join(' · ');
    byId('session-meta').classList.toggle('working', Boolean(session.busy && !session.stopping));
    const used = session.context_tokens;
    const size = session.context_window;
    if (previous?.conversation?.state.context_tokens !== used && contextCard.matches(':popover-open')) loadBreakdown();
    const context = contextUsage(used, size);
    const percent = context ? `${context.percent}%` : '—';
    byId('context-value').textContent = percent;
    byId('context-percent').textContent = context ? percent + ' used' : 'Usage unknown';
    byId('context-model').textContent = [session.model, session.reasoning_effort].filter(Boolean).join(' · ');
    byId('context-label').textContent = `${used ? used.toLocaleString() : '—'} / ${size ? size.toLocaleString() : '—'} tokens`;
    byId('context-label').title = 'Last reported usage / configured window. Freehand may compact the conversation.';
    byId('context').style.setProperty('--share', `${Math.min(100, context?.percent ?? 0)}%`);
    const meter = byId<HTMLProgressElement>('context-meter');
    meter.hidden = !context;
    meter.max = 100;
    meter.value = Math.min(100, context?.percent ?? 0);
    byId('active-model').textContent = session.model ? modelLabel(session.model) : 'Model';
    byId('active-effort').textContent = session.reasoning_effort ? effortLabel(session.reasoning_effort) : '';
    const name = [session.model, session.reasoning_effort].filter(Boolean).join(' · ');
    model.title = name ? `Choose model and reasoning effort · ${name}` : 'Choose model and reasoning effort';
    model.setAttribute('aria-label', model.title);
    byId('context').title = `Context · ${percent}`;
    model.disabled = !next.connected;
    if (modelCard.matches(':popover-open') && (previous?.working !== next.working || previous?.conversation?.state.model !== session.model
      || previous?.conversation?.state.reasoning_effort !== session.reasoning_effort || previous?.conversation?.state.busy !== session.busy)) renderModels();
    stop.hidden = !session.busy;
    queueSend.hidden = !session.busy;
    send.setAttribute('aria-label', session.busy ? 'Steer' : 'Send');
    send.title = session.busy ? 'Steer (Enter) · Queue (Ctrl+Enter)' : 'Send (Enter)';
    stop.disabled = next.working || Boolean(session.stopping);
    updateSend();
    renderQueue(session);

    if (paused || (!switched && revision !== next.revision && readingSelection())) {
      if (revision !== next.revision) pendingHistory = true;
      return;
    }
    if (revision !== next.revision) {
      const restore = switched ? chatPositions.get(session.id) : beforePause ?? (following ? undefined : readingPosition(main, log));
      const follow = switched ? restore === undefined : following;
      const conversation = next.conversation!;
      const history = conversation.history;
      const old = rendered?.state.id === session.id ? rendered.history : undefined;
      const reuse = old && !conversation.older && !rendered?.older && !session.busy && !session.elsewhere && old.length === history.length &&
        old.every((event, i) => JSON.stringify(event) === JSON.stringify(history[i]));
      revision = next.revision;
      rendered = !session.busy && !session.elsewhere ? conversation : undefined;
      if (!reuse) {
        // The idle snapshot rebuilds the transcript. Carry over matching slots
        // only within this pane, session and working directory, including reads
        // that are still in flight. Failed reads get another chance on refresh.
        const owner = JSON.stringify([session.id, session.cwd]);
        const pictures = imageSession === owner ? log.querySelectorAll<HTMLElement>('.inline-image') : [];
        imageSession = owner;
        visibleImages.disconnect(); imageQueue.clear();
        clearStreamPaint();
        const expanded = new Set<number>();
        if (!switched) {
          log.querySelectorAll('details').forEach((item, index) => { if (item.open) expanded.add(index); });
        }
        deferredMarkdown.clear();
        log.replaceChildren();
        if (conversation.older) log.append(earlierButton());
        turns.clear();
        reply = undefined;
        live = undefined;
        tool = undefined;
        latestUndo = undefined;
        activityEntries = undefined;
        activityKey = 'start';
        userMessages = 0;
        // A restored reasoning entry can span many events. Finish each one
        // once before the first layout: replacing raw paragraphs as the user
        // scrolls changes the height of the very block they are reading.
        const reasoning = new Set<LiveBlock>();
        for (const event of history) renderEvent(event, false, reasoning);
        if (session.busy && conversation.said) renderEvent({ type: 'text', text: conversation.said }, false);
        for (const block of reasoning) renderMarkdown(block.node, block.text);
        if (pictures.length) {
          const loading = new Set(imageJobs.values());
          log.querySelectorAll<HTMLElement>('.inline-image').forEach((item, index) => {
            const old = pictures[index];
            if (!old || old.dataset.file !== item.dataset.file || old.dataset.label !== item.dataset.label) return;
            if (!loading.has(old) && !old.querySelector('img')) return;
            visibleImages.unobserve(item);
            item.replaceWith(old);
          });
        }
        for (const [seq, item] of imageJobs) if (!log.contains(item)) imageJobs.delete(seq);
        log.querySelectorAll('details').forEach((item, index) => { item.open = expanded.has(index); });
        if (!log.childElementCount && !session.busy) {
          const empty = node('div', undefined, 'empty');
          const mark = node('div', undefined, 'empty-icon');
          mark.append(templateIcon('chat-icon'));
          empty.append(mark, node('h2', 'Start a conversation'));
          log.append(empty);
        }
      }
      following = follow;
      main.classList.toggle('following', follow);
      if (follow) scrollToEnd();
      else restoreReading(main, log, restore);
      updateLatest();
      outline.changed();
    }
    showElapsed();
    updateUndo();
  }

  function earlierButton() {
    const button = document.createElement('button');
    button.className = 'secondary earlier-history';
    button.textContent = 'Load earlier messages';
    button.onclick = () => {
      button.disabled = true;
      button.textContent = 'Loading earlier messages…';
      host.postMessage({ type: 'earlier', revision });
    };
    return button;
  }

  // Render only the preceding complete turns. Never replace the current DOM,
  // streaming target, selection or Undo button while the agent is working.
  function prependHistory(page: HistoryPage, button: HTMLButtonElement) {
    const batch = document.createDocumentFragment();
    const saved = { turns, live, reply, latestUndo, activityEntries, activityKey, userMessages, tool };
    try {
      renderTarget = batch;
      turns = new Set();
      live = reply = latestUndo = activityEntries = tool = undefined;
      activityKey = 'earlier';
      userMessages = 0;
      const reasoning = new Set<LiveBlock>();
      for (const event of page.history) renderEvent(event, false, reasoning);
      for (const block of reasoning) renderMarkdown(block.node, block.text);
      batch.querySelectorAll<HTMLButtonElement>('.diff-undo').forEach(item => { item.hidden = true; });
    } finally {
      renderTarget = log;
      ({ turns, live, reply, latestUndo, activityEntries, activityKey, userMessages, tool } = saved);
    }
    const anchor = button.nextElementSibling;
    const y = anchor?.getBoundingClientRect().top;
    const count = batch.childElementCount;
    button.after(batch);
    if (!page.older) button.remove();
    if (paused && beforePause) beforePause.index += count - (page.older ? 0 : 1);
    else if (anchor && y !== undefined && !following) main.scrollTop += anchor.getBoundingClientRect().top - y;
    outline.changed();
    scheduleLayout();
  }

  function appendActivity(entry: HTMLElement) {
    if (!activityEntries) {
      const key = activityKey;
      const entries: HTMLElement[] = [];
      const toggle = node('button', undefined, 'activity-toggle');
      const disclosure = node('span', undefined, 'tool-disclosure');
      disclosure.append(templateIcon('chevron-icon'));
      toggle.append(disclosure, node('span', 'Activity'));
      toggle.setAttribute('type', 'button');
      toggle.setAttribute('aria-expanded', String(!collapsedActivity.has(key)));
      toggle.addEventListener('click', () => {
        const collapsed = !collapsedActivity.has(key);
        if (collapsed) collapsedActivity.add(key);
        else collapsedActivity.delete(key);
        toggle.setAttribute('aria-expanded', String(!collapsed));
        for (const item of entries) item.hidden = collapsed;
        updateLatest();
      });
      renderTarget.append(toggle);
      activityEntries = entries;
    }
    activityEntries.push(entry);
    entry.hidden = collapsedActivity.has(activityKey);
    renderTarget.append(entry);
  }

  function lineCounts(added: number, deleted: number) {
    const counts = node('span', undefined, 'diff-counts');
    counts.append(node('span', `+${added}`, 'tool-passed'), node('span', `−${deleted}`, 'tool-failed'));
    return counts;
  }

  let latestUndo: HTMLButtonElement | undefined;
  const undone = new Set<string>();
  function updateUndo() {
    const session = state?.conversation?.state;
    if (!latestUndo || !session) return;
    latestUndo.disabled = Boolean(state?.working || session.busy || session.elsewhere || session.undo_off);
    latestUndo.title = session.undo_off || 'Undo file changes';
  }

  function renderChanges(event: FreehandEvent, existing?: HTMLElement) {
    if (!event.commit) return;
    const request = { type: 'changes', commit: event.commit, to: event.to } as const;
    const card = existing ?? node('section', undefined, 'diff-card');
    const expanded = card.querySelector('.diff-toggle')?.getAttribute('aria-expanded') === 'true';
    const undo = existing?.querySelector<HTMLButtonElement>('.diff-undo') ?? document.createElement('button');
    card.replaceChildren();
    card.dataset.checkpoint = event.commit;
    card.dataset.to = event.to ?? '';
    const header = node('div', undefined, 'diff-header');
    const review = node('button', undefined, 'diff-review');
    review.setAttribute('aria-label', 'View changes');
    review.addEventListener('click', () => host.postMessage(request));
    const files = event.files ?? [];
    const totals = node('div', undefined, 'diff-totals');
    review.append(templateIcon('diff-icon'), totals, node('span', 'View changes', 'diff-caption'));
    header.append(review);
    if (!existing) {
      if (latestUndo) latestUndo.hidden = true;
      const n = [...turns].at(-1);
      const commit = event.commit;
      const session = sessionId;
      undo.className = 'diff-undo secondary';
      undo.append(templateIcon('rewind-icon'), 'Undo');
      undo.hidden = n === undefined || !session || undone.has(session + ':' + commit);
      undo.addEventListener('click', () => {
        if (session && n !== undefined) host.postMessage({ type: 'undo', session, commit, n });
      });
      latestUndo = undo;
      updateUndo();
    }
    header.append(undo);
    card.append(header);
    if (!existing) renderTarget.append(card);
    if (!files.length) {
      totals.textContent = 'Checkpoint changes';
      return;
    }
    // Freehand journals at most 200 rows, even when the checkpoint is larger.
    const label = !existing && files.length === 200 ? 'First 200 files' : `Changed ${files.length} ${files.length === 1 ? 'file' : 'files'}`;
    let added = 0;
    let deleted = 0;
    const extra = node('div', undefined, 'diff-extra');
    extra.hidden = !expanded;
    for (const file of files) { added += file.added; deleted += file.deleted; }
    totals.append(node('span', label), lineCounts(added, deleted));
    let index = 0;
    const more = node('button', '', 'diff-toggle');
    function batch() {
      more.remove();
      const end = Math.min(index + 20, files.length);
      while (index < end) {
        const file = files[index++];
        const row = node('button', undefined, 'diff-file');
        row.title = file.path;
        row.append(node('span', file.path, 'diff-path'),
          file.binary ? node('span', 'Binary', 'diff-binary') : lineCounts(file.added, file.deleted));
        row.addEventListener('click', () => host.postMessage({ ...request, path: file.path }));
        extra.append(row);
      }
      if (index < files.length) {
        more.textContent = `Show more · ${files.length - index} remaining`;
        extra.append(more);
      }
    }
    more.onclick = batch;
    const toggle = node('button', '', 'icon-button diff-toggle');
    toggle.append(templateIcon('chevron-icon'));
    toggle.setAttribute('aria-label', 'Toggle changed files');
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.onclick = () => {
      if (!index) batch();
      extra.hidden = !extra.hidden;
      toggle.setAttribute('aria-expanded', String(!extra.hidden));
      updateLatest();
    };
    if (expanded) batch();
    header.prepend(toggle);
    card.append(extra);
  }

  let badgeTimer: ReturnType<typeof setTimeout>;
  function updateBadge() {
    clearTimeout(badgeTimer);
    const badge = byId('pane-activity');
    const session = state?.conversation?.state;
    const warn = state?.statusKind === 'warning';
    const seconds = session?.since ? Math.max(0, Math.floor(Date.now() / 1000 - session.since)) : 0;
    const time = seconds ? ` · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '';
    badge.textContent = warn ? 'Error' : session?.busy ? `Working${time}` : unread ? 'Reply ready' : 'Ready';
    badge.title = warn ? state?.status ?? '' : badge.textContent;
    badge.className = warn ? 'warning' : session?.busy ? 'busy' : '';
    if (paused && session?.busy && !document.hidden) badgeTimer = setTimeout(updateBadge, 1000);
  }
  let elapsedTimer: ReturnType<typeof setTimeout>;
  function showElapsed() {
    clearTimeout(elapsedTimer);
    const session = state?.conversation?.state;
    if (paused || signal.aborted || !session?.busy || !reply?.header || document.hidden) return;
    const start = session.since || reply.start;
    const elapsed = start ? Math.max(0, Math.floor(Date.now() / 1000 - start)) : 0;
    const clock = start ? ` · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}` : '';
    reply.header.textContent = `${session.stopping ? 'Stopping' : 'Working'}${clock}`;
    elapsedTimer = setTimeout(showElapsed, 1000);
  }
  document.addEventListener('visibilitychange', () => { showElapsed(); updateBadge(); }, { signal });
  let reply: { n: number; header?: HTMLElement; model?: HTMLElement; start?: number; foot?: HTMLElement } | undefined;

  function answerActions(target: HTMLElement, text: string, at?: number, modelId?: string) {
    const foot = node('div', undefined, 'reply-actions');
    foot.append(copyButton(text, 'Copy', 'Copy reply'));
    const id = sessionId;
    if (reply && id) {
      const { n, start } = reply;
      reply.foot?.remove();
      reply.foot = foot;
      const branch = document.createElement('button');
      branch.className = 'secondary';
      branch.textContent = 'Branch';
      branch.title = 'Continue in a new chat sharing the same files';
      branch.onclick = () => host.postMessage({ type: 'branch', id, n });
      foot.append(branch);
      if (at && start && at >= start) {
        const elapsed = Math.round(at - start);
        if (reply.header) reply.header.textContent = elapsed < 60 ? `${elapsed}s` : `${Math.floor(elapsed / 60)}m ${elapsed % 60}s`;
      }
    }
    if (modelId && reply?.model) reply.model.textContent = modelLabel(modelId);
    target.append(foot);
  }

  // Text and reasoning can arrive much faster than the webview can lay out
  // Markdown. Batch chunks per pane, keeping completed blocks across tool calls.
  const dirtyBlocks = new Set<LiveBlock>();
  let streamTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPaint = 0;
  function clearStreamPaint() {
    clearTimeout(streamTimer);
    streamTimer = undefined;
    dirtyBlocks.clear();
    lastPaint = 0;
  }
  function scheduleStreamPaint() {
    if (!dirtyBlocks.size || selecting || paused || signal.aborted || streamTimer !== undefined) return;
    const interval = controls.active() ? 48 : 100;
    streamTimer = setTimeout(paintStream, Math.max(0, lastPaint + interval - performance.now()));
  }
  function paintStream() {
    streamTimer = undefined;
    if (selecting || paused || signal.aborted) return;
    const typing = performance.now() < typingUntil;
    let changed = false;
    for (const block of dirtyBlocks) {
      if (!block.node.isConnected) { dirtyBlocks.delete(block); continue; }
      if (typing) {
        // Never reparse a growing answer while a draft is being edited. Keep
        // the formatted prefix intact and append only the new, literal text.
        if (block.painted === block.text.length) continue;
        if (!block.tail?.isConnected) {
          const span = node('span', undefined, 'stream-tail');
          span.append(block.tail = document.createTextNode(''));
          const last = block.node.lastElementChild;
          (last?.matches('p') ? last : block.node).append(span);
        }
        block.tail.appendData(block.text.slice(block.painted));
      } else {
        dirtyBlocks.delete(block);
        block.tail = undefined;
        renderMarkdown(block.node, block.text);
      }
      block.painted = block.text.length;
      changed = true;
    }
    lastPaint = performance.now();
    if (changed) scheduleLayout();
    // Also format the last suffix when typing stops without a further token.
    scheduleStreamPaint();
  }

  function renderEvent(event: FreehandEvent, streaming: boolean, reasoning?: Set<LiveBlock>) {
    if (streaming) rendered = undefined;
    switch (event.type) {
      case 'user': {
        if (event.n !== undefined && turns.has(event.n)) return;
        if (event.n !== undefined) {
          turns.add(event.n);
          reply = { n: event.n, start: event.at };
        }
        if (latestUndo) latestUndo.hidden = true;
        latestUndo = undefined;
        live = undefined;
        activityEntries = undefined;
        userMessages++;
        activityKey = event.n === undefined ? `message-${userMessages}` : `turn-${event.n}`;
        if (streaming) collapsedActivity.delete(activityKey);
        if (log.firstElementChild?.classList.contains('empty')) log.firstElementChild.remove();
        const user = node('article', undefined, 'message user');
        const heading = node('div', undefined, 'message-head');
        heading.append(node('strong', 'You', 'author'));
        if (event.n !== undefined) {
          const n = event.n;
          const rewind = document.createElement('button');
          rewind.className = 'icon-button';
          rewind.type = 'button';
          rewind.title = 'Rewind to before this message';
          rewind.setAttribute('aria-label', 'Rewind');
          rewind.append(templateIcon('rewind-icon'));
          rewind.addEventListener('click', () => host.postMessage({ type: 'rewind', n }));
          heading.append(rewind);
        }
        user.append(heading, node('div', event.text ?? ''));
        const id = sessionId;
        if (id && event.pictures?.length) {
          const pictures = node('div', '', 'message-files');
          for (const picture of event.pictures) {
            pictures.append(fileChip(picture, () => host.postMessage({ type: 'preview', id, picture })));
          }
          user.append(pictures);
        }
        if (event.at && Number.isFinite(event.at)) user.dataset.time = messageTime.format(event.at * 1000);
        renderTarget.append(user);
        if (reply && event.n !== undefined) {
          const heading = node('div', '', 'turn-heading');
          reply.header = node('small');
          reply.model = node('small', streaming ? state?.conversation?.state.model : undefined);
          heading.append(templateIcon('brand-icon'), node('strong', 'Freehand'), reply.model, reply.header);
          renderTarget.append(heading);
          if (streaming) showElapsed();
        }
        outline.changed();
        break;
      }
      case 'assistant':
      case 'finish': {
        const text = event.text ?? event.summary ?? '';
        if (!text.trim()) break;
        const target = live?.type === 'text' && live.text === text ? live.node : node('article', undefined, 'message');
        // A queued partial must never overwrite the final rendered reply.
        if (live && target === live.node) dirtyBlocks.delete(live);
        renderMarkdown(target, text);
        if (!streaming) answerActions(target, text, event.at, event.replyModel);
        if (!target.isConnected) renderTarget.append(target);
        live = undefined;
        break;
      }
      case 'thought':
      case 'reasoning':
      case 'text': {
        const type = event.type === 'text' ? 'text' : 'reasoning';
        const delta = event.delta ?? event.text;
        if (!delta) return;
        if (!live || live.type !== type || (type === 'text' && !streaming)) {
          const content = type === 'text' ? node('article', undefined, 'message') : node('div', undefined, 'reasoning-copy');
          if (type === 'reasoning') {
            const entry = node('div', undefined, 'trace reasoning-entry');
            entry.append(templateIcon('note-icon'), content);
            appendActivity(entry);
          } else renderTarget.append(content);
          live = { type, node: content, text: '', painted: 0 };
        }
        const separate = type === 'reasoning' && live.text && (live.boundary || !streaming);
        live.text = separate ? `${live.text.trimEnd()}\n\n${delta.trimStart()}` : live.text + delta;
        live.boundary = false;
        if (!streaming) {
          if (reasoning && type === 'reasoning') reasoning.add(live);
          else renderMarkdown(live.node, live.text);
          live.painted = live.text.length;
        } else {
          dirtyBlocks.add(live);
          scheduleStreamPaint();
        }
        break;
      }
      case 'block_end':
        if (live?.type === 'reasoning') live.boundary = true;
        break;
      case 'changes':
        renderChanges(event);
        break;
      case 'returned':
        if (streaming && sessionId) insertDraft(sessionId, (event.texts ?? []).join('\n\n'), event.images ?? []);
        break;
      case 'tool':
      case 'tool_start': {
        live = undefined;
        const box = node('details', undefined, 'trace');
        const command = event.args?.command ?? '';
        const content = node('div', undefined, 'tool-output');
        const summary = node('summary', undefined, 'tool-head');
        const name = event.name ?? 'Tool';
        const [firstLine, followingLine] = command.trim().split(/\r?\n/, 2);
        const preview = firstLine ? `${name} ${firstLine}${followingLine !== undefined ? ' …' : ''}` : name;
        const label = node('span', preview, 'tool-label');
        label.title = preview;
        const disclosure = node('span', undefined, 'tool-disclosure');
        disclosure.append(templateIcon('chevron-icon'));
        const mark = node('span', undefined, 'activity-icon');
        mark.append(templateIcon(toolIcon(name, firstLine)));
        const result = node('span', undefined, 'tool-result');
        setToolResult(result, event.ok, event.status, event.type === 'tool_start');
        summary.append(disclosure, mark, label, result);
        const output = event.output ?? '';
        box.append(summary);
        if (command) {
          const bar = node('div', '', 'code-bar');
          bar.append(node('span', [state?.environment, name].filter(Boolean).join(' · ')), copyButton(command, 'Copy', 'Copy command'));
          box.append(bar, node('pre', command, 'tool-input'));
        }
        box.append(content);
        appendActivity(box);
        showOutput(content, output);
        if (event.type === 'tool_start') tool = { result, content, command, output };
        break;
      }
      case 'tool_output':
        if (tool && event.delta) {
          tool.output = (tool.output + event.delta).slice(-6000);
          showOutput(tool.content, tool.output);
        }
        break;
      case 'tool_end':
        if (tool) {
          setToolResult(tool.result, event.ok, event.status, false);
          if (event.output) showOutput(tool.content, event.output);
          tool = undefined;
        }
        break;
      case 'model_call':
      case 'turn_end':
      case 'idle':
        live = undefined;
        if (event.type === 'turn_end') {
          const message = turnNotice({ ...event, snapshot_warning: null });
          if (message) {
            const notice = node('p', message, event.status === 'interrupted' ? 'notice' : 'notice turn-error');
            notice.setAttribute('role', 'status');
            renderTarget.append(notice);
          }
          const warning = typeof event.snapshot_warning === 'string' && event.snapshot_warning.trim();
          if (warning) {
            // File snapshot failures don't invalidate the model's answer.
            const note = node('div', '', 'notice undo-warning');
            note.setAttribute('role', 'status');
            note.title = warning;
            const label = /^File snapshot timed out\./i.test(warning)
              ? 'No file undo for this turn · Snapshot timed out' : warning;
            note.append(templateIcon('rewind-icon'), node('span', label));
            renderTarget.append(note);
          }
        }
        break;
      case 'interrupt':
        live = undefined;
        renderTarget.append(node('p', 'Stopped', 'notice'));
        break;
    }
  }

  function showOutput(target: HTMLElement, text: string) {
    target.hidden = !text;
    const pre = target.querySelector('pre') ?? node('pre');
    if (!pre.parentElement) target.append(pre);
    const tail = text.slice(-6000);
    pre.textContent = tail;
    if (text.length > 6000) {
      const more = node('button', 'Show full output', 'output-toggle');
      more.title = 'Show all output reported by Freehand';
      more.setAttribute('aria-expanded', 'false');
      more.onclick = () => {
        const expand = more.getAttribute('aria-expanded') !== 'true';
        pre.textContent = expand ? text : tail;
        more.textContent = expand ? 'Show less' : 'Show full output';
        more.setAttribute('aria-expanded', String(expand));
      };
      target.replaceChildren(more, pre);
    } else target.querySelector('button')?.remove();
  }

  function toolIcon(name: string, command: string) {
    if (/^(?:web_?search|search|glob|grep|find|list_files)$/i.test(name)
      || /^(?:rg|grep|find|fd|git\s+grep)(?:\s|$)/.test(command)) return 'search-icon';
    if (/^(?:apply_patch|edit|write|edit_file|write_file)$/i.test(name)
      || /^apply_patch(?:\s|$)/.test(command)) return 'edit-icon';
    if (/^(?:read|read_file)$/i.test(name)) return 'note-icon';
    return 'terminal-icon';
  }

  function setToolResult(target: HTMLElement, ok?: boolean, status?: string, running = false) {
    target.replaceChildren();
    if (!running && ok !== undefined) {
      const word = ok ? 'Success' : 'Failed';
      const mark = node('span', undefined, ok ? 'tool-outcome tool-passed' : 'tool-outcome tool-failed');
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', word);
      mark.title = word;
      mark.append(templateIcon(ok ? 'success-icon' : 'failure-icon'));
      target.append(mark);
    }
    if (running) target.append(node('span', 'Running…'));
    if (status && !/^(?:ok|success|failed)$/i.test(status)) target.append(node('span', status));
  }

  let following = true;
  let pinnedTop = 0;
  let layoutFrame = 0;
  function syncLayout() {
    if (!sessionId || paused || signal.aborted) return;
    if (following && !readingSelection()) scrollToEnd();
    updateLatest();
  }
  function scheduleLayout() {
    if (!layoutFrame) layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      syncLayout();
    });
  }
  // ResizeObserver runs before paint. Waiting another frame here shows one
  // frame at the old offset on every streamed line or history height change.
  const sizeObserver = new ResizeObserver(syncLayout);
  sizeObserver.observe(log);
  sizeObserver.observe(main);
  function nearBottom() { return main.scrollHeight - main.clientHeight - main.scrollTop < 50; }
  function scrollToEnd() {
    following = true;
    main.classList.add('following');
    main.scrollTop = main.scrollHeight;
    pinnedTop = main.scrollTop;
  }
  function updateLatest() { latest.hidden = !state?.connected || !state.conversation || nearBottom(); }
  main.addEventListener('scroll', () => {
    if (paused || !sessionId) return;
    // A scroll notification from our own last write can arrive after more
    // content has grown. Only actual upward movement should unpin the reader.
    if (!following || main.scrollTop < pinnedTop - 1) {
      following = nearBottom() && !readingSelection();
      main.classList.toggle('following', following);
      if (following) pinnedTop = main.scrollTop;
    }
    updateLatest();
  }, { passive: true });
  latest.addEventListener('click', () => { scrollToEnd(); updateLatest(); draft.focus({ preventScroll: true }); });
  function updateSend() {
    const session = state?.conversation?.state;
    send.disabled = !state?.streaming || state.working || sending || readingFiles > 0
      || (!draft.value.trim() && !images.length && !files.length) || Boolean(session?.stopping || session?.elsewhere);
    queueSend.disabled = send.disabled;
  }

  function saveDraft(defer = false) {
    if (!sessionId) return;
    drafts.delete(sessionId);
    if (draft.value) drafts.set(sessionId, draft.value);
    if (!defer) return persistDrafts();
    draftTimer ??= setTimeout(persistDrafts, 200);
  }

  function setComposerNotice(message: string) {
    const notice = byId('composer-notice');
    notice.hidden = !message;
    notice.querySelector('span')!.textContent = message;
  }
  byId('composer-notice').querySelector('button')!.onclick = () => setComposerNotice('');

  function previewImage(item: FreehandImage) {
    const dialog = byId<HTMLDialogElement>('image-preview');
    const image = dialog.querySelector('img')!;
    const type = item.data.startsWith('/9j/') ? 'jpeg' : item.data.startsWith('R0lG') ? 'gif'
      : item.data.startsWith('UklG') ? 'webp' : 'png';
    image.alt = item.name;
    image.src = `data:image/${type};base64,${item.data}`;
    image.onclick = () => image.classList.toggle('zoom');
    dialog.onclose = () => { image.removeAttribute('src'); image.classList.remove('zoom'); };
    dialog.showModal();
  }

  // The label previews the image. Only the separate close target removes a draft file.
  function fileChip(name: string, preview?: () => void) {
    const chip = node('span', '', 'file-chip');
    const label = document.createElement(preview ? 'button' : 'span');
    label.className = 'file-label';
    if (preview && label instanceof HTMLButtonElement) {
      label.type = 'button';
      label.title = `View ${name}`;
      label.setAttribute('aria-label', label.title);
      label.onclick = preview;
    }
    label.append(templateIcon(preview ? 'picture-icon' : 'note-icon'), node('span', name));
    chip.append(label);
    return chip;
  }

  function renderAttachments() {
    const list = byId('attachments');
    list.replaceChildren();
    list.hidden = !images.length && !files.length;
    for (const item of [...images, ...files]) {
      const chip = fileChip(item.name, 'data' in item ? () => previewImage(item) : undefined);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'file-remove';
      remove.title = `Remove ${item.name}`;
      remove.setAttribute('aria-label', remove.title);
      remove.append(templateIcon('close-icon'));
      if ('pdf' in item) {
        chip.title = 'On send, save a copy in Windows Temp and share its WSL path.';
        chip.querySelector('.file-label')!.append(node('small', 'Temp copy'));
      } else if ('path' in item) chip.title = `Local file reference: ${item.path}`;
      else if ('text' in item) chip.title = `Text contents: ${item.name}`;
      remove.onclick = () => {
        images = images.filter(image => image !== item);
        files = files.filter(file => file !== item);
        renderAttachments();
        updateSend();
        draft.focus({ preventScroll: true });
      };
      chip.append(remove);
      list.append(chip);
    }
  }

  // Only an explicit click answers or skips. Never consume a normal draft, steal
  // focus on arrival, or rebuild an open form on a streaming state update.
  const questionDialog = byId<HTMLDialogElement>('question-dialog');
  const questionFields = byId('question-fields');
  const answer = byId<HTMLButtonElement>('question-send');
  const skip = byId<HTMLButtonElement>('question-skip');
  byId('question-close').onclick = () => questionDialog.close();
  function clearQuestions() {
    questionDialog.close();
    answer.onclick = skip.onclick = questionFields.oninput = null;
    questionFields.replaceChildren();
    delete questionDialog.dataset.request;
  }
  function answerValues() {
    return [...questionFields.querySelectorAll('textarea')].map(input => input.hidden
      ? input.parentElement!.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.value ?? '' : input.value.trim());
  }
  function validateAnswers() { answer.disabled = skip.disabled || !answerValues().every(Boolean); }

  // Keep the text of consent prompts literal. Only style inline code and bold;
  // never turn a question into executable markup, links or remote images.
  function questionText(title: string, index: number) {
    const label = node('div', '', 'question-title');
    label.id = `question-${index}`;
    for (const part of title.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g)) {
      if (/^`[^`]+`$/.test(part)) label.append(node('code', part.slice(1,-1)));
      else if (/^\*\*[^*]+\*\*$/.test(part)) label.append(node('strong', part.slice(2,-2)));
      else label.append(part);
    }
    return label;
  }
  function showQuestions(request: NonNullable<FreehandSessionState['questions']>[number]) {
    if (questionDialog.dataset.request !== request.id) {
      questionDialog.dataset.request = request.id;
      questionFields.replaceChildren();
      for (const [index, question] of request.questions.entries()) {
        const field = node('div', '', 'question-group');
        const label = questionText(question.title, index);
        field.setAttribute('role','group');
        field.setAttribute('aria-labelledby', label.id);
        const heading = node('div', '', 'question-heading');
        if (request.questions.length > 1) heading.append(node('span', String(index + 1), 'question-number'));
        heading.append(label);
        field.append(heading);
        const input = document.createElement('textarea');
        input.rows = 2;
        input.maxLength = 10000;
        input.placeholder = 'Your answer';
        input.setAttribute('aria-labelledby', label.id);
        const options = question.options ?? [];
        input.hidden = !!options.length;
        if (options.length) {
          for (const option of [...options, null]) {
            const choice = document.createElement('button');
            choice.className = 'question-option';
            choice.type = 'button';
            choice.value = option ?? '';
            choice.textContent = option ?? 'Write your own answer';
            choice.setAttribute('aria-pressed', 'false');
            choice.onclick = () => {
              const selected = choice.getAttribute('aria-pressed') !== 'true';
              for (const item of field.querySelectorAll('button')) item.setAttribute('aria-pressed', String(selected && item === choice));
              input.hidden = !selected || option !== null;
              if (!input.hidden) input.focus();
              validateAnswers();
            };
            field.append(choice);
          }
        }
        field.append(input);
        questionFields.append(field);
      }
      questionFields.scrollTop = 0;
    }
    questionFields.oninput = validateAnswers;
    validateAnswers();
    answer.onclick = () => host.postMessage({ type: 'answer', id: request.id, answers: answerValues() });
    skip.onclick = () => host.postMessage({ type: 'answer', id: request.id, answers: null });
    questionDialog.showModal();
  }

  function renderQueue(session: FreehandSessionState) {
    const list = byId('queued');
    list.replaceChildren();
    const requests = session.questions ?? [];
    const blocked = !!(state?.working || !state?.streaming || session.elsewhere || session.stopping);
    if (questionDialog.dataset.request && !requests.some(request => request.id === questionDialog.dataset.request)) clearQuestions();
    skip.disabled = blocked;
    if (questionDialog.open) validateAnswers();
    list.hidden = !session.queued_messages?.length && !requests.length;
    for (const request of requests) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'question-chip secondary';
      chip.disabled = blocked;
      const count = request.questions.length;
      const summary = count === 1 ? '1 question' : `${count} questions`;
      const prefix = requests.length > 1 ? `${requests.indexOf(request) + 1}. ` : '';
      chip.textContent = prefix + (request.wait ? `Waiting for you · ${summary}` : `Answer ${summary}`);
      chip.title = request.questions.map(q => q.title).join('\n');
      chip.onclick = () => showQuestions(request);
      list.append(chip);
    }
    for (const queued of session.queued_messages ?? []) {
      const chip = node('button', `Take back ${queued.mode === 'steer' ? 'steer' : 'queued message'}`, 'secondary attachment');
      chip.setAttribute('type', 'button');
      chip.title = queued.text;
      chip.addEventListener('click', () => host.postMessage({ type: 'withdraw', id: queued.id }));
      list.append(chip);
    }
  }

  function insertDraft(id: string, text: string, attachments: FreehandImage[]) {
    const active = id === sessionId;
    const previous = active ? draft.value : drafts.get(id) ?? '';
    const value = [previous, text].filter(Boolean).join('\n\n');
    const nextImages = [...(active ? images : draftImages.get(id) ?? []), ...attachments];
    if (active) {
      draft.value = value;
      images = nextImages;
      renderAttachments();
      saveDraft();
      updateSend();
      if (controls.active() && !paused) draft.focus();
    } else {
      drafts.set(id, value);
      draftImages.set(id, nextImages);
      persistDrafts();
    }
  }

  function addAttachments(id: string, addedImages: FreehandImage[], addedFiles: DraftFile[]) {
    const active = id === sessionId;
    const prevFiles = active ? files : draftFiles.get(id) ?? [];
    const imageCount = (active ? images : draftImages.get(id) ?? []).length;
    const nextFiles = [...prevFiles, ...addedFiles].slice(0, 20);
    draftFiles.set(id, nextFiles);
    if (active) files = nextFiles;
    insertDraft(id, '', addedImages.slice(0, Math.max(0, 8 - imageCount)));
    if (active && (prevFiles.length + addedFiles.length > 20 || imageCount + addedImages.length > 8)) {
      setComposerNotice('Up to 20 files and eight images can go with one message.');
    }
  }

  async function attachDroppedFiles(picked: File[], refs: FreehandFile[] = []) {
    const id = sessionId;
    if (!id || !picked.length) return;
    setComposerNotice('');
    const addedImages: FreehandImage[] = [];
    const addedFiles: DraftFile[] = [];
    let unsupported = 0;
    let tooLarge = false;
    let pdfBytes = files.reduce((n, item) => n + ('pdf' in item ? item.pdf.byteLength : 0), 0);
    readingFiles++;
    updateSend();
    try {
      for (const file of picked.slice(0, 28)) {
        const name = file.name.slice(0, 255);
        try {
          const matches = refs.filter(ref => ref.name === file.name);
          const ref = matches.length === 1 ? matches[0] : undefined;
          if (file.type === 'application/pdf' || /\.pdf$/i.test(name)) {
            if (ref) { addedFiles.push(ref); continue; }
            // Chromium can expose only a File (Explorer drops). A PDF must
            // never go through the UTF-8 decoder, even for small ASCII PDFs.
            if (file.size + pdfBytes > MAX_PDF_BYTES) { tooLarge = true; continue; }
            if (state?.environment !== 'WSL') { unsupported++; continue; }
            const pdf = await file.arrayBuffer();
            if (!isPdf(pdf)) { unsupported++; continue; }
            pdfBytes += pdf.byteLength;
            addedFiles.push({ name, pdf });
          } else if (/^image\/(?:png|jpeg|gif|webp)$/.test(file.type) && file.size <= MAX_IMAGE_BYTES) {
            const data = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result).split(',')[1]);
              reader.onerror = reject;
              reader.readAsDataURL(file);
            });
            addedImages.push({ name, data });
          } else {
            const text = !file.type.startsWith('image/') && file.size <= MAX_TEXT_BYTES
              ? decodeText(new Uint8Array(await file.arrayBuffer())) : undefined;
            if (text !== undefined) addedFiles.push({ name, text });
            else if (ref) addedFiles.push(ref);
            else unsupported++;
          }
        } catch { unsupported++; }
      }
      if (addedImages.length || addedFiles.length) addAttachments(id, addedImages, addedFiles);
      if (sessionId === id && (unsupported || tooLarge)) setComposerNotice(tooLarge
        ? 'PDF copies exceed 24 MiB. Use the paperclip to attach by path.'
        : 'Some files could not be added. Attach them by path with the paperclip.');
    } finally { readingFiles--; updateSend(); }
  }

  function mention() { return /(^|\s)@([^\s@]*)$/.exec(draft.value.slice(0, draft.selectionStart)); }
  function slash() { return /^\/([\w-]*)$/.exec(draft.value.slice(0, draft.selectionStart)); }

  function composerActions(): { name: string; description: string; run: () => void }[] {
    const session = state?.conversation?.state;
    if (!session) return [];
    const last = [...turns].at(-1);
    const openModel = () => modelCard.showPopover();
    return [
      { name: 'new', description: 'Start a new chat', run: () => host.postMessage({ type: 'new' }) },
      { name: 'model', description: 'Choose a model', run: openModel },
      { name: 'skills', description: 'Manage skills', run: () => preferences.open('skills') },
      { name: 'mcp', description: 'Manage MCP servers', run: () => preferences.open('mcp') },
      { name: 'export', description: 'Save this chat as Markdown', run: () => host.postMessage({ type: 'export', id: session.id, format: 'md' }) },
      { name: 'tasks', description: 'Activity and token usage', run: () => preferences.open('tasks') },
      { name: 'settings', description: 'Freehand settings', run: () => preferences.open('connections') },
      { name: 'effort', description: 'Choose reasoning effort', run: openModel },
      { name: 'diff', description: 'Review checkpoint changes', run: () => host.postMessage({ type: 'changes' }) },
      { name: 'rename', description: 'Rename this chat', run: () => host.postMessage({ type: 'rename', id: session.id }) },
      { name: 'pin', description: 'Toggle this chat’s pin', run: () => host.postMessage({ type: 'pin', id: session.id, pinned: !session.pinned }) },
      { name: 'archive', description: 'Toggle the archive status', run: () => host.postMessage({ type: 'archive', id: session.id, archived: !session.archived }) },
      ...(last === undefined ? [] : [{ name: 'rewind', description: 'Review a rewind to the last message', run: () => host.postMessage({ type: 'rewind', n: last }) } as const]),
    ];
  }

  function renderSlash() {
    const current = slash();
    if (!current) return;
    const list = byId('file-results');
    list.replaceChildren();
    const partial = current[1].toLowerCase();
    const local = composerActions();
    const remote = (slashCommands ?? []).filter(command => !local.some(action => action.name === command.name));
    for (const command of [...local, ...remote].filter(option => option.name.toLowerCase().startsWith(partial)).slice(0, 15)) {
      const choice = document.createElement('button');
      choice.type = 'button';
      choice.className = 'choice';
      choice.append(node('span', `/${command.name}`), node('small', command.description));
      choice.addEventListener('click', () => {
        if (!slash()) return;
        list.hidden = true;
        draft.setRangeText('run' in command ? '' : `/${command.name} `, 0, draft.selectionEnd, 'end');
        saveDraft();
        updateSend();
        if ('run' in command && typeof command.run === 'function') command.run();
        else draft.focus();
      });
      list.append(choice);
    }
    updateSuggestions();
  }

  function updateSuggestions() {
    const list = byId('file-results');
    const choices = [...list.querySelectorAll<HTMLButtonElement>('button')];
    list.hidden = !choices.length;
    suggestionIndex = Math.max(0, Math.min(choices.length - 1, suggestionIndex));
    choices.forEach((choice, index) => choice.classList.toggle('suggested', index === suggestionIndex));
  }

  function renderFiles(query: string, files: string[]) {
    const list = byId('file-results');
    list.replaceChildren();
    list.hidden = !files.length;
    for (const name of files.slice(0, 12)) {
      const choice = node('button', name, 'choice');
      choice.setAttribute('type', 'button');
      choice.addEventListener('click', () => {
        if (mention()?.[2] !== query) return;
        const reference = quotePath(name);
        draft.setRangeText(`${reference} `, draft.selectionStart - query.length - 1, draft.selectionEnd, 'end');
        list.hidden = true;
        draft.focus();
        saveDraft();
        updateSend();
      });
      list.append(choice);
    }
    updateSuggestions();
  }

  byId('attach').addEventListener('click', () => host.postMessage({ type: 'attachFiles' }));
  draft.addEventListener('paste', event => {
    const files = Array.from(event.clipboardData?.files ?? []);
    if (files.length && !event.clipboardData?.getData('text/plain')) event.preventDefault();
    void attachDroppedFiles(files);
  });
  // VS Code handles unclaimed dragenter events at the webview boundary.
  // Claim file drags before they bubble there, including over the timeline.
  const clearDrop = () => shell.classList.remove('file-drop');
  function claimDrop(event: DragEvent) {
    const transfer = event.dataTransfer;
    if (!sessionId || !state?.connected || paused || !transfer ||
        !transfer.types.some(type => ['Files', 'text/uri-list', 'resourceurls'].includes(type))) return;
    event.preventDefault();
    event.stopPropagation();
    transfer.dropEffect = 'copy';
    shell.classList.add('file-drop');
    return transfer;
  }
  shell.addEventListener('dragenter', claimDrop);
  shell.addEventListener('dragover', claimDrop);
  shell.addEventListener('dragleave', event => {
    if (!(event.relatedTarget instanceof Node && shell.contains(event.relatedTarget))) clearDrop();
  });
  window.addEventListener('dragend', clearDrop, { signal });
  window.addEventListener('blur', clearDrop, { signal });
  shell.addEventListener('drop', event => {
    const transfer = claimDrop(event);
    clearDrop();
    if (!transfer || !sessionId) return;
    const refs = droppedReferences(transfer.getData('text/uri-list'), transfer.getData('resourceurls'));
    if (transfer.files.length) {
      void attachDroppedFiles(Array.from(transfer.files), refs);
      return;
    }
    if (refs.length) {
      setComposerNotice('');
      addAttachments(sessionId, [], refs);
    } else setComposerNotice('No local file received. Try Shift while dragging, or use the paperclip.');
  });
  draft.addEventListener('blur', flushDrafts);
  draft.addEventListener('keydown', prioritizeInput);
  draft.addEventListener('input', () => {
    prioritizeInput();
    saveDraft(true);
    updateSend();
    clearTimeout(filesTimer);
    slashDismissed = false;
    suggestionIndex = 0;
    byId('file-results').hidden = true;
    if (slash()) {
      renderSlash();
      if (!slashCommands && !slashLoading) {
        slashLoading = true;
        host.postMessage({ type: 'commands' });
      }
      return;
    }
    const current = mention();
    if (current && current[2].length <= 250) filesTimer = setTimeout(() => host.postMessage({ type: 'files', query: current[2] }), 130);
  });
  draft.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const suggestions = byId('file-results');
    if (!suggestions.hidden && !event.ctrlKey && !event.shiftKey && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab'].includes(event.key)) {
      event.preventDefault();
      if (event.key === 'Enter' || event.key === 'Tab') suggestions.querySelectorAll('button')[suggestionIndex]?.click();
      else {
        suggestionIndex += event.key === 'ArrowDown' ? 1 : -1;
        updateSuggestions();
        suggestions.querySelector('.suggested')?.scrollIntoView({ block: 'nearest' });
      }
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit(event.ctrlKey ? 'queue' : 'steer');
    } else if (event.key === 'Escape') {
      slashDismissed = true;
      byId('file-results').hidden = true;
    }
  });
  function submit(mode: 'steer' | 'queue') {
    if (send.disabled) return;
    if (images.length > 8) { setComposerNotice('Remove images until at most eight remain.'); return; }
    if (draft.value.length > MAX_MESSAGE_CHARS) { setComposerNotice('Reduce the message to 100,000 characters.'); return; }
    if (files.reduce((n, file) => n + ('pdf' in file ? file.pdf.byteLength : 0), 0) > MAX_PDF_BYTES) {
      setComposerNotice('PDF copies exceed 24 MiB. Use the paperclip to attach by path.'); return;
    }
    if (messageWithFiles(draft.value, files.filter((f): f is FreehandFile => !('pdf' in f))).length > MAX_MESSAGE_WITH_FILES) {
      setComposerNotice('Remove some text attachments to stay within the message limit.'); return;
    }
    const action = mode === 'steer' ? composerActions().find(item => `/${item.name}` === draft.value.toLowerCase()) : undefined;
    if (action) {
      draft.value = '';
      byId('file-results').hidden = true;
      saveDraft();
      updateSend();
      action.run();
      return;
    }
    sending = true;
    byId<HTMLButtonElement>('pane-close').disabled = true;
    pendingImages = [...images];
    pendingFiles = [...files];
    updateSend();
    host.postMessage({ type: 'send', text: draft.value.trim(), mode, images: pendingImages, files: pendingFiles });
  }
  draft.form?.addEventListener('submit', event => {
    event.preventDefault();
    submit('steer');
  });
  queueSend.addEventListener('click', () => submit('queue'));

  window.addEventListener('message', ({ data }) => {
    if ((data.pane ?? 0) !== controls.key) return;
    if (data.type === 'state' && data.state.revision !== state?.revision) pendingEvents = [];
    if ((paused || pendingHistory) && data.type === 'event' && data.id === sessionId && data.event.type !== 'returned') {
      // Coalesce token chunks until the next authoritative snapshot or expansion.
      const next: FreehandEvent = data.event;
      const last = pendingEvents.at(-1);
      if (last && last.type === next.type && ['text', 'thought', 'reasoning'].includes(next.type) && last.delta && next.delta) {
        last.delta += next.delta;
      } else pendingEvents.push(next);
      return;
    }
    if (data.type === 'earlier' && data.id === sessionId && data.revision === state?.revision
        && state?.conversation?.older === data.before) {
      const button = log.querySelector<HTMLButtonElement>('.earlier-history');
      if (button) { button.disabled = false; button.textContent = 'Load earlier messages'; }
      if (data.page && state?.conversation) {
        const page: HistoryPage = data.page;
        state.conversation.older = page.older;
        state.conversation.history = page.history.concat(state.conversation.history);
        if (button && !pendingHistory) prependHistory(page, button);
      }
      return;
    }
    if (data.type === 'replyImage') {
      const item = imageJobs.get(data.seq);
      imageJobs.delete(data.seq);
      if (item?.isConnected && data.id === sessionId) showImage(item, data.url);
      else if (item?.isConnected && data.id === rendered?.state.id) visibleImages.observe(item);
      requestImages();
    }
    if (data.type === 'preview' && data.id === sessionId) previewImage(data.image);
    if (data.type === 'state') renderState(data.state);
    if (data.type === 'patch') {
      const patch = data.patch;
      if (patch.conversation && state?.conversation) patch.conversation = { ...state.conversation, ...patch.conversation };
      renderState({ revision: 0, ...state, ...patch });
    }
    if (data.type === 'modelsChanged') {
      profileTime = modelsAt = 0; profileRequest++; profiles = []; modelResults = undefined; modelLoading = false;
      loadModels();
    }
    if (data.type === 'models' && data.session === sessionId) {
      modelError = data.error ?? '';
      modelLoading = false;
      if (!data.error) {
        modelResults = { models: data.models, efforts: data.efforts };
        modelsAt = Date.now();
      }
      if (modelCard.matches(':popover-open')) renderModels();
    }
    if (data.type === 'projects') {
      if (data.open && !projectCard.matches(':popover-open')) {
        projectAnchor = byId('new').offsetWidth ? byId('new') : byId('overflow');
        projectCard.showPopover();
      }
      projectOptions = data.choices;
      projectError = data.error ?? '';
      renderProjects();
      positionPickers();
    }
    if (data.type === 'commands' && data.session === sessionId) {
      slashCommands = data.commands ?? [];
      slashLoading = false;
      if (!slashDismissed && slash()) renderSlash();
    }
    if (data.type === 'attach') {
      addAttachments(data.session, data.images, data.files);
      if (data.session === sessionId && (data.failures.length || data.truncated)) {
        setComposerNotice(data.failures.length ? `Could not attach ${data.failures.join(', ')}.` : 'Only the first 20 selected files were read.');
      }
    }
    if (data.type === 'search' && data.query === filter.value.trim() && (archiveMode || data.query)) {
      searchResult = data;
      renderSessions(state?.overview);
    }
    if (data.type === 'sessionsChanged' && (archiveMode || filter.value.trim())) querySessions();
    if (data.type === 'files' && mention()?.[2] === data.query) {
      if (data.error) setComposerNotice(data.error);
      else renderFiles(data.query, data.results);
    }
    if (data.type === 'insertDraft') insertDraft(data.session, data.text ?? '', data.images ?? []);
    if (data.type === 'sourceLocated') {
      sourcePaths.set(data.reference, data.path);
      log.querySelectorAll<HTMLButtonElement>('.source-link').forEach(button => {
        if (button.dataset.sourceReference === data.reference) button.title = data.path;
      });
    }
    if (data.type === 'undone') {
      undone.add(data.id + ':' + data.commit);
      if (sessionId === data.id && latestUndo && latestUndo.closest<HTMLElement>('.diff-card')?.dataset.checkpoint === data.commit) {
        latestUndo.hidden = true;
      }
    }
    if (data.type === 'fullSummary' && data.id === sessionId) {
      for (const card of log.querySelectorAll<HTMLElement>('.diff-card')) {
        if (card.dataset.checkpoint === data.commit && card.dataset.to === data.to) renderChanges(data, card);
      }
    }
    if (data.type === 'event' && data.id === sessionId) {
      renderEvent(data.event, true);
      if (!['text', 'thought', 'reasoning'].includes(data.event.type)) scheduleLayout();
    }
    if (data.type === 'copied') {
      const button = copying.get(data.id);
      copying.delete(data.id);
      if (button) {
        const feedback = data.ok ? 'Copied' : 'Copy failed';
        const description = button.getAttribute('aria-label')!;
        if (button.dataset.label) button.textContent = feedback;
        else {
          button.replaceChildren(templateIcon(data.ok ? 'success-icon' : 'failure-icon'));
          button.setAttribute('aria-label', feedback);
          button.title = feedback;
        }
        setTimeout(() => {
          if (button.dataset.label) button.textContent = button.dataset.label;
          else {
            button.replaceChildren(templateIcon('copy-icon'));
            button.setAttribute('aria-label', description);
            button.title = description;
          }
          button.disabled = false;
        }, 1100);
      }
    }
    if (data.type === 'sent' || data.type === 'sendFailed') {
      byId<HTMLButtonElement>('pane-close').disabled = Boolean(state?.working);
      if (data.type === 'sent') {
        setComposerNotice('');
        if (draft.value.trim() === data.text) draft.value = '';
        images = images.filter(image => !pendingImages.includes(image));
        files = files.filter(file => !pendingFiles.includes(file));
        renderAttachments();
        saveDraft();
      }
      pendingImages = [];
      pendingFiles = [];
      sending = false;
      updateSend();
    }
    if (data.type === 'focus' && controls.active() && !paused) draft.focus({ preventScroll: true });
    if (data.type === 'find' && controls.active() && !paused) find.open();
  }, { signal });

  function flushPending() {
    if (pendingHistory && state) renderState(state);
    pendingHistory = false;
    for (const event of pendingEvents) renderEvent(event, true);
    pendingEvents = [];
  }

  let beforePause: ReadingPosition | undefined;
  let indexBeforePause = 0;
  return {
    session: () => sessionId,
    focus: () => { if (!paused) (sessionId ? draft : filter).focus({ preventScroll: true }); },
    layout(suspend, multi, split, maximized) {
      if (suspend && !paused) {
        indexBeforePause = main.scrollTop;
        if (sessionId && !following) beforePause = readingPosition(main, log);
      }
      canSplit = split;
      shell.classList.toggle('multi', multi);
      const compact = multi && !maximized;
      if (compact !== shell.classList.contains('compact')) {
        shell.classList.toggle('compact', compact);
        draft.rows = compact ? 1 : 2;
        draft.placeholder = compact ? 'Message…' : 'Message Freehand';
      }
      shell.classList.toggle('maximized', maximized);
      shell.classList.toggle('folded-pane', suspend);
      byId('pane-split').hidden = !canSplit;
      for (const [id, label] of [['pane-collapse', suspend ? 'Expand pane' : 'Collapse pane'],
        ['pane-maximize', maximized ? 'Restore panes' : 'Maximize pane']]) {
        byId(id).title = label;
        byId(id).setAttribute('aria-label', label);
      }
      if (paused === suspend) return;
      paused = suspend;
      if (paused) {
        outline.close(); find.close(false);
        root.querySelectorAll<HTMLElement>(':popover-open').forEach(el => el.hidePopover());
        clearTimeout(elapsedTimer);
      } else {
        unread = false;
        resumeReading();
        scheduleStreamPaint();
        if (!sessionId) main.scrollTop = indexBeforePause;
        else if (following) scrollToEnd();
        else restoreReading(main, log, beforePause);
        beforePause = undefined;
        showElapsed(); loadModels(); requestImages(); scheduleLayout();
      }
      updateBadge();
    },
    dispose() {
      flushDrafts();
      if (sessionId) {
        if (following) chatPositions.delete(sessionId);
        else chatPositions.set(sessionId, beforePause ?? readingPosition(main, log));
        draftImages.set(sessionId, images); draftFiles.set(sessionId, files);
      }
      find.close(false); outline.close();
      clearTimeout(retryTimer); clearTimeout(badgeTimer); clearTimeout(elapsedTimer); clearTimeout(searchTimer); clearTimeout(filesTimer);
      clearStreamPaint();
      cancelAnimationFrame(pickerFrame); cancelAnimationFrame(layoutFrame);
      pageObserver.disconnect(); visibleImages.disconnect(); composerObserver.disconnect(); sizeObserver.disconnect();
    },
  };
}

workspace(mount, message => api.postMessage(message));
