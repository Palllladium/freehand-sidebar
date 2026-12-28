# Freehand Sidebar guide

[Getting started](../README.md) · [Privacy notice](../PRIVACY.md)

## Work in parallel

![Two open conversations and a collapsed running agent](screenshots/workspace.png)

Choose **Open chat below** in the header to open an existing or new conversation in a second or third row. In Sessions, use a chat's **… → Open below** for a specific conversation. Opening a chat already on screen focuses its pane.

- Drag a divider or focus it and press ↑ / ↓. Double-click to balance the rows.
- Collapse a pane to watch its status, or maximize it to read a long answer. Double-click the title to maximize or restore.
- **Alt+Shift+↑ / ↓** moves focus between chats. In compact mode, **…** contains the other actions.
- **×** closes only the pane. **Stop** interrupts the agent. Closing a pane does not delete the chat.

When auto-connecting to the same WSL workspace, VS Code restores the open chats and pane sizes. Independent conversations can still edit the same files: use separate worktrees for conflicting edits.

## Projects and attachments

In Sessions, use **Project options** (sliders next to the pin) beside a folder to choose a color or return to **Auto** (based on its path). **Hide from projects** removes it from the list and recent suggestions, not from disk. Find its chats by searching or use **Hidden projects → Restore**. Pins and color choices survive hiding.

Drop a PDF to add a local reference. If Windows supplies only bytes, **Temp copy** means the default WSL connection will save a copy in Windows Temp when you send, then share its WSL path. The limit for copies is 24 MiB combined. Use the paperclip for larger documents or to reference the original instead. File access depends on agent tools. Keep the copy until the agent finishes; Windows may clean it up later.

Click an image name to preview it. In a draft, **×** removes only that attachment.

## Agent questions

Freehand 0.2.0 can ask one or more questions. Select **Waiting for you** (paused) or **Answer …** (non-blocking) above the draft, pick suggestions or type answers, then send. **Skip request** explicitly declines the entire request. Both answering and skipping can resume work or start a new turn. Closing the dialog does neither. Unsubmitted answers are not persisted across chat changes or reloads.

## Models

The picker lists the current chat’s models and saved models from other connections. Freehand 0.1.3 may also save a model or effort change as a default. Choosing **↗ New chat** requires confirmation: this makes the other connection the default and starts a blank chat without forwarding history or the draft. The default may change even if chat creation fails. No generation starts from the picker.

- **Accounts** starts ChatGPT or GitHub Copilot sign-in through Freehand. Finish in your browser and choose **Check sign-in**. Copilot requires Freehand's Copilot support in WSL.
- **Local server** reads an OpenAI-compatible `/v1/models` endpoint from WSL using `curl`. Start the service first. Choose a port (e.g. Basalt 8100, Ollama 11434, LM Studio 1234) and select **Find models**. Review the model ID and context window and choose **Save connection**. Use **Make default** only if you want to change the default for new chats.
- **Presets** lists compatible services from Freehand. Vertex AI presets require Google Cloud credentials in WSL.
- **Add connection** supports OpenAI Chat Completions, OpenAI Responses, and Anthropic Messages. Use HTTPS for remote API keys. Select **Models** on a connection to fetch its list automatically. Browsing does not save it. Use **Custom IDs** only to override the list; clear the override to follow the service again.

Freehand manages credentials and session history in WSL. Prompts, attachments, and tool results go to the selected provider. Only trust projects, scripts, skills, and MCP servers you understand.

## History and local images

The panel keeps the last idle chat in memory, not on disk. Returning from Sessions can show a read-only snapshot while Freehand checks the history. Restored text is formatted on open, so long conversations may take a little longer to load but keep their layout as you scroll. Opening another chat replaces the snapshot.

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
| Attach context | Use the paperclip, paste or drop an image or UTF-8 file, or run **Freehand: Add Editor Selection to Chat**. If VS Code intercepts the drag, hold **Shift** while dragging. Use the paperclip for other file types. |
| Copy math | Hover over a display formula and choose **TeX** |
| Continue from an earlier reply | Choose **Branch**. Both chats share the same files. |
| Isolate edits | Open **Project** in a Git chat and choose **New worktree chat**. The branch starts at HEAD. |
| Review changes | Select a file or the checkpoint header. **Undo** restores the latest file changes and keeps the conversation. **Rewind** previews earlier restore options. |
| Export | Open the chat's actions menu for Markdown or HTML. `/export` saves Markdown. |

### Context in a narrow sidebar

The ring stays visible below the prompt. At 394 px or narrower the percentage moves into the popover. Click the ring for the last reported count and configured window. The breakdown is an estimate, not a hard limit on the next prompt: Freehand can compact history.

![The same context indicator at 440 and 340 px, with the token breakdown open](screenshots/context.png)

Reply model labels appear for turns observed by this extension. Freehand 0.1.3 does not include historical model IDs in its timeline. Disable background completion notifications with `freehandSidebar.notifyWhenDone`.

## Settings and troubleshooting

For **Freehand: Check Freehand Compatibility**, optional alerts and version-pinned WSL installs, see [compatibility and updates](compatibility.md). Both automatic options are off by default.

- **Skills** manages personal skills. **MCP** adds command or HTTP servers and checks tools. For privacy only the executable or URL origin is shown and copied. Replacing a server requires its complete configuration.
- **Activity** lists running chats and estimated input/output tokens. **ChatGPT Usage** shows subscription limits when the Codex CLI is signed in inside the same WSL environment. This is the Codex CLI account, not necessarily the chat account. Freehand 0.1.3 does not report quotas for other providers. Switching chat models does not switch this meter. Auto-connect checks limits in the background. Results are reused for one minute; refresh manually for a new check.
- **Project** shows Git status and project scripts. Running a script opens a WSL terminal after confirmation. **Storage** restores chats from Freehand's trash and lists standalone workspaces.
- **Advanced** adjusts token limits, retries, and timeouts for new chats. **Server** reports health, configuration status, and free space.
- If auto-connect fails, check `freehandSidebar.wslDistro` and `freehandSidebar.wslUser`. Custom wrappers use an absolute Linux path in `freehandSidebar.wslLauncher` and space-separated `freehandSidebar.wslLauncherArgs`. The extension appends `web --background`.
- In a Remote-WSL window use the project picker. **Freehand: Stop Background Server** stops Freehand. **Freehand: Shut Down WSL** stops all distributions and their processes after confirmation.

Agent questions are not permission prompts. This interface does not expose structured approval requests. Markdown is never an authorization. The local Freehand web API may change between versions.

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
