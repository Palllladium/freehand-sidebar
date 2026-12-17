import { realpath, open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { win32 } from 'node:path';

// A WSL Freehand server has a different /tmp from the local Windows extension host.
// Never translate an arbitrary path or contact a UNC share. Only try the local temp
// tree, and verify physical containment as well (junctions and symlinks).
export async function tempImage(path: string): Promise<string | undefined> {
  if (process.platform !== 'win32' || !/^[a-z]:\\/i.test(tmpdir())) return;
  const match = /^\/mnt\/([a-z])\/(.+)$/i.exec(path);
  if (!match || /[\\:\x00-\x1f]/.test(path) || path.split('/').includes('..')) return;
  const file = win32.normalize(`${match[1]}:/${match[2]}`);
  const inside = (root: string, value: string) => {
    const relative = win32.relative(root, value);
    return relative && !relative.startsWith('..') && !win32.isAbsolute(relative);
  };
  if (!inside(tmpdir(), file)) return;
  const resolved = await realpath(file);
  if (!inside(await realpath(tmpdir()), resolved)) return;
  const handle = await open(resolved, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size > 20_000_000) return;
    const bytes = Buffer.alloc(info.size);
    if ((await handle.read(bytes)).bytesRead !== info.size) return;
    return rasterData(bytes);
  } finally { await handle.close(); }
}

export function rasterData(bytes: Buffer) {
  const signature = bytes.toString('hex', 0, 8);
  const kind = signature === '89504e470d0a1a0a' ? 'png' : signature.startsWith('ffd8ff') ? 'jpeg'
    : /^47494638(37|39)61/.test(signature) ? 'gif'
    : signature.startsWith('52494646') && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : undefined;
  if (!kind) throw new Error('Unsupported image.');
  return `data:image/${kind};base64,${bytes.toString('base64')}`;
}
