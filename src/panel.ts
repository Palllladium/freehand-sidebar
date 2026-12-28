import { randomBytes } from 'node:crypto';
import type { Uri } from 'vscode';

const icons = {
  split: 'M2 2h12v12H2zM2 8h12',
  maximize: 'M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4',
  restore: 'M6 2v4H2m12 0h-4V2m0 12v-4h4M2 10h4v4',
  copy: 'M6 6h8v8H6zM10 4V2H2v8h2',
  brand: 'M6 8V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v3l-1 3-2-2h-2M1 14l1-2V9a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H4Z',
  outline: 'M2 3h1m3 0h8M2 8h1m3 0h6M2 13h1m3 0h8',
  plug: 'M5 2v4m6-4v4M3 6h10v2a5 5 0 0 1-10 0zM8 13v2',
  box: 'M1 5l7-4 7 4v7l-7 3-7-3ZM1 5l7 3 7-3M8 8v7',
  pulse: 'M1 8h3l2-6 4 12 2-6h3',
  trash: 'M2 4h12M6 2h4M4 5l1 9h6l1-9M7 7v4m2-4v4',
  server: 'M2 2h12v5H2zM2 9h12v5H2zM5 4v1m0 6v1',
  branch: 'M4 2v9m1.5 1.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM13.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM12 5.5C12 10 4 7 4 11',
  pin: 'M6 2h7l-2 3v3l2 2H4l2-2V5L4 2zM8 10v5',
  success: 'M8 1.8a6.2 6.2 0 1 0 0 12.4 6.2 6.2 0 1 0 0-12.4ZM5 8l2 2 4-4',
  failure: 'M8 1.8a6.2 6.2 0 1 0 0 12.4 6.2 6.2 0 1 0 0-12.4ZM6 6l4 4m0-4-4 4',
  back: 'M12.5 8H3.5m4-4-4 4 4 4',
  plus: 'M8 3.5v9m-4.5-4.5h9',
  refresh: 'M13 6A5.2 5.2 0 1 0 13 10m0-7v3h-3',
  usage: 'M3 11a5.6 5.6 0 1 1 10 0M8 8l2-2M3.3 13h9.4',
  close: 'M4.5 4.5l7 7m0-7-7 7',
  search: 'M10 10l3 3m-2.5-6.5A4 4 0 1 1 2.5 6.5a4 4 0 0 1 8 0Z',
  terminal: 'M3 3.5h10v9H3zM5 6l2 2-2 2m4 0h2',
  edit: 'M3 13l.6-3.1L10.7 2.8l2.5 2.5-7.1 7.1L3 13Zm6.3-8.8 2.5 2.5',
  note: 'M4 3h8v10H4zM6 6h4m-4 3h4',
  settings: 'M2 5h4m3 0h5M2 11h7m3 0h2M9 5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Zm3 6a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0Z',
  diff: 'M4 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM6 6h4m-2-2v4m-2 3h4',
  chat: 'M3 3.5h10v7H7L3 13V3.5Z',
  folder: 'M2.5 5h4L8 3.5h5.5v9h-11Z',
  queue: 'M2 3h12M2 7h8M2 11h4m5-2v6m-3-3h6',
  send: 'M8 12.5v-9m-3.5 3.5L8 3.5l3.5 3.5',
  stop: 'M4.5 4.5h7v7h-7Z',
  down: 'M8 3v9m-3.5-3.5L8 12l3.5-3.5',
  changes: 'M4 3h7l2 2v8H4zM6 7h5m-5 3h5',
  picture: 'M2 2.5h12v11H2zM2 11l3.5-3.5 3 3L11 8l3 3M10.5 5.5a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  attach: 'M5.5 8.5l4-4a2 2 0 0 1 3 3l-5 5a3 3 0 0 1-4-4l5-5',
  chevron: 'M5 6l3 3 3-3',
  rewind: 'M4 3v4h4m-4 0a5 5 0 1 1 1 5',
  model: 'M8 2.5L9.4 6.6 13.5 8l-4.1 1.4L8 13.5 6.6 9.4 2.5 8l4.1-1.4L8 2.5Z',
} as const;

function icon(name: keyof typeof icons) {
  return `<svg class="icon" width="16" height="16" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
}

export function render(script: Uri, cspSource: string, sidebarVersion: string): string {
  const nonce = randomBytes(18).toString('base64');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${cspSource}; img-src data:">
  <title>Freehand</title>
</head>
<body>
  <div id="workspace"></div>
  <template id="pane-template">
  <div class="pane-shell">
  <header class="topbar" hidden>
    <button class="icon-button pane-control" id="pane-collapse" title="Collapse pane" aria-label="Collapse pane">${icon('chevron')}</button>
    <button id="sessions-button" type="button" class="icon-button" aria-label="Sessions" title="Back to sessions" hidden>${icon('back')}</button>
    <span id="brand">${icon('brand')}</span>
    <div class="topbar-title">
      <span id="opening-chat" role="status" hidden>Opening chat…</span>
      <h1 id="session-title">Sessions</h1>
      <p id="session-project" hidden>${icon('folder')}<span id="project-name"></span><span id="branch"></span><span id="environment"></span></p>
    </div>
    <span id="pane-activity" role="status"></span>
    <div class="toolbar">
      <button id="pane-split" class="icon-button" aria-label="Open chat below" title="Open chat below" popovertarget="split-menu">${icon('split')}</button>
      <button id="settings" type="button" class="icon-button" aria-label="Freehand settings" title="Freehand settings and activity">${icon('settings')}</button>
      <button id="outline" class="icon-button" aria-label="Session outline" title="Session outline" hidden>${icon('outline')}</button>
      <button id="overflow" class="icon-button" aria-label="More actions" title="More actions" popovertarget="more-menu">•••</button>
      <button id="changes" type="button" class="icon-button" aria-label="Review changes" title="Review changes" hidden>${icon('changes')}</button>
      <button id="refresh" type="button" class="icon-button" aria-label="Refresh" title="Refresh">${icon('refresh')}</button>
      <button id="usage" type="button" class="icon-button" aria-label="ChatGPT Usage" aria-expanded="false" title="ChatGPT Usage" popovertarget="usage-card">${icon('usage')}</button>
      <div class="new-actions">
        <button id="new" type="button" class="icon-button new-button" aria-label="New chat" title="New chat in the current VS Code folder">${icon('plus')}<span>New session</span></button>
        <button id="new-project" type="button" class="icon-button" aria-label="Choose project for new chat" title="Choose project for new chat" popovertarget="project-card">${icon('chevron')}</button>
      </div>
    </div>
    <button class="icon-button pane-control" id="pane-maximize" title="Maximize pane" aria-label="Maximize pane">${icon('maximize')}${icon('restore')}</button>
    <button class="icon-button pane-control" id="pane-close" title="Close pane without stopping the chat" aria-label="Close pane">${icon('close')}</button>
  </header>
  <div id="split-menu" popover="auto">
    <button class="choice" id="split-existing">${icon('chat')}Open existing chat below</button>
    <button class="choice" id="split-new">${icon('plus')}New chat below</button>
  </div>
  <div id="more-menu" popover="auto">
    <button class="choice compact-action" data-for="settings">Settings</button>
    <button class="choice compact-action" data-for="outline">Session outline</button>
    <button class="choice compact-action" data-for="new">New chat</button>
    <button class="choice compact-action" data-for="new-project">Choose project…</button>
    <button class="choice" data-for="refresh">Refresh</button>
    <button class="choice" data-for="usage">ChatGPT Usage</button>
    <button class="choice" data-for="changes">Review changes</button>
  </div>
  <aside id="inspector" hidden aria-labelledby="inspector-title">
    <div class="popover-title"><h2 id="inspector-title">Session outline</h2>
      <button class="icon-button" id="dock" title="Pin when wide" aria-label="Pin when wide">${icon('pin')}</button>
      <button class="icon-button" id="close-inspector" aria-label="Close panel">${icon('close')}</button>
    </div>
    <label class="filter">${icon('search')}<input type="search" id="outline-filter" aria-label="Find in session" placeholder="Find in session"></label>
    <div id="inspector-list"></div>
    <button class="secondary" id="jump-latest">Jump to latest</button>
  </aside>
  <div id="context-card" popover="auto" role="dialog" aria-labelledby="context-title">
    <div class="popover-title"><h2 id="context-title">Context</h2>
      <button class="icon-button" aria-label="Close context" popovertarget="context-card" popovertargetaction="hide">${icon('close')}</button>
    </div>
    <div class="context-summary"><strong id="context-percent"></strong><span id="context-label"></span></div>
    <progress id="context-meter" class="context-meter" aria-labelledby="context-label"></progress>
    <div id="breakdown" aria-live="polite"></div>
    <p id="context-model"></p>
  </div>
  <dialog closedby="any" id="image-preview" aria-label="Image preview">
    <form method="dialog"><button class="icon-button" aria-label="Close preview">${icon('close')}</button></form>
    <img alt="">
  </dialog>
  <dialog closedby="any" id="question-dialog" aria-labelledby="question-title">
    <div class="popover-title"><h2 id="question-title">Questions from Freehand</h2>
      <button type="button" class="icon-button" id="question-close" aria-label="Close questions">${icon('close')}</button>
    </div>
    <div id="question-fields"></div>
    <p class="usage-caption">Sending or skipping can resume work or start a new turn.</p>
    <div class="settings-actions">
      <button type="button" id="question-skip" class="secondary">Skip request</button>
      <button type="button" id="question-send" class="primary">Send answers</button>
    </div>
  </dialog>
  <dialog closedby="any" id="preferences" aria-labelledby="preferences-title">
    <div class="popover-title">${icon('settings')}<h2 id="preferences-title">Freehand settings <span title="Freehand Sidebar extension version">v${sidebarVersion}</span></h2>
      <button type="button" class="icon-button" id="settings-close" aria-label="Close settings">${icon('close')}</button>
    </div>
    <nav aria-label="Settings">
      <button data-tab="skills">${icon('note')}Skills</button><button data-tab="mcp">${icon('plug')}MCP</button><button data-tab="connections">${icon('box')}Models</button>
      <button data-tab="tasks">${icon('pulse')}Activity</button>
      <button data-tab="project">${icon('folder')}Project</button><button data-tab="storage">${icon('trash')}Storage</button>
      <button data-tab="advanced">${icon('settings')}Advanced</button><button data-tab="health">${icon('server')}Server</button>
    </nav>
    <div id="settings-body"></div>
  </dialog>
  <div id="chat-find" role="search" hidden>
    <label class="filter"><input type="text" id="find-text" aria-label="Find in chat" placeholder="Find in chat" autocomplete="off">
      <span id="find-count" role="status"></span>
    </label>
    <button type="button" class="icon-button" id="find-prev" title="Previous match (Shift+Enter)" aria-label="Previous match">↑</button>
    <button type="button" class="icon-button" id="find-next" title="Next match (Enter)" aria-label="Next match">↓</button>
    <button type="button" class="icon-button" id="find-close" title="Close (Escape)" aria-label="Close find">${icon('close')}</button>
  </div>
  <div id="model-card" popover="auto" role="dialog" aria-labelledby="model-title">
    <div class="popover-title">
      ${icon('model')}<h2 id="model-title">Model</h2>
      <button type="button" class="icon-button" aria-label="Close model picker" popovertarget="model-card" popovertargetaction="hide">${icon('close')}</button>
    </div>
    <label class="filter">${icon('search')}<input id="filter-models" type="search" aria-label="Search models" placeholder="Search models" autocomplete="off"></label>
    <small id="model-scope"></small>
    <div id="model-list" aria-live="polite"></div>
    <div id="effort-box" hidden>
      <p class="picker-label" id="effort-label">Reasoning effort</p>
      <div id="effort" role="group" aria-labelledby="effort-label"></div>
    </div>
    <button id="manage-connections" type="button" class="secondary">${icon('settings')}<span>Manage connections</span></button>
  </div>
  <div id="project-card" popover="auto" role="dialog" aria-labelledby="project-title">
    <div class="popover-title">
      <h2 id="project-title">Work in</h2>
      <button type="button" class="icon-button" aria-label="Close project picker" popovertarget="project-card" popovertargetaction="hide">${icon('close')}</button>
    </div>
    <label class="filter">${icon('search')}<input type="search" id="project-filter" aria-label="Find a project" placeholder="Find a project"></label>
    <div id="project-list" aria-live="polite"></div>
    <button class="choice picker-item" id="choose-folder">${icon('folder')}Choose folder…</button>
  </div>
  <div id="session-menu" popover="auto" role="dialog" aria-labelledby="session-menu-title">
    <div class="popover-title"><h2 id="session-menu-title">Session actions</h2>
      <button type="button" class="icon-button" aria-label="Close actions" popovertarget="session-menu" popovertargetaction="hide">${icon('close')}</button>
    </div>
    <div id="session-actions"></div>
  </div>
  <div id="usage-card" popover="auto" role="dialog" aria-labelledby="usage-title">
    <div class="popover-title">
      <h2 id="usage-title">ChatGPT Usage</h2>
      <button id="usage-refresh" type="button" class="icon-button" aria-label="Refresh ChatGPT Usage" title="Refresh Usage">${icon('refresh')}</button>
      <button type="button" class="icon-button" aria-label="Close Usage" title="Close Usage" popovertarget="usage-card" popovertargetaction="hide">${icon('close')}</button>
    </div>
    <div id="usage-data" aria-live="polite"></div>
  </div>
  <div class="chat-viewport">
    <main>
      <section id="connection" class="empty">
        <div class="empty-icon">${icon('chat')}</div>
        <h2>Freehand</h2>
        <p id="connection-status" role="status">Starting Freehand in WSL…</p>
        <div class="connection-actions">
          <button id="reconnect" type="button" class="primary" hidden>Retry</button>
          <button id="manual" type="button" class="secondary" hidden>Connect by URL</button>
        </div>
      </section>
      <section id="session-index" aria-label="Recent sessions" hidden>
        <div class="session-controls">
          <label id="filter-box" class="filter">${icon('search')}
            <input id="filter" type="search" aria-label="Search sessions" placeholder="Search sessions or projects" autocomplete="off" maxlength="250">
          </label>
          <button id="archive" type="button" class="secondary" aria-pressed="false">Archive</button>
        </div>
        <div id="sessions"></div>
      </section>
      <section id="chat" hidden aria-label="Conversation">
        <div id="log"></div>
      </section>
    </main>
  </div>
  <div class="bottom">
    <button id="latest" type="button" class="secondary" hidden>${icon('down')}<span>Latest</span></button>
    <div id="feedback" hidden>
      <p id="status" role="status"></p>
      <button id="retry-stream" type="button" class="secondary" hidden>Reconnect</button>
      <button id="dismiss-status" type="button" class="icon-button" aria-label="Dismiss error" title="Dismiss error" hidden>${icon('close')}</button>
    </div>
    <footer id="composer" hidden>
      <p id="session-meta" role="status"></p>
      <form class="composer-box">
        <div id="queued" hidden></div>
        <div id="attachments" hidden></div>
        <div id="file-results" hidden></div>
        <div id="composer-notice" role="status" hidden><span></span>
          <button type="button" class="icon-button" aria-label="Dismiss attachment notice">${icon('close')}</button>
        </div>
        <textarea id="draft" aria-label="Message to Freehand" placeholder="Message Freehand" rows="2" maxlength="100000"></textarea>
        <div class="composer-actions">
          <div class="composer-options">
            <button id="attach" type="button" class="icon-button" aria-label="Attach files" title="Attach files · Hold Shift while dragging files into this chat">${icon('attach')}</button>
            <button id="model" type="button" class="option" title="Choose model and reasoning effort" aria-haspopup="dialog" aria-expanded="false" popovertarget="model-card">${icon('model')}<span id="active-model">Model</span><span id="active-effort"></span>${icon('chevron')}</button>
          </div>
          <button id="context" type="button" class="option" popovertarget="context-card" aria-label="Context" title="Context"><span class="ring"></span><span id="context-value"></span></button>
          <button id="queue-send" type="button" class="option" aria-label="Queue" title="Queue follow-up (Ctrl+Enter)" hidden>${icon('queue')}<span>Queue</span></button>
          <button id="stop" type="button" class="icon-button stop-button" aria-label="Stop" title="Stop" hidden>${icon('stop')}</button>
          <button id="send" class="primary icon-button send-button" type="submit" aria-label="Send" title="Send (Enter)" disabled>${icon('send')}</button>
        </div>
      </form>
    </footer>
  </div>
  <template id="wave"><svg viewBox="0 0 400 100" aria-hidden="true" preserveAspectRatio="none" class="wave">
    ${Array.from({ length: 19 }, (_, i) => `<path d="M0 ${113+i} C155 ${24+i*6},180 ${122-i*3},252 ${62+i*2} S333 ${77-i*4},400 ${5+i*4}"/>`).join('')}
  </svg></template>
  <template id="picture-icon">${icon('picture')}</template>
  <template id="close-icon">${icon('close')}</template>
  <template id="copy-icon">${icon('copy')}</template>
  <template id="plus-icon">${icon('plus')}</template>
  <template id="back-icon">${icon('back')}</template>
  <template id="settings-icon">${icon('settings')}</template>
  <template id="refresh-icon">${icon('refresh')}</template>
  <template id="branch-icon">${icon('branch')}</template>
  <template id="pin-icon">${icon('pin')}</template>
  <template id="brand-icon">${icon('brand')}</template>
  <template id="chat-icon">${icon('chat')}</template>
  <template id="folder-icon">${icon('folder')}</template>
  <template id="model-icon">${icon('model')}</template>
  <template id="rewind-icon">${icon('rewind')}</template>
  <template id="diff-icon">${icon('diff')}</template>
  <template id="chevron-icon">${icon('chevron')}</template>
  <template id="success-icon">${icon('success')}</template>
  <template id="failure-icon">${icon('failure')}</template>
  <template id="server-icon">${icon('server')}</template>
  <template id="plug-icon">${icon('plug')}</template>
  <template id="terminal-icon">${icon('terminal')}</template>
  <template id="search-icon">${icon('search')}</template>
  <template id="edit-icon">${icon('edit')}</template>
  <template id="note-icon">${icon('note')}</template>
  </div>
  </template>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}
