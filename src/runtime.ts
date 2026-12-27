import { createPublicKey, verify } from 'node:crypto';
import type { Memento } from 'vscode';
import { fetchBulletin, runtimePin } from './compatibility';

// Only the public key ships. The candidate file and CI results are never trusted by the client.
const key = createPublicKey({ format: 'jwk', key: { kty: 'RSA', e: 'AQAB', n: 'ykgsEBQD_9yiOlBIK4eoSSkaKvAZhvGdSkCSYwXPFme0cXBp6YOGVHBhVr0DRyJ0MjhjQXw3Az1cfq5yQrZjDVL_LIREWFhPc1clV7oAV4OQf-hICaCQ0jPb6jprj2yJliRRJuZa_eDD2TY41SAxTjxZuMKo60q-_daP-Pim60vjcCIrrOBnjgy3MYxUASMEpkGAWToJoj7jgk9sBX_ILyvPfbW__r1VAQbmkvqU_GqZ0vfd5-a7fQ2IKgcNDEivN1kRIXwqLoMii2J40F7Vi6aykxPX1XZ2utAStM-7kGJgHuipln7AQw8i1ctAxLMY-JENmgFuixy6HFBc-LhKFapGsBNNPKMTYp_pIDpP2lX9iBTlFeZp0ANiij0CWv8LlE7XGCnF-MBrTlgsiDpVFZpfeY9BMPMqojoWjp_mGnXaiRj4R51KamJBqX3_zrU_JZVt94mbALnCpZTtsh_-M5Iu5Y4WeG3vWxw78UkkqVxTaeZK3GwUddmb4YB2kFFh' } });
const cacheKey = 'runtime.v1';
const day = 86400000;
interface Manifest {
  sequence: number; latest: string; approved: string; previous: string; minimumSidebar: string;
  status: 'approved' | 'testing' | 'paused'; issue?: number;
}
interface Cache { at: number; envelope?: unknown; failed?: boolean }

export function validVersion(v: unknown): v is string {
  return typeof v === 'string' && /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(v);
}
function compare(a: string, b: string) {
  const [x,y,z] = a.split('.').map(Number);
  const [u,v,w] = b.split('.').map(Number);
  return x-u || y-v || z-w;
}
export function parseManifest(input: unknown): Manifest {
  const m = input as Manifest;
  if (!m || !Number.isSafeInteger(m.sequence) || m.sequence < 1 ||
      ![m.latest, m.approved, m.previous, m.minimumSidebar].every(validVersion) ||
      !['approved','testing','paused'].includes(m.status) ||
      (m.issue !== undefined && (!Number.isSafeInteger(m.issue) || m.issue <= 0)) ||
      compare(m.latest, m.approved) < 0 || compare(m.approved, m.previous) < 0 ||
      (m.status === 'approved' && m.approved !== m.latest)) throw new Error('Invalid runtime manifest.');
  return m;
}
export function verifyManifest(value: unknown) {
  const envelope = value as { payload: string; signature: string };
  if (typeof envelope?.payload !== 'string' || envelope.payload.length > 1024 || typeof envelope.signature !== 'string'
      || !verify('sha256', Buffer.from('freehand-sidebar/v1:' + envelope.payload), key, Buffer.from(envelope.signature, 'base64'))) {
    throw new Error('Invalid runtime signature.');
  }
  return parseManifest(JSON.parse(envelope.payload));
}

export function targetFor(sidebar: string, current: string, manifest?: Manifest) {
  if (!manifest || manifest.status !== 'approved' || !validVersion(sidebar) || compare(sidebar, manifest.minimumSidebar) < 0
      || compare(manifest.approved, current) <= 0) return current;
  return manifest.approved;
}

export function runtimeUpdates(state: Memento, sidebar: string) {
  let pending: Promise<void> | undefined;
  function read() {
    const cache = state.get<Cache>(cacheKey);
    try { return { cache, manifest: cache?.envelope ? verifyManifest(cache.envelope) : undefined }; }
    catch { return {}; }
  }
  async function refresh() {
    const { cache, manifest } = read();
    let next: Cache;
    try {
      const envelope = await fetchBulletin('runtime');
      const candidate = verifyManifest(envelope);
      if (manifest && (candidate.sequence < manifest.sequence || (candidate.sequence === manifest.sequence &&
          JSON.stringify(candidate) !== JSON.stringify(manifest)))) throw new Error('Stale runtime bulletin.');
      next = { at: Date.now(), envelope };
    } catch { next = { at: Date.now(), envelope: cache?.envelope, failed: true }; }
    await state.update(cacheKey, next);
  }
  function check(force = false) {
    const { cache } = read();
    const age = cache ? Date.now() - cache.at : Infinity;
    if (!force && age >= 0 && age < day) return Promise.resolve();
    return pending ??= refresh().finally(() => { pending = undefined; });
  }
  // Only keep a newer runtime after connecting to that exact signed build. A
  // failed check never initiates an upgrade or resets a working installation.
  function current() {
    try {
      const accepted = verifyManifest(state.get('runtime.working'));
      return targetFor(sidebar, runtimePin, accepted);
    } catch { return runtimePin; }
  }
  function plan() {
    const { cache, manifest } = read();
    const fallback = current();
    const age = cache ? Date.now() - cache.at : Infinity;
    const fresh = !cache?.failed && age >= 0 && age < day;
    const target = targetFor(sidebar, fallback, fresh ? manifest : undefined);
    return { target, fallback, envelope: cache?.envelope };
  }
  async function connected(launch: ReturnType<typeof plan>, actual: string) {
    if (launch.target !== launch.fallback && actual === launch.target && verifyManifest(launch.envelope).approved === actual) {
      await state.update('runtime.working', launch.envelope);
    }
  }
  function status(mode: 'external' | 'pinned' | 'automatic', running: string) {
    if (mode === 'external') return { title: 'External runtime', detail: 'Updates managed outside Sidebar.' };
    if (mode === 'pinned') return { title: 'Managed · Pinned', detail: `Release pin ${runtimePin} · Automatic updates off.` };
    const { cache, manifest } = read();
    const title = 'Managed · Automatic';
    if (cache?.failed) return { title, detail: `Unable to verify update feed. Keeping ${current()}.` };
    if (!manifest || !cache || Date.now() - cache.at >= day) return { title, detail: 'Checking approvals… Refresh for results.' };
    if (manifest.status === 'paused') return { title, detail: `${manifest.latest} · Update paused.`, issue: manifest.issue };
    if (manifest.status === 'testing') return { title, detail: `${manifest.latest} · Compatibility testing.` };
    if (compare(sidebar, manifest.minimumSidebar) < 0) return { title, detail: `${manifest.latest} requires Sidebar ${manifest.minimumSidebar} or later.` };
    const { target } = plan();
    return { title, detail: target === running ? `${running} · Approved` : `${target} · Next launch after work finishes.` };
  }
  return { check, plan, connected, status };
}
