# Freehand compatibility

**Supported environment:** VS Code 1.150+ on Windows x64 with Freehand in WSL. Sidebar and Freehand have separate versions. Find the running server under **Settings → Server**, not just `freehand --version` in your shell.

[Latest API checks](https://github.com/Palllladium/freehand-sidebar/actions/workflows/compatibility.yml) · [Open compatibility reports](https://github.com/Palllladium/freehand-sidebar/issues?q=is%3Aissue+is%3Aopen+compatibility) · [Report a problem](https://github.com/Palllladium/freehand-sidebar/issues/new/choose)

| Sidebar | Freehand | Scope |
| --- | --- | --- |
| 1.1.4 | 0.1.3, 0.1.6 | Local API smoke tests passed. |

## What the monitor checks

Daily and on release, GitHub Actions downloads the latest public Windows VSIX, extracts its API client, and installs the latest stable `freehand-ai` on a disposable Linux runner. It checks daemon startup and reuse, history, branching, images, three event subscriptions, worktrees, settings, skills and a dummy MCP server. An in-process test provider on loopback exercises model discovery, streaming and cancellation. No user chats, credentials or real model calls. This does not test the Windows extension host, provider login, inference or custom launchers.

Two failed smoke attempts on a scheduled or release run trigger a public triage issue for that version pair. Installation and infrastructure failures stay in Actions. A failing run is **not** a confirmed incompatibility. Subscribe to the relevant issue for progress. Maintainers review reports before publishing version-specific alerts.

## Installed versions

Sidebar 1.1.4 uses your existing Freehand installation. It never silently upgrades your CLI. Check the latest test results and any open issues before updating Freehand. Wait for in-progress work to finish before restarting your server.

## Maintaining the bulletin

Verify a failure locally before updating [advisories.json](advisories.json). Use one entry per affected pair, for example `{"sidebar":"1.1.5","freehand":"0.1.6","issue":123,"phase":"investigating"}`. This is a format example, not a live incident. Link a real public Sidebar issue with reproduction steps, workarounds and status updates. Change to `fixing` only once work starts, and to `fixed` when a fix is available. After a successful retest, update the issue and release notes before closing. A passing run never auto-promotes the runtime pin.
