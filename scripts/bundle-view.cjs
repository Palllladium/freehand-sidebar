const { readFileSync, readdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { buildSync } = require('esbuild');

const { metafile } = buildSync({
  entryPoints: ['src/view.ts'], outfile: 'out/view.js', bundle: true, platform: 'browser',
  loader: { '.css': 'text' },
  sourcemap: true, minify: process.argv.includes('--minify'),
  legalComments: 'eof', metafile: true,
});

const packages = new Set();
for (const input of Object.keys(metafile.inputs)) {
  const moduleDir = input.match(/^((?:.+\/)?node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
  if (moduleDir) packages.add(moduleDir);
}
const notices = [];
for (const dir of [...packages].sort()) {
  const { name, version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const license = readdirSync(dir).find(file => /^licen[cs]e/i.test(file));
  if (!license) throw new Error(`Missing bundled license for ${name}`);
  notices.push(`${name} ${version}\n\n${readFileSync(join(dir, license), 'utf8').trim()}`);
}
writeFileSync('out/THIRD_PARTY_NOTICES.txt', notices.join('\n\n---\n\n') + '\n');
