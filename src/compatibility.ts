// A release pin, never a value received over the network. The optional WSL
// runtime follows Sidebar releases rather than an unreviewed latest package.
export const runtimePin = '0.2.0';
const repository = 'Palllladium/freehand-sidebar';
export const compatibilityPage = `https://github.com/${repository}/blob/main/docs/compatibility.md`;
const feed = `https://raw.githubusercontent.com/${repository}/main/docs`;
const version = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const phases = ['investigating', 'fixing', 'fixed'] as const;
interface Advisory { sidebar: string; freehand: string; phase: typeof phases[number]; issue: number }

export function parseAdvisories(data: unknown): Advisory[] {
  if (!Array.isArray(data) || data.length > 100 || !data.every(a => a && typeof a === 'object'
    && typeof a.sidebar === 'string' && version.test(a.sidebar)
    && typeof a.freehand === 'string' && version.test(a.freehand)
    && phases.includes(a.phase) && Number.isSafeInteger(a.issue) && a.issue > 0)) {
    throw new Error('Invalid compatibility bulletin.');
  }
  return data.map(({ sidebar, freehand, phase, issue }) => ({ sidebar, freehand, phase, issue }));
}

export function compatibility(advisories: Advisory[], sidebar: string, freehand: string) {
  const match = advisories.find(a => a.sidebar === sidebar && a.freehand === freehand);
  if (!match) return;
  const message = {
    investigating: 'A compatibility issue is under investigation.',
    fixing: 'A compatibility fix is in progress.',
    fixed: 'A fix is available. See the issue for update instructions.',
  }[match.phase];
  return { key: `${sidebar}:${freehand}:${match.issue}:${match.phase}`, phase: match.phase,
    message: `Sidebar ${sidebar} · Freehand ${freehand}: ${message}`,
    url: `https://github.com/${repository}/issues/${match.issue}` };
}

export async function fetchAdvisories() {
  return parseAdvisories(await fetchBulletin('advisories'));
}

export async function fetchBulletin(name: 'runtime' | 'advisories'): Promise<unknown> {
  const response = await fetch(`${feed}/${name}.json`, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(6000) });
  if (!response.ok || !response.body) throw new Error('Compatibility bulletin unavailable.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 16384) { await reader.cancel(); throw new Error('Oversized bulletin.'); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
