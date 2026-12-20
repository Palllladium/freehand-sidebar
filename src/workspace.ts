// The webview describes geometry, never the chat bound to a pane. Only the extension
// host may restore session IDs, from workspaceState for the same connection scope.
export interface PaneSize { key: number; weight: number; collapsed: boolean }
export interface WorkspaceLayout { rows: PaneSize[]; active: number; maximized?: number }
export const maxPanes = 3;
export const initialLayout = (): WorkspaceLayout => ({ rows: [{ key: 0, weight: 1, collapsed: false }], active: 0 });

export function validLayout(value: unknown): value is WorkspaceLayout {
  if (!value || typeof value !== 'object' || !('rows' in value) || !Array.isArray(value.rows)
      || Object.keys(value).some(k => !['active','rows','maximized'].includes(k))
      || !value.rows.length || value.rows.length > maxPanes || !('active' in value)) return false;
  const keys = new Set<number>();
  for (const row of value.rows) {
    if (!row || typeof row !== 'object' || Object.keys(row).length !== 3
        || !Number.isSafeInteger(row.key) || row.key < 0 || row.key > 1_000_000 || keys.has(row.key)
        || !Number.isFinite(row.weight) || row.weight < 0.001 || row.weight > 1000 || typeof row.collapsed !== 'boolean') return false;
    keys.add(row.key);
  }
  return value.rows.some(row => row.key === value.active && !row.collapsed)
    && (!('maximized' in value) || value.maximized === undefined || value.maximized === value.active);
}

// Keep the total weight of the two neighbours. Folded rows keep their share
// for when they reopen; layout has a separate, fixed cost for their headers.
export function resizePair(a: PaneSize, b: PaneSize, fraction: number) {
  const total = a.weight + b.weight;
  if (!Number.isFinite(fraction)) return;
  const first = Math.max(.02, Math.min(.98, fraction)) * total;
  a.weight = first;
  b.weight = total - first;
}
