const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { parseSignInLink, readOverview, createSession, sendMessage, interrupt, readUsage, streamEvents, readSessionImage } = require('../out/freehand');
const { sourceReference } = require('../out/source-reference');
const { completeHistory, turnNotice } = require('../out/turn-outcome');
const { diffHunks } = require('../out/changes');
const { codeFence, decodeText, messageWithFiles } = require('../out/attachments');
const { isRequest } = require('../out/requests');
const { launchCommand, projectCommands, toWslPath, toWindowsPath } = require('../out/wsl');
const { markdown } = require('../out/markdown');
const { verifiedLoginUrl } = require('../out/accounts');

test('login permits only known provider pages and never arbitrary destinations', () => {
  const url = 'https://auth.openai.com/api/accounts/authorize?state=abc';
  assert.equal(verifiedLoginUrl('chatgpt', url), url);
  assert.ok(verifiedLoginUrl('copilot', 'https://github.com/login/device'));
  for (const bad of [url.replace('https:', 'http:'), url.replace('.com', '.com.invalid'), 'file:///tmp/login'])
    assert.throws(() => verifiedLoginUrl('chatgpt', bad));
  assert.throws(() => verifiedLoginUrl('copilot', url));
});

test('Markdown renders math offline, preserves code, and respects table alignment under CSP', () => {
  const html = markdown.render('$x^2$ and \\(y^2\\)\n\n\\[\\frac{x}{y}\\]\n\n$$z$$\n\n`$value$`');
  assert.equal(html.match(/<math /g)?.length, 4);
  assert.match(html, /<mfrac>/);
  assert.match(html, /<code>\$value\$<\/code>/);
  assert.doesNotMatch(html, /<p><p/);
  assert.doesNotMatch(markdown.render('$\\href{https://example.org}{x}$'), /<a |href="/);
  const table = markdown.render('| A | B |\n|---|---:|\n| x | 12 |');
  assert.match(table, /class="table-wrap"/);
  assert.match(table, /<td class="align-right">12/);
  assert.doesNotMatch(table, /style=/);
});
const { searchSessions, archiveSessions, findFiles, readChanges, withdraw } = require('../out/freehand');

async function serve(t, handler) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return parseSignInLink(`http://localhost:${server.address().port}/?token=test-token`);
}

test('only accepts local Freehand sign-in links', () => {
  assert.deepEqual(parseSignInLink('http://localhost:8123/?token=one_two-three'), {
    origin: 'http://127.0.0.1:8123', token: 'one_two-three',
  });
  for (const link of [
    'https://127.0.0.1:8123/?token=abc',
    'http://127.0.0.1.example.org:8123/?token=abc',
    'http://bob@127.0.0.1:8123/?token=abc',
    'http://127.0.0.1:65536/?token=abc',
    'http://127.0.0.1:8123/api/state?token=abc',
    'http://127.0.0.1:8123/?token=abc&next=elsewhere',
  ]) {
    assert.throws(() => parseSignInLink(link), /local sign-in URL/);
  }
});

test('reads project and standalone sessions using the Freehand bearer token', async t => {
  const session = { id: 'old-session', title: '', busy: true };
  const connection = await serve(t, (req, res) => {
    if (req.method !== 'GET' || req.url !== '/api/state' || req.headers.authorization !== 'Bearer test-token') {
      res.writeHead(403).end();
      return;
    }
    res.end(JSON.stringify({
      version: '0.1.3', model: 'gpt-test', home: '/private',
      projects: [{ name: 'Demo', sessions: [{ ...session, asked: 'Private prompt' }] },
        { name: 'Empty', sessions: [] }],
      no_project: { name: 'No project', sessions: [{ id: 'loose', title: 'Loose', busy: false }] },
    }));
  });
  assert.deepEqual(await readOverview(connection), {
    version: '0.1.3', model: 'gpt-test', groups: [
      { name: 'Demo', sessions: [session] },
      { name: 'No project', sessions: [{ id: 'loose', title: 'Loose', busy: false }] },
    ],
  });
});

test('reports expired authentication and rejects redirects', async t => {
  let followed = false;
  const connection = await serve(t, (req, res) => {
    if (req.url === '/redirected') {
      followed = true;
    }
    if (req.headers.authorization === 'Bearer redirect') {
      res.writeHead(302, { Location: '/redirected' }).end();
    } else {
      res.writeHead(403).end();
    }
  });
  await assert.rejects(readOverview(connection), /rejected the sign-in link/);
  await assert.rejects(readOverview({ ...connection, token: 'redirect' }), /Could not reach/);
  assert.equal(followed, false);
});

test('creates a project session, sends a plain message and interrupts through the Freehand routes', async t => {
  const calls = [];
  const connection = await serve(t, async (req, res) => {
    let payload = '';
    for await (const chunk of req) payload += chunk;
    calls.push([req.method, req.url, req.headers['content-type'], JSON.parse(payload)]);
    res.end(JSON.stringify({ id: 'existing-id' }));
  });
  const { id } = await createSession(connection, '/mnt/c/my project');
  await sendMessage(connection, id, 'Привет');
  await interrupt(connection, id);
  await assert.rejects(async () => sendMessage(connection, '../settings', 'x'), /Invalid Freehand session ID/);
  assert.deepEqual(calls, [
    ['POST', '/api/sessions', 'application/json', { cwd: '/mnt/c/my project' }],
    ['POST', '/api/sessions/existing-id/message', 'application/json', { text: 'Привет' }],
    ['POST', '/api/sessions/existing-id/interrupt', 'application/json', {}],
  ]);
});

test('reads authenticated events across packet and UTF-8 character boundaries', async t => {
  const connection = await serve(t, (req, res) => {
    if (req.url !== '/api/sessions/current/events' || req.headers.accept !== 'text/event-stream'
      || req.headers.authorization !== 'Bearer test-token') {
      res.writeHead(403).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    const data = Buffer.from('data: {"type":"text","delta":"я"}\r\n\r\n');
    const split = data.indexOf(Buffer.from('я')) + 1;
    res.write(': keep-alive\r\n\r\nid: 7\r\n');
    res.write(data.subarray(0, split));
    setTimeout(() => res.end(data.subarray(split)), 15);
  });
  const events = [];
  await streamEvents(connection, 'current', new AbortController().signal, event => events.push(event));
  assert.deepEqual(events, [{ type: 'text', delta: 'я' }]);
});

test('extracts local source paths and positions while leaving URLs alone', () => {
  assert.deepEqual(sourceReference('/mnt/c/Project Folder/src/main.ts#L17'), {
    path: '/mnt/c/Project Folder/src/main.ts', line: 17, column: 1,
  });
  assert.deepEqual(sourceReference('src/main.py:12:8'), { path: 'src/main.py', line: 12, column: 8 });
  assert.equal(sourceReference('https://example.test/script.js'), undefined);
  assert.equal(sourceReference('command:example.extension.js'), undefined);
  assert.deepEqual(sourceReference('file:///mnt/c/My%20Files/main.py#L12-L15', true), {
    path: '/mnt/c/My Files/main.py', line: 12, column: 1,
  });
  assert.deepEqual(sourceReference('C:\\work\\src\\main.ts:12:8'), { path: 'C:/work/src/main.ts', line: 12, column: 8 });
  assert.deepEqual(sourceReference('./Makefile', true), { path: './Makefile', line: 1, column: 1 });
  assert.equal(sourceReference('file://remote/mnt/c/main.py', true), undefined);
});

test('keeps Freehand’s failure after history reload and identifies a turn with no reply', () => {
  const prompt = { type: 'user', text: 'question' };
  const conversation = { state: { busy: false }, history: [prompt] };
  const quota = { type: 'turn_end', status: 'stopped_usage_limit', summary: 'Usage limit reached on your ChatGPT plan' };
  assert.deepEqual(completeHistory(conversation, quota).history, [prompt, quota]);
  assert.match(turnNotice(completeHistory(conversation).history.at(-1)), /without a text reply/i);
  const stored = { ...conversation, history: [prompt, quota] };
  assert.equal(completeHistory(stored, quota), stored);
  const active = { ...conversation, state: { busy: true } };
  assert.equal(completeHistory(active), active);
});

test('surfaces missing file undo after a successful turn and one reload, without losing errors', () => {
  const warning = 'File changes from this turn cannot be undone.';
  const end = { type: 'turn_end', status: 'replied', snapshot_warning: warning };
  const conversation = { state: { busy: false }, history: [{ type: 'user' }, { type: 'assistant', text: 'Ready' }] };
  const restored = completeHistory(conversation, end);
  assert.deepEqual(restored.history, [...conversation.history, end]);
  assert.equal(completeHistory(restored, end), restored);
  assert.equal(turnNotice(end), warning);
  assert.equal(turnNotice({ ...end, snapshot_warning: null }), undefined);
  assert.equal(turnNotice({ ...end, status: 'error', summary: 'Failed' }), 'Failed\n' + warning);
});

test('refreshes subscription usage explicitly and only returns the ChatGPT plan', async t => {
  const routes = [];
  const weekly = { minutes: 10080, used_percent: 28, resets_at: 1700000000 };
  const connection = await serve(t, (req, res) => {
    routes.push(req.url);
    res.end(JSON.stringify({ items: [
      { service: 'Another provider', state: 'ok', plan: 'other', windows: [weekly] },
      { service: 'ChatGPT plan', state: 'ok', plan: 'pro', windows: [weekly] },
    ] }));
  });
  assert.deepEqual(await readUsage(connection), { plan: 'pro', windows: [weekly] });
  assert.deepEqual(await readUsage(connection, true), { plan: 'pro', windows: [weekly] });
  assert.deepEqual(routes, ['/api/workbench/limits', '/api/workbench/limits?fresh=1']);
});

test('turns the supplied checkpoint patch into before and after excerpts', () => {
  const patch = ['diff --git a/a.ts b/a.ts', '--- a/a.ts', '+++ b/a.ts', '@@ -4,2 +4,2 @@',
    ' shared', '-old', '+new', '\\ No newline at end of file'].join('\n');
  assert.deepEqual(diffHunks(patch), {
    before: '@@ -4,2 +4,2 @@\nshared\nold', after: '@@ -4,2 +4,2 @@\nshared\nnew',
  });
  assert.equal(diffHunks('Binary files differ'), undefined);
});

test('embeds UTF-8 files with a safe fence and represents binary documents by local paths', () => {
  assert.equal(decodeText(Buffer.from('Привет\n')), 'Привет\n');
  assert.equal(decodeText(Buffer.from([0x61, 0x00, 0x62])), undefined);
  assert.equal(decodeText(Buffer.from([0xf0, 0x28, 0x8c, 0xbc])), undefined);
  assert.equal(messageWithFiles('Read these', [
    { name: 'notes.md', text: 'Example ```code```\n' },
    { name: 'paper.pdf', path: '/mnt/c/my files/paper.pdf' },
  ]), 'Read these\n\nnotes.md:\n\x60\x60\x60\x60md\nExample \x60\x60\x60code\x60\x60\x60\n\x60\x60\x60\x60\n\n"/mnt/c/my files/paper.pdf"');
});

test('codeFence produces a delimiter longer than any backtick run in the text', () => {
  const longestRun = text => [...text.matchAll(/`+/g)].reduce((max, m) => Math.max(max, m[0].length), 0);
  for (const text of ['hello world', 'a ` b', 'a ``` b', '`'.repeat(12), '`` x ``` y ```` z']) {
    const fence = codeFence(text);
    assert.ok(fence.length >= 3, `fence must be at least 3 backticks for ${JSON.stringify(text)}`);
    assert.ok(fence.length > longestRun(text), `fence must exceed the longest run for ${JSON.stringify(text)}`);
    assert.equal(fence, '`'.repeat(fence.length), 'fence must consist solely of backticks');
  }
});

test('isRequest accepts only the documented webview message shapes and bounds', () => {
  for (const type of ['ready', 'reconnect', 'refresh', 'manual', 'stop', 'models', 'sessions', 'projects',
    'commands', 'attachFiles']) {
    assert.equal(isRequest({ type }), true, type);
  }
  assert.equal(isRequest(null), false);
  assert.equal(isRequest('ready'), false);
  assert.equal(isRequest({}), false);
  assert.equal(isRequest({ type: 'nonsense' }), false);
  assert.equal(isRequest({ type: 'dismissStatus', status: 'x' }), true);
  assert.equal(isRequest({ type: 'dismissStatus' }), false);
  assert.equal(isRequest({ type: 'dismissStatus', status: 42 }), false);
  assert.equal(isRequest({ type: 'new' }), true);
  assert.equal(isRequest({ type: 'new', project: 'p' }), true);
  assert.equal(isRequest({ type: 'new', project: 'x'.repeat(101) }), false);
  assert.equal(isRequest({ type: 'usage' }), true);
  assert.equal(isRequest({ type: 'usage', fresh: true }), true);
  assert.equal(isRequest({ type: 'usage', fresh: 'yes' }), false);
  assert.equal(isRequest({ type: 'copyCode', id: 1, text: 'a' }), true);
  assert.equal(isRequest({ type: 'copyCode', id: 1.5, text: 'a' }), false);
  assert.equal(isRequest({ type: 'copyCode', id: 1, text: 'x'.repeat(1_000_001) }), false);
  assert.equal(isRequest({ type: 'open', id: 'abc' }), true);
  assert.equal(isRequest({ type: 'withdraw', id: 'x'.repeat(129) }), false);
  assert.equal(isRequest({ type: 'send', text: 'hi' }), true);
  assert.equal(isRequest({ type: 'send', text: '   ' }), false);
  assert.equal(isRequest({ type: 'send', text: 'x'.repeat(100_001) }), false);
  assert.equal(isRequest({ type: 'send', text: 'hi', mode: 'teleport' }), false);
  assert.equal(isRequest({ type: 'send', text: 'hi', images: [] }), true);
  assert.equal(isRequest({ type: 'send', text: 'hi', images: [{ name: 'a.png', data: 'not base64!' }] }), false);
  assert.equal(isRequest({ type: 'send', text: '', images: [{ name: 'a.png', data: 'YWJj' }] }), true);
  assert.equal(isRequest({ type: 'send', text: 'hi', files: [{ name: 'a.txt', text: 'x' }] }), true);
  assert.equal(isRequest({ type: 'search', query: 'q' }), true);
  assert.equal(isRequest({ type: 'search', query: 'x'.repeat(251) }), false);
  assert.equal(isRequest({ type: 'changes', commit: 'aa11bb22' }), true);
  assert.equal(isRequest({ type: 'changes', commit: 'zz' }), false);
  assert.equal(isRequest({ type: 'undo', commit: 'abc12345', n: 0, session: 'demo' }), true);
  assert.equal(isRequest({ type: 'undo', commit: 'abc12345', n: -1, session: 'demo' }), false);
  assert.equal(isRequest({ type: 'settings', seq: 1, operation: { action: 'skills' } }), true);
  assert.equal(isRequest({ type: 'settings', seq: 2, operation: { action: 'removeSkill', name: '../other' } }), false);
  assert.equal(isRequest({ type: 'settings', seq: 3, operation: { action: 'removeServer', name: 'local' } }), true);
  assert.equal(isRequest({ type: 'settings', seq: 4, operation: { action: 'unknown' } }), false);
  assert.equal(isRequest({ type: 'rewind', n: 3 }), true);
  assert.equal(isRequest({ type: 'rewind', n: -1 }), false);
  assert.equal(isRequest({ type: 'openSource', reference: 'src/a.ts:1:1' }), true);
  assert.equal(isRequest({ type: 'configure', session: 's', key: 'model', value: 'm' }), true);
  assert.equal(isRequest({ type: 'configure', session: 's', key: 'bogus', value: 'm' }), false);
});

test('the WSL launch script has one stable lock, no basename special case, and no non-standard nvm alias', () => {
  const command = launchCommand();
  assert.ok(command.startsWith('if [ -s "$HOME/.nvm/nvm.sh" ]'));
  assert.ok(command.includes('nvm use --silent default'));
  assert.ok(!command.includes('nvm use --silent node'), 'the non-standard nvm alias fallback must be gone');
  assert.ok(command.includes('lock="$HOME/.cache/freehand-sidebar.lock"'), 'one stable per-user lock file');
  assert.ok(command.includes('flock --close --wait 50 "$lock" "$@" web --background'), 'launcher arguments stay literal under the stable lock');
  assert.ok(command.includes('freehand_bin=$(command -v freehand) || exit 127'));
  assert.ok(command.includes('flock --close --wait 50 "$lock" "$freehand_bin" web --background'), 'default branch uses the same lock');
});

test('WSL checks match entire folder names and pass only configured literal arguments', () => {
  const config = { launcher: '/opt/example wrapper', launcherArgs: 'start', projectChecks: {
    demo: ['verify', 'a b', '$(echo literal)'], nested: ['status']
  } };
  assert.deepEqual(projectCommands(config, '/work/demo/nested/src'), [
    [config.launcher, 'verify', 'a b', '$(echo literal)'], [config.launcher, 'status']
  ]);
  for (const path of [null, '/work/demo-old', '/work/Demo', '/work/demo/../other'])
    assert.deepEqual(projectCommands(config, path), []);
  assert.deepEqual(projectCommands({ projectChecks: {} }, '/work/demo'), []);
  assert.throws(() => projectCommands({ legacyCheck: true, projectChecks: {} }, '/work/demo'), /not been migrated/);
  assert.throws(() => projectCommands({ ...config, launcher: 'relative' }, '/demo'), /absolute/);
  for (const bad of [null, [], { demo: [] }, { demo: 'shell' }, { demo: [1] }, { 'a/b': ['test'] }])
    assert.throws(() => projectCommands({ ...config, projectChecks: bad }, '/demo'), /wslProjectChecks/);
});

test('WSL path translation validates inputs and UNC targets without invoking WSL', async () => {
  const settings = { distro: 'Ubuntu', user: '', launcher: '', launcherArgs: '', legacyCheck: false, projectChecks: {} };
  assert.equal(await toWslPath(settings, '\\\\wsl.localhost\\Ubuntu\\home\\user\\proj'), '/home/user/proj');
  assert.equal(await toWslPath(settings, '\\\\wsl$\\Ubuntu'), '/');
  await assert.rejects(toWslPath(settings, '\\\\wsl$\\Debian\\home\\u'), /different WSL distribution/);
  await assert.rejects(toWindowsPath(settings, 'relative/path'), /Invalid WSL file path/);
  await assert.rejects(toWindowsPath(settings, '//server/share'), /Invalid WSL file path/);
  await assert.rejects(toWindowsPath(settings, '/mnt/c/\u0001bad'), /Invalid WSL file path/);
});

test('a malformed SSE event is skipped without tearing down the stream', async t => {
  const connection = await serve(t, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    res.write('data: {"type":"text","delta":"ok1"}\r\n\r\n');
    res.write('data: {not json}\r\n\r\n');
    res.write('data: {"type":"text","delta":"ok2"}\r\n\r\n');
    setTimeout(() => res.end(), 15);
  });
  const events = [];
  await streamEvents(connection, 'demo', new AbortController().signal, event => events.push(event));
  assert.deepEqual(events, [{ type: 'text', delta: 'ok1' }, { type: 'text', delta: 'ok2' }]);
});

test('readSessionImage accepts server-decidable picture names and rejects traversal', async t => {
  const seen = [];
  const connection = await serve(t, (req, res) => {
    seen.push(req.url);
    res.end(Buffer.from([0x01, 0x02]));
  });
  assert.deepEqual(await readSessionImage(connection, 'demo', 'photo.png', '0001.png', 'images'),
    { name: 'photo.png', data: Buffer.from([1, 2]).toString('base64') });
  await readSessionImage(connection, 'demo', 'photo.png', 'my photo.png', 'images');
  assert.deepEqual(seen, ['/api/sessions/demo/images/0001.png', '/api/sessions/demo/images/my%20photo.png']);
  await assert.rejects(readSessionImage(connection, 'demo', 'photo.png', '../secrets', 'images'), /Invalid attachment name/);
  await assert.rejects(readSessionImage(connection, 'demo', 'photo.png', 'a'.repeat(256), 'images'), /Invalid attachment name/);
});

test('uses server search, archive, file lookup, checkpoint and queued-message APIs', async t => {
  const calls = [];
  const connection = await serve(t, async (req, res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    const url = new URL(req.url, 'http://localhost');
    calls.push([url.pathname, Object.fromEntries(url.searchParams), data && JSON.parse(data)]);
    res.end(JSON.stringify({ hits: [], files: [], state: {} }));
  });
  await searchSessions(connection, 'проект & proof');
  await archiveSessions(connection, ['/mnt/c/project']);
  await findFiles(connection, '/mnt/c/my files', 'note');
  await readChanges(connection, 'demo', 'aa11bb22', '0011ccdd');
  await sendMessage(connection, 'demo', 'Look at this', 'queue', [{ name: 'clip.png', data: 'YWJj' }]);
  await withdraw(connection, 'demo', 'pending');
  assert.deepEqual([calls[0], ...calls.slice(1, 3).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), ...calls.slice(3)], [
    ['/api/search', { q: 'проект & proof' }, ''],
    ['/api/archived', { no_project: '1' }, ''],
    ['/api/archived', { path: '/mnt/c/project' }, ''],
    ['/api/files', { cwd: '/mnt/c/my files', q: 'note' }, ''],
    ['/api/sessions/demo/changes', { commit: 'aa11bb22', to: '0011ccdd' }, ''],
    ['/api/sessions/demo/message', {}, { text: 'Look at this', mode: 'queue', images: [{name:'clip.png',data:'YWJj'}] }],
    ['/api/sessions/demo/unqueue', {}, { queue_id: 'pending' }],
  ]);
});

test('display TeX takes precedence over Setext, without changing code or partial input', () => {
  const tex = '\\[\n\\boxed{\n\\min_{K,i,j,k} b_{ijk}^{K}\n=\n\\frac7{32}>0.\n}\n\\]';
  const html = markdown.render('Text\n' + tex + '\nEnd');
  assert.match(html, /<menclose/);
  assert.match(html, /<annotation/);
  assert.doesNotMatch(html, /<h1|katex-error/);
  assert.match(markdown.render('Title\n='), /<h1/);
  assert.doesNotMatch(markdown.render(tex.slice(0,-2)), /<math/);
  const fence = String.fromCharCode(96).repeat(3);
  assert.doesNotMatch(markdown.render(fence + '\n' + tex + '\n' + fence), /<math/);
  for (const env of ['aligned','cases','pmatrix']) {
    assert.match(markdown.render('\\[\n\\begin{' + env + '}a&b\\\\c&d\\end{' + env + '}\n\\]'), /<mtable/);
  }
});

test('branch and export validate the session, turn and format', () => {
  const msg = { type: 'branch', id: '123-abc', n: 0 };
  assert.ok(isRequest(msg));
  assert.ok(!isRequest({ ...msg, n: -1 }));
  assert.ok(!isRequest({ ...msg, id: '../' }));
  assert.ok(isRequest({ ...msg, type: 'export', format: 'md' }));
  assert.ok(!isRequest({ ...msg, type: 'export', format: 'exe' }));
});

test('code highlighting escapes markup, including unknown languages', () => {
  const block = lang => markdown.render('~~~' + lang + '\nconst x = "<img onerror=alert()>";\n~~~');
  assert.match(block('js'), /hljs-keyword/);
  for (const language of ['js', 'unknown', 'html']) assert.doesNotMatch(block(language), /<img/);
});
test('settings validate scripts, limits and login services', () => {
  const check = operation => isRequest({ type: 'settings', seq: 1, operation });
  assert.ok(check({ action: 'signIn', service: 'copilot' }));
  assert.ok(!check({ action: 'signIn', service: 'other' }));
  assert.ok(!check({ action: 'saveAdvanced', values: { api_key: 10 } }));
  assert.ok(!check({ action: 'saveAdvanced', values: { request_max_retries: -1 } }));
  const script = command => check({ action: 'saveScripts', id: 'test', previous: [], items: [{ name: 'test', command, setup: false }] });
  assert.ok(script('echo ok'));
  assert.ok(!script('one\ntwo'));
});

test('model picker includes saved local models without mixing connection IDs or duplicate entries', () => {
  const { modelOptions } = require('../out/choices');
  const profiles = [
    { id: 'a', name: 'Cloud', model: 'shared', models: ['shared'] },
    { id: 'b', name: 'Local', local: true, model: 'shared', models: ['shared', 'qwen', 'qwen'] },
  ];
  const choices = modelOptions({ connection: 'a', model: 'shared' }, ['shared', 'other'], profiles);
  assert.deepEqual(choices.map(c => [c.id, c.other]), [['shared', false], ['other', false], ['shared', true], ['qwen', true]]);
  assert.equal(new Set(choices.map(c => c.key)).size, 4);
  assert.equal(choices.at(-1).local, true);
  const request = { type: 'newModel', session: 'session-1', connection: 'b', model: 'qwen' };
  assert.ok(isRequest(request));
  for (const patch of [{ session: '' }, { connection: '../path' }, { model: 42 }, { model: '' }])
    assert.equal(isRequest({ ...request, ...patch }), false);
});

test('advanced form preserves auto, zero and fractional seconds and rejects out-of-range values', () => {
  const valid = values => isRequest({ type: 'settings', seq: 1, operation: { action: 'saveAdvanced', values } });
  assert.ok(valid({ request_max_retries: 0, stream_idle_timeout_ms: null, bash_timeout_s: 1.75 }));
  for (const fields of [{ request_max_retries: 101 }, { context_window: 0 }, { stream_idle_timeout_ms: 0.9 },
    { retry_budget_s: -2 }, { max_output_tokens: 'Auto' }, { stream_max_retries: NaN }, { unrelated_setting: 1 }])
    assert.equal(valid(fields), false);
  const local = port => isRequest({ type: 'settings', seq: 2, operation: { action: 'localModels', port } });
  assert.ok(local(8100));
  for (const port of [0, -1, 65536, 1.1, '8100']) assert.equal(local(port), false);
});

test('context totals do not expose previews, invent a window or count files twice', () => {
  const { contextUsage } = require('../out/choices');
  const { contextTotals } = require('../out/settings');
  assert.deepEqual(contextUsage(40539, 272000), { percent: 15, left: 231461 });
  assert.equal(contextUsage(0, 272000), undefined);
  assert.equal(contextUsage(40539, undefined), undefined);
  assert.equal(contextUsage(10, 9).left, 0);
  assert.deepEqual(contextTotals(['user','assistant','result','reasoning','call','note'].map((kind, i) =>
    ({kind, tokens: i + 1, preview: 'private', images: 4}))), { messages: 3, results: 3, calls: 5, other: 10 });
});

test('MCP previews omit credentials, paths, command arguments and headers', () => {
  const { serverSummary } = require('../out/settings');
  assert.deepEqual(serverSummary({name:'remote', kind:'url', target:'https://demo:example@localhost/private?key=example', headers: {} }),
    {name:'remote', kind:'url', target:'https://localhost'});
  assert.equal(serverSummary({name:'local', kind:'stdio', target:'/usr/bin/bash --arg hidden'}).target, '/usr/bin/bash');
});

test('report tokens style plain priority cells only; markup grants no permissions', () => {
  const html = markdown.render('|Приоритет|Файл|\n|---|---|\n|P0|P1|\n|`P2`|P0.txt|\n\n> [!WARNING]\n> P1\n\n' +
    '[approve](command:danger)\n\n<input type=checkbox checked>\n\n```text\n# Git\nP2\n```');
  assert.equal(html.match(/data-priority=/g)?.length, 1);
  assert.match(html, /data-priority="P0"/);
  assert.match(html, /blockquote class="alert"/);
  assert.doesNotMatch(html, /<(?:input|button|h1)\b|href="command:/);
  assert.match(html, /<code class="language-text"># Git\nP2/);
});

test('Markdown delegates local raster images, never embeds remote, inline, or executable media', () => {
  const html = markdown.render('![a <tag>](</tmp/Тест 1.png>) ![logo](media/example.png)');
  assert.match(html, /data-file="\/tmp\/%D0%A2/);
  assert.match(html, /data-file="media\/example.png"/);
  assert.doesNotMatch(html, /<img|<tag>/);
  for (const src of ['https://outside.test/a.png', '//outside.test/p.jpg', 'x.svg', 'data:image/png;base64,AAA=', 'a%00.png', 'vscode:test.png']) {
    assert.doesNotMatch(markdown.render(`![no](${src})`), /data-file|<img/);
    assert.equal(isRequest({ type: 'replyImage', id: 'qa', seq: 1, src }), false);
  }
  assert.equal(isRequest({type:'replyImage', id:'qa', seq:1, src:'media/foo%20bar.png'}), true);
});

test('Raster previews require recognized file signatures, not just filenames', () => {
  const { rasterData } = require('../out/temp-image');
  assert.throws(() => rasterData(Buffer.from('<svg></svg>')));
  assert.match(rasterData(Buffer.from('89504e470d0a1a0a','hex')), /^data:image\/png;base64,/);
});

test('workspace accepts only bounded geometry for one to three distinct panes', () => {
  const { initialLayout, validLayout } = require('../out/workspace');
  const layout = initialLayout(), first = layout.rows[0];
  assert.ok(validLayout(layout));
  const rows = [0,1,2].map(key => ({...first,key}));
  assert.ok(validLayout({rows, active:2, maximized:2}));
  for (const invalid of [null, {}, {active:0,rows:[]}, {...layout,rows:[first,first]},
    {active:0,rows:[...rows,{...first,key:3}]}, {active:1,rows,maximized:0}, {...layout,active:1},
    {...layout,sessions:['untrusted']}, ...[ {key:-1},{key:0.1},{weight:Infinity},{weight:0},
      {weight:NaN},{collapsed:true},{collapsed:1},{session:'secret'} ].map(p => ({...layout,rows:[{...first,...p}]}))]) {
    assert.equal(validLayout(invalid),false);
  }
});

test('resizing balances adjacent panes without changing the third pane', () => {
  const { resizePair } = require('../out/workspace');
  const rows = [0,1,2].map(key => ({key, weight:1, collapsed:key===1}));
  resizePair(rows[0],rows[2],.6);
  assert.deepEqual(rows.map(row => row.weight),[1.2,1,.8]);
  resizePair(rows[0],rows[2],4);
  assert.ok(rows[2].weight>0);
  assert.equal(rows[0].weight+rows[2].weight,2);
});

test('advisories match exact versions and can only open issues in the public Sidebar repo', () => {
  const { parseAdvisories, compatibility } = require('../out/compatibility');
  const row = { sidebar:'1.1.5', freehand:'0.1.6', issue:15, phase:'fixing', url:'https://example.com' };
  const parsed = parseAdvisories([row]);
  assert.equal(compatibility(parsed,'1.1.5','0.1.6').url,'https://github.com/Palllladium/freehand-sidebar/issues/15');
  assert.equal(compatibility(parsed,'1.1.4','0.1.6'),undefined);
  assert.equal(compatibility(parsed,'1.1.5','0.1.60'),undefined);
  for (const bad of [{phase:'exec'},{issue:'15'},{issue:-1},{sidebar:'*'},{freehand:'0.1.6/bad'}])
    assert.throws(() => parseAdvisories([{...row,...bad}]));
  assert.deepEqual(parseAdvisories([]),[]);
  parseAdvisories(require('../docs/advisories.json'));
});

test('question replies must be explicit, bounded and scoped to a request', () => {
  const request = {type:'answer',id:'a123456789bc'};
  assert.equal(isRequest(request),false);
  for (const answers of [null,['Option'],['a','b','c']]) assert.equal(isRequest({...request,answers}),true);
  for (const answers of [[],false,[' '],[3],['a','b','c','d'],['x'.repeat(10001)]])
    assert.equal(isRequest({...request,answers}),false);
  assert.equal(isRequest({...request,id:'bad',answers:null}),false);
});

test('managed launch uses a release pin and never replaces an existing WSL wrapper', async () => {
  const { managedLaunch, connectToWsl, launchArgs } = require('../out/wsl');
  const { runtimePin } = require('../out/compatibility');
  assert.match(runtimePin,/^\d+\.\d+\.\d+$/);
  assert.ok(managedLaunch.includes('freehand-ai=='+runtimePin));
  assert.match(managedLaunch,/UV_TOOL_DIR=.*UV_TOOL_BIN_DIR=/);
  assert.ok(launchCommand(true).includes('flock --close --wait 50 "$lock" /bin/bash -c "$1"'));
  await assert.rejects(connectToWsl({managed:true, launcher:'/my/wrapper', launcherArgs:''}), /custom WSL launcher/);
  const wrapper = { launcher:'/my/wrapper name', launcherArgs:'start $(literal) {runtime}' };
  assert.deepEqual(launchArgs({...wrapper,managed:true}).slice(4),[managedLaunch,wrapper.launcher,'start','$(literal)']);
  assert.deepEqual(launchArgs(wrapper).slice(4),[wrapper.launcher,'start','$(literal)','freehand']);
});

test('large active chats open from the recent slice, resume SSE and page back without fetching the full log',async t=>{
  const {readConversation,readEarlier}=require('../out/freehand');
  const routes=[];
  const con=await serve(t,(req,res)=>{
    routes.push(req.url);
    if(req.url.endsWith('/events?after=114')) {
      res.writeHead(200,{'Content-Type':'text/event-stream'});
      return res.end('data: {"type":"hello","resumed":true}\n\n');
    }
    if(req.url.endsWith('before=135%3A80794216')) return res.end(JSON.stringify({history:[{type:'user',n:134}],older:'134:78000000'}));
    if(routes.length===1){res.writeHead(409);return res.end(JSON.stringify({code:'history_changed'}));}
    res.end(JSON.stringify({state:{id:'big',busy:true},history:[{type:'user',n:135}],older:'135:80794216',seq:114,said:'Hello'}));
  });
  const chat=await readConversation(con,'big');
  const events=[];
  await streamEvents(con,'big',new AbortController().signal,e=>events.push(e),chat.seq);
  assert.ok(events[0].resumed);
  const prev=await readEarlier(con,'big',chat.older);
  assert.equal(prev.history[0].n,134);
  await assert.rejects(readEarlier(con,'big','135:4&x=y'),/Invalid history cursor/);
  assert.deepEqual(routes,['/api/sessions/big?history=recent','/api/sessions/big?history=recent','/api/sessions/big/events?after=114','/api/sessions/big?history=recent&before=135%3A80794216']);
});

test('normal sessions keep their full outline and timeout errors do not claim the server is down',async t=>{
  const {readConversation,json}=require('../out/freehand');
  const con=await serve(t,(req,res)=>{
    if (req.url==='/slow') return;
    if (req.url==='/body') return res.write('{');
    const recent=req.url.includes('recent');
    res.end(JSON.stringify({state:{id:'normal'},older:recent?'10:1200000':null,history:recent?[]:[{type:'user',n:0}]}));
  });
  assert.equal((await readConversation(con,'normal')).history[0].n,0);
  for(const path of ['/slow','/body']) await assert.rejects(json(con,path,undefined,50),e=>e.code==='timeout' && e.status===408 && !e.message.includes('localhost'));
});

test('snapshot refresh retains loaded pages only at matching turn boundaries',()=>{
  const {retainEarlier}=require('../out/freehand');
  const old={state:{id:'big'},history:[{type:'user',n:3},{type:'user',n:4,at:1,text:'A'}],older:'3:123'};
  const fresh={state:old.state,history:[{type:'user',n:4,at:1,text:'A'},{type:'assistant',text:'final'}],older:'4:456'};
  assert.deepEqual(retainEarlier(fresh,old).history,[old.history[0],...fresh.history]);
  assert.equal(retainEarlier(fresh,old).older,old.older);
  old.history[1].at=2;
  assert.equal(retainEarlier(fresh,old),fresh);
  assert.equal(isRequest({type:'earlier',revision:7}),true);
  assert.equal(isRequest({type:'earlier',revision:'7'}),false);
});

test('dropped PDFs use local references or bounded PDF bytes, never inline text', async () => {
  const { droppedReferences, MAX_PDF_BYTES } = require('../out/attachments');
  const { materializePdfs } = require('../out/temp-pdf');
  const path = require('node:path');
  const fs = require('node:fs/promises');
  const refs = droppedReferences('https://invalid.test/a.pdf','["file:///D:/papers/a.pdf"]');
  assert.deepEqual(refs,[{name:'a.pdf',path:'/mnt/d/papers/a.pdf'}]);
  const pdf = Uint8Array.from(Buffer.from('%PDF-1.4\n%%EOF')).buffer;
  const send = files => isRequest({type:'send',text:'',files});
  const item = {name:'../unsafe\\name.pdf', pdf};
  assert.ok(send([item]));
  assert.ok(!send([{...item,pdf:new ArrayBuffer(4)}]));
  const large = new Uint8Array(MAX_PDF_BYTES); large.set(new Uint8Array(pdf));
  assert.ok(!send([{...item,pdf:large.buffer},item]));
  let created;
  try {
    const files = await materializePdfs([...refs,item], async file => {created=file;return '/mnt/d/Temp/example.pdf';});
    assert.equal(path.dirname(created),path.resolve(require('node:os').tmpdir()));
    assert.match(path.basename(created),/^freehand-[a-f0-9-]+-.*\.pdf$/);
    assert.deepEqual(await fs.readFile(created),Buffer.from(pdf));
    assert.equal(messageWithFiles('Read',files),'Read\n\n/mnt/d/papers/a.pdf\n\n/mnt/d/Temp/example.pdf');
  } finally { if (created) await fs.unlink(created); }
  await assert.rejects(materializePdfs([item], async file=>{created = file;throw new Error();}),/paperclip/);
  await assert.rejects(fs.stat(created),{code:'ENOENT'});
});

test('local Markdown fragments select named anchors and heading slugs without changing the file path', () => {
  const { markdownAnchorLine } = require('../out/source-reference');
  const lines = ['# Server','```html','<a id="server"></a>','```','<a id="server"></a>',
    "<a name='launch'></a>",'## Настройка сервера!','## Настройка сервера!'];
  const doc = {lineCount:lines.length, lineAt:n => ({text:lines[n]})};
  assert.deepEqual(sourceReference('docs/README.md#server', true),{path:'docs/README.md',line:1,column:1,anchor:'server'});
  assert.equal(markdownAnchorLine(doc,'server'),4);
  assert.equal(markdownAnchorLine(doc,'launch'),5);
  assert.equal(markdownAnchorLine(doc,'absent'),undefined);
  const slug = 'настройка-сервера';
  const file = sourceReference('file:///mnt/c/my%20docs/setup.md#'+encodeURIComponent(slug),true);
  assert.equal(file.path,'/mnt/c/my docs/setup.md');
  assert.equal(markdownAnchorLine(doc,file.anchor),6);
  assert.equal(markdownAnchorLine(doc,slug+'-1'),7);
  assert.deepEqual(sourceReference('docs/README.md#L42-L60',true),{path:'docs/README.md',line:42,column:1});
  for(const ignored of ['https://example.test/a.md#setup','//share/readme.md#foo','file://other/readme.md#foo',
    'command:run.md#hello','docs/setup.md#bad%0Adata','file:///mnt/c/setup.md#bad%00data','#section'])
    assert.equal(sourceReference(ignored,true),undefined);
});
