import { randomUUID } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPdf, MAX_PDF_BYTES } from './attachments';

// A webview File has no trusted OS path. Only materialize it on explicit Send.
// Never let a filename supplied by the panel select a directory or extension.
export async function materializePdfs(files: DraftFile[], translate: (file: string) => Promise<string>): Promise<FreehandFile[]> {
  const ready: FreehandFile[] = [];
  const created: string[] = [];
  let bytes = 0;
  try {
    for (const file of files) {
      if (!('pdf' in file)) { ready.push(file); continue; }
      if (!isPdf(file.pdf) || (bytes += file.pdf.byteLength) > MAX_PDF_BYTES) throw new Error();
      const stem = file.name.replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N}_. -]/gu, '_').slice(0, 72);
      const path = join(tmpdir(), `freehand-${randomUUID()}-${stem || 'document'}.pdf`);
      await writeFile(path, new Uint8Array(file.pdf), { flag: 'wx', mode: 0o600 });
      created.push(path);
      ready.push({ name: file.name, path: await translate(path) });
    }
    return ready;
  } catch {
    await Promise.all(created.map(path => unlink(path).catch(() => undefined)));
    throw new Error('Could not prepare the PDF. Attach the original with the paperclip.');
  }
}
