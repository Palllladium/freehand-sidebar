export const MAX_IMAGE_BYTES = 4_000_000;
export const MAX_TEXT_BYTES = 200_000;
export const MAX_MESSAGE_CHARS = 100_000;
export const MAX_MESSAGE_WITH_FILES = 400_000;

export function decodeText(data: Uint8Array): string | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    if (!/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(text)) return text;
  } catch { /* An unsupported encoding or binary file is represented by a local path. */ }
}

export function quotePath(path: string) {
  return /\s/.test(path) ? JSON.stringify(path) : path;
}

// A code-fence delimiter strictly longer than any backtick run in `text` (minimum 3),
// so an embedded code block cannot be closed early by backticks in its own content.
export function codeFence(text: string): string {
  let fence = 3;
  for (const match of text.matchAll(/`+/g)) fence = Math.max(fence, match[0].length + 1);
  return '`'.repeat(fence);
}

export function messageWithFiles(text: string, files: FreehandFile[]) {
  return [text.trim(), ...files.map(file => {
    if ('path' in file) return quotePath(file.path);
    const name = file.name.replace(/[\x00-\x1f]/g, ' ');
    const language = /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? '';
    const delimiter = codeFence(file.text);
    return `${name}:\n${delimiter}${language}\n${file.text.replace(/\n$/, '')}\n${delimiter}`;
  })].filter(Boolean).join('\n\n');
}

// A URI-only drag is not permission to read a file. Keep local references
// visible and removable in the draft; never fetch URLs or open network shares.
export function droppedReferences(uriList: string, resourceUrls: string): FreehandFile[] {
  const result: FreehandFile[] = [];
  if (uriList.length + resourceUrls.length > 200_000) return result;
  let urls: unknown = uriList.split(/\r?\n/);
  if (!uriList && resourceUrls) {
    try { urls = JSON.parse(resourceUrls); } catch { return result; }
  }
  if (!Array.isArray(urls)) return result;
  const seen = new Set<string>();
  for (const raw of urls) {
    if (typeof raw !== 'string' || !/^file:\/\/\//i.test(raw)) continue;
    try {
      const url = new URL(raw);
      if (url.hostname || url.search || url.hash) continue;
      const local = decodeURIComponent(url.pathname);
      if (/^\/\/|[\x00-\x1f\\]/.test(local) || local.length > 4096) continue;
      const path = local.replace(/^\/([a-z]):\//i, (_, drive: string) => `/mnt/${drive.toLowerCase()}/`);
      const name = path.split('/').at(-1);
      if (!name || name.length > 255 || path.length > 4096 || seen.has(path)) continue;
      seen.add(path);
      result.push({ name, path });
      if (result.length > 20) break;
    } catch { /* malformed URI */ }
  }
  return result;
}
