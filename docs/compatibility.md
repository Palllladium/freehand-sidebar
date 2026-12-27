# Freehand compatibility

**Supported environment:** VS Code 1.150+ on Windows x64 with Freehand in WSL. Sidebar and Freehand have separate versions. Find the running server under **Settings → Server**, not just `freehand --version` in your shell.

[Latest API checks](https://github.com/Palllladium/freehand-sidebar/actions/workflows/compatibility.yml) · [Open compatibility reports](https://github.com/Palllladium/freehand-sidebar/issues?q=is%3Aissue+is%3Aopen+compatibility) · [Report a problem](https://github.com/Palllladium/freehand-sidebar/issues/new/choose)

| Sidebar | Freehand | Scope |
| --- | --- | --- |
| 1.1.4 | 0.1.3, 0.1.6 | Local API smoke tests passed. |
| 1.1.6–1.1.8 | 0.1.6 | Managed runtime pin. |
| 1.1.9–1.1.10 | 0.2.0 | Managed runtime pin; supports interactive questions. |

## What the monitor checks

Daily and on release, GitHub Actions downloads the latest public Windows VSIX, extracts its API client, and installs the latest stable `freehand-ai` on a disposable Linux runner. It checks daemon startup and reuse, history, branching, images, three event subscriptions, worktrees, settings, skills and a dummy MCP server. An in-process test provider on loopback exercises model discovery, streaming and cancellation. No user chats, credentials or real model calls. This does not test the Windows extension host, provider login, inference or custom launchers.

Two failed smoke attempts on a scheduled or release run trigger a public triage issue for that version pair. Installation and infrastructure failures stay in Actions. A failing run is **not** a confirmed incompatibility. Subscribe to the relevant issue for progress. Maintainers review reports before publishing version-specific alerts.

## Updates and alerts (from Sidebar 1.1.6)

- **Default:** keep your existing CLI, launcher and WSL settings. Update the CLI separately after checking known issues. No automatic download of a bulletin or runtime.
- **Check once:** run **Freehand: Check Freehand Compatibility** in VS Code. For automatic daily checks, enable `freehandSidebar.compatibilityAlerts`. It fetches a small public bulletin from GitHub and filters by the connected server and installed Sidebar versions locally. No alert does not guarantee compatibility. If offline or unable to connect, use the links above.
- **Optional managed installation:** install `uv` and Python 3.10+ in WSL, enable `freehandSidebar.managedRuntime` in VS Code User Settings, then reconnect. The first launch for each reviewed pin downloads `freehand-ai` and dependencies into `~/.local/share/freehand-sidebar/<version>` without upgrading your normal CLI. For a custom launcher, first check the wrapper instructions below. It shares the usual Freehand data and daemon, **not** a sandbox. If a previous server is busy, finish active work and run **Developer: Reload Window** to retry the upgrade. Never kill a working server to force an update.
- **Switch back:** disable the managed setting and reconnect after work is idle. This returns to your normal CLI, not an earlier copy of your session data. Back up important work before changing runtimes. Only remove unused version directories when no process is using them.

### Signed runtime updates (1.1.10+)

Optional, off by default. In VS Code User Settings enable both `freehandSidebar.managedRuntime` and `freehandSidebar.runtimeUpdates`. See **Settings → Server → Update settings**. Sidebar checks the public [signed feed](runtime.json) in the background once a day after connecting. Use **Refresh** in Server to recheck immediately when automatic updates are enabled. A check does not restart Freehand. A recent, approved version compatible with this Sidebar can be installed on a **subsequent** launch. The Freehand daemon keeps active work running; reconnect after it finishes. If uv fails, Sidebar tries the previous installed executable. This does not roll back profile changes or failures after the new program starts.

The feed signs version decisions, not package bytes or dependencies. Use a trusted Python index. Offline, invalid, paused, testing or client-incompatible approvals do not start an upgrade. Turn off runtime updates to return to the VSIX pin; keep backups before downgrading. External and manually connected servers are not updated.

### Custom launchers

Keep the default (unmanaged) mode unless your trusted launcher explicitly accepts an executable argument. For example, with `wslLauncherArgs` set to `start {runtime}`, your wrapper receives `start`, a single executable path, `web`, `--background`. After its own checks it can shift off `start` and run `exec "$@"`. The final `{runtime}` argument is replaced by the pinned executable in managed mode or `freehand` otherwise. Do not pass an argument like this to a wrapper that always prepends `freehand`. Package installation runs **before** the wrapper: configure WSL network access for uv separately. Project check arguments do not change.

## Maintaining the bulletin

Verify a failure locally before updating [advisories.json](advisories.json). Use one entry per affected pair, for example `{"sidebar":"1.1.6","freehand":"0.1.6","issue":123,"phase":"investigating"}`. This is a format example, not a live incident. Link a real public Sidebar issue with reproduction steps, workarounds and status updates. Change to `fixing` only once work starts, and to `fixed` when a fix is available. After a successful retest, update the issue and release notes before closing. A passing run never auto-promotes the runtime pin.


## Maintaining runtime approvals

After a first-pass success on a new stable release the isolated proposal job prepares only [runtime-candidate.json](runtime-candidate.json) on a review branch. It requests a draft PR or files an issue with a comparison link if PR creation is disabled. A retry, manual run or unsigned PR never activates an update. GitHub may not trigger CI on bot-created branches. Check upstream changes, Windows launch, migration, busy sessions, questions, rollback and supported Sidebar versions manually before approving. Do not merge the candidate alone.

Review every field. Increment `sequence` for each publication. For `testing` or `paused`, retain the prior approved version, set `latest` to the new release and optionally include a numeric Sidebar `issue` for a pause. For `approved`, `latest` and `approved` must match. Set `minimumSidebar` to the earliest validated client. On the trusted Windows signing machine, run `scripts/sign-runtime.ps1 -Approve` locally from reviewed code. Verify with `npm test` and commit the resulting `docs/runtime.json` with the candidate. Never put signing keys in CI. `-Initialize` is for key creation only: the non-exportable Windows CNG key is user-local. Losing it requires shipping a new verification key in a Sidebar release.
