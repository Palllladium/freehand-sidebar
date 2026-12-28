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
      Object.assign(rows[0], { title:'Add a test', busy:true, doing:{kind:'command', label:'Run tests', text:'raw shell command'} });
      Object.assign(rows[1], { busy:true, doing:'Thinking' });
      const fixture = { skills: [], tasks: rows, advanced: {}, context: {},
        connections:[{name:'Cloud',id:'cloud',model:'test',active:true},{name:'Local',id:'local',model:'x'.repeat(120)}],
        mcp:[{name:'demo',kind:'command',target:'/bin/bash'}],
        health:{runtime:{title:'Managed · Automatic',detail:'0.2.1 · Update paused.',issue:42},version:'0.2.0',pid:42,home:'/home/demo/.freehand',git:true,config_ok:true,disk_free:100,terminals:0},
        trash:Array.from({length:15}, (_,i) => ({id:'t'+i,title:'Long chat '.repeat(20),cwd:'/demo/'.repeat(30)})),
        project: { project: 'demo', id: 'qa', items: [] }, git: { repo: true, branch: 'main', changes: 24 } };
      globalThis.acquireVsCodeApi = () => ({ getState() {return JSON.parse(globalThis.sessionStorage.getItem('saved'));},
        setState(value) {globalThis.sessionStorage.setItem('saved',JSON.stringify(value));}, postMessage(msg) {
        if (msg.operation?.action === 'health') globalThis.runtimeRefresh = msg.operation.refresh;
        if (msg.type.startsWith('runtime')) globalThis.runtimeAction = msg.type;
        if (msg.type === 'preview') globalThis.preview = msg.picture;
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
    assert.equal(bounds.width,432);
    assert.equal(await $('#preferences-title span').textContent(), 'v' + require('../package.json').version);
    await $('.skill-empty').waitFor();
    assert.ok(await $('.skill-empty').evaluate(el =>
      el.querySelector('small').getBoundingClientRect().top - el.querySelector('h3').getBoundingClientRect().bottom >= 4));
    await tab('tasks');
    await $('[data-page=tasks] .setting-link').nth(7).waitFor();
    assert.deepEqual(await $('#preferences').boundingBox(), bounds);
    assert.equal(await $('[data-page=tasks] .setting-link .icon').count(),0);
    const running = $('[data-page=tasks] .task-running');
    assert.match(await running.first().textContent(), /command · Run tests/);
    assert.match(await running.nth(1).textContent(), /Thinking/);
    assert.doesNotMatch(await $('[data-page=tasks]').textContent(), /object Object|raw shell command/);
    assert.ok(await running.evaluateAll(items => items.every(row => row.clientHeight >= row.scrollHeight)));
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
    await tab('storage');
    const restore = $('.trash-row button').first();
    await restore.waitFor();
    const before = await restore.boundingBox();
    const border = () => restore.evaluate(el => globalThis.getComputedStyle(el).borderTopColor);
    assert.equal(await border(), 'rgba(0, 0, 0, 0)');
    await restore.hover();
    assert.deepEqual(await restore.boundingBox(), before);
    assert.notEqual(await border(), 'rgba(0, 0, 0, 0)');
    await page.mouse.move(1,1);
    await restore.focus(); await page.keyboard.press('Tab');
    assert.ok(await $('.trash-row button').nth(1).evaluate(el => el.matches(':focus-visible') && globalThis.getComputedStyle(el).outlineStyle !== 'none'));
    assert.ok(await $('.trash-row small').first().evaluate(el => el.scrollWidth > el.clientWidth && el.title === el.textContent));
    await $('.trash-row button').last().scrollIntoViewIfNeeded();
    assert.ok(await $('#settings-body').evaluate(el => el.scrollTop > 0));
    await tab('mcp');
    await $('[data-page=mcp] .badge').waitFor();
    assert.equal(await $('#settings-body').evaluate(el => el.scrollTop), 0);
    for (const [width, height] of [[280,440],[320,590],[395,650],[460,765],[850,990]]) {
      await page.setViewportSize({width,height});
      assert.ok(await $('[data-tab]').evaluateAll(tabs => tabs.every(t => t.scrollWidth <= t.clientWidth && t.scrollHeight <= t.clientHeight)), 'tab overflow at '+width);
      for (const name of ['skills','mcp','connections','tasks','project','storage','advanced','health']) {
        await tab(name);
        await $(`[data-page=${name}]:not([aria-busy]) .settings-content:not(:empty)`).waitFor();
        assert.ok(await $('#settings-body').evaluate(el => el.clientWidth >= el.scrollWidth && el.clientHeight > 0), name + ' overflow at '+width);
        if (name === 'skills') {
          const sizes = await $('.skill-actions button').evaluateAll(buttons => buttons.map(b => [b.offsetWidth, b.offsetHeight]));
          assert.deepEqual(sizes[0],sizes[1]);
          const primary = $('.skill-actions .primary');
          await primary.hover();
          assert.equal(await primary.evaluate(b => globalThis.getComputedStyle(b).backgroundClip), 'padding-box');
          assert.ok(await $('#preferences-title').evaluate(h => h.scrollWidth <= h.clientWidth && h.clientHeight < 30));
        }
        if (['mcp','health','project'].includes(name)) {
          const card = $(`[data-page=${name}] .settings-entry`).first();
          const icon = await card.locator('.entry-title .icon').boundingBox();
          const field = await card.locator('.server-target').boundingBox();
          assert.equal(icon.x, field.x, `${name}: header icon aligned with field`);
        }
        if (name === 'advanced') {
          const fields = await $('.advanced-field input').evaluateAll(nodes => nodes.map(n => [n.getBoundingClientRect().x,n.offsetWidth,n.offsetHeight]));
          assert.equal(fields.length, 7);
          assert.equal(fields[0][2], 32);
          fields.forEach(box => assert.deepEqual(box, fields[0]));
        }
        assert.deepEqual(await $('#preferences').evaluate(el => el.getAnimations({subtree:true}).map(a => ({
          name: a.animationName || a.transitionProperty, target: a.effect.target.outerHTML.slice(0, 100), state: a.playState
        }))), [], `Unexpected motion on ${name} at ${width}`);
      }
    }
    assert.equal(await page.evaluate(()=>globalThis.runtimeRefresh),false);
    await $('[data-page=health]').getByText('Refresh',{exact:true}).click();
    await $('[data-page=health]:not([aria-busy])').waitFor();
    assert.equal(await page.evaluate(()=>globalThis.runtimeRefresh),true);
    const runtime = $('[data-page=health] .settings-entry').nth(1);
    assert.match(await runtime.textContent(), /Update paused/);
    for (const [label,action] of [['View issue','runtimeIssue'],['Update settings','runtimeSettings']]) {
      await runtime.getByText(label).click();
      assert.equal(await page.evaluate(()=>globalThis.runtimeAction),action);
    }
    await $('#preferences-title').click();
    assert.equal(await $('#preferences').isVisible(), true);
    await page.mouse.click(2,2);
    await $('#preferences').waitFor({state:'hidden'});
    await $('#settings').click();
    await $('#settings-close').click();
    for (const width of [320, 960, 1028]) {
      await page.setViewportSize({width,height:765});
      const log = await $('#log').boundingBox();
      const composer = await $('.composer-box').boundingBox();
      assert.equal(log.x, composer.x);
      assert.equal(log.width, composer.width);
    }
    await page.setViewportSize({width:850,height:990});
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
    assert.equal(await $('#log .turn-error').count(), 0);
    const timeout = 'File snapshot timed out. File changes from this turn cannot be undone.';
    state.conversation.history.at(-1).snapshot_warning = timeout;
    state.conversation.state.undo_off = timeout;
    state.revision++;
    await page.evaluate(state => globalThis.postMessage({type:'state', state}, '*'), state);
    await $('#log .undo-warning').filter({hasText:'Snapshot timed out'}).waitFor();
    assert.equal(await $('#log .undo-warning').getAttribute('title'),timeout);
    assert.ok(await $('#session-meta').isHidden());
    delete state.conversation.state.undo_off;
    const dropPdf = (name,bytes,uri) => $('#draft').evaluate((target, [name,bytes,uri]) => {
      const dt = new globalThis.DataTransfer();
      dt.items.add(new globalThis.File([bytes],name,{type:'application/pdf'}));
      if (uri) dt.setData('text/uri-list',uri);
      target.dispatchEvent(new globalThis.DragEvent('drop',{dataTransfer:dt,bubbles:true,composed:true,cancelable:true}));
    },[name,bytes,uri]);
    await dropPdf('paper.pdf','%PDF-1.6','file:///D:/Docs/paper.pdf');
    await dropPdf('draft.pdf','%PDF-1.7');
    await $('#attachments small').waitFor();
    assert.equal(await $('#attachments .file-chip').count(),2);
    assert.equal(await $('#attachments .file-chip').first().getAttribute('title'),'Local file reference: /mnt/d/Docs/paper.pdf');
    assert.equal(await $('#attachments small').textContent(),'Temp copy');
    await dropPdf('bad.pdf','not PDF');
    await $('#composer-notice').waitFor();
    assert.equal(await $('#attachments .file-chip').count(),2);
    assert.ok(await $('#composer-notice').evaluate(el=>parseFloat(globalThis.getComputedStyle(el).marginLeft)>=8));
    await $('#composer-notice button').click();
    assert.ok(await $('#composer-notice').isHidden());
    await $('#attachments .file-remove').first().click();
    await $('#attachments .file-remove').first().click();
    console.log('PDF paths, file-only drops, removable errors and non-fatal Undo warnings OK');
    await page.setViewportSize({width:305,height:555});
    const update = () => { state.revision++; return page.evaluate(state => globalThis.postMessage({type:'state',state}, '*'),state); };
    state.conversation.history = [{type:'user',text:'Compare files',pictures:['one.png','two.png']}];
    await update();
    await $('.message-files button').first().click();
    assert.equal(await page.evaluate(() => globalThis.preview), 'one.png');
    const chip = await $('.message-files .file-chip').first().boundingBox();
    const text = await page.getByText('Compare files',{exact:true}).boundingBox();
    assert.equal(chip.x,text.x);
    assert.ok(chip.y >= text.y+text.height+10);
    assert.ok((await $('.message-files .file-chip').last().boundingBox()).x >= chip.x+chip.width+7);
    await $('#draft').fill('Keep this draft');
    await page.evaluate(() => globalThis.postMessage({type:'attach',session:'qa',images:['one.png','one.png','very-long-name-'.repeat(8)+'.png'].map(name=>({name,data:'AAAA'})),files:[],failures:[]},'*'));
    await $('#attachments .file-label').first().click();
    await $('#image-preview[open]').waitFor();
    await page.mouse.click(2,2);
    await $('#image-preview').waitFor({state:'hidden'});
    await $('#attachments .file-label').first().click();
    await $('#image-preview[open]').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await $('#attachments .file-chip').count(),3);
    await $('#attachments .file-remove').first().click();
    assert.equal(await $('#attachments .file-chip').count(),2);
    assert.equal(await $('#draft').inputValue(),'Keep this draft');
    assert.ok(await $('#attachments').evaluate(el=>el.scrollWidth===el.clientWidth));
    delete state.conversation;
    state.overview.groups = [{name:'Demo',path:cwd,sessions:[{id:'qa',title:'Keep my chat'}]}];
    await update();
    await $('.project-options').waitFor();
    assert.equal(await $('.project-options svg').count(),1);
    await $('.project-options').click();
    await $('.project-colors .folder-3').click();
    await $('.project-row .folder-3').waitFor();
    await $('.resume .folder-3').waitFor();
    await $('.project-options').click();
    await page.getByText('Hide from projects',{exact:true}).click();
    await page.reload();
    await update();
    await $('.hidden-projects summary').waitFor();
    assert.equal(await $('.project-row, .resume').count(),0);
    await $('#filter').fill('Keep my chat');
    await $('.sessions').getByText('Keep my chat',{exact:true}).waitFor();
    await $('#filter').fill('');
    await $('.hidden-projects summary').click();
    await $('.hidden-projects button').click();
    await $('.project-row .folder-3').waitFor();
    await $('.project-options').click();
    await $('.project-colors .secondary').click();
    assert.deepEqual(await page.evaluate(()=>JSON.parse(globalThis.sessionStorage.getItem('saved')).colors),[]);
    console.log('Attachment alignment, preview, removal, folder color, hide, reload, search and restore OK');
    assert.deepEqual(errors, []);
    console.log('Stable dialog, full path copy, narrow layout, reduced motion and quota UI OK');
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
