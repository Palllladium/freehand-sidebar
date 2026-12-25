# Freehand Sidebar

[![Release](https://img.shields.io/github/v/release/Palllladium/freehand-sidebar)](https://github.com/Palllladium/freehand-sidebar/releases/latest) [![CI](https://img.shields.io/github/actions/workflow/status/Palllladium/freehand-sidebar/ci.yml?label=CI)](https://github.com/Palllladium/freehand-sidebar/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Three Freehand chats. One VS Code sidebar.** Use local or cloud models, inspect tools and review changes without leaving your editor.

[Install from Marketplace](https://marketplace.visualstudio.com/items?itemName=palllladium.freehand-sidebar) · Windows x64 · WSL · VS Code 1.150+

[![Resize and collapse three Freehand chats](docs/social-preview.png)](docs/demo.gif)

[Watch the short demo](docs/demo.gif) · [Guide](docs/guide.md) · [Compatibility](docs/compatibility.md) · [Roadmap](docs/roadmap.md) · [Privacy notice](PRIVACY.md)

## Get started

1. Install [Freehand](https://github.com/microsoft/FreeHand) in WSL. Put `freehand` on your Linux `PATH` or in `~/.local/bin`.
2. Install the extension. Press **Ctrl+P**, enter `view Freehand` and select **Freehand**.
3. Connect a model in **Settings → Models**. Select **New session**, then **Open chat below** to stack chats.

Only open trusted projects. Freehand can read files, execute commands and send content to your provider. Chats can edit the same files; use separate worktrees to isolate changes.

## What's new in 1.1.5

Check for compatibility notices or opt in to a [version-pinned WSL runtime](docs/compatibility.md). Your existing CLI stays unchanged.

| Sessions · Resume a project | Chat · Inspect commands, math and code |
| --- | --- |
| ![Sessions grouped by project](docs/screenshots/sessions.png) | ![Sensor filter explanation with Python and math](docs/screenshots/chat.png) |
| **Models · Connect cloud and local models** | **Review · Inspect changes, undo or branch** |
| ![Models and provider connections](docs/screenshots/models.png) | ![Checkpoint changes, Undo and Branch actions](docs/screenshots/review.png) |

Demo data only. Independent extension, not an official Microsoft or Freehand product. [Changelog](CHANGELOG.md)
