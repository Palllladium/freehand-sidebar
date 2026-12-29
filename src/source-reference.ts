export function sourceReference(value: string, explicit = false) {
  if (value.length > 2000 || /[\x00-\x1f]/.test(value)) return;
  if (/^file:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname || !url.pathname.startsWith('/') || url.search) return;
      value = decodeURIComponent(url.pathname).replace(/^\/(?=[A-Za-z]:\/)/, '') + decodeURIComponent(url.hash);
      explicit = true;
    } catch { return; }
  } else if (explicit) {
    try { value = decodeURIComponent(value); } catch { /* A bare filename may contain a literal percent sign. */ }
  }
  if (/[\x00-\x1f]/.test(value)) return;
  // Named Markdown fragments are navigation targets, never part of a filename.
  // Leave numeric GitHub line links to the existing parser below.
  let anchor: string | undefined;
  const hash = value.indexOf('#');
  if (hash > 0 && /\.(?:mdx?|markdown)$/i.test(value.slice(0, hash))) {
    const fragment = value.slice(hash + 1);
    if (!/^L[1-9]\d*(?:-L?[1-9]\d*)?$/.test(fragment)) {
      if (!fragment || /[#?\\/]/.test(fragment)) return;
      anchor = fragment;
      value = value.slice(0, hash);
    }
  }
  const match = /^(.*?)(?:#L([1-9]\d*)(?:-L?[1-9]\d*)?|:([1-9]\d*)(?::([1-9]\d*))?)?$/.exec(value.replaceAll('\\', '/'));
  if (!match) return;
  const [, path, hashLine, line, column] = match;
  const withoutDrive = path.replace(/^[a-zA-Z]:(?=\/)/, '');
  if (!withoutDrive || withoutDrive.startsWith('//') || /[:?#]/.test(withoutDrive)) return;
  if (!explicit && !/\.[A-Za-z0-9][A-Za-z0-9_+-]*$/.test(path) && !/^(?:\/|\.\.?\/|[a-zA-Z]:\/)/.test(path)) return;
  if (/^\.{1,2}$/.test(withoutDrive)) return;
  const row = Number(hashLine ?? line ?? 1);
  const character = Number(column ?? 1);
  if (!Number.isSafeInteger(row) || !Number.isSafeInteger(character)) return;
  return { path, line: row, column: character, ...(anchor && { anchor }) };
}

// Only run on an explicit click, against the editor's current document. Return
// a zero-based line. Skip fenced examples so a sample anchor can't win.
export function markdownAnchorLine(doc: { lineCount: number; lineAt(n: number): { text: string } }, anchor: string) {
  const wanted = anchor.toLowerCase();
  const seen = new Set<string>();
  let heading: number | undefined;
  let fence = '';
  for (let n = 0; n < doc.lineCount; n++) {
    const line = doc.lineAt(n).text;
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = '';
      continue;
    }
    if (marker) { fence = marker; continue; }
    for (const tag of line.matchAll(/<a\s+[^>]*>/gi)) {
      const id = /\s(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(tag[0]);
      if (id && (id[1] ?? id[2] ?? id[3]) === anchor) return n;
    }
    if (heading !== undefined) continue;
    const title = /^ {0,3}#{1,6}\s+(.+)$/.exec(line)?.[1];
    if (!title) continue;
    const base = title.replace(/\s+#+$/, '').trim().toLowerCase()
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    let slug = base;
    for (let suffix = 1; seen.has(slug); suffix++) slug = `${base}-${suffix}`;
    seen.add(slug);
    if (slug === wanted) heading = n;
  }
  return heading;
}
