// Render the Marketplace PNG from its editable source. The monochrome view icon is separate.
const { chromium } = require('playwright');
const fs = require('node:fs');
async function main() {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
    const source = fs.readFileSync('media/icon.svg', 'utf8');
    await page.setContent(`<style>body{margin:0}svg{display:block;width:100%;height:auto}</style>${source}`);
    await page.screenshot({ path: 'media/icon.png', omitBackground: true });
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
