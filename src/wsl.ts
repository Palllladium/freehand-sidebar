import { validVersion } from './runtime';
import { runtimePin } from './compatibility';
import { execFile } from 'node:child_process';
import { join, posix } from 'node:path';
import { promisify } from 'node:util';
import { parseSignInLink } from './freehand';

const execute = promisify(execFile);

export async function localModels(settings: WslSettings, port = 8100): Promise<LocalModel[]> {
  try {
    const raw = await runWsl(settings, ['/usr/bin/curl', '-q', '--noproxy', '*', '-fsS', '--max-time', '4',
      '--max-filesize', '1048576', `http://127.0.0.1:${port}/v1/models`], 6500);
    const result = JSON.parse(raw) as { data: { id: string; meta?: { n_ctx?: number } }[] };
    const models = result.data.filter(m => typeof m.id === 'string' && m.id.length && m.id.length <= 500)
      .map(m => ({ id: m.id, context: Number.isSafeInteger(m.meta?.n_ctx) ? m.meta?.n_ctx : undefined }));
    if (models.length) return models;
  } catch { /* Do not forward WSL output to the webview. */ }
  throw new Error(`No models at 127.0.0.1:${port}/v1 from WSL. Check the port or enter the model ID manually.`);
}
export const wslExecutable = () => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe');

export interface WslSettings {
  distro: string;
  user: string;
  launcher: string;
  launcherArgs: string;
  projectChecks: Record<string, string[]>;
  legacyCheck: boolean;
  managed?: boolean;
  runtime?: { target: string; fallback: string };
}

async function runWsl(settings: WslSettings, args: string[], timeout: number): Promise<string> {
  if (process.platform !== 'win32') throw new Error('Freehand auto-connect requires Windows with WSL.');
  if (settings.launcher && !posix.isAbsolute(settings.launcher)) throw new Error('Use an absolute Linux path for the WSL launcher.');
  try {
    const target = [...(settings.distro ? ['--distribution', settings.distro] : []), ...(settings.user ? ['--user', settings.user] : [])];
    const { stdout } = await execute(wslExecutable(), [...target, '--exec', ...args], {
      timeout,
      maxBuffer: 64 * 1024,
      windowsHide: true,
    });
    return stdout.trim();
  } catch {
    // The launcher prints a credential. Never surface child-process output or errors as-is.
    throw new Error(`Could not run Freehand in ${settings.distro || 'the default WSL distribution'}. Check that Freehand is installed and the WSL settings are correct.`);
  }
}

// The launch script is a constant: the launcher and its optional arguments arrive as positional parameters,
// so no user-supplied string is ever interpolated into the script (no shell injection).
// A graphical launch has no interactive shell setup. Use the user's WSL Node, if installed
// with NVM, because Freehand starts coding agents that need it. One stable lock file keeps
// concurrent windows from launching duplicate servers even when launch paths differ.
// This script runs under the same lock as the ordinary launcher. Each pin has
// its own uv tool directory. Keep older installs intact for rollback.
function managedScript(target: string, fallback: string) {
  // Both parameters are restricted to decimal version triples, even after signature verification.
  if (!validVersion(target) || !validVersion(fallback)) throw new Error('Invalid managed runtime version.');
  return `set -eu
root="$HOME/.local/share/freehand-sidebar"
base="$root/${target}"
export UV_TOOL_DIR="$base/tools" UV_TOOL_BIN_DIR="$base/bin"
bin="$UV_TOOL_BIN_DIR/freehand"
if [ ! -x "$bin" ]; then
  if ! uv --no-config --no-progress tool install --no-python-downloads --python '>=3.10' 'freehand-ai==${target}' >&2; then
    [ '${target}' != '${fallback}' ] || exit 1
    export UV_TOOL_DIR="$root/${fallback}/tools" UV_TOOL_BIN_DIR="$root/${fallback}/bin"
    bin="$UV_TOOL_BIN_DIR/freehand"
    [ -x "$bin" ] || exit 1
  fi
fi
if [ "$#" -gt 0 ]; then exec "$@" "$bin" web --background; fi
exec "$bin" web --background`;
}
export const managedLaunch = managedScript(runtimePin, runtimePin);

export function launchCommand(managed = false): string {
  return 'if [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" --no-use; '
    + 'nvm use --silent default >/dev/null 2>&1; fi; '
    + 'export PATH="$HOME/.local/bin:$PATH"; cd "$HOME" || exit 1; '
    + 'mkdir -p "$HOME/.cache"; lock="$HOME/.cache/freehand-sidebar.lock"; '
    + (managed ? 'exec /usr/bin/flock --close --wait 50 "$lock" /bin/bash -c "$1" freehand-sidebar "${@:2}"'
    : 'if [ -n "$1" ]; then exec /usr/bin/flock --close --wait 50 "$lock" "$@" web --background; fi; '
    + 'freehand_bin=$(command -v freehand) || exit 127; exec /usr/bin/flock --close --wait 50 "$lock" "$freehand_bin" web --background');
}

// A wrapper must explicitly accept a final executable path before `web`.
// Never bypass a wrapper, pass it executable shell text or rewrite its file.
export function launchArgs(settings: WslSettings) {
  const args = settings.launcher ? settings.launcherArgs.split(/\s+/).filter(Boolean) : [];
  const launcher = settings.launcher ? [settings.launcher, ...args] : [];
  const placeholder = launcher.at(-1) === '{runtime}';
  if (settings.managed && launcher.length && !placeholder) {
    throw new Error('Managed Freehand cannot replace a custom WSL launcher. Disable managedRuntime or configure a wrapper that accepts {runtime}.');
  }
  if (placeholder) launcher.pop();
  const script = settings.runtime ? managedScript(settings.runtime.target, settings.runtime.fallback) : managedLaunch;
  const command = settings.managed ? [script, ...launcher] : [...launcher, ...(placeholder ? ['freehand'] : [])];
  return ['/bin/bash', '-c', launchCommand(settings.managed), 'freehand-sidebar', ...command];
}

export async function connectToWsl(settings: WslSettings) {
  // Allow extra time for the optional first package download.
  const stdout = await runWsl(settings, launchArgs(settings), settings.managed ? 180000 : 90000).catch(error => {
    if (!settings.managed) throw error;
    throw new Error(`Could not start managed Freehand ${settings.runtime?.target ?? runtimePin}. Check uv, Python 3.10+ and package access in WSL, or disable managedRuntime.`);
  });
  try {
    const { url, stale } = JSON.parse(stdout) as { url: string; stale?: boolean };
    return { ...parseSignInLink(url), stale: stale === true };
  } catch {
    throw new Error('The WSL launcher did not return a local Freehand sign-in URL.');
  }
}

export async function toWslPath(settings: WslSettings, path: string): Promise<string> {
  const unc = /^\\\\(?:wsl\$|wsl\.localhost)\\([^\\]+)(.*)$/i.exec(path);
  if (unc) {
    const distro = settings.distro || await runWsl(settings, ['/usr/bin/printenv', 'WSL_DISTRO_NAME'], 8000);
    if (unc[1].toLowerCase() !== distro.toLowerCase()) throw new Error('This folder belongs to a different WSL distribution.');
    return unc[2].replaceAll('\\', '/') || '/';
  }
  const mapped = await runWsl(settings, ['/usr/bin/wslpath', '-a', '-u', path], 8000);
  if (!mapped.startsWith('/')) throw new Error('Could not translate the workspace path to WSL.');
  return mapped;
}

export async function toWindowsPath(settings: WslSettings, path: string) {
  if (!posix.isAbsolute(path) || path.startsWith('//') || /[\x00-\x1f]/.test(path)) throw new Error('Invalid WSL file path.');
  try { return await runWsl(settings, ['/usr/bin/wslpath', '-w', path], 8000); }
  catch { throw new Error(`Could not map the WSL file to Windows: ${path}`); }
}

export async function findLocalSource(settings: WslSettings, roots: string[], name: string) {
  if (!roots.length || !name || name.includes('/')) return [];
  const literal = name.replace(/[\\*?[\]]/g, '\\$&');
  const excluded = ['.git', 'node_modules', '.lake', '.venv'];
  try {
    const output = await runWsl(settings, ['/usr/bin/find', '-P', ...roots, '-maxdepth', '8', '(',
      '-type', 'd', '(', ...excluded.flatMap((dir, index) => [...(index ? ['-o'] : []), '-name', dir]), ')', '-prune', ')',
      '-o', '-type', 'f', '-name', literal, '-print0'], 5000);
    return output.split('\0').filter(Boolean).slice(0, 40);
  } catch { return []; }
}

export async function shutDownWsl() {
  if (process.platform !== 'win32') throw new Error('This command requires Windows.');
  try { await execute(wslExecutable(), ['--shutdown'], { timeout: 15000, windowsHide: true }); }
  catch { throw new Error('Windows could not shut down WSL.'); }
}

// The project can select a check by folder name, never supply executable code or arguments.
export function projectCommands(settings: WslSettings, cwd: string | null): string[][] {
  if (!cwd) return [];
  const rules = settings.projectChecks;
  const invalid = new Error('Check freehandSidebar.wslProjectChecks: use folder names and non-empty lists of literal arguments.');
  if (!rules || typeof rules !== 'object' || Array.isArray(rules)) throw invalid;
  if (settings.legacyCheck && !Object.keys(rules).length) {
    throw new Error('Your old project check has not been migrated. Configure freehandSidebar.wslProjectChecks in User Settings before continuing.');
  }
  const folders = new Set(posix.normalize(cwd).split('/'));
  const commands: string[][] = [];
  for (const [folder, args] of Object.entries(rules)) {
    if (!folder || folder === '.' || folder === '..' || /[/\\\x00-\x1f]/.test(folder) || !Array.isArray(args)
        || !args.length || args.some(arg => typeof arg !== 'string' || !arg || arg.includes('\0'))) throw invalid;
    if (!folders.has(folder)) continue;
    if (!posix.isAbsolute(settings.launcher)) throw new Error('Project checks require an absolute freehandSidebar.wslLauncher path.');
    commands.push([settings.launcher, ...args]);
  }
  return commands;
}

export async function checkProject(settings: WslSettings, cwd: string | null): Promise<void> {
  for (const args of projectCommands(settings, cwd)) {
    try { await runWsl(settings, args, 8000); }
    catch { throw new Error('WSL project check failed. Check your launcher and freehandSidebar.wslProjectChecks.'); }
  }
}
