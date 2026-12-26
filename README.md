# Freehand Sidebar

[![Release](https://img.shields.io/github/v/release/Palllladium/freehand-sidebar)](https://github.com/Palllladium/freehand-sidebar/releases/latest) [![CI](https://img.shields.io/github/actions/workflow/status/Palllladium/freehand-sidebar/ci.yml?label=CI)](https://github.com/Palllladium/freehand-sidebar/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Use [Microsoft Freehand](https://github.com/microsoft/FreeHand) in the VS Code sidebar on Windows.**

Freehand runs in WSL. Open a chat from your existing project history, send a selection from the editor, and review the resulting diff beside your code. Sidebar uses your Freehand sessions and model connections, so you don't have to start over or copy a transcript into a new chat.

[Install from Marketplace](https://marketplace.visualstudio.com/items?itemName=palllladium.freehand-sidebar) · Windows x64 · WSL · VS Code 1.150+

[![Freehand Sidebar in VS Code on Windows with WSL](docs/social-preview.png)](docs/demo.gif)

[Watch the short demo](docs/demo.gif) · [Guide](docs/guide.md) · [Compatibility](docs/compatibility.md) · [Roadmap](docs/roadmap.md) · [Privacy notice](PRIVACY.md)

## What you can do

- **Work with local or cloud models.** Connect an OpenAI-compatible server such as Ollama or LM Studio, or use an account or API connection configured in Freehand.
- **Follow a long task.** Inspect commands and their output, check context usage, and jump to a request or Markdown heading from the session outline.
- **Ask a side question.** Branch from an earlier reply without changing the original conversation. Keep up to three chats visible, resize them or collapse a running chat to its status.
- **Review edits.** Inspect changed files and undo a turn’s edits without losing the chat. Branching a conversation doesn't isolate files; use a separate Git worktree for independent edits.

## Get started

1. Install [Freehand](https://github.com/microsoft/FreeHand) in WSL. Put `freehand` on your Linux `PATH` or in `~/.local/bin`.
2. Install the extension in VS Code on Windows. Press **Ctrl+P**, enter `view Freehand` and select **Freehand**.
3. Resume a session or choose **New session**. No model yet? Open **Settings → Models**.

Try selecting a function in your editor and running **Freehand: Add Editor Selection to Chat** from the Command Palette. To keep another conversation in view, choose **Open chat below**.

Only open trusted projects. Freehand can read files, execute commands and send content to the selected provider.

## What's new in 1.1.7

Choose folder colors, hide projects without deleting chats, and restore them from **Hidden projects**. Click image names to preview attachments. The redesigned Settings panel shows live chat stages in **Activity**.

| Sessions · Resume a project | Chat · Inspect commands, math and code |
| --- | --- |
| ![Sessions grouped by project](docs/screenshots/sessions.png) | ![Sensor filter explanation with Python and math](docs/screenshots/chat.png) |
| **Models · Connect cloud and local models** | **Review · Inspect changes, undo or branch** |
| ![Models and provider connections](docs/screenshots/models.png) | ![Checkpoint changes, Undo and Branch actions](docs/screenshots/review.png) |

Demo data only. Independent extension, not an official Microsoft or Freehand product. [Changelog](CHANGELOG.md)
