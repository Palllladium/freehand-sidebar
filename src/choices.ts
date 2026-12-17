// Shared by the form and the extension host. Freehand accepts fractional seconds, not fractional counts.
export const limits = {
  context_window: ['Context window', 'tokens', 1, 100000000],
  max_output_tokens: ['Output limit', 'tokens', 1, 100000000],
  bash_timeout_s: ['Shell timeout', 's', 1, 86400],
  retry_budget_s: ['Retry budget', 's', 1, 86400],
  request_max_retries: ['Request retries', '', 0, 100],
  stream_max_retries: ['Stream retries', '', 0, 100],
  stream_idle_timeout_ms: ['Stream idle timeout', 'ms', 1, 86400000],
} as const;

export function validLimit(key: string, value: unknown) {
  if (!Object.hasOwn(limits, key)) return false;
  const [, unit, min, max] = limits[key as keyof typeof limits];
  return value === null || (typeof value === 'number' && value >= min && value <= max && (unit === 's' || Number.isInteger(value)));
}

export function modelOptions(session: FreehandSessionState, offered: string[], profiles: ModelProfile[]) {
  const current = session.connection || 'current';
  const choices = new Map<string, { key: string; id: string; connection: string; label: string; local: boolean; context?: number; other: boolean }>();
  function add(connection: string, ids: string[], profile?: ModelProfile) {
    for (const id of ids) {
      if (!id) continue;
      const key = JSON.stringify([connection, id]);
      choices.set(key, { key, id, connection, label: profile?.name || session.service || connection,
        local: Boolean(profile?.local), other: current !== connection,
        context: current === connection && id === session.model ? session.context_window : profile?.context });
    }
  }
  const profile = profiles.find(item => item.id === current);
  add(current, [session.model, ...offered, ...(profile?.models ?? [])], profile);
  for (const item of profiles) if (item.id !== current) add(item.id, [item.model, ...item.models], item);
  return [...choices.values()];
}

export function contextUsage(used?: number, size?: number) {
  if (!used || !size || !Number.isFinite(used) || !Number.isFinite(size) || used < 0 || size < 0) return;
  return { percent: Math.round(100 * used / size), left: Math.max(0, size - used) };
}

export function projectColor(path: string) {
  let hash = 0;
  for (const char of path) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `folder-${hash % 5}`;
}
