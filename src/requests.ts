import { localImagePath } from './local-image';
import { validLimit } from './choices';
import { isPdf, MAX_PDF_BYTES, MAX_MESSAGE_CHARS, MAX_TEXT_BYTES } from './attachments';

// Every webview->host message passes through here before handling. The webview is
// untrusted input, so each accepted shape and every bound is validated explicitly.
export function isRequest(message: unknown): message is FreehandRequest {
  if (!message || typeof message !== 'object' || !('type' in message)) return false;
  switch (message.type) {
    case 'runtimeSettings': case 'runtimeIssue': case 'ready': case 'reconnect': case 'refresh': case 'manual':
    case 'stop': case 'models': case 'sessions': case 'projects': case 'commands': case 'attachFiles': return true;
    case 'settings': return 'seq' in message && Number.isSafeInteger(message.seq)
      && 'operation' in message && validSettings(message.operation);
    case 'answer': return 'id' in message && typeof message.id === 'string' && /^[a-f0-9]{12}$/.test(message.id)
      && 'answers' in message && (message.answers === null || (Array.isArray(message.answers)
        && message.answers.length >= 1 && message.answers.length <= 3
        && message.answers.every(a => typeof a === 'string' && a.length <= 10000 && !!a.trim())));
    case 'undo': return 'session' in message && typeof message.session === 'string'
      && 'commit' in message && typeof message.commit === 'string' && /^[a-f0-9]{7,64}$/.test(message.commit)
      && 'n' in message && typeof message.n === 'number' && Number.isSafeInteger(message.n) && message.n >= 0;
    case 'dismissStatus': return 'status' in message && typeof message.status === 'string';
    case 'new': return !('project' in message) || typeof message.project === 'string' && message.project.length <= 100;
    case 'usage': return !('fresh' in message) || typeof message.fresh === 'boolean';
    case 'copyCode': return 'id' in message && typeof message.id === 'number' && Number.isSafeInteger(message.id)
      && 'text' in message && typeof message.text === 'string' && message.text.length <= 1_000_000;
    case 'earlier': return 'revision' in message && Number.isSafeInteger(message.revision);
    case 'replyImage': return 'seq' in message && Number.isSafeInteger(message.seq)
      && 'id' in message && typeof message.id === 'string' && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(message.id)
      && 'src' in message && typeof message.src === 'string' && message.src.length <= 12288 && !!localImagePath(message.src);
    case 'preview': return 'id' in message && typeof message.id === 'string'
      && 'picture' in message && typeof message.picture === 'string' && message.picture.length <= 255;
    case 'trash': case 'worktree': case 'runScript':
      return 'id' in message && typeof message.id === 'string' && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(message.id)
        && (message.type !== 'runScript' || ('index' in message && typeof message.index === 'number'
          && Number.isInteger(message.index) && message.index >= 0 && message.index < 30));
    case 'branch': case 'export': case 'task':
      return 'id' in message && typeof message.id === 'string' && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(message.id)
        && (message.type === 'task' || (message.type === 'export'
          ? 'format' in message && (message.format === 'html' || message.format === 'md')
          : 'n' in message && typeof message.n === 'number' && Number.isSafeInteger(message.n) && message.n >= 0));
    case 'open': return 'id' in message && typeof message.id === 'string';
    case 'send': return 'text' in message && typeof message.text === 'string'
      && message.text.length <= MAX_MESSAGE_CHARS && (!('mode' in message) || message.mode === 'steer' || message.mode === 'queue')
      && (!('images' in message) || validImages(message.images))
      && (!('files' in message) || validFiles(message.files))
      && Boolean(message.text.trim() || ('images' in message && Array.isArray(message.images) && message.images.length)
        || ('files' in message && Array.isArray(message.files) && message.files.length));
    case 'files': case 'search': return 'query' in message && typeof message.query === 'string' && message.query.length <= 250;
    case 'withdraw': case 'rename': return 'id' in message && typeof message.id === 'string' && message.id.length <= 128;
    case 'archive': return 'id' in message && typeof message.id === 'string' && 'archived' in message && typeof message.archived === 'boolean';
    case 'pin': return 'id' in message && typeof message.id === 'string' && 'pinned' in message && typeof message.pinned === 'boolean';
    case 'changes': return (!('commit' in message) || typeof message.commit === 'string' && /^[a-f0-9]{7,64}$/.test(message.commit))
      && (!('to' in message) || message.to === undefined || typeof message.to === 'string' && /^[a-f0-9]{7,64}$/.test(message.to))
      && (!('path' in message) || typeof message.path === 'string' && message.path.length > 0 && message.path.length <= 4096);
    case 'rewind': return 'n' in message && typeof message.n === 'number' && Number.isSafeInteger(message.n) && message.n >= 0;
    case 'openSource': return 'reference' in message && typeof message.reference === 'string' && message.reference.length <= 2000;
    case 'newModel': return 'session' in message && typeof message.session === 'string' && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(message.session)
      && 'connection' in message && typeof message.connection === 'string' && /^[a-z0-9_-]{1,80}$/i.test(message.connection)
      && 'model' in message && typeof message.model === 'string' && message.model.length > 0 && message.model.length <= 200;
    case 'configure': return 'session' in message && typeof message.session === 'string' && message.session.length <= 128 && 'key' in message && (message.key === 'reasoning_effort' || message.key === 'model')
      && 'value' in message && typeof message.value === 'string' && message.value.length <= 500;
    default: return false;
  }
}

function validSettings(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const op = value as Record<string, unknown>;
  const name = typeof op.name === 'string' && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(op.name);
  const id = typeof op.id === 'string' && /^[a-z0-9_-]{1,80}$/i.test(op.id);
  const bounded = (field: unknown, limit: number) => typeof field === 'string' && field.length <= limit;
  switch (op.action) {
    case 'localModels': return typeof op.port === 'number' && Number.isInteger(op.port) && op.port >= 1 && op.port <= 65535;
    case 'context': case 'git': return typeof op.id === 'string' && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(op.id);
    case 'accounts': case 'presets': return true;
    case 'signIn': case 'checkLogin': case 'useAccount': return op.service === 'chatgpt' || op.service === 'copilot';
    case 'restore': return typeof op.id === 'string' && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(op.id);
    case 'health': return op.refresh === undefined || typeof op.refresh === 'boolean';
    case 'trash': case 'advanced': case 'project': case 'workspaces': return true;
    case 'saveScripts': return typeof op.id === 'string' && /^[a-z0-9][a-z0-9_.-]{0,127}$/i.test(op.id)
      && [op.items, op.previous].every(items => Array.isArray(items) && items.length <= 30
        && items.every(i => i && bounded(i.name, 60) && bounded(i.command, 4000)
          && !/[\r\n\0]/.test(i.command) && typeof i.setup === 'boolean'));
    case 'saveAdvanced': return !!op.values && typeof op.values === 'object' && !Array.isArray(op.values)
      && Object.entries(op.values).every(([key, v]) => validLimit(key, v));
    case 'tasks': case 'skills': case 'connections': case 'mcp': return true;
    case 'removeSkill': case 'removeServer': case 'tools': return name;
    case 'saveSkill': return name && bounded(op.text, 1_000_000) && (op.previous === undefined || bounded(op.previous, 1_000_000));
    case 'saveServer': return name && bounded(op.target, 8192) && bounded(op.pairs, 32000) && typeof op.replace === 'boolean';
    case 'activate': case 'removeConnection': case 'discover': return id;
    case 'modelList': return id && Array.isArray(op.models) && op.models.length <= 1000 && op.models.every(m => bounded(m, 1000));
    case 'addConnection': return (op.google === undefined || typeof op.google === 'boolean')
      && (op.context === undefined || typeof op.context === 'number' && Number.isSafeInteger(op.context)
        && op.context > 0 && op.context <= 100_000_000)
      && bounded(op.name, 80) && bounded(op.key, 20000) && bounded(op.model, 500)
      && typeof op.address === 'string' && /^https?:\/\//.test(op.address) && bounded(op.address, 2048)
      && ['openai-chat', 'openai-responses', 'anthropic'].includes(String(op.provider)) && typeof op.provider === 'string';
    default: return false;
  }
}

function validImages(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 8 && value.every(image => image && typeof image.name === 'string'
    && image.name.length <= 255 && typeof image.data === 'string' && image.data.length <= 5_333_336
    && /^[A-Za-z0-9+/]+={0,2}$/.test(image.data));
}

function validFiles(value: unknown): boolean {
  let bytes = 0;
  return Array.isArray(value) && value.length <= 20 && value.every(file => file && typeof file.name === 'string'
    && file.name.length <= 255 && ('pdf' in file ? isPdf(file.pdf) && (bytes += file.pdf.byteLength) <= MAX_PDF_BYTES
      : 'path' in file
      ? typeof file.path === 'string' && file.path.startsWith('/') && file.path.length <= 4096 && !/[\x00-\x1f]/.test(file.path)
      : typeof file.text === 'string' && file.text.length <= MAX_TEXT_BYTES));
}
