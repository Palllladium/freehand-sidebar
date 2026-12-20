// Rebuild the Marketplace gallery using only fictional projects and conversations.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const interceptPanel = require('./panel-fixture.cjs');
const now = Date.parse('2026-06-08T14:30:00Z') / 1000;
const groups = [
  ['signal-kit', 'Smooth a noisy sensor stream', 'Calibrate the input range', 'Add a CSV importer'],
  ['atlas-web', 'Keyboard shortcuts for map layers', 'Refine the color legend', 'Review the mobile layout'],
  ['trail-api', 'Cache elevation requests', 'Validate coordinates'],
  ['design-notes', 'Compare icon sets'],
].map(([name, ...titles], i) => ({ name, path: `/projects/${name}`, sessions: titles.map((title, j) => ({
  title, id: `demo-${i}-${j}`, busy: i === 1 && j === 0, updated: now - (i * 3 + j) * 3600 - 720,
})) }));
const profiles = [
  { id: 'cloud', name: 'ChatGPT', provider: 'OpenAI', model: 'gpt-5.2', active: true, models: [] },
  { id: 'local', name: 'Local workstation', provider: 'Ollama', model: 'qwen3-coder:30b', local: true, models: [] },
  { id: 'api', name: 'Team API', provider: 'Anthropic', model: 'claude-sonnet-4-5', models: [] },
];
const state = { connected: true, environment: 'WSL', overview: { groups, version: '0.1.3', model: profiles[0].model },
  streaming: true, working: false, revision: 1 };
const session = { ...groups[0].sessions[0], project: groups[0].path, cwd: groups[0].path, connection: 'cloud',
  model: profiles[0].model, reasoning_effort: 'medium', context_tokens: 18490, context_window: 128000 };
function conversation(question, commands, answer, files) {
  const history = [
    { type: 'user', text: question, n: 1, at: now - 20 },
    ...commands.map(command => ({ type: 'tool', name: 'bash', args: { command }, ok: true })),
    { type: 'assistant', text: answer, at: now - 3, replyModel: session.model },
  ];
  if (files) history.push({ type: 'changes', commit: 'abc1234', files: files.map(([path, added, deleted]) => ({
    path, added, deleted, status: 'M', binary: false, conflict: false,
  })) });
  return { state: session, history };
}
async function main() {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 490, height: 780 }, deviceScaleFactor: 1.5,
      locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce' });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await interceptPanel(page);
    await page.clock.setFixedTime(new Date(now * 1000));
    await page.addInitScript(profiles => {
      const results = { connections: profiles, skills: [], git: { repo: true, branch: 'main', changes: 0 } };
      globalThis.acquireVsCodeApi = () => ({ getState() {}, setState() {}, postMessage(msg) {
        if (msg.operation) globalThis.postMessage({ type: 'settingsResult', seq: msg.seq, result: results[msg.operation.action] }, '*');
      }});
    }, profiles);
    await page.goto('https://panel.test/');
    async function show(conversation) {
      await page.evaluate(state => globalThis.postMessage({ type: 'state', state }, '*'), { ...state, revision: ++state.revision, conversation });
    }
    async function capture(name, selectors) {
      await page.mouse.move(0, 0);
      await page.evaluate(() => globalThis.document.fonts.ready);
      for (const selector of selectors) {
        const el = page.locator(selector).first();
        await el.waitFor();
        const visible = await el.evaluate(el => new Promise(resolve => {
          const observer = new globalThis.IntersectionObserver(([entry]) => { observer.disconnect(); resolve(entry.intersectionRatio); });
          observer.observe(el);
        }));
        assert.ok(visible > 0.99, `${name}: ${selector} clipped (${visible})`);
      }
      assert.deepEqual(errors, []);
      await page.screenshot({ path: `docs/screenshots/${name}.png`, animations: 'disabled' });
      console.log(`${name} OK`);
    }
    await show();
    for (const i of [0, 1]) await page.locator('.session-group summary').nth(i).click();
    await capture('sessions', ['.resume', '.session', '.project-row:last-child']);
    await page.click('#settings');
    await page.click('[data-tab=connections]');
    await capture('models', ['.badge', '[aria-label="Local server"]', '[aria-label="Accounts"]']);
    await page.click('#settings-close');
    await show(conversation('How can we smooth the sensor readings without storing the entire stream?',
      ['cat src/filter.py', 'pytest -q tests/test_filter.py'],
      ['Use an **exponential moving average**. Keep just the last estimate and update it for each sample:',
        '$$s_t = \\alpha x_t + (1 - \\alpha) s_{t-1}$$',
        '```python\ndef smooth(previous, sample, alpha=0.2):\n    return previous + alpha * (sample - previous)\n```',
        'Start with the first reading. A smaller `alpha` reduces noise but reacts more slowly to sudden changes.'].join('\n\n')));
    await capture('chat', ['.message.user', '.tool-head', 'math', '.code-block', '.reply-actions']);
    await show(conversation('Apply the filter to the live feed. Add tests and document the new option.',
      ['git diff --stat', 'pytest -q'],
      ['### Live smoothing is ready', 'The live feed now accepts `--alpha`. Without it, readings pass through unchanged.',
        '- Added a streaming filter with constant memory.\n- Covered empty input and invalid weights.\n- Updated the CLI examples.',
        '**12 tests passed.** The changes are ready for review.'].join('\n\n'),
      [['src/filter.py', 16, 2], ['src/stream.py', 8, 3], ['tests/test_filter.py', 27, 0], ['README.md', 9, 1]]));
    await capture('review', ['.message.user', '.diff-card', '.diff-undo', '.reply-actions']);
    const chats = [
      conversation('Can we smooth each reading as it arrives?', [], 'Yes. Keep the previous estimate and update it for each new sample:\n\n$$s_t = \\alpha x_t + (1 - \\alpha) s_{t-1}$$'),
      conversation('How does the legend look in dark mode?', [], 'The labels now meet the **4.5:1 contrast ratio**. The map uses both colors and patterns to distinguish layers.'),
      conversation('Cache the elevation data.', [], 'I’ll check the cache policy.'),
    ];
    const rows = chats.map((_,key) => ({key,weight:1,collapsed:key===2}));
    await page.evaluate(rows => globalThis.postMessage({type:'layout',layout:{rows,active:0}},'*'), rows);
    for (const [pane,chat] of chats.entries()) {
      chat.state = { ...session,...groups[pane].sessions[0],project:groups[pane].path,busy:pane===2,
        model:profiles[pane].model, since:now-42 };
      chat.history[1].replyModel = chat.state.model;
      await page.evaluate(msg => globalThis.postMessage(msg,'*'), { type:'state',pane,state:{...state,revision:++state.revision,conversation:chat} });
    }
    await capture('workspace', ['[data-pane="0"] math','[data-pane="1"] .message.user','[data-pane="1"] #send','[data-pane="2"] #pane-activity']);
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
