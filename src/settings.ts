import { FreehandConnection, json, tasks } from './freehand';
import { localModels, WslSettings } from './wsl';

function localPort(address?: string) {
  const match = /^http:\/\/(?:127\.0\.0\.1|localhost):(\d{1,5})\/v1\/?$/.exec(address || '');
  return match && Number(match[1]) <= 65535 ? Number(match[1]) : undefined;
}

// Freehand flattens command + arguments and returns full URLs. Never pass arguments or URL paths to the panel.
export function serverSummary({ name, kind, target }: ServerEntry): ServerEntry {
  let safe: string;
  if (kind === 'url' || /^https?:/i.test(target)) {
    try { safe = new URL(target).origin; } catch { safe = 'HTTP'; }
  } else safe = target.split(/\s/)[0];
  return { name, kind, target: safe };
}

// Only numeric aggregates leave the host. The server also returns private previews and a local path.
export function contextTotals(items: { kind: string; tokens: number }[]) {
  const totals = { messages: 0, results: 0, calls: 0, other: 0 };
  for (const { kind, tokens } of items) {
    if (!Number.isSafeInteger(tokens) || tokens < 0) continue;
    const group = kind === 'user' || kind === 'assistant' ? 'messages' :
      kind === 'result' ? 'results' : kind === 'call' ? 'calls' : 'other';
    totals[group] += tokens;
  }
  return totals;
}

interface ConnectionList {
  active: string;
  presets: { name: string; config: { provider: string; api_base?: string; model?: string; auth?: string } }[];
  items: { id: string; name: string; config: { model?: string; api_base?: string; provider?: string; context_window?: number }; default_model?: string; models?: string[] }[];
}

export async function settingsRequest(connection: FreehandConnection, op: SettingsAction, session?: FreehandSessionState, wsl?: WslSettings) {
  const skills = async () => (await json<{ items: SkillEntry[] }>(connection, '/api/workbench/skills')).items;
  const servers = async () => (await json<{ mcp: ServerEntry[] }>(connection, '/api/settings')).mcp;
  const profiles = '/api/workbench/connection';
  switch (op.action) {
    case 'health': {
      const { version, busy, git, disk_free, config_ok, home, pid, terminals } =
        await json<HealthInfo>(connection, '/api/workbench/health');
      return { version, busy, git, disk_free, config_ok, home, pid, terminals };
    }
    case 'advanced': {
      const data = await json<{ values: Record<string, unknown> }>(connection, '/api/workbench/advanced');
      return Object.fromEntries(Object.entries(data.values).filter(([, value]) => typeof value === 'number'));
    }
    case 'saveAdvanced':
      await json(connection, '/api/workbench/advanced', { values: op.values });
      return;
    case 'trash': case 'workspaces':
      return (await json<{ items: unknown[] }>(connection, '/api/workbench/' + op.action, undefined, 25000)).items;
    case 'restore':
      await json(connection, '/api/workbench/restore', { id: op.id });
      return;
    case 'project': case 'saveScripts': {
      if (!session) throw new Error('Open a chat to inspect its project.');
      const data = await projectScripts(connection, session.id);
      if (op.action === 'saveScripts') {
        if (op.id !== session.id || JSON.stringify(data.items) !== JSON.stringify(op.previous))
          throw new Error('Project or scripts changed. Reopen Project before saving.');
        await json(connection, '/api/workbench/scripts', { session: session.id, items: op.items });
        return;
      }
      return { ...data, id: session.id, cwd: session.cwd };
    }
    case 'context': {
      if (!session || session.id !== op.id) throw new Error('Chat changed. Reopen inspector.');
      const data = await json<{items: {kind: string; tokens: number}[]}>(connection,
        `/api/sessions/${encodeURIComponent(op.id)}/context`);
      return contextTotals(data.items);
    }
    case 'git': {
      if (!session || session.id !== op.id) throw new Error('Chat changed. Reopen Project.');
      const { repo, changes, branch } = await json<ProjectGit>(connection,
        '/api/workbench/git-summary?session=' + encodeURIComponent(op.id) + '&pr=0', undefined, 25000);
      return { repo, changes, branch };
    }
    case 'tasks': return tasks(connection);
    case 'skills': return skills();
    case 'saveSkill': {
      if (op.previous !== undefined) {
        const current = (await skills()).find(item => item.name === op.name);
        if (current?.text !== op.previous) throw new Error('This skill changed. Reopen it before saving.');
      }
      await json(connection, '/api/workbench/skill', { name: op.name, text: op.text, replace: op.previous !== undefined });
      return;
    }
    case 'removeSkill':
      await json(connection, '/api/workbench/skill', { name: op.name, remove: true, confirm: true });
      return;
    case 'mcp': return (await servers()).map(serverSummary);
    case 'tools':
      return (await json<{ tools: FreehandCommand[] }>(connection, `/api/mcp/${encodeURIComponent(op.name)}/tools`, undefined, 35000)).tools;
    case 'saveServer': {
      const exists = (await servers()).some(item => item.name === op.name);
      if (exists !== op.replace) throw new Error('The server list changed or this name is in use. Refresh the list.');
      const target = /^https?:\/\//.test(op.target) ? { url: op.target } : { command_line: op.target };
      await json(connection, '/api/mcp', { name: op.name, ...target, pairs_line: op.pairs });
      return;
    }
    case 'removeServer':
      await json(connection, '/api/mcp', { name: op.name, remove: true });
      return;
    case 'presets': {
      const { presets } = await json<ConnectionList>(connection, '/api/workbench/connections');
      return presets.filter(item => item.config.api_base && item.config.provider !== 'copilot')
        .map(({ name, config }) => ({ name, provider: config.provider, model: config.model || '',
          address: config.api_base, google: config.auth === 'google' }));
    }
    case 'accounts': {
      const data = await json<{ current?: string; credentials: Account[] }>(connection, '/api/settings');
      return data.credentials.filter(c => c.id === 'copilot' || c.id === 'chatgpt')
        .map(({ id, name, present }) => ({ id, name, present, current: data.current === id }));
    }
    case 'useAccount':
      await json(connection, '/api/provider', { service: op.service });
      return;
    case 'connections': {
      const data = await json<ConnectionList>(connection, '/api/workbench/connections');
      return data.items.map(item => ({
        id: item.id, name: item.name, active: item.id === data.active,
        provider: item.config.provider, local: !!localPort(item.config.api_base), context: item.config.context_window,
        model: item.config.model || item.default_model || '', models: item.models ?? [],
      }));
    }
    case 'addConnection': {
      const url = new URL(op.address);
      if (url.username || url.password || url.search || url.hash) throw new Error('Use an API base without credentials, query or fragment.');
      if (op.google && (op.key || url.protocol !== 'https:' || !/^(?:[a-z0-9-]+-)?aiplatform\.googleapis\.com$/.test(url.host)))
        throw new Error('Google sign-in requires a Vertex AI HTTPS endpoint and no API key.');
      if (op.key && url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
        throw new Error('Use HTTPS for remote API keys.');
      const saved = await json<{ id: string }>(connection, profiles, {
        name: op.name, key: op.key || null,
        config: { provider: op.provider, api_base: op.address, model: op.model, auth: op.google ? 'google' : op.key ? 'api_key' : 'none',
          ...(op.context && { context_window: op.context }) },
      });
      // Freehand 0.1.3 reads models[].slug before data[].id. Basalt supplies IDs in both lists.
      if (localPort(op.address) && !op.key) {
        await json(connection, profiles, { operation: 'models', id: saved.id, models: [op.model] });
      }
      return;
    }
    case 'activate':
      await json(connection, profiles, { id: op.id, operation: 'activate' });
      return;
    case 'removeConnection':
      await json(connection, profiles, { id: op.id, operation: 'delete', confirm: true });
      return;
    case 'discover': {
      const result = await json<{ models: string[] }>(connection, '/api/workbench/connection-models', { id: op.id }, 35000);
      if (!result.models.length && wsl) {
        const data = await json<ConnectionList>(connection, '/api/workbench/connections');
        const port = localPort(data.items.find(item => item.id === op.id)?.config.api_base);
        if (port) return (await localModels(wsl, port)).map(item => item.id);
      }
      return result.models;
    }
    case 'modelList':
      await json(connection, profiles, { operation: 'models', id: op.id, models: op.models });
      return;
  }
}

export function projectScripts(connection: FreehandConnection, id: string) {
  return json<Pick<ProjectInfo, 'items' | 'project'>>(connection, '/api/workbench/scripts?session=' + encodeURIComponent(id));
}
