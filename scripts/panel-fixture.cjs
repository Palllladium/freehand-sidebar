// Serve only this checkout's compiled panel. Never connect to a real extension host.
const fs = require('node:fs');
const { render } = require('../out/panel');
module.exports = async function interceptPanel(page) {
  const html = render('https://panel.test/view.js', 'https://panel.test/style.css', "'self'");
  const theme = ':root{--vscode-editor-font-family:Consolas,monospace;--vscode-font-size:13px;--vscode-font-family:Segoe UI,sans-serif;--vscode-foreground:#ddd;--vscode-descriptionForeground:#aaa;--vscode-input-background:#222;--vscode-sideBar-background:#181818;--vscode-button-background:#186ab0;--vscode-button-foreground:white;}';
  await page.route('**/*', route => {
    switch (route.request().url()) {
      case 'https://panel.test/': return route.fulfill({ contentType: 'text/html', body: html.replace('<body>', '<body class="vscode-dark">') });
      case 'https://panel.test/view.js': return route.fulfill({ path: 'out/view.js', contentType: 'application/javascript' });
      case 'https://panel.test/style.css': return route.fulfill({ contentType: 'text/css', body: theme + fs.readFileSync('media/panel.css', 'utf8') });
      default: return route.abort();
    }
  });
};
