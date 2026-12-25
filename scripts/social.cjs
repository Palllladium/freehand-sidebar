// Use only the synthetic workspace screenshot; no extension host or network.
const { chromium } = require('playwright');
const fs = require('node:fs');
const image = file => `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
async function main() {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width:1280, height:640 } });
    await page.setContent(`<!DOCTYPE html><style>
      * { box-sizing:border-box }
      body { margin:0; color:#f8f6f4; font-family:'Segoe UI',sans-serif; background:
        radial-gradient(ellipse at 82% 25%,#492e23,transparent 58%),linear-gradient(145deg,#191a1f,#101114);height:640px }
      article { position:absolute; left:76px; top:87px }
      header { display:flex; align-items:center; gap:18px; font-size:32px; font-weight:600; letter-spacing:-1px }
      h1 { font-size:82px; line-height:1.04; letter-spacing:-4px; font-weight:650; margin:53px 0 42px }
      b { color:#ffb478; font-weight:inherit }
      p { font-size:25px; color:#d5d3d4; margin:0 0 17px }
      footer { color:#ffb478; letter-spacing:2px; font:18px Consolas,monospace }
      aside { position:absolute; top:43px;right:80px;padding:8px; border:1px solid #62514a; border-radius:21px;
        background:#262327;box-shadow:0 20px 70px #0006 }
      aside img { display:block; border-radius:14px;height:536px }
      </style><article><header><img width="68" height="68" src="${image('media/icon.png')}">Freehand Sidebar</header>
      <h1>Freehand in WSL.<br><b>Chat in VS Code.</b></h1><p>Keep up to three chats open beside your code.</p>
      <footer>WINDOWS x64 &nbsp; / &nbsp; LOCAL + CLOUD MODELS</footer></article>
      <aside><img src="${image('docs/screenshots/workspace.png')}"></aside>`);
    await page.evaluate(() => globalThis.document.fonts.ready);
    if (!await page.evaluate(() => [...globalThis.document.images].every(i => i.naturalWidth)
      && globalThis.document.querySelector('article').getBoundingClientRect().right < globalThis.document.querySelector('aside').getBoundingClientRect().left)) throw Error('Preview layout');
    await page.screenshot({path:'docs/social-preview.png'});
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
