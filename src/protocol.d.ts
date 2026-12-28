interface FreehandSession {
  id: string;
  title: string;
  busy: boolean;
  updated?: number;
  activityAt?: number;
  project?: string;
  archived?: boolean;
  pinned?: boolean;
  line?: string;
}

interface FreehandOverview {
  version: string;
  model: string;
  groups: { name: string; missing?: boolean; path?: string | null; sessions: FreehandSession[] }[];
  archiveProjects?: string[];
  projects?: { name: string; path: string }[];
}

interface FreehandSessionState {
  id: string;
  title: string;
  cwd: string;
  project?: string | null;
  busy: boolean;
  elsewhere?: boolean;
  stopping?: boolean;
  model: string;
  connection?: string;
  service?: string;
  since?: number;
  steer?: boolean;
  reasoning_effort?: string;
  efforts?: string[];
  archived?: boolean;
  pinned?: boolean;
  context_tokens?: number;
  context_window?: number;
  undo_off?: string | null;
  questions?: { id: string; wait: boolean; questions: { title: string; options?: string[] }[] }[];
  queued_messages?: { id: string; text: string; mode: 'steer' | 'queue'; images?: { name: string; picture: string }[] }[];
}

interface FreehandEvent {
  snapshot?: HistoryPage & { said?: string; seq?: number };
  type: string;
  text?: string;
  at?: number;
  replyModel?: string;
  pictures?: string[];
  delta?: string;
  n?: number;
  name?: string;
  args?: { command?: string };
  output?: string;
  ok?: boolean;
  done?: boolean;
  status?: string;
  summary?: string;
  snapshot_warning?: string | null;
  problem?: string;
  reason?: string;
  wait_s?: number;
  attempt?: number;
  max_retries?: number;
  state?: FreehandSessionState;
  texts?: string[];
  images?: FreehandImage[];
  commit?: string;
  files?: FreehandChange[];
  to?: string;
}

interface FreehandImage { name: string; data: string; }
type DraftFile = FreehandFile | { name: string; pdf: ArrayBuffer };
type FreehandFile = { name: string; text: string } | { name: string; path: string };
interface FreehandProjectChoice { id: string; label: string; detail: string; path?: string; current?: boolean; }
interface FreehandCommand { name: string; description: string; }
interface FreehandModels { models: string[]; efforts: Record<string, string[]>; }
interface FreehandChange { path: string; status: string; added: number; deleted: number; binary?: boolean; conflict?: boolean; }
interface FreehandChanges { files: FreehandChange[]; patch: string; off?: string; cut?: boolean; commit?: string; }

interface HistoryPage {
  history: FreehandEvent[];
  older?: string | null;
}
interface FreehandConversation extends HistoryPage {
  state: FreehandSessionState;
  seq?: number;
  said?: string;
}

interface FreehandUsage {
  plan?: string;
  checked?: number;
  windows: { minutes?: number; used_percent: number; resets_at?: number }[];
}

interface FreehandViewState {
  connected: boolean;
  environment?: string;
  scope?: string;
  status: string;
  statusKind?: 'warning';
  overview?: FreehandOverview;
  conversation?: FreehandConversation;
  streaming: boolean;
  working: boolean;
  revision: number;
  usage?: FreehandUsage;
  usageAt?: number;
  usageChecked?: boolean;
  usageLoading?: boolean;
  usageError?: string;
}

interface SkillEntry { name: string; text: string; path: string }
interface ServerEntry { name: string; target: string; kind: 'command' | 'url' }
interface ModelProfile { provider?: string; context?: number; local?: boolean; id: string; name: string; model: string; active: boolean; models: string[] }
type SettingsAction =
  | { action: 'presets' | 'accounts' }
  | { action: 'localModels'; port: number }
  | { action: 'context' | 'git'; id: string }
  | { action: 'signIn' | 'checkLogin' | 'useAccount'; service: 'chatgpt' | 'copilot' }
  | { action: 'skills' | 'mcp' | 'connections' | 'tasks' }
  | { action: 'health'; refresh?: boolean }
  | { action: 'trash' | 'advanced' | 'workspaces' | 'project' }
  | { action: 'restore'; id: string }
  | { action: 'saveAdvanced'; values: Record<string, number | null> }
  | { action: 'saveScripts'; id: string; items: ProjectScript[]; previous: ProjectScript[] }
  | { action: 'saveSkill'; name: string; text: string; previous?: string }
  | { action: 'removeSkill' | 'removeServer' | 'tools'; name: string }
  | { action: 'saveServer'; name: string; target: string; pairs: string; replace: boolean }
  | { action: 'activate' | 'removeConnection' | 'discover'; id: string }
  | { action: 'modelList'; id: string; models: string[] }
  | { action: 'addConnection'; name: string; provider: string; address: string; model: string; key: string; context?: number; google?: boolean };
interface LocalModel { id: string; context?: number }
interface ServicePreset { name: string; provider: string; address: string; model: string; google?: boolean }
interface Account { id: 'chatgpt' | 'copilot'; name: string; present: boolean; current: boolean }
interface LoginProgress { code?: string; done: boolean; opened: boolean }
type FreehandRequest = { type: 'runtimeSettings' | 'runtimeIssue' | 'ready' | 'reconnect' | 'refresh' | 'manual' | 'stop' | 'models' | 'sessions' | 'projects' | 'commands' | 'attachFiles' }
  | { type: 'settings'; seq: number; operation: SettingsAction }
  | { type: 'answer'; id: string; answers: string[] | null }
  | { type: 'undo'; session: string; commit: string; n: number }
  | { type: 'dismissStatus'; status: string }
  | { type: 'new'; project?: string }
  | { type: 'usage'; fresh?: boolean }
  | { type: 'copyCode'; id: number; text: string }
  | { type: 'branch'; id: string; n: number }
  | { type: 'export'; id: string; format: 'md' | 'html' }
  | { type: 'trash'; id: string }
  | { type: 'worktree'; id: string }
  | { type: 'runScript'; id: string; index: number }
  | { type: 'task'; id: string }
  | { type: 'earlier'; revision: number }
  | { type: 'replyImage'; id: string; seq: number; src: string }
  | { type: 'preview'; id: string; picture: string }
  | { type: 'open'; id: string }
  | { type: 'send'; text: string; mode?: 'steer' | 'queue'; images?: FreehandImage[]; files?: DraftFile[] }
  | { type: 'search'; query: string }
  | { type: 'archive'; id: string; archived: boolean }
  | { type: 'pin'; id: string; pinned: boolean }
  | { type: 'rename'; id: string }
  | { type: 'files'; query: string }
  | { type: 'withdraw'; id: string }
  | { type: 'changes'; commit?: string; to?: string; path?: string }
  | { type: 'rewind'; n: number }
  | { type: 'openSource'; reference: string }
  | { type: 'newModel'; session: string; connection: string; model: string }
  | { type: 'configure'; session: string; key: 'model' | 'reasoning_effort'; value: string };

interface ActivityRow extends FreehandSession {
  model?: string;
  doing?: string | { kind: string; label?: string; text?: string } | null;
  input: number; output: number; commands: number;
  status?: string; service?: string;
}

interface ProjectScript { name: string; command: string; setup: boolean }
interface ProjectGit { repo: boolean; branch?: string; changes?: number }
interface ProjectInfo {
  id: string; cwd: string; project?: string; items: ProjectScript[];

}
interface HealthInfo {
  runtime?: { title: string; detail: string; issue?: number };
  version: string; busy: boolean; git: boolean; disk_free: number; config_ok: boolean;
  home: string; pid: number; terminals: number;
}
interface WorkspaceInfo { path: string; files: number; bytes: number; partial: boolean; owners: { title: string }[] }
