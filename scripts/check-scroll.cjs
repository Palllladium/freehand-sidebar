const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const interceptPanel = require('./panel-fixture.cjs');
async function main() {
  const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || undefined});
  try {
    const page = await browser.newPage({viewport:{width:420,height:720}});
    await interceptPanel(page);
    await page.addInitScript(() => {
      globalThis.opens = [];
      globalThis.acquireVsCodeApi = () => ({
        postMessage(msg) { if (msg.type === 'earlier') globalThis.earlier=msg; if (msg.type === 'open') globalThis.opens.push(msg.id); },
        getState(){}, setState(value){ globalThis.saved = value; },
      });
    });
    await page.goto('https://panel.test/');
    const loading = await page.evaluate(async () => {
      const root = globalThis.document.querySelector('.chat-pane').shadowRoot;
      const row = {id:'big',title:'Long chat with details '.repeat(8).trim(),updated:1700000000};
      const emit = data => globalThis.dispatchEvent(new globalThis.MessageEvent('message',{data}));
      emit({type:'state',state:{revision:0,connected:true,working:true,overview:{groups:[{name:'Demo',sessions:[row]}]}}});
      const resume = root.querySelector('.resume');
      const group = root.querySelector('.session-group');
      await new Promise(resolve => { group.addEventListener('toggle', resolve, {once:true}); group.open = true; });
      root.querySelector('.session-more').click();
      const heading = root.querySelector('#session-menu-title');
      const action = root.querySelector('#session-actions button');
      const aligned = heading.getBoundingClientRect().left === action.getBoundingClientRect().left + parseFloat(globalThis.getComputedStyle(action).paddingLeft);
      const clipped = heading.scrollWidth > heading.clientWidth && heading.title === row.title.trim() && globalThis.getComputedStyle(heading).textOverflow === 'ellipsis';
      root.querySelector('#session-menu').hidePopover();
      const indicator = root.querySelector('#opening-chat');
      resume.click(); resume.click();
      const spaced = indicator.getBoundingClientRect().left - root.querySelector('#brand').getBoundingClientRect().right >= 12;
      const queued = indicator.offsetHeight > 0 && resume.ariaBusy === 'true' && !globalThis.opens.length;
      emit({type:'patch',patch:{working:false}});
      emit({type:'patch',patch:{working:true}});
      const pending = indicator.offsetHeight > 0;
      emit({type:'patch',patch:{working:false,statusKind:'warning',status:'Unavailable'}});
      const cleared = indicator.hidden && !resume.ariaBusy;
      resume.click();
      return {aligned,clipped,spaced,queued,pending,cleared, retry:!indicator.hidden, opens:globalThis.opens};
    });
    assert.deepEqual(loading,{aligned:true,clipped:true,spaced:true,queued:true,pending:true,cleared:true,retry:true,opens:['big','big']});
    const result = await page.evaluate(async () => {
      const history = Array.from({length:220}, (_,n) => [
        {type:'user',text:'Question '+n,n},
        {type:'assistant',text:`## Part ${n}\n\n` + 'Details **bold**, $x^2$.\n\n```py\nprint(12)\n```\n\n'.repeat(1+n%5)},
      ]).flat();
      const compose = (revision, streaming = true) => globalThis.postMessage({type:'state',state:{revision, connected:true,streaming, working:false, status:'',
        conversation:{state:{id:'big',title:'Large chat',model:'test',cwd:'/demo',busy:revision===2},history}}},'*');
      const root = globalThis.document.querySelector('.chat-pane').shadowRoot;
      const main = root.querySelector('main');
      const frame = () => new Promise(resolve => globalThis.requestAnimationFrame(resolve));
      const frames = async count => { while(count--) await frame(); };
      // A transcript can arrive several frames before the event stream connects.
      // Neither the handshake nor draft input should move the last message.
      compose(1, false);
      while(!root.querySelector('.message')) await frame();
      const loaded = root.querySelector('#opening-chat').hidden;
      const input = root.querySelector('#draft');
      const formatted = () => root.querySelectorAll('#log pre').length;
      const initial = formatted();
      const positions = [];
      for (let i=0; i<18; i++) {
        if (i===4) compose(1);
        input.value += 'a';
        input.dispatchEvent(new globalThis.Event('input'));
        positions.push(root.querySelector('#log').lastElementChild.getBoundingClientRect().bottom);
        await frame();
      }
      const whileTyping = formatted();
      input.blur();
      const saved = globalThis.saved.drafts.some(([id,text]) => id==='big' && text==='a'.repeat(18));
      const startupDrift = Math.max(...positions) - Math.min(...positions);
      const firstGap = main.scrollHeight - main.clientHeight - main.scrollTop;
      const typing = loaded && saved && initial === 660 && initial === whileTyping;
      // All 220 answers (1..5 code blocks each) should already have real heights.
      let worst = 0;
      let skips = 0;
      for(let i=0;i<60;i++) {
        const y = main.getBoundingClientRect().top + 140;
        const marker = root.elementFromPoint(68,y)?.closest('#log > *');
        const before = marker?.getBoundingClientRect().top;
        main.scrollTop -= 155;
        await frames(3);
        if(marker) {
          const delta = Math.abs(marker.getBoundingClientRect().top - before - 155);
          if (delta > 4) skips++;
          worst = Math.max(worst,delta);
        }
      }
      const y = main.getBoundingClientRect().top + 140;
      const anchor = root.elementFromPoint(68,y)?.closest('#log > *');
      const index = [...root.querySelector('#log').children].indexOf(anchor);
      const before = anchor?.getBoundingClientRect().top;
      compose(2);
      await frames(18);
      const drift = Math.abs(root.querySelector('#log').children[index]?.getBoundingClientRect().top - before);
      return {typing, firstGap, startupDrift, worst, skips, drift, index};
    });
    console.log('Scroll stability',result);
    assert.ok(result.typing, 'All code blocks should be formatted on open and typing should preserve the draft');
    assert.ok(result.startupDrift < 1, 'Last message moved during connection');
    assert.ok(result.firstGap < 2 && result.skips===0 && result.drift<4);
    // With no host reply yet, a new pane must already be styled on its first frame.
    await page.emulateMedia({reducedMotion:'reduce'});
    const opening = await page.evaluate(() => {
      const rows = [0,1].map(key => ({key,weight:1,collapsed:false}));
      globalThis.dispatchEvent(new globalThis.MessageEvent('message', {
        data:{type:'layout',layout:{rows,active:1}},
      }));
      const root = globalThis.document.querySelector('[data-pane="1"]').shadowRoot;
      return {
        icon:root.querySelector('#connection svg').getBoundingClientRect().width,
        display:globalThis.getComputedStyle(root.querySelector('.pane-shell')).display,
        animation:globalThis.getComputedStyle(root.querySelector('#connection')).animationName,
      };
    });
    assert.deepEqual(opening, {icon:0,display:'flex',animation:'none'});
    // Keep a formatted prefix alive while another pane receives keystrokes.
    const stream = await page.evaluate(async () => {
      const emit = data => globalThis.dispatchEvent(new globalThis.MessageEvent('message',{data:{...data,pane:1}}));
      const delta = text => emit({type:'event',id:'live',event:{type:'text',delta:text}});
      const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
      const root = key => globalThis.document.querySelector(`[data-pane="${key}"]`).shadowRoot;
      const draft = root(0).querySelector('#draft');
      const log = root(1).querySelector('#log');
      emit({type:'state',state:{revision:1,connected:true,streaming:true,working:false,
        conversation:{state:{id:'live',title:'Live chat',model:'test',busy:true},history:[{type:'user',text:'Hi',n:1}]}}});
      delta('**Start**\n\n```py\nprint(12)\n```\n\n');
      const timeout = globalThis.performance.now()+3000;
      while(!log.querySelector('pre') && globalThis.performance.now()<timeout) await wait(20);
      const code = log.querySelector('pre');
      draft.focus();
      for (let i=0; i<10; i++) {
        draft.value += 'b';
        draft.dispatchEvent(new globalThis.Event('input'));
        delta(i===0 ? '**more' : ' text');
        await wait(25);
      }
      const stable = !!code?.isConnected && log.textContent.includes('**more text');
      delta('**');
      const end = globalThis.performance.now()+3000;
      while(code?.isConnected && globalThis.performance.now()<end) await wait(25);
      const complete = [...log.querySelectorAll('strong')].some(el => el.textContent==='more'+' text'.repeat(9));
      // The scheduled partial must not replace the final rendered block.
      emit({type:'event',id:'live',event:{type:'model_call'}});
      delta('Final answer');
      emit({type:'event',id:'live',event:{type:'finish',text:'Final answer'}});
      const final = log.lastElementChild.querySelector('p');
      await wait(200);
      return {stable,complete,final:final?.isConnected && final.textContent==='Final answer',draft:draft.value.endsWith('b'.repeat(10))};
    });
    assert.deepEqual(stream,{stable:true,complete:true,final:true,draft:true});
    console.log('Concurrent typing, incremental updates, final Markdown and completed reply OK');
    await page.evaluate(() => {
      const emit = data => globalThis.dispatchEvent(new globalThis.MessageEvent('message',{data:{...data,pane:1}}));
      globalThis.appendReply = delta => emit({type:'event',id:'live',event:{type:'text',delta}});
      globalThis.appendReply('Copy **needle** only.');
    });
    const pane = page.locator('[data-pane="1"]');
    const needle = pane.locator('#log strong').filter({hasText:'needle'});
    await needle.waitFor({timeout:3000});
    await needle.scrollIntoViewIfNeeded();
    const box = await needle.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x+1, y);
    await page.mouse.down();
    await page.evaluate(() => globalThis.appendReply(' Extra text.'));
    await page.waitForTimeout(140);
    await page.mouse.move(box.x+box.width-1, y, {steps:6});
    await page.mouse.up();
    const selected = () => page.evaluate(() => globalThis.getSelection().toString());
    assert.equal(await selected(), 'needle');
    await page.evaluate(() => globalThis.appendReply(' More.'));
    await page.waitForTimeout(160);
    assert.equal(await selected(), 'needle');
    await page.evaluate(() => {
      const history = [{type:'user',text:'Hi',n:1},{type:'assistant',text:'Copy **needle** only. Extra text. More. **Done**'}];
      const state = {revision:2,connected:true,streaming:true,working:false,
        conversation:{state:{id:'live',title:'Live chat',model:'test',busy:false},history}};
      globalThis.dispatchEvent(new globalThis.MessageEvent('message',{data:{type:'state',pane:1,state}}));
    });
    assert.equal(await selected(), 'needle');
    await page.evaluate(() => globalThis.getSelection().removeAllRanges());
    await pane.locator('#log strong').filter({hasText:'Done'}).waitFor({timeout:2000});
    console.log('Mouse selection across live deltas and final snapshot OK');
    const dropped = await page.evaluate(async () => {
      const root = key => globalThis.document.querySelector(`[data-pane="${key}"]`).shadowRoot;
      const chat = root(1);
      const drop = (target, dt) => {
        const fire = type => target.dispatchEvent(new globalThis.DragEvent(type, {
          dataTransfer:dt, bubbles:true, composed:true, cancelable:true,
        }));
        const claimed = !fire('dragenter') && !fire('dragover');
        const highlighted = chat.querySelector('.pane-shell').classList.contains('file-drop');
        return claimed && highlighted && !fire('drop') && !chat.querySelector('.file-drop');
      };
      const dt = new globalThis.DataTransfer();
      dt.items.add(new globalThis.File(['Hello'], 'test.txt', {type:'text/plain'}));
      const accepted = drop(chat.querySelector('#log strong'), dt);
      const deadline = globalThis.performance.now()+2000;
      while(!chat.querySelector('#attachments button') && globalThis.performance.now()<deadline) await new Promise(r=>setTimeout(r,20));
      const uri = new globalThis.DataTransfer();
      uri.setData('text/uri-list','file:///D:/Test%20Folder/test.md');
      const referenced = drop(chat.querySelector('#draft'), uri);
      return {accepted,referenced,other:root(0).querySelectorAll('#attachments button').length,
        titles:[...chat.querySelectorAll('#attachments .file-chip')].map(el=>el.title)};
    });
    assert.deepEqual(dropped,{accepted:true,referenced:true,other:0,titles:['Text contents: test.txt','Local file reference: /mnt/d/Test Folder/test.md']});
    console.log('File drop and URI-only reference isolated to destination pane OK');
    const parallel = await page.evaluate(async () => {
      const root = key => globalThis.document.querySelector(`[data-pane="${key}"]`).shadowRoot;
      const history = Array.from({length:300},(_,n)=>[
        {type:'user',text:'Question '+n,n},
        {type:'assistant',text:`## Test ${n}\n\n**bold** and $x^2$.\n\n|left|right|\n|---|---|\n|1|2|`},
      ]).flat();
      const emit = data => globalThis.dispatchEvent(new globalThis.MessageEvent('message',{data}));
      globalThis.requestIdleCallback = () => 1;
      const show = pane => emit({type:'state',pane,state:{revision:3,connected:true,streaming:true,working:false,
        conversation:{state:{id:'s'+pane,title:'Chat '+pane,busy:pane===1},history:pane?history.slice(0,-1):history}}});
      show(0); show(1);
      const target = root(0).querySelectorAll('article:not(.user)')[155];
      const tables = root(0).querySelectorAll('#log table').length;
      target.scrollIntoView({block:'center'});
      const delta = text => emit({type:'event',pane:1,id:'s1',event:{type:'text',delta:text}});
      delta('**Highlight** these words.');
      const frame = () => new Promise(resolve=>globalThis.requestAnimationFrame(resolve));
      const main = root(1).querySelector('main');
      const positions = [];
      for (let i=0;i<60;i++) {
        if(i%8===0) delta(' more words'.repeat(4));
        await frame();
        if(i>10) positions.push(target.getBoundingClientRect().top);
      }
      return {tables,formatted:!!target.querySelector('table') && !!target.querySelector('strong'),
        gap:main.scrollHeight-main.clientHeight-main.scrollTop,drift:Math.max(...positions)-Math.min(...positions)};
    });
    console.log('All tables ready without idle callbacks, background stream', parallel);
    assert.ok(parallel.tables===300 && parallel.formatted && parallel.gap<2 && parallel.drift<2);
    // Jump across mixed activity with large intermediate text between tools.
    // The following tool row is a stable marker even if paragraphs reflow.
    const thoughts = await page.evaluate(async () => {
      const root = globalThis.document.querySelector('[data-pane="0"]').shadowRoot;
      const frame = () => new Promise(resolve => globalThis.requestAnimationFrame(resolve));
      const history = [{type:'user',text:'Hi',n:1}];
      for (let n=0; n<250; n++) history.push(
        {type:'text',text:`Step ${n}. **Intermediate**\n\n`+'## Example\n\n```py\nprint(12)\n```\n\n'.repeat(4)},
        {type:'thought',text:`Reason ${n}. **Check** the file.\n\n` +
          'Here is an example of a long paragraph with some `inline code` and context to wrap around.\n\n'.repeat(12)},
        {type:'reasoning',text:'Closing marker '+n},
        {type:'tool',name:'test',args:{command:'check '+n}},
      );
      function show(revision) {
        const state = {revision,connected:true,streaming:true,working:false,
          conversation:{state:{id:'trace',title:'Activity',busy:true},history}};
        globalThis.dispatchEvent(new globalThis.MessageEvent('message',{data:{type:'state',pane:0,state}}));
      }
      const start = globalThis.performance.now();
      show(4);
      const load = Math.round(globalThis.performance.now()-start);
      const entries = root.querySelectorAll('.reasoning-entry');
      const main = root.querySelector('main');
      const height = main.scrollHeight;
      let heightChange = 0;
      const ready = root.querySelectorAll('#log article pre').length === 1000 && [...entries].every((item,i) => item.querySelector('strong') &&
        item.querySelector('code') && item.textContent.includes('Closing marker '+i));
      let shift = 0;
      await frame(); await frame();
      for (let i=210; i>20; i-=13) {
        const item = entries[i];
        item.scrollIntoView({block:'end'});
        const marker = item.nextElementSibling;
        const top = marker.getBoundingClientRect().top;
        for (let j=0; j<5; j++) {
          await frame();
          heightChange = Math.max(heightChange, Math.abs(height-main.scrollHeight));
          shift = Math.max(shift,Math.abs(top-marker.getBoundingClientRect().top));
        }
      }
      const y = entries[28].nextElementSibling.getBoundingClientRect().top;
      const refreshStart = globalThis.performance.now();
      show(5);
      const refresh = Math.round(globalThis.performance.now()-refreshStart);
      await frame(); await frame();
      const drift = Math.abs(root.querySelectorAll('.reasoning-entry')[28].nextElementSibling.getBoundingClientRect().top-y);
      return {ready,count:entries.length,load,refresh,shift,drift,heightChange};
    });
    console.log('Long reasoning: fast upward jumps and snapshot refresh', thoughts);
    assert.ok(thoughts.ready && thoughts.count===250 && thoughts.heightChange===0 && thoughts.shift<2 && thoughts.drift<2);
    const paging = await page.evaluate(async () => {
      const root = globalThis.document.querySelector('.chat-pane').shadowRoot;
      const emit = data => globalThis.dispatchEvent(new globalThis.MessageEvent('message',{data}));
      const frame = () => new Promise(resolve => globalThis.requestAnimationFrame(resolve));
      const session = {id:'paged',busy:true,title:'Huge',model:'test'};
      const history = [{type:'user',n:135,text:'Latest turn'}, {type:'thought',text:'Detailed reasoning\n\n'.repeat(90)}];
      emit({type:'state',state:{revision:80,connected:true,streaming:true,working:false,
        conversation:{state:session,older:'135:80794216',history,said:'Already printed'}}});
      await frame(); await frame();
      emit({type:'patch',patch:{conversation:{state:session}}});
      const main=root.querySelector('main');
      const log=root.querySelector('#log');
      const anchor=log.querySelector('.user');
      const tail=log.lastElementChild;
      main.scrollTop=0; await frame();await frame();
      const y=anchor.getBoundingClientRect().top;
      const button=log.querySelector('.earlier-history');
      button.click();
      const req=globalThis.earlier;
      const response={type:'earlier',id:session.id,revision:80,before:'135:80794216',page:{older:'134:69782112',history:[
        {type:'user',n:134,text:'Old turn'}, {type:'thought',text:'Old reasoning\n\n'.repeat(80)},
        {type:'changes',commit:'deadbeef',files:[]}, {type:'assistant',text:'**Old** answer'}]}};
      emit({...response,revision:79});emit({...response,id:'wrong'});
      const ignored=log.querySelectorAll('.user').length===1 && button.disabled;
      emit(response);emit(response);
      emit({type:'event',id:session.id,event:{type:'text',delta:' and continued'}});
      await new Promise(resolve=>setTimeout(resolve,450));
      return {target:req?.target,revision:req?.revision,ignored,enabled:!button.disabled,users:log.querySelectorAll('.user').length,
        staleUndo:log.querySelector('.diff-undo')?.hidden,live:tail===log.lastElementChild && tail.textContent.includes('Already printed and continued'),
        drift:Math.abs(anchor.getBoundingClientRect().top-y)};
    });
    console.log('Paged history with live stream',paging);
    assert.deepEqual({...paging,drift:0},{target:'paged',revision:80,ignored:true,enabled:true,users:2,staleUndo:true,live:true,drift:0});
    assert.ok(paging.drift<2);
  } finally {await browser.close();}
}
main().catch(e => { console.error(e);process.exitCode=1; });
