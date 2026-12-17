// Packaging-only step: source maps stay in the dev tree (F5 debugging steps into the
// TypeScript sources) but must not ship in the VSIX (size + full source disclosure).
// `vscode:prepublish` runs this right after compiling; the next `npm run compile`
// (or an F5 session, which has the same preLaunchTask) restores the maps.
const { readdirSync, unlinkSync } = require('node:fs');
let removed = 0;
for (const file of readdirSync('out')) {
  if (file.endsWith('.map')) {
    unlinkSync(`out/${file}`);
    removed++;
  }
}
console.log(`strip-source-maps: removed ${removed} map file(s) from out/`);