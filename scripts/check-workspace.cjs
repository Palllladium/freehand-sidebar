// Exercise the real compiled extension and the bundled webview together. Only the
// VS Code API and Freehand transport are fixtures. No real prompts or credentials.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const interceptPanel = require('./panel-fixture.cjs');
const api = require('../out/freehand');
const store = new Map();
const subscriptions = new Map();
const sent = [];
const interrupted = [];
const answers = [];
const sessions = ['A','B','C','D'].map(id => ({ id, title:`Chat ${id}`, model:'gpt-test', cwd:'/demo', busy:false }));
const extra = Array.from({length: 120}, (_, i) => ({...sessions[0], id:'older-'+i, title:'Earlier chat '+i}));
let failCreate = false;
const directStates = [];
let provider, receive, dispose, profileReads = 0, usageReads = 0;
const connection = { origin: 'http://localhost:9001' };
const vscode = {
  env: {}, Uri:{ joinPath: () => 'https://panel.test/' },
  workspace: { registerTextDocumentContentProvider() {}, onDidCloseTextDocument() {}, getConfiguration: () => ({ get: (_, value) => value }) },
  window: { registerWebviewViewProvider(_, p) { provider = p; }, state: { focused:true } },
  commands: { registerCommand() {} },
};
vscode.Uri.file = file => file;
vscode.Position = class { constructor(line,character){Object.assign(this,{line,character});} };
vscode.Range = class { constructor(start,end){Object.assign(this,{start,end});} };
vscode.workspace.openTextDocument = async file => ({file,lineCount:3,
  lineAt:n => ({text:['# Guide','', '<a id="install"></a>'][n]}),validatePosition:p => p});
vscode.window.showTextDocument = async (doc, opts) => {
  const {line,character} = opts.selection.start;
  locations.push([doc.file,line,character]);
};
// Node resolves 'vscode' only inside an extension host.
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function (id, ...args) { return id === 'vscode' ? vscode : originalLoad.call(this, id, ...args); };
const { activate } = require('../out/extension');
Module._load = originalLoad;
require('../out/wsl').connectToWsl = async () => connection;
require('../out/settings').settingsRequest = async (_, op) => {
  if (op.action === 'connections') { profileReads++; return []; }
  return [];
};
const locations = [];
api.readFileInfo = async (_,session,path) => {
  locations.push([session,path]);
  return {path:'/demo/' + path};
};
require('../out/wsl').toWindowsPath = async (_,file) => 'C:' + file;
const turns = process.env.FH_LARGE_CHATS ? 400 : 60;
function history(id) {
  return Array.from({length:turns}, (_, n) => [
    {type:'user',text:`${id} request ${n}`,n},
    {type:'assistant',text:`## ${id} answer ${n}\n\n` + 'Some **text** and $x^2$.\n\n'.repeat(n%6 + 1) + (n === turns-1 ? '**[Install guide](docs/README.md#install)**' : '')},
  ]).flat();
}
Object.assign(api, {
  readOverview: async () => ({ groups: [{ name:'demo', path:'/demo', sessions: [...sessions, ...extra] }], projects:[] }),
  readUsage: async () => { usageReads++; },
  readModels: async () => ({ models:['gpt-test'],efforts:{} }),
  readConversation: async (_, id) => ({state:sessions.find(s => s.id === id),history:history(id)}),
  streamEvents: async (_, id, signal, emit) => {
    assert.ok(!subscriptions.has(id), 'duplicate watcher: '+id);
    subscriptions.set(id, emit);
    emit({type:'hello',state:sessions.find(s => s.id === id)});
    await new Promise(resolve => signal.addEventListener('abort', () => { subscriptions.delete(id); resolve(); }));
  },
  createSession: async () => {
    if (failCreate) throw new Error('Demo creation failed');
    return {id:'C'};
  },
  sendMessage: async (_, id, text) => { sent.push({id,text}); },
  answerQuestions: async (_, session, id, values) => {
    answers.push({session,id,values});
    subscriptions.get(session)({type:'questions_changed',state:{questions:[]}});
  },
  interrupt: async (_, id) => { interrupted.push(id); },
});
async function main() {
  const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || undefined});
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: {width:435,height:830} });
    page.setDefaultTimeout(turns > 60 ? 18000 : 4500);
    page.on('pageerror', e => { errors.push(e.message); console.error(e.stack); });
    await interceptPanel(page);
    function start() {
      activate({extension:{packageJSON:require('../package.json')}, workspaceState:{get:(k,d) => store.get(k) ?? d, update:(k,v) => store.set(k,globalThis.structuredClone(v))}, subscriptions:[]});
      provider.resolveWebviewView({visible:true, onDidDispose: cb => { dispose = cb; }, webview:{
        asWebviewUri: () => '', onDidReceiveMessage: fn => { receive = fn; return {dispose(){}}; },
        postMessage: message => {
          if (message.pane === 2 && message.type === 'state') directStates.push(message.state);
          return page.evaluate(m => globalThis.postMessage(m,'*'), message);
        },
      }});
    }
    start();
    await page.exposeFunction('sendToHost', m => receive(m));
    await page.addInitScript(() => { globalThis.acquireVsCodeApi = () => ({postMessage: m => globalThis.sendToHost(m),getState(){},setState(){}}); });
    await page.goto('https://panel.test/');
    const pane = key => page.locator(`[data-pane="${key}"]`);
    const a = pane(0), b = pane(1), c = pane(2);
    async function open(p, id) {
      const group = p.locator('.session-group').first();
      if (!await group.evaluate(el => el.open)) await group.locator('summary').click();
      await group.getByText('Chat '+id,{exact:true}).first().click();
      await p.locator('#draft').waitFor();
    }
    async function checkMenu(p, expectAbove=false) {
      const button = p.locator('#overflow');
      await button.click();
      const menu = p.locator('#more-menu');
      await menu.waitFor();
      await page.evaluate(() => new Promise(resolve => globalThis.requestAnimationFrame(resolve)));
      const [m, r] = await Promise.all([menu.boundingBox(), button.boundingBox()]);
      const gap = expectAbove ? r.y - m.y - m.height : m.y - r.y - r.height;
      assert.ok(Math.abs(gap-4)<1, `Wrong menu gap: ${gap}`);
      assert.ok(Math.abs(m.x+m.width-r.x-r.width)<1, 'Menu must align with its own button');
      assert.ok(m.y>=7 && m.x>=7 && m.y+m.height<=page.viewportSize().height-7);
      await page.keyboard.press('Escape');
    }
    async function checkComposer(p, busy) {
      const input = p.locator('#draft');
      const previous = await input.inputValue();
      const ids = ['attach','model','context',...(busy ? ['queue-send','stop'] : []),'send'];
      async function checkToolbar() {
        const draft = await input.boundingBox();
        const box = await p.locator('.composer-box').boundingBox();
        assert.ok(Math.abs(draft.width - box.width) <= 3, 'Draft should span the form');
        const buttons = await Promise.all(ids.map(id => p.locator('#'+id).boundingBox()));
        const center = buttons[0].y + buttons[0].height / 2;
        let edge = draft.x;
        for (const [i, button] of buttons.entries()) {
          assert.ok(button.y >= draft.y + draft.height, `${ids[i]} must sit below the draft`);
          assert.ok(Math.abs(button.y + button.height / 2 - center) < 1, 'Expected one toolbar row');
          assert.ok(button.x >= edge && button.x + button.width <= draft.x + draft.width, `${ids[i]} overflows`);
          edge = button.x + button.width;
        }
        assert.ok((await p.locator('#active-model').boundingBox()).width > 30, 'Model name should remain visible');
        return draft.height;
      }
      const single = await checkToolbar();
      assert.ok(single < 34);
      await input.fill('First line\nSecond line\nThird line');
      const multiline = await checkToolbar();
      // A pane dragged to its minimum height only fits one complete line.
      if ((await p.boundingBox()).height >= 180) assert.ok(multiline > single + 16);
      else assert.ok(await input.evaluate(el => el.scrollHeight > el.clientHeight));
      await input.fill('Long draft\n'.repeat(20));
      const tall = await checkToolbar();
      const line = await input.evaluate(el => parseFloat(globalThis.getComputedStyle(el).lineHeight));
      const lines = (tall - single) / line;
      assert.ok(Math.abs(lines - Math.round(lines)) < 0.05 && lines <= 4.05, 'Long draft clipped a line');
      assert.ok(await p.locator('#composer').evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'Only the draft should scroll');
      await input.fill(previous);
    }
    const started = Date.now();
    await open(a,'A');
    const link = a.getByRole('button',{name:'Install guide'});
    await link.click();
    await a.locator('[title="/demo/docs/README.md#install"]').waitFor();
    assert.deepEqual(locations,[['A','docs/README.md'],['C:/demo/docs/README.md',2,0]]);
    console.log('Restored local Markdown link → authorized path → selected editor line OK');
    await a.locator('#draft').fill('keep A');
    await a.locator('#pane-split').click(); await a.locator('#split-existing').click();
    const list = b.locator('.session-group .session');
    await list.first().waitFor();
    assert.ok(await list.count() < extra.length, 'Opening a pane should not build the entire list');
    await b.locator('main').evaluate(el => {el.scrollTop = el.scrollHeight;});
    await list.nth(38).waitFor({state:'attached'});
    await open(b,'B');
    await b.locator('#pane-split').click(); await b.locator('#split-new').click();
    await c.locator('#draft').waitFor();
    assert.equal(await a.locator('#draft').inputValue(),'keep A');
    assert.equal(await page.locator('#pane-split:visible').count(),0);
    assert.equal(subscriptions.size,3);
    assert.equal(directStates[0].conversation?.state.id,'C');
    assert.equal(directStates[0].overview,undefined, 'Direct open should skip the session picker');
    assert.equal(profileReads,1); assert.equal(usageReads,1);
    if (turns > 60) console.log(`Opened three ${turns*2}-message demo chats including automated clicks in ${Date.now()-started} ms`);
    const question = {id:'123456789abc',wait:true,questions:[{title:'Which build?',options:['Debug','Release']},{title:'Notes?'}]};
    const ask = () => subscriptions.get('A')({type:'questions_changed',state:{questions:[question]}});
    ask();
    const chip = a.locator('.question-chip');
    await chip.click();
    assert.equal(await b.locator('.question-chip').count(),0);
    assert.ok(await a.locator('#question-send').isDisabled());
    assert.match(await chip.textContent(), /Waiting for you · 2 questions/);
    assert.equal(await a.locator('#question-fields textarea:visible').count(),1);
    const custom = a.getByRole('button',{name:'Write your own answer'});
    await custom.click();
    const first = a.locator('#question-fields textarea').first();
    await first.fill('Custom');
    const debug = a.getByRole('button',{name:'Debug'});
    await debug.click();
    assert.ok(await first.isHidden());
    assert.equal(await debug.getAttribute('aria-pressed'),'true');
    await custom.click();
    assert.equal(await first.inputValue(),'Custom');
    await debug.click();
    await a.locator('#question-fields textarea').last().fill('Use test data');
    ask();
    await page.keyboard.press('Escape');
    receive({pane:0,type:'answer',target:'B',id:question.id,answers:null});
    await chip.click();
    assert.deepEqual(answers,[]);
    await a.locator('#question-send').click();
    await chip.waitFor({state:'hidden'});
    assert.deepEqual(answers,[{session:'A',id:question.id,values:['Debug','Use test data']}]);
    assert.equal(await a.locator('#draft').inputValue(),'keep A');
    ask();
    await chip.click();
    await a.locator('#question-skip').click();
    await chip.waitFor({state:'hidden'});
    assert.equal(answers[1].values,null);
    console.log('Question routing, suggestions, free text, explicit skip and draft isolation OK');
    for (const panel of [a,b]) await checkMenu(panel);
    await checkMenu(c,true);
    await checkComposer(c,false);
    await c.locator('#overflow').click();
    await c.locator('[data-for=outline]').click();
    await c.locator('#outline-filter').waitFor();
    await c.locator('#close-inspector').click();
    await c.locator('#overflow').click();
    await c.locator('[data-for=settings]').click();
    await c.locator('#preferences').waitFor();
    await c.locator('#settings-close').click();
    const height = p => p.evaluate(el => el.offsetHeight);
    const separator = page.locator('.splitter').first();
    const y = await height(a);
    await separator.press('ArrowDown'); assert.ok(await height(a) > y+20);
    await separator.dblclick(); assert.ok(Math.abs(await height(a)-y)<=1);
    const box = await separator.boundingBox();
    await page.mouse.move(110,box.y+3);
    await page.mouse.down(); await page.mouse.move(110,box.y+53,{steps:4}); await page.mouse.up();
    assert.ok(await height(a) >= y+45);
    const reading = () => b.locator('main').evaluate(el => {
      const top = el.getBoundingClientRect().top;
      const nodes = [...el.querySelector('#log').children];
      const index = nodes.findIndex(n => n.getBoundingClientRect().bottom > top + 1);
      return { index, offset: nodes[index].getBoundingClientRect().top - top, y: el.scrollTop, height:el.clientHeight };
    });
    await b.locator('main').evaluate(el => {el.scrollTop -= 850;});
    await page.waitForTimeout(100);
    const scrolled = await reading();
    await b.locator('#pane-collapse').click();
    assert.ok(await height(b) <= 38);
    const emit = subscriptions.get('B');
    emit({type:'model_call'});emit({type:'text',delta:'Hidden response'});
    await b.locator('#pane-activity').getByText(/Working/).waitFor();
    assert.doesNotMatch(await b.locator('#log').textContent(),/Hidden response/);
    await b.locator('#pane-collapse').click();
    await b.getByText('Hidden response',{exact:true}).waitFor();
    assert.doesNotMatch(await a.locator('#log').textContent(),/Hidden response/);
    const restored = await reading();
    console.log('Fold test', scrolled, restored);
    assert.ok(restored.index===scrolled.index && Math.abs(restored.offset - scrolled.offset) < 3, 'fold/unfold loses scroll');
    receive({pane:1,type:'stop',target:'A'});
    assert.equal(interrupted.length,0);
    await checkComposer(b,true);
    await page.setViewportSize({width:300,height:600});
    await checkComposer(b,true);
    await page.setViewportSize({width:435,height:830});
    await b.locator('#stop').click();
    assert.deepEqual(interrupted,['B']);
    await c.locator('#draft').fill('only C');
    await c.locator('#draft').press('Enter');
    await page.waitForFunction(() => globalThis.document.querySelector('[data-pane="2"]').shadowRoot.querySelector('#draft').value === '');
    receive({pane:0,type:'send',target:'B',text:'wrong pane'});
    assert.deepEqual(sent,[{id:'C',text:'only C'}]);
    await b.locator('#pane-maximize').click();
    assert.equal(await page.locator('.chat-pane:visible').count(),1);
    subscriptions.get('A')({type:'text',delta:'Answer A'});
    subscriptions.get('C')({type:'text',delta:'Answer C'});
    await b.locator('#pane-maximize').click();
    assert.equal(await page.locator('.chat-pane:visible').count(),3);
    await a.getByText('Answer A',{exact:true}).waitFor();
    await c.getByText('Answer C',{exact:true}).waitFor();
    assert.equal(await a.locator('#draft').inputValue(),'keep A');
    await b.locator('#draft').press('Alt+Shift+ArrowUp');
    assert.equal(await a.locator('#draft').evaluate(el => el.matches(':focus')),true);
    await a.locator('#draft').press('Control+f');
    await a.locator('#find-text').waitFor();
    assert.equal(await page.locator('#find-text:visible').count(),1);
    await a.locator('#find-text').press('Escape');
    for (const key of ['A','B','C']) {
      subscriptions.get(key)({type:'turn_end',status:'replied',state:sessions.find(s => s.id===key)});
      subscriptions.get(key)({type:'idle'});
    }
    await a.getByText('Answer A',{exact:true}).waitFor({state:'detached'});
    await c.getByText('Answer C',{exact:true}).waitFor({state:'detached'});
    assert.equal(await a.locator('#draft').inputValue(),'keep A');
    await page.setViewportSize({width:300,height:600});
    await checkMenu(c,true);
    await checkComposer(c,false);
    await a.locator('#pane-collapse').click();
    for (const p of [a,b,c]) assert.ok(await p.locator('.topbar').evaluate(el => el.scrollWidth <= el.clientWidth));
    await b.locator('#draft').fill('restore focus');
    await page.waitForTimeout(100);
    const saved=store.get('chatWorkspace.v1');
    assert.equal(saved.layout.rows.length,3);
    assert.equal(saved.sessions.length,3);
    assert.notEqual(saved.layout.rows[0].weight,1);
    assert.doesNotMatch(JSON.stringify(saved),/keep A|restore focus|request 59/);
    dispose(); assert.equal(subscriptions.size,0);
    start(); await page.reload();
    await b.locator('#draft').waitFor();
    assert.ok(await height(a) <= 38);
    assert.equal(subscriptions.size,3);
    await c.locator('#pane-close').click();
    await page.locator('.chat-pane').nth(2).waitFor({state:'detached'});
    assert.equal(subscriptions.has('C'),false);
    await a.locator('#pane-collapse').click();
    await a.locator('#sessions-button').click();
    await a.locator('#filter').waitFor();
    const group = a.locator('.session-group').first();
    if (!await group.evaluate(el => el.open)) await group.locator('summary').click();
    await group.getByRole('button',{name:'Actions for Chat D'}).click();
    await a.getByText('Open below',{exact:true}).click();
    await page.getByText('D request 59',{exact:true}).waitFor({state:'attached'});
    assert.deepEqual([...subscriptions.keys()].sort(),['B','D']);
    await a.locator('#pane-close').click();
    failCreate = true;
    await b.locator('#pane-split').click();
    await b.locator('#split-new').click();
    const failed = page.locator('.chat-pane').last();
    await failed.locator('#status').waitFor();
    assert.equal(await failed.locator('#status').textContent(),'Demo creation failed');
    await failed.locator('#filter').waitFor();
    assert.deepEqual(errors,[]);
    console.log('Three isolated panes: routing, drafts, shared caches, resize, collapse, restore, find, close and Open below OK');
  } finally { dispose?.(); await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
