// Run after compile. No workspace data, network requests or real Freehand instance.
const assert = require('node:assert/strict');
const interceptPanel = require('./panel-fixture.cjs');
const { chromium } = require('playwright');
const cwd = '/mnt/c/Users/Example/Documents/Research/Long folder/Projects/Freehand_VSCode';
async function main() {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 475, height: 765 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await interceptPanel(page);
    await page.addInitScript(() => {
      const rows = Array.from({length: 8}, (_, i) => ({ id: 's'+i, title: 'Проверка результатов исследования ' + (i+1), model: 'example-model', input: 12555, output: 100, status: 'replied' }));
      const fixture = { skills: [], tasks: rows, advanced: {}, context: {}, connections: [],
        project: { project: 'demo', id: 'qa', items: [] }, git: { repo: true, branch: 'main', changes: 24 } };
      globalThis.acquireVsCodeApi = () => ({ getState() {}, setState() {}, postMessage(msg) {
        if (msg.type === 'copyCode') {
          globalThis.copiedPath = msg.text;
          globalThis.postMessage({type:'copied', id:msg.id, ok:true}, '*');
        }
        if (msg.operation) setTimeout(() => globalThis.postMessage({type:'settingsResult', seq: msg.seq, result: fixture[msg.operation.action]}, '*'), 40);
      }});
    });
    await page.goto('https://panel.test/');
    const chat = {id:'qa', project:cwd, cwd, title:'Example', model:'example', context_tokens:100, context_window:500};
    const state = {revision:1, connected:true, streaming:true, environment:'WSL', overview:{groups:[]}, conversation:{state:chat,history:[]},
      usage:{plan:'prolite',windows:[{minutes:10080,used_percent:10,resets_at:1800000000}]}, usageAt: Date.now(), usageLoading:true};
    await page.evaluate(state => globalThis.postMessage({type:'state', state}, '*'), state);
    const $ = sel => page.locator(sel);
    const tab = name => $(`[data-tab=${name}]`).click();
    await $('#settings').click();
    const bounds = await $('#preferences').boundingBox();
    await tab('tasks');
    await $('[data-page=tasks] .setting-link').nth(7).waitFor();
    assert.deepEqual(await $('#preferences').boundingBox(), bounds);
    const overflow = await $('#settings-body').evaluate(el => el.scrollHeight - el.clientHeight);
    console.log('Activity: eight rows, overflow px:', overflow);
    assert.equal(overflow, 0);
    await tab('project');
    const path = $('.path-tail');
    await path.waitFor();
    assert.deepEqual(await $('#preferences').boundingBox(), bounds);
    assert.equal(await path.getAttribute('title'), cwd);
    await page.getByRole('button', {name:'Copy project path'}).click();
    assert.equal(await page.evaluate(() => globalThis.copiedPath), cwd);
    // Test the preference from first paint, not during a previous hover transition.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await page.evaluate(state => globalThis.postMessage({type:'state', state}, '*'), state);
    await $('#settings').click();
    for (const [width, height] of [[280,440],[320,590],[460,765],[850,990]]) {
      await page.setViewportSize({width,height});
      for (const name of ['project','tasks','advanced']) {
        await tab(name);
        await $(`[data-page=${name}]:not([aria-busy]) .settings-content:not(:empty)`).waitFor();
        assert.ok(await $('#settings-body').evaluate(el => el.clientWidth >= el.scrollWidth && el.clientHeight > 0), name + ' overflow at '+width);
        assert.deepEqual(await $('#preferences').evaluate(el => el.getAnimations({subtree:true}).map(a => ({
          name: a.animationName || a.transitionProperty, target: a.effect.target.outerHTML.slice(0, 100), state: a.playState
        }))), [], `Unexpected motion on ${name} at ${width}`);
      }
    }
    await $('#settings-close').click();
    assert.equal(await $('#context-title').textContent(), 'Context');
    const usage = await $('#usage-data').textContent();
    assert.match(usage, /Pro Lite · Codex CLI/);
    assert.match(usage, /90% left/); assert.match(usage, /Resets/); assert.doesNotMatch(usage, /Checked|Checking|Updating/);
    const warning = 'File changes from this turn cannot be undone.';
    state.conversation.history = [{type:'user',text:'Change one file'}, {type:'assistant',text:'Ready'},
      {type:'turn_end',status:'replied',snapshot_warning:warning}];
    state.revision++;
    await page.evaluate(state => globalThis.postMessage({type:'state', state}, '*'), state);
    await page.getByText(warning, {exact:true}).waitFor();
    assert.equal(await $('#log .notice').count(), 1);
    assert.deepEqual(errors, []);
    console.log('Stable dialog, full path copy, narrow layout, reduced motion and quota UI OK');
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
