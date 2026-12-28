# Freehand Sidebar privacy notice

Applies to Freehand Sidebar 1.1 for Windows x64 with WSL. This is an independent extension, not an official product of Microsoft or the Freehand project. Its publisher does not run a chat relay or receive a copy of your conversations through the extension.

## What runs where

- **VS Code on Windows.** The sidebar displays projects, paths, conversations, model information, tool calls, output, file changes and account usage. It uses the active editor or workspace to suggest a project. VS Code can retain panel state, including up to 30 text drafts, favorites, pinned and hidden projects, folder colors, expanded groups, sort order and layout. Workspace state stores reply model labels, open session identifiers, pane layout and the workspace and WSL connection scope for restoring chats. The panel can keep up to three conversations, unsent attachments and recent results in memory. Desktop notifications can show a chat title; disable `freehandSidebar.notifyWhenDone` if needed. Settings may be synced according to your VS Code settings and policies. Do not put secrets in launcher or check arguments.
- **Freehand in WSL.** The extension communicates with a loopback Freehand server using a session credential. It can start the server automatically. The server may continue running when VS Code closes. Freehand manages session history, queued messages, provider connections, credentials, project trust and other configuration in its own environment (normally `~/.freehand` and associated credential stores). Files, Git worktrees and checkpoints may also exist outside that directory. The extension does not maintain a separate on-disk conversation archive.
- **Third parties.** Sending a message can disclose prompts, conversation context, selected editor content, attachments, paths, instructions, code and tool results to the configured model provider through Freehand. Agents can read files, run commands or contact external services. Skills, project scripts and MCP servers may have their own permissions and destinations. A local model alone does not guarantee offline operation. Review the project, tools, services and their policies before use.

## Connections, attachments and images

- Configuring a provider passes connection details, including any API key you enter, to Freehand. Sign-in may open a provider's page in your browser. Model discovery can contact a configured service; local discovery queries a loopback port from WSL. Auto-connect can request ChatGPT usage in the background. Freehand 0.1.3 uses the Codex CLI account in the server environment and may refresh its credentials or query OpenAI even when the chat uses another provider.
- Selected text and attached UTF-8 content can become part of the prompt. Attached images can be sent to Freehand and the model. Other files may be referenced by path and read later by tools. Review the draft before sending it.
- A PDF marked **Temp copy** has no usable source path. Sending creates a separate file named `freehand-<random ID>-<label>.pdf` in Windows Temp and passes its WSL path, not inline PDF data, to Freehand. Copies can remain until manual or system cleanup, including if delivery fails. Remove the attachment before sending to avoid creating a copy.
- To display a Markdown image near the viewport, the panel can request a local file through Freehand's session API. In trusted, automatically connected workspaces it can also read supported screenshots from Windows Temp. The panel does not automatically download external Markdown images. Rendering a preview is distinct from attaching an image to a message.

## Optional compatibility and runtime features (1.1.5+)

- **Compatibility.** The command **Freehand: Check Freehand Compatibility** or optional daily alerts fetch the same public JSON file from `raw.githubusercontent.com` over HTTPS. GitHub receives ordinary network metadata, including your IP address. No chat, path, credential, account or local version is appended. Matching happens locally. VS Code retains a cached bulletin, timestamp and the last notice identifier (including the version pair) in extension global state. Opening an issue or guide opens GitHub in your browser.
- **Managed runtime.** Off by default. When enabled, `uv` in WSL downloads a pinned Freehand package and dependencies from the configured Python package index on first use and pin changes. The package host receives ordinary download metadata. Executables are kept in `~/.local/share/freehand-sidebar/` separately from your CLI. Freehand data, credentials and daemon are still shared. Disabling or uninstalling Sidebar does not remove these files.

- **Runtime updates.** Separately off by default. With both managed runtime and runtime updates enabled, Sidebar checks a fixed public `runtime.json` URL on `raw.githubusercontent.com` daily and on Server refresh. GitHub receives ordinary network metadata, not local versions or chat data. VS Code global state retains the signed response, check time, failure flag and last successful approval. Opening an issue navigates to GitHub. A newly approved version can cause a package download on a later WSL launch as above.

## Retention and controls

Freehand Sidebar has no built-in analytics, advertising, tracking pixels or crash-reporting service. This does not cover VS Code, Marketplace, Freehand, the Codex CLI, model providers or third-party tools. Their telemetry, retention and deletion policies are independent.

Use Freehand to manage sessions, trash and connections. Clear drafts and remove local exports, clipboard copies, project files and VS Code state separately as appropriate. Revoking a provider credential may require action at the provider. Uninstalling this extension does not stop the server, erase Freehand data or delete data already sent to a service.

For questions, use the [project issue tracker](https://github.com/Palllladium/freehand-sidebar/issues). Issues are public: do not post tokens, sign-in links, private paths, raw logs or conversations.
