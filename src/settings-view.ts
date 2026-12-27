import { limits, validLimit } from './choices';

type Tab = 'advanced' | 'health' | 'storage' | 'project' | 'tasks' | 'skills' | 'mcp' | 'connections';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') {
  const item = document.createElement(tag);
  item.textContent = text;
  item.className = className;
  return item;
}

function activityStatus(row: ActivityRow) {
  if (!row.busy) return row.status;
  const step = row.doing;
  if (typeof step === 'string') return step || 'Running';
  // Freehand can send a raw shell command in `text`; only show the stage and human label here.
  return [step?.kind || 'Running', step?.label].filter(Boolean).join(' · ');
}

interface SettingsHost {
  folderColor(path: string): string;
  postMessage(message: FreehandRequest): void;
  current(): FreehandViewState | undefined;
  copy(text: string, description: string): HTMLButtonElement;
  skillsChanged(): void;
  showBranch(id: string, branch: string): void;
}

export function setupSettings(host: SettingsHost, root: ShadowRoot, pane: number, signal: AbortSignal) {
  const dialog = root.querySelector<HTMLDialogElement>('#preferences')!;
  const container = root.getElementById('settings-body')!;
  const tabs = [...dialog.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  let selected: Tab = 'skills';
  let seq = Date.now();
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  function request<T>(operation: SettingsAction): Promise<T> {
    return new Promise((resolve, reject) => {
      pending.set(++seq, { resolve: value => resolve(value as T), reject });
      host.postMessage({ type: 'settings', seq, operation });
    });
  }
  window.addEventListener('message', ({ data }) => {
    if ((data.pane ?? 0) !== pane || data.type !== 'settingsResult') return;
    const job = pending.get(data.seq);
    if (!job) return;
    pending.delete(data.seq);
    if (data.error) job.reject(new Error(data.error));
    else job.resolve(data.result);
  }, { signal });

  const sections = new Map<Tab, HTMLElement>();
  const summaries = new Map<string, { at: number; value: Promise<ProjectGit> }>();
  function git(id: string, force: boolean) {
    const hit = summaries.get(id);
    if (!force && hit && Date.now() - hit.at < 30000) return hit.value;
    if (summaries.size > 12) summaries.clear();
    const value = request<ProjectGit>({ action: 'git', id });
    summaries.set(id, { at: Date.now(), value });
    void value.catch(() => { if (summaries.get(id)?.value === value) summaries.delete(id); });
    return value;
  }
  function open(tab = selected) {
    if (selected !== tab) container.scrollTop = 0;
    selected = tab;
    if (!dialog.open) dialog.showModal();
    tabs.forEach(item => item.setAttribute('aria-pressed', String(item.dataset.tab === tab)));
    for (const [key, section] of sections) section.hidden = key !== tab;
    if (!sections.has(tab)) {
      const section = element('section');
      section.dataset.page = tab;
      sections.set(tab, section);
      container.append(section);
      setupSection(tab, section, host, dialog, request, git, root);
    }
  }
  tabs.forEach((item, index) => {
    item.onclick = () => open(item.dataset.tab as Tab);
    item.onkeydown = event => {
      const columns = getComputedStyle(item.parentElement!).gridTemplateColumns.split(' ').length;
      const delta = ({ ArrowRight: 1, ArrowLeft: -1, ArrowUp: -columns, ArrowDown: columns } as Record<string, number>)[event.key];
      if (!delta) return;
      event.preventDefault();
      const next = tabs[(index + delta + tabs.length) % tabs.length];
      next.focus(); next.click();
    };
  });
  root.getElementById('settings-close')!.onclick = () => dialog.close();
  dialog.onclose = () => { if (!dialog.open) { sections.clear(); container.replaceChildren(); } };
  return { open, request, reset() { dialog.close(); sections.clear(); container.replaceChildren(); summaries.clear(); } };
}

// Each tab owns its DOM and in-flight work. Late responses cannot overwrite another tab or its edits.
function setupSection(tab: Tab, section: HTMLElement, host: SettingsHost, dialog: HTMLDialogElement,
  request: <T>(op: SettingsAction) => Promise<T>, git: (id: string, force: boolean) => Promise<ProjectGit>, root: ShadowRoot) {
  const body = element('div', '', 'settings-content');
  const status = element('div', '', 'settings-status');
  status.setAttribute('role', 'status');
  section.append(body, status);
  async function run(action: () => void | Promise<void>) {
    if (body.inert) return;
    status.textContent = '';
    body.inert = true;
    section.setAttribute('aria-busy', 'true');
    const timer = setTimeout(() => { if (!body.childElementCount) status.textContent = 'Loading…'; }, 250);
    try { await action(); status.textContent = ''; }
    catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not update settings.';
      if (!body.childElementCount) body.append(button('Retry', load));
      if (section.isConnected && !section.hidden) status.scrollIntoView({ block: 'nearest' });
    } finally { clearTimeout(timer); body.inert = false; section.removeAttribute('aria-busy'); }
  }

  function icon(name: string) {
    return root.querySelector<HTMLTemplateElement>(`#${name}-icon`)!.content.cloneNode(true);
  }

  function button(label: string, action: () => void | Promise<void>, style = 'secondary') {
    const item = element('button', label, style);
    if (style === 'setting-link') item.title = label;
    const back = style !== 'setting-link' && label === 'Back';
    if (back || (style !== 'setting-link' && /^(Add|New) /.test(label))) {
      item.prepend(icon(back ? 'back' : 'plus'));
    }
    if (back || (style !== 'setting-link' && ['Cancel', 'Revert', 'Reset to Auto'].includes(label))) item.classList.add('quiet');
    item.type = 'button';
    item.onclick = () => void run(action);
    return item;
  }

  function field(label: string, input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
    const row = element('label', label);
    row.append(input);
    body.append(row);
  }

  function input(label: string, value = '', type = 'text') {
    const box = element('input');
    box.type = type;
    box.autocomplete = 'off';
    box.value = value;
    field(label, box);
    return box;
  }

  function actions(...items: HTMLElement[]) {
    const row = element('div', '', 'settings-actions');
    if (items.some(item => item.classList.contains('primary')) && !items.some(item => item.matches('h3')))
      row.classList.add('form-actions');
    row.append(...items);
    body.append(row);
    return row;
  }

  function entry(name: string, detail: string, ...buttons: HTMLButtonElement[]) {
    const item = element('div', '', 'settings-entry');
    item.append(element('strong', name, 'entry-title'));
    if (detail) item.append(element('small', detail));
    if (buttons.length) item.append(actions(...buttons));
    body.append(item);
    return item;
  }

  function badge(card: HTMLElement, text: string) {
    card.querySelector('.entry-title')!.append(element('span', text, 'badge'));
  }

  function pathLine(target: HTMLElement, value: string, description: string) {
    const path = element('span', '', 'path-tail');
    path.append(element('bdi', value));
    path.title = value;
    target.className = 'server-target';
    target.replaceChildren(path, host.copy(value, description));
  }

  async function save(operation: SettingsAction) {
    await request(operation);
    if (tab === 'skills') host.skillsChanged();
    await load();
  }

  function remove(name: string, operation: SettingsAction) {
    return button('Remove', () => {
      body.replaceChildren(element('p', `Remove “${name}” from Freehand?`));
      actions(button('Cancel', load), button('Remove', () => save(operation), 'danger secondary'));
    }, 'secondary danger');
  }

  function editSkill(skill?: SkillEntry, imported = '') {
    body.replaceChildren();
    const guessed = imported.match(/^name:\s*["']?([\w.-]+)/m)?.[1];
    const name = input('Skill folder', skill?.name ?? guessed ?? '');
    name.disabled = !!skill;
    const text = element('textarea');
    text.spellcheck = false;
    text.value = skill?.text ?? (imported || '---\nname: \ndescription: \n---\n\n');
    text.className = 'skill-editor';
    field('SKILL.md', text);
    actions(button('Cancel', load), button('Save skill', () => {
      const header = text.value.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
      if (!/^name:[ \t]*\S/m.test(header) || !/^description:[ \t]*\S/m.test(header)) {
        throw new Error('Include name and description in the SKILL.md header.');
      }
      if (!/^[a-zA-Z0-9][\w.-]{0,80}$/.test(name.value)) throw new Error('Enter a valid skill folder name.');
      return save({ action: 'saveSkill', name: name.value, text: text.value, previous: skill?.text });
    }, 'primary'));
  }

  function listSkills(items: SkillEntry[]) {
    const file = element('input');
    file.type = 'file';
    file.accept = '.md';
    file.hidden = true;
    file.onchange = () => void run(async () => {
      const selected = file.files?.[0];
      if (!selected) return;
      if (selected.size > 1_000_000) throw new Error('SKILL.md exceeds 1 MB.');
      editSkill(undefined, await selected.text());
    });
    const browse = element('button', 'Import SKILL.md', 'secondary');
    browse.onclick = () => file.click();
    if (!items.length) {
      const empty = element('div', '', 'skill-empty');
      empty.append(icon('note'),
        element('h3', 'No personal skills yet'), element('small', 'Create reusable instructions or import a SKILL.md file.'));
      body.append(empty);
    }
    const toolbar = actions(browse, button('New skill', () => editSkill(), 'primary'), file);
    toolbar.classList.remove('form-actions');
    toolbar.classList.add('skill-actions');
    for (const skill of items) {
      entry(skill.name, skill.text.match(/^description:[ \t]*(.+)$/m)?.[1] || skill.path,
        button('Edit', () => editSkill(skill)), remove(skill.name, { action: 'removeSkill', name: skill.name }));
    }
  }

  function editServer(server?: ServerEntry) {
    body.replaceChildren();
    const name = input('Server name', server?.name);
    name.disabled = !!server;
    const target = input('WSL command or HTTP(S) URL');
    target.placeholder = server?.target ?? 'https://example.org/mcp';
    const pairs = input('Environment variables or HTTP headers', '', 'password');
    pairs.placeholder = 'NAME="value"';
    if (server) body.append(element('small', 'Re-enter the entire command or URL and all headers or environment variables. Replacing clears omitted settings.'));
    actions(button('Cancel', load), button(server ? 'Replace server' : 'Add server', () => {
      if (!/^[a-zA-Z0-9][\w.-]{0,127}$/.test(name.value) || !target.value.trim()) throw new Error('Enter a valid name and target.');
      return save({ action: 'saveServer', name: name.value, target: target.value.trim(), pairs: pairs.value, replace: !!server });
    }, 'primary'));
  }

  function pageHeader(title: string, back: () => void | Promise<void>) {
    body.replaceChildren();
    actions(button('Back', back), element('h3', title)).classList.add('page-header');
    if (!section.hidden) section.parentElement!.scrollTop = 0;
  }

  // Limit both DOM size and panel height even for providers with hundreds of entries.
  function pagedList(rows: [string, string][], placeholder: string) {
    const filter = element('input');
    filter.type = 'search'; filter.placeholder = placeholder;
    filter.setAttribute('aria-label', placeholder);
    const list = element('div', '', 'catalog');
    const footer = element('div', '', 'catalog-pages');
    const size = 5;
    let start = 0;
    const prev = button('Previous', () => { start -= size; draw(); }, 'quiet');
    const next = button('Next', () => { start += size; draw(); }, 'quiet');
    const count = element('span');
    count.setAttribute('aria-live', 'polite');
    footer.append(prev, count, next);
    if (rows.length > size) body.append(filter);
    body.append(list, footer);
    function draw() {
      const q = filter.value.trim().toLowerCase();
      const hits = q ? rows.filter(row => row.some(value => value?.toLowerCase().includes(q))) : rows;
      list.replaceChildren();
      for (const [name, detail] of hits.slice(start, start + size)) {
        const row = element('div');
        row.append(element('strong', name));
        if (detail) row.append(element('small', detail));
        list.append(row);
      }
      if (!hits.length) list.append(element('small', 'No results.'));
      list.scrollTop = 0;
      prev.disabled = !start; next.disabled = start + size >= hits.length;
      count.textContent = `${start + 1}–${Math.min(start + size, hits.length)} of ${hits.length}`;
      footer.hidden = hits.length <= size;
    }
    filter.oninput = () => { start = 0; draw(); };
    draw();
  }

  function listServers(items: ServerEntry[]) {
    actions(element('h3', `MCP servers · ${items.length}`), button('Add MCP server', () => editServer(), 'primary'));
    if (!items.length) body.append(element('p', 'No MCP servers configured.'));
    for (const server of items) {
      const name = server.name;
      const card = entry(name, server.target, button('Check tools', async () => {
        const tools = await request<FreehandCommand[]>({ action: 'tools', name });
        pageHeader(`${name} · ${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}`, load);
        pagedList(tools.map(tool => [tool.name, tool.description]), 'Find a tool');
      }), button('Replace', () => editServer(server)), remove(name, { action: 'removeServer', name }));
      const http = server.kind === 'url';
      card.querySelector('.entry-title')!.prepend(icon(http ? 'plug' : 'terminal'));
      badge(card, http ? 'HTTP' : 'Command');
      const target = card.querySelector('small');
      if (target) {
        pathLine(target, server.target, 'Copy server target');
        target.title = 'Only the executable or origin is shown and copied. Arguments and URL paths are hidden.';
      }
    }
  }

  function addConnection(preset?: ServicePreset, context?: number) {
    body.replaceChildren();
    const name = input('Connection name', preset?.name);
    const provider = element('select');
    for (const [value, label] of [['openai-chat', 'OpenAI Chat Completions'], ['openai-responses', 'OpenAI Responses'], ['anthropic', 'Anthropic Messages']]) {
      provider.add(new Option(label, value));
    }
    field('Protocol', provider);
    if (preset) provider.value = preset.provider;
    const address = input('API base URL', preset?.address);
    address.placeholder = 'http://localhost:11434/v1';
    const model = input('Default model ID', preset?.model);
    const windowSize = input('Context window (optional)', context ? String(context) : '', 'number');
    const key = preset?.google ? undefined : input('API key (optional for local servers)', '', 'password');
    if (preset?.google) body.append(element('small', 'Requires existing Google Cloud credentials in WSL.'));
    actions(button('Cancel', load), button('Save connection', () => {
      if (!name.value.trim() || !model.value.trim() || !/^https?:\/\//.test(address.value.trim())) throw new Error('Enter a name, API address and model ID.');
      if (/[{}]/.test(address.value)) throw new Error('Replace placeholders in the API address.');
      const size = windowSize.value ? Number(windowSize.value) : undefined;
      if (size !== undefined && (!Number.isInteger(size) || size <= 0 || size > 100_000_000)) throw new Error('Invalid context window.');
      return save({ action: 'addConnection', name: name.value.trim(), provider: provider.value,
        address: address.value.trim(), model: model.value.trim(), key: key?.value.trim() || '', context: size, google: preset?.google });
    }, 'primary'));
  }

  function localServer() {
    pageHeader('Local server', load);
    body.append(element('small', 'Read models from localhost in WSL. No generation.'));
    const box = input('Port', '8100', 'number');
    box.min = '1'; box.max = '65535'; box.required = true;
    const presets = actions();
    for (const [name, port] of [['Basalt', '8100'], ['Ollama', '11434'], ['LM Studio', '1234']]) {
      const chip = button(name, () => { box.value = port; box.dispatchEvent(new Event('input')); }, 'preset-chip');
      box.addEventListener('input', () => chip.setAttribute('aria-pressed', String(box.value === port)));
      presets.append(chip);
    }
    box.dispatchEvent(new Event('input'));
    actions(button('Find models', async () => {
      if (!box.checkValidity()) throw new Error('Use a port from 1 to 65535.');
      const port = Number(box.value);
      const models = await request<LocalModel[]>({ action: 'localModels', port });
      const choose = (item: LocalModel) => addConnection({ name: 'Local · ' + item.id,
        provider: 'openai-chat', model: item.id, address: `http://127.0.0.1:${port}/v1` }, item.context);
      if (models.length === 1) return choose(models[0]);
      pageHeader('Local models', localServer);
      for (const item of models) entry(item.id, `localhost:${port}`, button('Select', () => choose(item)));
    }, 'primary'));
  }

  async function presets() {
    const choices = await request<ServicePreset[]>({ action: 'presets' });
    pageHeader('Presets', load);
    for (const item of choices) entry(item.name, item.address, button('Select', () => addConnection(item)));
  }

  async function signIn(service: Account['id'], start = true) {
    const result = await request<LoginProgress>({ action: start ? 'signIn' : 'checkLogin', service });
    if (result.done) return accounts();
    body.replaceChildren(element('strong', result.opened ? 'Finish sign-in in your browser' : 'Waiting for Freehand'));
    if (result.code) body.append(element('p', 'Device code · ' + result.code));
    actions(button('Back', accounts), button('Check sign-in', () => signIn(service, false)));
  }

  async function accounts() {
    const items = await request<Account[]>({ action: 'accounts' });
    pageHeader('Accounts', load);
    for (const item of items) {
      const service = item.id;
      const buttons = item.present
        ? item.current ? [] : [button('Make default', () => save({ action: 'useAccount', service }))]
        : [button('Sign in', () => signIn(service))];
      entry(item.name, item.present ? item.current ? 'Default for new chats' : 'Signed in' : 'Signed out', ...buttons);
    }
  }

  function modelList(item: ModelProfile) {
    const id = item.id;
    pageHeader(item.name, load);
    const summary = element('small', 'Loading available models…');
    const refresh = button('Refresh', () => modelList(item));
    refresh.disabled = true;
    actions(summary, refresh).classList.add('catalog-state');
    // Never turn live discovery into a saved override just by browsing.
    const edit = button('Custom IDs', () => {
      pageHeader('Custom model IDs', () => modelList(item));
      const box = element('textarea');
      box.spellcheck = false;
      box.value = item.models.join('\n');
      field('One ID per line. Leave empty to follow the service list.', box);
      actions(button('Apply override', () => save({ action: 'modelList', id,
        models: [...new Set(box.value.split('\n').map(line => line.trim()).filter(Boolean))] }), 'primary'));
    }, 'quiet');
    summary.parentElement!.append(edit);
    void request<string[]>({ action: 'discover', id }).then(models => show(models, false), () => show([], true));
    function show(models: string[], failed: boolean) {
      if (!summary.isConnected) return;
      refresh.disabled = false;
      const entries = [...new Set([...models, ...item.models, item.model].filter(Boolean))];
      summary.textContent = models.length ? `${models.length} from service` : failed ? 'Service unavailable · saved IDs only' : 'Saved IDs only';
      pagedList(entries.map(name => [name, [name === item.model && 'Default model', item.models.includes(name) && 'Custom'].filter(Boolean).join(' · ')]), 'Find a model');
    }
  }

  function listConnections(items: ModelProfile[]) {
    actions(element('h3', 'Connections'), button('Add connection', addConnection, 'primary'));
    for (const profile of items) {
      const id = profile.id;
      const buttons = [button('Models', () => modelList(profile))];
      if (!profile.active) buttons.push(button('Make default', () => save({ action: 'activate', id })),
        remove(profile.name, { action: 'removeConnection', id }));
      const card = entry(profile.name, [profile.provider, profile.model].filter(Boolean).join(' · '), ...buttons);
      if (profile.active) badge(card, 'Default');
    }
    const providers = element('div');
    body.append(element('small', 'Changing the default affects new chats only.'),
      element('h3', 'Add a provider', 'section-break'), providers);
    providers.append(link('Local server', 'Basalt, Ollama, LM Studio…', 'terminal', localServer),
      link('Presets', 'Compatible services from Freehand', 'model', presets),
      link('Accounts', 'ChatGPT and GitHub Copilot', 'chat', accounts));
    function link(name: string, detail: string, symbol: string, action: () => void | Promise<void>) {
      const control = button(name, action, 'setting-link');
      control.setAttribute('aria-label', name);
      const caption = element('span');
      caption.append(element('strong', name), element('small', detail));
      control.replaceChildren(icon(symbol), caption);
      return control;
    }
  }

  async function activity() {
    const rows = await request<ActivityRow[]>({ action: 'tasks' });
    rows.sort((a, b) => Number(b.busy) - Number(a.busy) || (b.updated ?? 0) - (a.updated ?? 0));
    const fmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 });
    actions(element('h3', `${rows.filter(row => row.busy).length} running · ${rows.length} chats`), button('Refresh', load));
    const metrics = element('div', '', 'metrics');
    for (const key of ['input', 'output'] as const) {
      const total = rows.reduce((sum, item) => sum + item[key], 0);
      const stat = element('strong', `${key === 'input' ? '↓ Input' : '↑ Output'} · ${Number.isFinite(total) ? fmt.format(total) : '—'}`);
      stat.tabIndex = 0;
      stat.title = Number.isFinite(total) ? total.toLocaleString() : 'Not reported';
      metrics.append(stat);
    }
    const list = element('div');
    body.append(metrics, element('small', 'Estimated tokens · not plan limits'), list);
    for (const row of rows) {
      const link = button(row.title || row.id, () => { dialog.close(); host.postMessage({ type: 'task', id: row.id }); }, 'setting-link');
      link.classList.toggle('task-running', !!row.busy);
      const caption = element('span');
      caption.append(element('strong', link.title), element('small', [activityStatus(row), row.model,
        Number.isFinite(row.input) && `↓ ${fmt.format(row.input)}`, Number.isFinite(row.output) && `↑ ${fmt.format(row.output)}`,
        Number.isFinite(row.commands) && `${row.commands} commands`].filter(Boolean).join(' · ')));
      link.replaceChildren(caption);
      list.append(link);
    }
  }

  async function serverInfo() {
    const info = await request<HealthInfo>({ action: 'health', refresh: !!body.childElementCount });
    actions(element('h3', `Freehand ${info.version}`), button('Refresh', load));
    const metrics = element('div', '', 'metrics');
    metrics.append(element('strong', `${info.terminals} terminals`), element('strong', `${(info.disk_free / 2 ** 30).toFixed(1)} GiB free`));
    const server = entry(`PID ${info.pid}`, info.home);
    server.querySelector('.entry-title')!.prepend(icon('server'));
    badge(server, info.busy ? 'Busy' : 'Idle');
    if (info.home) pathLine(server.querySelector('small')!, info.home, 'Copy Freehand home');
    body.append(metrics);
    if (info.runtime) {
      const links = [button('Update settings', () => host.postMessage({ type: 'runtimeSettings' }))];
      if (info.runtime.issue) links.push(button('View issue', () => host.postMessage({ type: 'runtimeIssue' })));
      entry(info.runtime.title, info.runtime.detail, ...links);
    }
    entry(info.config_ok ? 'Configuration OK' : 'Check config.json', info.git ? 'Git available' : 'Git missing');
    body.append(element('small', `Checked ${new Date().toLocaleTimeString()}`));
  }

  async function storage() {
    const trash = await request<{ id: string; title: string; cwd: string }[]>({ action: 'trash' });
    body.append(element('h3', `Trash · ${trash.length}`),
      element('small', trash.length ? 'Freehand manages retention.' : 'No deleted chats.'));
    const list = element('div');
    if (trash.length) body.append(list);
    for (const row of trash) {
      const item = element('div', '', 'trash-row');
      const caption = element('div');
      const title = element('strong', row.title || row.id);
      title.title = row.title || row.id;
      const path = element('small', row.cwd);
      path.title = row.cwd;
      caption.append(title, path);
      item.append(caption, button('Restore', () => save({ action: 'restore', id: row.id })));
      list.append(item);
    }
    body.append(element('h3', 'Standalone workspaces', 'section-break'), element('small', 'Separate folders for standalone chats. Listing does not delete files.'));
    actions(button('List workspaces', async () => {
      const folders = await request<WorkspaceInfo[]>({ action: 'workspaces' });
      pageHeader('Standalone workspaces', load);
      if (!folders.length) entry('No standalone workspaces', '');
      for (const row of folders) entry(row.owners.map(owner => owner.title).filter(Boolean).join(', ') || 'Workspace',
        `${row.path} · ${row.files} files · ${(row.bytes / 2 ** 20).toFixed(2)} MiB${row.partial ? ' (partial)' : ''}`);
    }));
  }

  async function advanced() {
    const values = await request<Record<string, number>>({ action: 'advanced' });
    body.append(element('small', 'New chats · blank means Auto. Token limits apply to the active connection.'));
    let group: HTMLElement;
    const fields = Object.entries(limits).map(([key, [title, unit, min, max]], index) => {
      if (index === 0 || index === 2) {
        group = element('div', '', 'advanced-group');
        group.append(element('h3', index ? 'Timeouts & retries' : 'Token limits'));
        body.append(group);
      }
      const original = String(values[key] ?? '');
      const box = input(title, original, 'number');
      box.placeholder = 'Auto';
      box.min = String(min); box.max = String(max); box.step = unit === 's' ? 'any' : '1';
      box.title = `${min}–${max} ${unit}`;
      const label = box.parentElement!;
      label.className = 'advanced-field';
      const error = element('span', '', 'danger');
      const control = element('span', '', 'number-control');
      control.append(box);
      if (unit) {
        const suffix = element('span', unit);
        suffix.setAttribute('aria-hidden', 'true');
        control.append(suffix);
      }
      label.append(control, error);
      group.append(label);
      function check() {
        const valid = box.validity.valid && validLimit(key, box.value === '' ? null : Number(box.value));
        label.classList.toggle('changed', box.value !== original);
        error.textContent = valid ? '' : box.title;
        box.setAttribute('aria-invalid', String(!valid));
        return valid;
      }
      box.oninput = check;
      return { key, box, original, check };
    });
    actions(button('Revert', () => { for (const f of fields) { f.box.value = f.original; f.check(); } }),
      button('Reset to Auto', () => { for (const f of fields) { f.box.value = ''; f.check(); } }), button('Save defaults', async () => {
      const changes: Record<string, number | null> = {};
      if (fields.some(f => !f.check())) throw new Error('Check the highlighted field.');
      for (const { key, box } of fields) {
        if (box.value === String(values[key] ?? '')) continue;
        if (!box.checkValidity()) throw new Error(`Check ${key}.`);
        changes[key] = box.value === '' ? null : Number(box.value);
      }
      if (Object.keys(changes).length) await save({ action: 'saveAdvanced', values: changes });
      body.prepend(element('small', 'Defaults saved.'));
    }, 'primary'));
  }

  async function projectInfo() {
    const current = host.current();
    const session = current?.conversation?.state;
    if (!session) { body.append(element('p', 'Open a chat to inspect its project.')); return; }
    const { id, cwd } = session;
    const card = entry(cwd.split('/').filter(Boolean).at(-1) || cwd, cwd);
    if (current?.environment) badge(card, current.environment);
    const folder = element('span', '', host.folderColor(session.project || cwd));
    folder.append(icon('folder'));
    card.querySelector('strong')!.prepend(folder);
    pathLine(card.querySelector('small')!, cwd, 'Copy project path');
    const repo = element('div', '', 'project-git');
    card.append(repo);
    async function summary(force = false) {
      const line = element('div', '', 'git-summary');
      line.append(element('small', 'Reading Git status…'));
      repo.replaceChildren(line);
      try {
        const data = await git(id, force);
        host.showBranch(id, data.repo ? data.branch || 'Detached HEAD' : '');
        const branch = element('span', data.repo ? `${data.branch || 'Detached HEAD'} · ${data.changes ?? '—'} changes` : 'No Git repository detected');
        line.replaceChildren(icon('branch'), branch);
        if (data.repo) repo.append(button('New worktree chat', () => {
          dialog.close(); host.postMessage({ type: 'worktree', id });
        }, 'primary'));
      } catch { line.replaceChildren(element('span', 'Git status unavailable')); }
      const refresh = button('', () => { void summary(true); }, 'icon-button');
      refresh.title = 'Refresh Git';
      refresh.setAttribute('aria-label', refresh.title);
      refresh.append(icon('refresh'));
      line.append(refresh);
    }
    void summary();
    const info = await request<ProjectInfo>({ action: 'project' });
    if (!info.project || info.id !== id) return;
    const { items } = info;
    function edit(index: number) {
      body.replaceChildren();
      const item = items[index];
      const name = input('Script name', item?.name);
      const command = input('WSL command', item?.command);
      actions(button('Cancel', load), button('Save script', () => {
        if (!name.value.trim() || !command.value.trim()) throw new Error('Enter a name and a command.');
        const next = [...items];
        next[index] = { name: name.value.trim(), command: command.value.trim(), setup: item?.setup ?? false };
        return save({ action: 'saveScripts', id, previous: items, items: next });
      }, 'primary'));
    }
    entry('Project scripts', 'Run reusable commands in this project.', button('New script', () => edit(items.length)));
    items.forEach((item, index) => entry(item.name, item.command,
      button('Run', () => { dialog.close(); host.postMessage({ type: 'runScript', id, index }); }),
      button('Edit', () => edit(index)), remove(item.name, { action: 'saveScripts', id, previous: items,
        items: items.filter((_, n) => n !== index) })));
  }

  async function load() {
    const scroller = section.parentElement!;
    const scroll = scroller.scrollTop;
    if (tab === 'health' || tab === 'tasks') {
      const previous = [...body.childNodes];
      try {
        if (tab === 'health') await serverInfo();
        else await activity();
        for (const child of previous) child.remove();
        if (!section.hidden) scroller.scrollTop = scroll;
      } catch (error) {
        if (previous.length) throw new Error('Refresh failed. Showing previous data.', { cause: error });
        throw error;
      }
      return;
    }
    body.replaceChildren();
    if (!section.hidden) scroller.scrollTop = 0;
    if (tab === 'advanced') await advanced();
    else if (tab === 'storage') await storage();
    else if (tab === 'project') await projectInfo();
    else if (tab === 'skills') listSkills(await request({ action: 'skills' }));
    else if (tab === 'mcp') listServers(await request({ action: 'mcp' }));
    else listConnections(await request({ action: 'connections' }));
  }
  void run(load);
}
