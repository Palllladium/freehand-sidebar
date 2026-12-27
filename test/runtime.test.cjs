const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {verifyManifest, parseManifest, runtimeUpdates, targetFor} = require('../out/runtime');
const {launchArgs} = require('../out/wsl');
const {runtimePin} = require('../out/compatibility');
const envelope = JSON.parse(readFileSync('docs/runtime.json', 'utf8'));
const m = verifyManifest(envelope);
const client = require('../package.json').version;
const cache = () => {
  const values = new Map();
  return {get:k=>values.get(k),update:async(k,v)=>values.set(k,v)};
};

test('only the signed feed, not the draft, can authorize package installation', () => {
  assert.throws(()=>verifyManifest(m));
  assert.throws(()=>verifyManifest({...envelope,payload:envelope.payload+' '}));
  assert.throws(()=>verifyManifest({...envelope,signature:'not signed'}));
  for (const bad of ['2.0','002.1.1','2.1.0;echo','2.0.0\n','../../2.0.0',123]) {
    assert.throws(()=>parseManifest({...m,latest:bad,approved:bad}));
    assert.throws(()=>launchArgs({managed:true,runtime:{target:bad,fallback:runtimePin}}));
  }
  assert.throws(()=>parseManifest({...m,sequence:0}));
  assert.throws(()=>parseManifest({...m,issue:'https://example.com'}));
  assert.throws(()=>parseManifest({...m,status:'unreviewed'}));
});

test('numeric versions, minimum client, paused and testing never cause a downgrade or unapproved upgrade', () => {
  const candidate = parseManifest({...m,minimumSidebar:'1.1.10',previous:'0.2.9',approved:'0.2.10',latest:'0.2.10'});
  assert.equal(targetFor('1.1.9','0.2.9',candidate),'0.2.9');
  assert.equal(targetFor('1.1.10','0.2.9',candidate),'0.2.10');
  assert.equal(targetFor('1.1.11','0.3.0',candidate),'0.3.0');
  for (const status of ['paused','testing']) assert.equal(targetFor('1.1.10','0.2.9',{...candidate,status}),'0.2.9');
  const args=launchArgs({managed:true,launcher:'/trusted wrapper',launcherArgs:'run {runtime}',runtime:{target:'0.2.10',fallback:'0.2.9'}});
  assert.match(args[4],/freehand-ai==0\.2\.10/);
  assert.deepEqual(args.slice(5),['/trusted wrapper','run']);
});

test('same signed public URL, daily deduplication, disk re-verification and safe offline mode',async t=>{
  const state=cache(), updates=runtimeUpdates(state,client);
  let requests=0, response=envelope;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://raw.githubusercontent.com/Palllladium/freehand-sidebar/main/docs/runtime.json');
    assert.equal(options.credentials,'omit'); assert.equal(options.redirect,'error');
    requests++;
    if (!response) throw new Error('offline');
    return new globalThis.Response(JSON.stringify(response));
  });
  assert.equal(updates.plan().target,runtimePin);
  assert.match(updates.status('external','').title,/External/);
  assert.match(updates.status('pinned','').detail,/updates off/);
  assert.equal(requests,0);
  await Promise.all([updates.check(),updates.check()]);
  await runtimeUpdates(state,client).check();
  assert.equal(requests,1);
  assert.equal(state.get('runtime.v1').failed,undefined);
  const before=state.get('runtime.v1').envelope;
  for (response of [null, {...envelope,payload:'{}'},'x'.repeat(17000)]) {
    await updates.check(true);
    assert.deepEqual(state.get('runtime.v1').envelope,before);
    assert.match(updates.status('automatic','').detail,/Unable to verify/);
    assert.equal(updates.plan().target,runtimePin);
  }
  state.get('runtime.v1').envelope.payload='{}';
  assert.equal(updates.plan().target,runtimePin);
});

test('a busy daemon defers promotion; a confirmed upgrade survives failed or expired checks',async t=>{
  const compat = require('../out/compatibility');
  const pin = compat.runtimePin;
  compat.runtimePin='0.1.0';
  t.after(()=>{compat.runtimePin=pin;});
  const state=cache(),updates=runtimeUpdates(state,m.minimumSidebar);
  await state.update('runtime.v1',{at:Date.now(),envelope});
  const launch=updates.plan();
  assert.equal(launch.target,m.approved);
  await updates.connected(launch,'0.1.0');
  assert.equal(updates.plan().fallback,'0.1.0');
  state.get('runtime.v1').at = 1;
  assert.equal(updates.plan().target,'0.1.0');
  await updates.connected(launch,m.approved);
  assert.equal(updates.plan().fallback,m.approved);
  state.get('runtime.v1').failed=true;
  assert.equal(updates.plan().target,m.approved);
});
