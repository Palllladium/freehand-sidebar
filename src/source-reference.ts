export function sourceReference(value: string, explicit = false) {
  if (value.length > 2000 || /[\x00-\x1f]/.test(value)) return;
  if (/^file:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname || !url.pathname.startsWith('/') || url.search) return;
      value = decodeURIComponent(url.pathname).replace(/^\/(?=[A-Za-z]:\/)/, '') + url.hash;
      explicit = true;
    } catch { return; }
  } else if (explicit) {
    try { value = decodeURIComponent(value); } catch { /* A bare filename may contain a literal percent sign. */ }
  }
  if (/[\x00-\x1f]/.test(value)) return;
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
  return { path, line: row, column: character };
}
