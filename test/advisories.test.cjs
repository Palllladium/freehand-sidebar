const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

test('compatibility checks are optional, cached, deduplicated and never send local versions', async t => {
  const notices = [], requests = [], cache = new Map(), commands = new Map();
  const item = { sidebar:'1.1.5', freehand:'0.1.6', phase:'investigating', issue:7 };
  let enabled = false;
  const memento = {get:(k,d) => cache.get(k) ?? d, update:(k,v) => cache.set(k,v)};
  const vscode = {
    env:{}, Uri:{ joinPath:()=>'' },
    workspace:{ registerTextDocumentContentProvider(){}, onDidCloseTextDocument(){},
      getConfiguration:()=>({get:(k,d)=> k==='compatibilityAlerts' ? enabled : d}) },
    commands:{registerCommand:(k,v)=>{commands.set(k,v);}},
    window:{registerWebviewViewProvider(){}, showWarningMessage:msg=>{notices.push(msg);},
      showInformationMessage:msg=>{notices.push(msg);} },
  };
  const orig = Module._load;
  Module._load = function(id,...args){ return id==='vscode' ? vscode : orig.call(this,id,...args); };
  let activate;
  try { ({ activate } = require('../out/extension')); } finally { Module._load=orig; }
  const api = require('../out/freehand');
  t.mock.method(api,'readOverview',async()=>({version:item.freehand,groups:[]}));
  t.mock.method(api,'readUsage',async()=>undefined);
  t.mock.method(require('../out/wsl'),'connectToWsl',async()=>({origin:'http://localhost:9001'}));
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    requests.push(url);
    assert.equal(options.credentials,'omit');
    return new globalThis.Response(JSON.stringify([item]));
  });
  async function startup(){
    const subscriptions=[];
    let receive, dispose;
    vscode.window.registerWebviewViewProvider=(_,provider)=>provider.resolveWebviewView({visible:true,
      onDidDispose:fn=>{dispose=fn;}, webview:{asWebviewUri:()=>'',onDidReceiveMessage:fn=>{receive=fn;return {dispose(){}};},postMessage(){}}});
    activate({subscriptions,extension:{packageJSON:{version:item.sidebar}},globalState:memento,workspaceState:memento});
    t.after(()=>{dispose();for(const sub of subscriptions)sub?.dispose();});
    receive({type:'ready'});
    await new Promise(resolve=>globalThis.setImmediate(resolve));
  }
  await startup();
  assert.equal(requests.length,0);
  enabled=true;
  await startup();await startup();
  assert.deepEqual(requests,['https://raw.githubusercontent.com/Palllladium/freehand-sidebar/main/docs/advisories.json']);
  assert.equal(notices.length,1);
  assert.match(notices[0],/under investigation/);
  item.phase='fixing';
  await commands.get('freehandSidebar.checkCompatibility')();
  assert.equal(requests.length,2);
  assert.match(notices[1],/in progress/);
});
