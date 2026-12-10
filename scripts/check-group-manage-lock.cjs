/* Run real registered admin route handlers with a minimal in-memory dependency fixture. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
let ts; try { ts = require('typescript'); } catch { ts = require(path.join(execSync('npm root -g').toString().trim(), 'typescript')); }
const root=path.join(__dirname,'..');
for (const f of ['src/ui/admin/AdminGroups.tsx','src/state/cloudAdmin.ts','src/i18n-vi-admin.ts','server/src/routes/admin.ts']) {
  const out=ts.transpileModule(fs.readFileSync(path.join(root,f),'utf8'),{fileName:f,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});
  assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,f);
}
const src=fs.readFileSync(path.join(root,'server/src/routes/admin.ts'),'utf8');
const out=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
class HttpError extends Error { constructor(status,message){super(message);this.status=status;} }
const mod={exports:{}};
new Function('require','module','exports',out.outputText)(id=>id==='../http.js'?{HttpError}:id==='../settings.js'?{ipAllowed:()=>true,sanitizeUserOverrides:x=>x}:{},mod,mod.exports);
const routes=new Map(),router={}; for(const m of ['get','post','put','delete']) router[m]=(p,f)=>routes.set(`${m.toUpperCase()} ${p}`,f);
let group={id:'g',name:'Team',locked:true,data:{features:{},limits:{}},createdAt:1}, members=[{userId:'guest',isManager:false}], writes=0, audits=[], role='admin';
const store={getUserById:async()=>({id:'admin',email:'a@example.test',role}),getGroup:async()=>group&&{...group},listGroups:async()=>group?[group]:[],groupMembers:async()=>members,saveGroup:async g=>{writes++;group={...g}},setGroupMembers:async(_,m)=>{writes++;members=m},setGroupLocked:async(_,v)=>{writes++;group.locked=v;return true},projectsOfGroup:async()=>[],deleteGroup:async()=>{writes++;group=null}};
mod.exports.registerAdminRoutes({r:router,store,cache:{},cfg:{adminIpsOff:true},monitor:{register:()=>()=>{}},now:Date.now,need:()=> 'admin',settings:async()=>({security:{require2faForAdmins:false}}),staffRole:u=>u.role,envAdmin:()=>true,json:async c=>c.body,groupStateChanged:async()=>{},bust:()=>{},audit:async(_,a)=>audits.push(a)});
const call=(method,route,body)=>routes.get(`${method} /api/admin/groups${route}`)({method,params:{id:'g'},body});
(async()=>{
  assert.equal((await call('GET','/:id')).group.locked,true);
  await assert.rejects(call('PUT','/:id',{name:'blocked',members:[]}),e=>e.status===409);
  await assert.rejects(call('DELETE','/:id'),e=>e.status===409);
  assert.equal(writes,0);assert.equal(audits.length,0);assert.equal(members.length,1);
  role='auditor';await assert.rejects(call('POST','/:id/lock',{locked:false}),e=>e.status===403);role='admin';
  assert.deepEqual(await call('POST','/:id/lock',{locked:false}),{ok:true,locked:false});
  assert.equal((await call('PUT','/:id',{name:'Enabled',members:[{userId:'guest',isManager:true}]})).group.name,'Enabled');assert.equal(members[0].isManager,true);
  await call('POST','/:id/lock',{locked:true});
  await assert.rejects(call('PUT','/:id',{name:'stale'}),e=>e.status===409);
  await call('POST','/:id/lock',{locked:false});await call('DELETE','/:id');assert.equal(group,null);
  console.log('PASS: syntax 4 modules; group GET, locked PUT/DELETE, role check, enable, save, relock, stale PUT and enabled delete (mock store).');
})().catch(e=>{console.error(e);process.exitCode=1});
