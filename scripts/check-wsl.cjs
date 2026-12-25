// Run after compile. No access to existing Freehand settings or projects.
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');
const api = require('../out/freehand');
const { settingsRequest } = require('../out/settings');
const script = String.raw`
import os, tempfile, sys, threading, time, subprocess
from pathlib import Path
with tempfile.TemporaryDirectory() as d:
    os.environ.clear()
    os.environ.update(HOME=d, FREEHAND_HOME=d+'/data', PATH='/usr/bin:/bin', NO_PROXY='localhost,127.0.0.1')
    wd=Path(d)/'project'
    wd.mkdir()
    os.chdir(wd)
    import base64
    (wd/'image test.png').write_bytes(base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='))
    (wd/'not.png').write_text('<svg></svg>')
    (Path(d)/'tools.py').write_text("""
import sys, json
for line in sys.stdin:
    msg=json.loads(line)
    if 'id' not in msg: continue
    result={'tools':[{'name':'hello','description':'QA only','inputSchema':{'type':'object'}}]} if msg['method']=='tools/list' else {}
    print(json.dumps({'jsonrpc':'2.0','id':msg['id'],'result':result}),flush=True)
""")
    from freehand import server,session
    subprocess.run(['git','init','-q','-b','main'],check=True)
    subprocess.run(['git','-c','user.name=Test','-c','user.email=test@example.com','commit','--allow-empty','-qm','Initial'],check=True)
    session.set_trust(wd, True)
    http,hub=server.make_server(wd)
    c=hub.create(wd)
    c.agent.journal('user',text='QA test')
    c.save_messages([dict(items=0,text='QA test',time=time.time())])
    c.agent.journal('assistant',text='Sample reply')
    threading.Thread(target=http.serve_forever,daemon=True).start()
    print(server.address(http,hub),flush=True)
    sys.stdin.readline()
    http.shutdown()
    http.server_close()
`;

async function main() {
  const linux = process.argv.includes('--linux');
  const proc = spawn(linux ? 'python' : 'wsl.exe', linux ? ['-c', script] : ['--exec', 'sh', '-c',
    'exec "$HOME/.local/share/uv/tools/freehand-ai/bin/python" -c "$1"', 'check', script],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  try {
    const con = api.parseSignInLink((await lines.next()).value);
    const overview = await api.readOverview(con);
    console.log('Freehand API', overview.version);
    const settings = operation => settingsRequest(con, operation, undefined, {});
    const [row] = await settings({ action: 'tasks' });
    const id = row.id;
    const original = await api.readConversation(con, id);
    assert.equal(original.state.id, id);
    assert.ok(original.history.some(entry => entry.text === 'QA test'));
    assert.match(await api.readReplyImage(con, id, 'image test.png'), /^data:image\/png;base64,/);
    await assert.rejects(api.readReplyImage(con, id, 'not.png'));
    console.log('Relative image, spaces and rejected non-raster OK');
    for (const format of ['md', 'html']) {
      const file = await api.exportSession(con, id, format);
      assert.match(Buffer.from(file).toString(), /Sample reply/);
    }
    const branch = await api.branchSession(con, id, 0);
    assert.notEqual(branch.id, id);
    for (const chat of [id, branch.id]) {
      assert.ok((await api.readConversation(con, chat)).history.some(e => e.text === 'Sample reply'));
    }
    assert.equal((await api.tasks(con)).length, 2);
    console.log('Activity, export and branching OK');
    const project = operation => settingsRequest(con, operation, original.state);
    assert.ok((await settings({ action: 'health' })).config_ok);
    await settings({ action: 'saveAdvanced', values: { request_max_retries: 3 } });
    assert.equal((await settings({ action: 'advanced' })).request_max_retries, 3);
    const info = await project({ action: 'project' });
    assert.equal(info.id, id);
    const totals = await project({ action: 'context', id });
    assert.deepEqual(Object.keys(totals).sort(), ['calls', 'messages', 'other', 'results']);
    assert.equal((await project({ action: 'git', id })).branch, 'main');
    const items = [{ name: 'Test', command: 'echo test', setup: false }];
    await project({ action: 'saveScripts', id, previous: [], items });
    assert.deepEqual((await project({ action: 'project' })).items, items);
    const isolated = await api.newWorktree(con, info.cwd, 'qa-test');
    assert.notEqual((await api.readConversation(con, isolated.id)).state.cwd, info.cwd);
    // Keep three subscriptions open until every session has greeted its own watcher.
    const chats = [id, branch.id, isolated.id];
    const seen = new Set();
    const cancel = new AbortController();
    const signal = globalThis.AbortSignal.any([cancel.signal, globalThis.AbortSignal.timeout(15000)]);
    await Promise.all(chats.map(chat => api.streamEvents(con, chat, signal, event => {
      if (event.type !== 'hello') return;
      assert.equal(event.state.id, chat);
      seen.add(chat);
      if (seen.size === chats.length) cancel.abort();
    }).catch(error => { if (!cancel.signal.aborted || error.name !== 'AbortError') throw error; })));
    assert.equal(seen.size, 3);
    console.log('Three concurrent Freehand subscriptions OK');
    await api.trashSession(con, branch.id);
    assert.equal((await settings({ action: 'trash' }))[0].id, branch.id);
    await settings({ action: 'restore', id: branch.id });
    assert.equal((await settings({ action: 'trash' })).length, 0);
    await settings({ action: 'workspaces' });
    console.log('Health, defaults, scripts, worktree and trash OK');
    assert.ok((await settings({ action: 'accounts' })).some(a => a.id === 'chatgpt'));
    assert.ok((await settings({ action: 'presets' })).some(a => a.name.includes('Ollama')));
    await settings({ action: 'saveSkill', name: 'demo-qa', text: '---\nname: demo-qa\ndescription: Check demo\n---\nUse the fixture.' });
    assert.ok((await api.readCommands(con, id, info.cwd)).commands.some(cmd => cmd.name === 'demo-qa'));
    await settings({ action: 'removeSkill', name: 'demo-qa' });
    await settings({ action: 'saveServer', name: 'qa', target: 'python3 ' + require('node:path').posix.join(info.cwd, '..', 'tools.py'), pairs: '', replace: false });
    assert.equal((await settings({ action: 'tools', name: 'qa' }))[0].name, 'hello');
    await settings({ action: 'removeServer', name: 'qa' });
    console.log('Skills and MCP tool discovery OK');
    if (process.argv.includes('--basalt')) {
      const [model] = await require('../out/wsl').localModels({});
      await settings({ action: 'addConnection', provider: 'openai-chat', address: 'http://127.0.0.1:8100/v1',
        name: 'Local QA', model: model.id, context: model.context, key: '' });
      const profile = (await settings({ action: 'connections' })).find(p => p.name === 'Local QA');
      const found = await settings({ action: 'discover', id: profile.id });
      assert.ok(found.includes(model.id));
      await settings({ action: 'activate', id: profile.id });
      const created = await api.createSession(con, original.state.cwd);
      const chat = await api.readConversation(con, created.id);
      assert.equal(chat.state.connection, profile.id);
      assert.equal(chat.state.model, model.id);
      assert.equal(chat.state.context_window, model.context);
      assert.ok((await api.readModels(con, created.id)).models.includes(model.id));
      console.log('Basalt discovery, activation and context OK', model.id, model.context);
      if (process.argv.includes('--generate')) {
        const stop = new AbortController();
        const events = new Set();
        let sent;
        await api.streamEvents(con, created.id, globalThis.AbortSignal.any([stop.signal, globalThis.AbortSignal.timeout(120000)]), event => {
          events.add(event.type);
          if (event.type === 'hello') sent = api.sendMessage(con, created.id, 'Reply with just BASALT_OK. Do not use any tools.');
          if (event.type === 'idle' && events.has('turn_end')) stop.abort();
        }).catch(error => { if (!stop.signal.aborted) throw error; });
        await sent;
        console.log('Stream events', [...events]);
        const result = await api.readConversation(con, created.id);
        assert.ok(result.history.some(e => (e.text || e.summary || '').includes('BASALT_OK') && ['assistant','finish'].includes(e.type)));
        assert.ok(events.has('text'));
        const stopChat = await api.createSession(con, original.state.cwd);
        const controller = new AbortController();
        const statuses = [];
        let interrupted;
        await api.streamEvents(con, stopChat.id, globalThis.AbortSignal.any([controller.signal, globalThis.AbortSignal.timeout(60000)]), event => {
          if (event.type === 'hello') sent = api.sendMessage(con, stopChat.id, 'Count from 1 to 300. Do not use any tools.');
          if (event.type === 'model_call' && !interrupted) interrupted = api.interrupt(con, stopChat.id);
          if (event.type === 'turn_end') statuses.push(event.status);
          if (event.type === 'idle' && interrupted) controller.abort();
        }).catch(error => { if (!controller.signal.aborted) throw error; });
        await Promise.all([sent, interrupted]);
        assert.ok(statuses.includes('interrupted'));
        assert.equal((await api.readConversation(con, stopChat.id)).state.busy, false);
        console.log('Interrupted local generation OK');
      }
    }
  } finally { proc.stdin.end('\n'); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
