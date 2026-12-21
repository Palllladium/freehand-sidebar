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
        postMessage(msg) { if (msg.type === 'open') globalThis.opens.push(msg.id); },
        getState(){}, setState(value){ globalThis.saved = value; },
      });
    });
    await page.goto('https://panel.test/');
    const loading = await page.evaluate(() => {
      const root = globalThis.document.querySelector('.chat-pane').shadowRoot;
      const row = {id:'big',title:'Large chat',updated:1700000000};
      const emit = data => globalThis.dispatchEvent(new globalThis.MessageEvent('message',{data}));
      emit({type:'state',state:{revision:0,connected:true,working:true,overview:{groups:[{name:'Demo',sessions:[row]}]}}});
      const resume = root.querySelector('.resume');
      const indicator = root.querySelector('#opening-chat');
      resume.click(); resume.click();
      const queued = indicator.offsetHeight > 0 && resume.ariaBusy === 'true' && !globalThis.opens.length;
      emit({type:'patch',patch:{working:false}});
      emit({type:'patch',patch:{working:true}});
      const pending = indicator.offsetHeight > 0;
      emit({type:'patch',patch:{working:false,statusKind:'warning',status:'Unavailable'}});
      const cleared = indicator.hidden && !resume.ariaBusy;
      resume.click();
      return {queued,pending,cleared, retry:!indicator.hidden, opens:globalThis.opens};
    });
    assert.deepEqual(loading,{queued:true,pending:true,cleared:true,retry:true,opens:['big','big']});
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
      // Neither the handshake nor lazy formatting should move the last message.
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
      const timeout = globalThis.performance.now()+3000;
      while(formatted() === initial && globalThis.performance.now()<timeout) await frame();
      const typing = loaded && saved && initial === whileTyping && formatted() > initial;
      // A user scrolls up quickly as previously unmeasured blocks enter the viewport.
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
    assert.ok(result.typing, 'Typing should pause formatting, preserve the draft and resume background work');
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
  } finally {await browser.close();}
}
main().catch(e => { console.error(e);process.exitCode=1; });
