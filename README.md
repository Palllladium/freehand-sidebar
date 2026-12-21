# Freehand Sidebar

**Windows x64 · WSL required · VS Code 1.150+**

Work with Freehand AI agents directly in VS Code. Manage conversations, connect local and cloud models, inspect tool activity, and review code changes without leaving your editor.

The extension starts the [Freehand](https://github.com/microsoft/FreeHand) background server in WSL when needed. This independent project is not an official Microsoft or Freehand product. [Privacy notice](PRIVACY.md).

## What's new in 1.1.1

Upgrading from 1.0.1 on the Marketplace? **Work in up to three chats at once.** Choose **Open chat below** to split the sidebar, then resize, collapse or maximize each conversation. Each chat keeps its own draft and scroll position. WSL auto-connect restores the layout in the same workspace.

- **Type while another agent works.** Streaming replies keep appearing while you type. Rich formatting catches up after a short pause instead of rebuilding the entire answer on each frame.
- **Open long chats with immediate feedback.** The selected chat is highlighted while it loads. History formatting yields to typing, and refreshes preserve your reading position.
- **Keep controls within reach.** Each pane has a full-width message field, a compact bottom toolbar and menus anchored to its own controls.

## Get started

1. Install desktop VS Code 1.150 or later, WSL, and Freehand inside your Linux distribution. Make sure `freehand` is available on the WSL path or in `~/.local/bin`.
2. In **Extensions**, search for `@id:palllladium.freehand-sidebar` and install **Freehand Sidebar**. Alternatively, download the Windows x64 VSIX from [GitHub Releases](https://github.com/Palllladium/freehand-sidebar/releases) and run **Extensions: Install from VSIX**.
3. Press **Ctrl+P**, enter `view Freehand`, and select **Freehand**. Open the sliders icon to configure **Models**.
4. Choose **New session** to work in the active editor's workspace. Use the chevron to select another project or a standalone chat.

**Workspace Trust:** The extension is disabled in Restricted Mode. Open only projects you trust. Freehand agents and tools can read files and run commands.

## Inside the sidebar

| Sessions · Resume a project | Chat · Inspect commands, math and code |
| --- | --- |
| ![Sessions grouped by project](docs/screenshots/sessions.png) | ![Sensor filter explanation with Python and math](docs/screenshots/chat.png) |
| **Models · Connect cloud and local models** | **Review · Inspect changes, undo or branch** |
| ![Models and provider connections](docs/screenshots/models.png) | ![Checkpoint changes, Undo and Branch actions](docs/screenshots/review.png) |

Screenshots use fictional projects, example connections and simulated conversations.

## Work in parallel

![Two open conversations and a collapsed running agent](docs/screenshots/workspace.png)

Choose **Open chat below** in the header to open an existing or new conversation in a second or third row. In Sessions, use a chat's **… → Open below** for a specific conversation. Opening a chat already on screen focuses its pane.

- Drag a divider or focus it and press ↑ / ↓. Double-click to balance the rows.
- Collapse a pane to watch its status, or maximize it to read a long answer. Double-click the title to maximize or restore.
- **Alt+Shift+↑ / ↓** moves focus between chats. In compact mode, **…** contains the other actions.
- **×** closes only the pane. **Stop** interrupts the agent. Closing a pane does not delete the chat.

When auto-connecting to the same WSL workspace, VS Code restores the open chats and pane sizes. Independent conversations can still edit the same files: use separate worktrees for conflicting edits.

## Models

The picker lists the current chat’s models and saved models from other connections. Freehand 0.1.3 may also save a model or effort change as a default. Choosing **↗ New chat** requires confirmation: this makes the other connection the default and starts a blank chat without forwarding history or the draft. The default may change even if chat creation fails. No generation starts from the picker.

- **Accounts** starts ChatGPT or GitHub Copilot sign-in through Freehand. Finish in your browser and choose **Check sign-in**. Copilot requires Freehand's Copilot support in WSL.
- **Local server** reads an OpenAI-compatible `/v1/models` endpoint from WSL using `curl`. Start the service first. Choose a port (e.g. Basalt 8100, Ollama 11434, LM Studio 1234) and select **Find models**. Review the model ID and context window and choose **Save connection**. Use **Make default** only if you want to change the default for new chats.
- **Presets** lists compatible services from Freehand. Vertex AI presets require Google Cloud credentials in WSL.
- **Add connection** supports OpenAI Chat Completions, OpenAI Responses, and Anthropic Messages. Use HTTPS for remote API keys. Select **Models** on a connection to fetch its list automatically. Browsing does not save it. Use **Custom IDs** only to override the list; clear the override to follow the service again.

Freehand manages credentials and session history in WSL. Prompts, attachments, and tool results go to the selected provider. Only trust projects, scripts, skills, and MCP servers you understand.

## History and local images

The panel keeps the last idle chat in memory, not on disk. Returning from Sessions can show a read-only snapshot while Freehand checks the history. Recent replies render first; earlier Markdown is formatted in small batches. Opening another chat replaces the snapshot.

Markdown images near the viewport load through Freehand's session file API. Use relative project paths or allowed WSL paths such as `/tmp/plot.png`. In a trusted workspace with automatic WSL connection, local Windows Temp screenshots are also supported. PNG, JPEG, GIF and WebP files up to 20 MB are supported. External images are not fetched. Click an image to enlarge it.

## Chat and review

| Action | How |
| --- | --- |
| Send or steer | **Enter** |
| Queue a follow-up | **Ctrl+Enter** |
| Insert a newline | **Shift+Enter** |
| Navigate a long chat | Use **Session outline** to jump to requests and Markdown headings. Pin it on wider panels. |
| Inspect context | Select the context ring. The last request count differs from the estimated transcript breakdown and plan quota. |
| Find in the open chat | **Ctrl+F**, then **Enter** or **Shift+Enter** |
| Find files or commands | Type `@` or `/` |
| Attach context | Use the paperclip, paste or drop an image or UTF-8 file, or run **Freehand: Add Editor Selection to Chat**. Other files are referenced by path. |
| Copy math | Hover over a display formula and choose **TeX** |
| Continue from an earlier reply | Choose **Branch**. Both chats share the same files. |
| Isolate edits | Open **Project** in a Git chat and choose **New worktree chat**. The branch starts at HEAD. |
| Review changes | Select a file or the checkpoint header. **Undo** restores the latest file changes and keeps the conversation. **Rewind** previews earlier restore options. |
| Export | Open the chat's actions menu for Markdown or HTML. `/export` saves Markdown. |

Reply model labels appear for turns observed by this extension. Freehand 0.1.3 does not include historical model IDs in its timeline. Disable background completion notifications with `freehandSidebar.notifyWhenDone`.

## Settings and troubleshooting

- **Skills** manages personal skills. **MCP** adds command or HTTP servers and checks tools. For privacy only the executable or URL origin is shown and copied. Replacing a server requires its complete configuration.
- **Activity** lists running chats and estimated input/output tokens. **ChatGPT Usage** shows subscription limits when the Codex CLI is signed in inside the same WSL environment. This is the Codex CLI account, not necessarily the chat account. Freehand 0.1.3 does not report quotas for other providers. Switching chat models does not switch this meter. Auto-connect checks limits in the background. Results are reused for one minute; refresh manually for a new check.
- **Project** shows Git status and project scripts. Running a script opens a WSL terminal after confirmation. **Storage** restores chats from Freehand's trash and lists standalone workspaces.
- **Advanced** adjusts token limits, retries, and timeouts for new chats. **Server** reports health, configuration status, and free space.
- If auto-connect fails, check `freehandSidebar.wslDistro` and `freehandSidebar.wslUser`. Custom wrappers use an absolute Linux path in `freehandSidebar.wslLauncher` and space-separated `freehandSidebar.wslLauncherArgs`. The extension appends `web --background`.
- In a Remote-WSL window use the project picker. **Freehand: Stop Background Server** stops Freehand. **Freehand: Shut Down WSL** stops all distributions and their processes after confirmation.

Tested against Freehand 0.1.3 in Ubuntu WSL. This version does not expose child-run monitoring, structured plans or approval requests in this interface. Markdown is never an authorization. The local Freehand web API may change between versions.

## Optional project checks

If you already use a trusted WSL wrapper, you can require a check before creating a project chat or sending a message. Configure **User Settings (JSON)**, not workspace settings. For example:

```json
{
  "freehandSidebar.wslLauncher": "/opt/tools/agent-wrapper",
  "freehandSidebar.wslLauncherArgs": "start",
  "freehandSidebar.wslProjectChecks": {
    "demo-project": ["check", "--read-only"]
  }
}
```

Startup runs `agent-wrapper start web --background`. A path with an exact `demo-project` folder component also requires `agent-wrapper check --read-only` to succeed within eight seconds. Checks run on the configured WSL distribution with literal arguments, **instead of** the startup arguments. They receive no project path. All matching rules must succeed. Choose a wrapper that performs safe, non-interactive checks regardless of the current directory. These checks are not a sandbox or a replacement for project trust.

No project checks run by default.

## Development

Run `npm ci`, `npm run lint` and `npm test`. Press **F5** for an Extension Development Host. Package with `npm run package:vsix`, then run `npm run verify:vsix`. To regenerate the five documentation images, install Chromium with `npx playwright install chromium` and run `npm run screenshots` after compilation. The fixture uses no real accounts or sessions. Run `npm run icon` to regenerate the Marketplace PNG from `media/icon.svg` with Chromium.

After compilation, `node scripts/check-wsl.cjs` runs integration checks against a temporary Freehand home and Git repository. It expects Freehand installed by uv in the default WSL distribution. Add `--basalt` for local discovery or `--basalt --generate` to also send and interrupt local test requests.
