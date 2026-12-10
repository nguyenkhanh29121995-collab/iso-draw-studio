// Unit tests of production cloud state transitions, with in-memory stores and mocked transport.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const ts = require(process.env.TYPESCRIPT_MODULE || 'typescript');
const source = ts.createSourceFile('cloud.ts', fs.readFileSync('src/state/cloud.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const names = ['applyRoomLock', 'signedOutByServer', 'refreshAccess'];
const declarations = names.map(name => {
  const node = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  assert.ok(node, name);
  return node.getText(source).replace(/^export\s+/, '');
}).join('\n');
const js = ts.transpileModule(declarations, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
const make = new Function(`
  let editor = { doc:{id:'p'}, roomLocked:false, readOnly:false, present:true, selection:new Set(['shape']), tool:'connect',dialog:'share',cancel(){commands.inTransaction=false},notify(){} };
  let cloud={ status:'signedIn', user:{id:'a'}, remote:{p:{role:'owner',version:1}} };
  const ed=()=>editor, cs=()=>cloud, useEditor={setState:s=>Object.assign(editor,s)}, useCloud={setState:s=>Object.assign(cloud,s)};
  let timer, pending=true, accessRevision=0, authEpoch=0, suspendedAccount, beforeSuspensionReadOnly=false, EMBED=false;
  const commands={inTransaction:true}, t=s=>s, roleName=s=>s, previousAccount=()=>cloud.user?.id, setRemote=(id,m)=>cloud.remote[id]=m, applyLockedPages=()=>{};
  const adminCache=new Map(), BLOCK_KEY='block', LAST_ACCOUNT_KEY='account', sessionStorage=new Map();sessionStorage.setItem=sessionStorage.set.bind(sessionStorage);
  let disconnected=false;const setCurrentSession=()=>disconnected=true;
  let transport=async()=>({role:'view',roomLocked:true,lockedPages:[]});const api=(...args)=>transport(...args);
  ${js}
  return {editor,cloud,commands,applyRoomLock,signedOutByServer,refreshAccess,setTransport:f=>transport=f,disconnected:()=>disconnected};
`);
test('room locks immediately cancel active editing and disable editor',()=>{const x=make(); x.applyRoomLock('p',true);assert.equal(x.editor.readOnly,true);assert.equal(x.editor.roomLocked,true);assert.equal(x.editor.present,false);assert.equal(x.editor.dialog,null);assert.equal(x.editor.selection.size,0);assert.equal(x.editor.tool,'select');assert.equal(x.commands.inTransaction,false);assert.equal(x.cloud.remote.p.role,'view');});
test('unlock without a verified role never opens the editor',()=>{const x=make();x.applyRoomLock('p',true);x.applyRoomLock('p',false);assert.equal(x.editor.roomLocked,true);assert.equal(x.editor.readOnly,true);});
test('confirmed unlock restores edit rights only for the original permitted role',()=>{const x=make();x.applyRoomLock('p',true);x.applyRoomLock('p',false,'owner');assert.equal(x.editor.roomLocked,false);assert.equal(x.editor.readOnly,false);assert.equal(x.cloud.remote.p.role,'owner');});
test('confirmed unlock keeps original viewers read-only',()=>{const x=make();x.applyRoomLock('p',true);x.applyRoomLock('p',false,'view');assert.equal(x.editor.readOnly,true);assert.equal(x.editor.roomLocked,false);});
test('room unlock during maintenance or account/group lock cannot re-enable editor',()=>{for(const mode of ['maintenance','suspended']){const x=make();x.applyRoomLock('p',true);if(mode==='maintenance')x.editor.readOnlyReason='maintenance';else x.cloud.blocked='suspended';x.applyRoomLock('p',false,'owner');assert.equal(x.editor.readOnly,true);}});
test('room event for another project leaves current editor untouched',()=>{const x=make();x.applyRoomLock('other',true);assert.equal(x.editor.roomLocked,false);assert.equal(x.editor.readOnly,false);});
test('stale access response cannot undo a newer room lock',async()=>{const x=make();let resolve;x.setTransport(()=>new Promise(r=>resolve=r));const old=x.refreshAccess('p');x.applyRoomLock('p',true);resolve({role:'owner',roomLocked:false,lockedPages:[]});assert.equal(await old,null);assert.equal(x.editor.roomLocked,true);assert.equal(x.editor.readOnly,true);});
test('a fresh server response restores unlocked room, not an old role cache',async()=>{const x=make();x.applyRoomLock('p',true);x.setTransport(async()=>({role:'edit',roomLocked:false,lockedPages:[]}));await x.refreshAccess('p');assert.equal(x.editor.roomLocked,false);assert.equal(x.editor.readOnly,false);assert.equal(x.cloud.remote.p.role,'edit');});
test('account/group suspension blocks guest and registered workspace immediately',()=>{for(const guest of [false,true]){const x=make();x.cloud.user.guest=guest;x.signedOutByServer('suspended');assert.equal(x.cloud.blocked,'suspended');assert.equal(x.cloud.status,'signedOut');assert.equal(x.editor.readOnly,true);assert.equal(x.editor.present,false);assert.equal(x.disconnected(),true);}});
