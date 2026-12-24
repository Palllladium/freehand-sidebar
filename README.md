# Freehand Sidebar

**Windows x64 · WSL · VS Code 1.150+**

Work with up to three Freehand AI agents in one VS Code sidebar. Connect local or cloud models, inspect tool calls and review changes.

## What's new in 1.1.4

Scroll through fully formatted history, copy text while replies stream and **Shift+drag** files into a chat.

## Get started

1. Install [Freehand](https://github.com/microsoft/FreeHand) in WSL. Make sure `freehand` is on your Linux `PATH` or in `~/.local/bin`.
2. Install **Freehand Sidebar** in VS Code. Press **Ctrl+P**, enter `view Freehand` and select **Freehand**.
3. Connect a model in **Settings → Models** and choose **New session**. Use **Open chat below** to stack chats.

Open only trusted workspaces. Freehand runs in WSL, can read files and execute commands, and sends chat content to your chosen provider.

[User guide](docs/guide.md) · [Changelog](CHANGELOG.md) · [Privacy notice](PRIVACY.md)

| Sessions · Resume a project | Chat · Inspect commands, math and code |
| --- | --- |
| ![Sessions grouped by project](docs/screenshots/sessions.png) | ![Sensor filter explanation with Python and math](docs/screenshots/chat.png) |
| **Models · Connect cloud and local models** | **Review · Inspect changes, undo or branch** |
| ![Models and provider connections](docs/screenshots/models.png) | ![Checkpoint changes, Undo and Branch actions](docs/screenshots/review.png) |

![Two open chats and a collapsed pane](docs/screenshots/workspace.png)

Screenshots use demo data. This independent extension is not an official Microsoft or Freehand product.
