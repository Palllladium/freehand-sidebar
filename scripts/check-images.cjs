const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const interceptPanel = require('./panel-fixture.cjs');

async function main() {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 430, height: 760 } });
    await interceptPanel(page);
    await page.addInitScript(() => {
      globalThis.requests = [];
      globalThis.acquireVsCodeApi = () => ({
        postMessage(msg) { if (msg.type === 'replyImage') globalThis.requests.push(msg); },
        getState() {}, setState() {},
      });
    });
    await page.goto('https://panel.test/');
    const stats = await page.evaluate(async () => {
      const log = globalThis.document.querySelector('.chat-pane').shadowRoot.querySelector('#log');
      const emit = data => globalThis.dispatchEvent(new globalThis.MessageEvent('message', { data }));
      const wait = async predicate => {
        const end = globalThis.performance.now() + 3000;
        while (!predicate()) {
          if (globalThis.performance.now() > end) throw new Error('Timed out: ' + predicate);
          await new Promise(resolve => globalThis.requestAnimationFrame(resolve));
        }
      };
      const requests = globalThis.requests;
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = 160; canvas.height = 65;
      canvas.getContext('2d').fillRect(0, 0, 160, 65);
      const url = canvas.toDataURL();
      const user = { type: 'user', text: 'Show chart', n: 1 };
      const snapshot = (id, revision, history) => emit({ type: 'state', state: {
        revision, connected: true, streaming: true, working: false,
        conversation: { state: { id, title: 'Charts', busy: revision === 1 }, history },
      } });
      snapshot('a', 1, [user]);
      const event = event => emit({ type: 'event', id: 'a', event });
      let text = '';
      const append = async delta => {
        text += delta;
        event({ type: 'text', delta });
        await wait(() => log.textContent.includes(delta.trim().split(' ').at(-1)));
      };
      await append('![Plot](/tmp/plot.png) value0');
      await wait(() => requests.length);
      const placeholder = log.querySelector('.inline-image');
      // Deliver the first file response only after several distinct Markdown paints.
      for (let i = 1; i <= 4; i++) await append(' value' + i);
      const keptPending = placeholder.isConnected;
      emit({ ...requests[0], url });
      const image = log.querySelector('img');
      if (!image) throw new Error('Dropped the first image response while streaming');
      await image.decode();
      const height = image.offsetHeight;
      let removals = 0;
      const observer = new globalThis.MutationObserver(records => {
        for (const record of records) for (const child of record.removedNodes) if (child.contains(image)) removals++;
      });
      observer.observe(log, { childList: true, subtree: true });
      image.closest('button').focus();
      for (let i = 5; i <= 9; i++) await append(' value' + i);
      const focused = log.getRootNode().activeElement === image.closest('button');
      const stableHeight = height > 0 && image.offsetHeight === height;
      const reads = requests.length;
      // Same path at a second position must not steal the first element.
      await append('\n\n![Plot](/tmp/plot.png) value10');
      await wait(() => requests.length === 2);
      await append('\n\n**Result** done');
      event({ type: 'finish', text });
      await wait(() => !!log.querySelector('.message strong:not(.author)'));
      const beforeSnapshot = { keptPending, removals, focused, stableHeight, reads };
      observer.disconnect();
      snapshot('a', 2, [user, { type: 'assistant', text }]);
      emit({ ...requests[1], url });
      const restored = image === log.querySelector('img') && log.querySelectorAll('img').length === 2;
      image.closest('button').click();
      const preview = log.getRootNode().querySelector('#image-preview');
      const zoom = preview.open && preview.querySelector('img').src === url;
      preview.close();
      snapshot('b', 3, [user, { type: 'assistant', text }]);
      emit({ ...requests[1], url });
      const isolated = !log.querySelector('img');
      await wait(() => requests.some(r => r.id === 'b'));
      return { ...beforeSnapshot, restored, zoom, isolated };
    });
    console.log('Streaming image', stats);
    assert.deepEqual(stats, { keptPending: true, removals: 0, focused: true, stableHeight: true, reads: 1, restored: true, zoom: true, isolated: true });
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
