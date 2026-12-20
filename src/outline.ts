// Use rendered Markdown headings, not lines beginning with '#'. Occurrences are distinct even for equal text.
export function setupOutline(root: ShadowRoot, signal: AbortSignal, log: HTMLElement, main: HTMLElement, search: (text: string) => void,
  docked: boolean, saveDock: (value: boolean) => void) {
  const get = (id: string) => root.getElementById(id)!;
  const panel = get('inspector');
  const input = get('outline-filter') as HTMLInputElement;
  const list = get('inspector-list');
  const wide = matchMedia('(min-width: 930px)');
  const pin = get('dock');
  let targets: HTMLElement[] = [];
  let buttons: HTMLButtonElement[] = [];
  let active: HTMLButtonElement | undefined;
  let timer: ReturnType<typeof setTimeout>;

  function layout() {
    pin.setAttribute('aria-pressed', String(docked));
    root.querySelector('.pane-shell')!.classList.toggle('docked', !panel.hidden && docked && wide.matches);
  }
  wide.addEventListener('change', layout, { signal });
  pin.onclick = () => { docked = !docked; saveDock(docked); layout(); };
  function close(focus = false) {
    if (panel.hidden) return;
    panel.hidden = true;
    if (focus) get('outline').focus({ preventScroll: true });
    layout();
    list.replaceChildren();
    targets = []; buttons = []; active = undefined;
    clearTimeout(timer);
  }
  function track() {
    if (!targets.length || panel.hidden) return;
    const line = main.getBoundingClientRect().top + 46;
    let low = 0, high = targets.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (targets[middle].getBoundingClientRect().top < line) low = middle + 1;
      else high = middle;
    }
    const button = buttons[Math.max(0, low - 1)];
    if (button === active) return;
    active?.removeAttribute('aria-current');
    active = button;
    active?.setAttribute('aria-current', 'location');
  }
  main.addEventListener('scroll', track, { passive: true });
  function render() {
    if (panel.hidden) return;
    const query = input.value.toLowerCase().trim();
    const selection = list.scrollTop;
    const previous = buttons.indexOf(root.activeElement as HTMLButtonElement);
    targets = []; buttons = [];
    const fragment = document.createDocumentFragment();
    let request = '';
    for (const target of log.querySelectorAll<HTMLElement>('.user, .message :is(h1,h2,h3,h4,h5,h6)')) {
      const user = target.classList.contains('user');
      const text = (user ? target.children[1]?.textContent : target.textContent)?.trim() || 'Attachment';
      if (user) request = text.split('\n', 1)[0].slice(0, 100);
      if (!text.toLowerCase().includes(query)) continue;
      const button = document.createElement('button');
      button.className = user ? 'choice request' : 'choice heading';
      button.title = user ? text : `${request} · ${text}`;
      const label = document.createElement('span');
      label.textContent = text.split('\n', 1)[0].slice(0, 140);
      if (query && !user && request) {
        const parent = document.createElement('small');
        parent.textContent = request;
        label.prepend(parent);
      }
      button.append(label);
      if (target.dataset.time) button.append(target.dataset.time);
      button.onclick = () => {
        if (!docked || !wide.matches) close();
        for (let parent = target.parentElement; parent; parent = parent.parentElement) {
          if (parent instanceof HTMLDetailsElement) parent.open = true;
          if (parent.classList.contains('folded')) parent.classList.remove('folded');
        }
        target.scrollIntoView({ block: 'start' });
        target.classList.add('located');
        setTimeout(() => target.classList.remove('located'), 1400);
      };
      fragment.append(button); targets.push(target); buttons.push(button);
    }
    if (!targets.length) fragment.append('No matching requests or headings.');
    if (query) {
      const find = document.createElement('button');
      find.className = 'secondary'; find.textContent = 'Find in loaded text';
      find.onclick = () => { close(); search(input.value.trim()); };
      fragment.append(find);
    }
    list.replaceChildren(fragment);
    list.scrollTop = selection;
    buttons[previous]?.focus({ preventScroll: true });
    track();
  }
  input.oninput = render;
  input.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) {
      if (buttons.length) buttons[0].click();
      else list.querySelector('button')?.click();
    }
  };
  panel.onkeydown = event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const index = buttons.indexOf(root.activeElement as HTMLButtonElement);
    buttons[Math.max(0, index + (event.key === 'ArrowDown' ? 1 : -1))]?.focus();
  };
  get('outline').onclick = () => {
    if (!panel.hidden) return close(true);
    panel.hidden = false;
    layout();
    input.value = '';
    render();
    input.focus();
  };
  get('close-inspector').onclick = () => close(true);
  get('jump-latest').onclick = () => { close(); get('latest').click(); };
  root.addEventListener('keydown', e => {
    const event = e as KeyboardEvent;
    if (event.key === 'Escape' && !root.querySelector('dialog[open], :popover-open') && !event.defaultPrevented) close(true);
  });
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !(wide.matches && docked) && !event.composedPath().includes(panel) && !event.composedPath().includes(get('outline'))) close();
  }, { signal });
  return { close, changed() {
    if (panel.hidden) return;
    clearTimeout(timer); timer = setTimeout(render, 160);
  } };
}
