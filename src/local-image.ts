// Use a single decoding pass on markdown-it's URL; never give the webview a file:// or HTTP src.
export function localImagePath(src: string): string | undefined {
  try {
    const path = decodeURIComponent(src);
    return path && path.length <= 4096 && !/^(?:[a-z][a-z0-9+.-]*:|\/\/)|[\\\x00-\x1f]/i.test(path)
      && /\.(png|jpe?g|gif|webp)$/i.test(path) ? path : undefined;
  } catch { return undefined; }
}
