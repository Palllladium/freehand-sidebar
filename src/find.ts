export function setupFind(root: ShadowRoot, log: HTMLElement, draft: HTMLTextAreaElement, filter: HTMLInputElement) {
  const bar = root.getElementById('chat-find')!;
  const input = root.getElementById('find-text') as HTMLInputElement;
  const count = root.getElementById('find-count')!;
  const prev = root.getElementById('find-prev') as HTMLButtonElement;
  const next = root.getElementById('find-next') as HTMLButtonElement;
  // The HighlightRegistry belongs to the whole document, including all shadow roots.
  const all = CSS.highlights.get('chat-match') ?? new Highlight();
  const current = CSS.highlights.get('current-match') ?? new Highlight();
  CSS.highlights.set('chat-match', all);
  CSS.highlights.set('current-match', current);
  let selected: Range | undefined;
  let matches: Range[] = [];
  function resetMatches() {
    for (const match of matches) all.delete(match);
    if (selected) current.delete(selected);
    selected = undefined;
    matches = [];
  }
  let index = 0;
  let timer: ReturnType<typeof setTimeout>;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => refresh(false), 120);
  });

  function select(position: number, scroll: boolean) {
    index = matches.length ? (position + matches.length) % matches.length : 0;
    prev.disabled = next.disabled = !matches.length;
    count.textContent = input.value ? `${matches.length ? index + 1 : 0}/${matches.length}` : '';
    if (selected) current.delete(selected);
    const range = selected = matches[index];
    if (!range) return;
    current.add(range);
    if (scroll) {
      const element = range.startContainer.parentElement!;
      for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
        if (parent.classList.contains('folded')) parent.classList.remove('folded');
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      }
      element.scrollIntoView({ block: 'center', inline: 'nearest' });
      const main = log.closest('main')!;
      const rect = range.getBoundingClientRect();
      const viewport = main.getBoundingClientRect();
      if (rect.top < viewport.top || rect.bottom > viewport.bottom) {
        main.scrollTop += rect.top - viewport.top - viewport.height / 2;
      }
    }
  }

  function refresh(scroll: boolean) {
    resetMatches();
    if (input.value) {
      const query = new RegExp(input.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
      const walker = document.createTreeWalker(log, NodeFilter.SHOW_TEXT);
      let block: Element | null = null;
      let text = '';
      let nodes: { node: Node; start: number }[] = [];
      function collect() {
        let first = 0;
        let last = 0;
        for (const match of text.matchAll(query)) {
          const end = match.index + match[0].length;
          while (nodes[first + 1]?.start <= match.index) first++;
          while (nodes[last + 1]?.start < end) last++;
          const range = new Range();
          range.setStart(nodes[first].node, match.index - nodes[first].start);
          range.setEnd(nodes[last].node, end - nodes[last].start);
          matches.push(range);
          all.add(range);
        }
        text = '';
        nodes = [];
      }
      for (let item = walker.nextNode(); item; item = walker.nextNode()) {
        const parent = item.parentElement!;
        if (parent.closest('annotation, [hidden], .message-head, .code-bar, .activity-toggle, .reply-actions, .formula button')) continue;
        if (parent.closest('.expand-items')) continue;
        const container = parent.closest('p,li,pre,td,th,div,summary,h1,h2,h3,h4,h5,h6');
        if (block !== container) collect();
        block = container;
        nodes.push({ node: item, start: text.length });
        text += item.textContent;
      }
      collect();
    }
    select(scroll ? 0 : Math.min(index, matches.length - 1), scroll);
  }

  function close(focus = true) {
    if (bar.hidden) return;
    bar.hidden = true;
    observer.disconnect();
    clearTimeout(timer);
    resetMatches();
    if (focus) draft.focus({ preventScroll: true });
  }

  function open() {
    if (!filter.closest('[hidden]')) {
      filter.focus();
      filter.select();
      return;
    }
    if (log.closest('[hidden]')) return;
    bar.hidden = false;
    input.focus();
    input.select();
    refresh(true);
    observer.observe(log, { childList: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden'] });
  }

  root.addEventListener('keydown', e => {
    const event = e as KeyboardEvent;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyF') {
      event.preventDefault();
      open();
    } else if (!bar.hidden && event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });
  input.addEventListener('input', () => refresh(true));
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') select(index + (event.shiftKey ? -1 : 1), true);
  });
  prev.addEventListener('click', () => select(index - 1, true));
  next.addEventListener('click', () => select(index + 1, true));
  root.getElementById('find-close')!.addEventListener('click', () => close());
  return { open, close, search(text: string) { input.value = text; open(); } };
}
