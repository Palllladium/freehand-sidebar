import panelCss from '../media/panel.css';
import { initialLayout, maxPanes, PaneSize, resizePair, validLayout } from './workspace';

export interface PaneControls {
  key: number;
  root: ShadowRoot;
  signal: AbortSignal;
  active(): boolean;
  split(mode: 'sessions' | 'new' | 'open', id?: string): void;
  focusSession(id: string): boolean;
  post(message: FreehandRequest, session?: string): void;
}
export interface ChatView {
  session(): string | undefined;
  focus(): void;
  layout(paused: boolean, multi: boolean, canSplit: boolean, maximized: boolean): void;
  dispose(): void;
}

// One webview and script bundle. Shadow roots isolate element IDs, labels,
// popovers and event handlers without loading additional browsing contexts.
export function workspace(mount: (controls: PaneControls) => ChatView, send: (msg: object) => void) {
  const stack = document.getElementById('workspace')!;
  const template = document.getElementById('pane-template') as HTMLTemplateElement;
  // A <link> inside a shadow root does not block paint, even if cached. Parse
  // the bundled sheet once and attach it before any pane content can appear.
  const stylesheet = new CSSStyleSheet();
  stylesheet.replaceSync(panelCss);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet];
  const views = new Map<number, { host: HTMLElement; chat: ChatView; lifetime: AbortController }>();
  let layout = initialLayout();
  let serial = 0;
  const row = (key: number) => layout.rows.find(r => r.key === key)!;
  function save(opening?: number) { send({ type: 'layout', layout, opening }); }
  function activate(key: number) {
    if (!views.has(key) || layout.active === key || !row(key) || row(key).collapsed || layout.maximized !== undefined) return;
    layout.active = key;
    for (const [k, view] of views) view.host.classList.toggle('active', k === key);
    save();
  }
  function focusSession(id: string) {
    for (const [key, view] of views) {
      if (view.chat.session() !== id) continue;
      if (layout.maximized !== key) layout.maximized = undefined;
      row(key).collapsed = false;
      layout.active = key;
      sync();
      view.chat.focus();
      return true;
    }
    return false;
  }
  function split(key: number, mode: 'new' | 'sessions' | 'open', id?: string) {
    if (id && focusSession(id)) return;
    if (layout.rows.length >= maxPanes || !views.has(key)) return;
    const next = ++serial;
    layout.rows.splice(layout.rows.indexOf(row(key)) + 1, 0, { key: next, collapsed: false, weight: 1 });
    layout.active = next;
    layout.maximized = undefined;
    sync(true, mode === 'sessions' ? undefined : next);
    if (mode === 'sessions') views.get(next)?.chat.focus();
    else send(mode === 'open' ? { type: 'open', pane: next, id } : { type: 'new', pane: next });
  }
  function toggle(key: number, operation: 'collapse' | 'maximize' | 'close') {
    if (layout.rows.length === 1) return;
    const item = row(key);
    if (operation === 'maximize') {
      layout.maximized = layout.maximized === key ? undefined : key;
      layout.active = key;
      item.collapsed = false;
    } else {
      layout.maximized = undefined;
      if (operation === 'close') layout.rows.splice(layout.rows.indexOf(item), 1);
      else {
        item.collapsed = !item.collapsed;
        if (!item.collapsed) layout.active = key;
      }
      if (!row(layout.active) || row(layout.active).collapsed) {
        const fallback = layout.rows.find(r => !r.collapsed) ?? layout.rows.find(r => r !== item)!;
        fallback.collapsed = false;
        layout.active = fallback.key;
      }
    }
    sync();
    views.get(layout.active)?.chat.focus();
  }
  function create(key: number, before?: HTMLElement) {
    const host = document.createElement('section');
    host.className = 'chat-pane';
    host.dataset.pane = String(key);
    const root = host.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [stylesheet];
    root.append(template.content.cloneNode(true));
    if (views.size) {
      // Splitting an existing workspace does not restart the WSL server.
      root.getElementById('connection-status')!.textContent = 'Opening…';
      root.getElementById('connection')!.classList.add('opening-pane');
    }
    stack.insertBefore(host, before ?? null);
    const lifetime = new AbortController();
    const chat = mount({ key, root, signal: lifetime.signal, active: () => layout.active === key,
      split: (mode, id) => split(key, mode, id), focusSession,
      post: (msg, session) => { if (!lifetime.signal.aborted) send({ ...msg, pane: key, target: session }); },
    });
    for (const op of ['collapse', 'maximize', 'close'] as const) {
      root.getElementById('pane-' + op)!.onclick = () => toggle(key, op);
    }
    root.getElementById('session-title')!.ondblclick = () => toggle(key, 'maximize');
    root.querySelector<HTMLElement>('.topbar')!.addEventListener('click', event => {
      if (row(key)?.collapsed && !(event.target as Element).closest('button')) toggle(key, 'collapse');
    });
    host.addEventListener('focusin', () => activate(key));
    host.addEventListener('pointerdown', () => activate(key), true);
    views.set(key, { host, chat, lifetime });
  }
  function separator(a: PaneSize, b: PaneSize) {
    const bar = document.createElement('div');
    bar.className = 'splitter'; bar.tabIndex = 0;
    bar.setAttribute('role', 'separator');
    bar.setAttribute('aria-label', 'Resize chat panes');
    bar.setAttribute('aria-orientation', 'horizontal');
    bar.title = 'Drag or use ↑ / ↓ to resize · Double-click to balance';
    const first = views.get(a.key)!.host, second = views.get(b.key)!.host;
    let drag: { y: number; height: number; total: number } | undefined;
    function resize(height: number, total: number) {
      const limit = Math.min(154, total / 2);
      resizePair(a, b, Math.min(total - limit, Math.max(limit, height)) / total);
      first.style.flexGrow = String(a.weight);
      second.style.flexGrow = String(b.weight);
      bar.setAttribute('aria-valuenow', String(Math.round(100 * a.weight / (a.weight + b.weight))));
    }
    bar.onpointerdown = e => {
      if (e.button !== 0) return;
      bar.setPointerCapture(e.pointerId);
      drag = { y: e.clientY, height: first.offsetHeight, total: first.offsetHeight + second.offsetHeight };
    };
    bar.onpointermove = e => { if (drag) resize(drag.height + e.clientY - drag.y, drag.total); };
    bar.onlostpointercapture = () => { drag = undefined; save(); };
    bar.ondblclick = () => { for (const r of layout.rows) r.weight = 1; sync(); };
    bar.onkeydown = e => {
      if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      resize(first.offsetHeight + (e.key === 'ArrowUp' ? -24 : 24), first.offsetHeight + second.offsetHeight);
      save();
    };
    bar.setAttribute('aria-valuenow', String(Math.round(100 * a.weight / (a.weight + b.weight))));
    second.before(bar);
  }
  function sync(persist = true, opening?: number) {
    for (const [key, view] of views) {
      if (row(key)) continue;
      view.lifetime.abort(); view.chat.dispose(); view.host.remove(); views.delete(key);
    }
    stack.querySelectorAll('.splitter').forEach(el => el.remove());
    const rows = layout.rows;
    // Insert only new roots. Reparenting an existing pane loses focus and scroll offsets.
    for (let i = rows.length - 1; i >= 0; i--) {
      const { key } = rows[i];
      serial = Math.max(key, serial);
      if (!views.has(key)) create(key, views.get(rows[i+1]?.key)?.host);
    }
    let previous: PaneSize | undefined;
    for (const r of rows) {
      const view = views.get(r.key)!;
      const hidden = layout.maximized !== undefined && layout.maximized !== r.key;
      const multi = rows.length > 1;
      const { host } = view;
      host.classList.toggle('active', r.key === layout.active);
      host.classList.toggle('multi', multi);
      if (!hidden) host.hidden = false;
      host.style.flexGrow = String(r.weight);
      view.chat.layout(hidden || r.collapsed, multi, rows.length < maxPanes, layout.maximized === r.key);
      host.classList.toggle('collapsed', r.collapsed);
      if (hidden) host.hidden = true;
      if (r.collapsed || hidden) continue;
      if (previous) separator(previous, r);
      previous = r;
    }
    if (persist) save(opening);
  }
  window.addEventListener('message', ({ data }) => {
    if (data.type !== 'layout' || !validLayout(data.layout)) return;
    layout = data.layout;
    sync(false);
  });
  document.addEventListener('keydown', e => {
    if (views.get(layout.active)?.host.shadowRoot?.querySelector('dialog[open]')) return;
    if (!e.altKey || !e.shiftKey || !['ArrowUp', 'ArrowDown'].includes(e.key) || layout.rows.length < 2) return;
    const rows = layout.rows;
    const i = rows.indexOf(row(layout.active));
    const next = rows[(i + (e.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length];
    e.preventDefault();
    next.collapsed = false;
    layout.active = next.key;
    if (layout.maximized !== undefined) layout.maximized = next.key;
    sync(); views.get(next.key)?.chat.focus();
  });
  sync(false);
  send({ type: 'ready' });
}
