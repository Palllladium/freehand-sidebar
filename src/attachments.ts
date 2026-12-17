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
