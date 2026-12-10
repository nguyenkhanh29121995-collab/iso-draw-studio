const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
let ts; try { ts = require('typescript'); } catch { ts = require(path.join(execSync('npm root -g').toString().trim(), 'typescript')); }
const src = fs.readFileSync(path.join(__dirname,'../server/src/routes/admin.ts'),'utf8');
const out = ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(out.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
class HttpError extends Error { constructor(status,message){super(message);this.status=status;} }
const mod={exports:{}};
new Function('require','module','exports',out.outputText)(id=>id==='../http.js'?{HttpError}:id==='../settings.js'?{ipAllowed:()=>true}:{},mod,mod.exports);
const routes=new Map(), router={get:(p,f)=>routes.set(p,f),post(){},put(){},delete(){}};
let dirs=0,memberships=0,pages=0,role='admin',disabled=false,require2fa=false,totpEnabled=true;
const person=()=>({id:'person',email:'a@example.test',role,disabled,totpEnabled});
const store={getUserById:async()=>person(),allMemberships:async()=>{memberships++;return[]},adminDirectory:async()=>{dirs++;return[]},adminUserPage:async()=>{pages++;return{rows:[],total:0,counts:{}}},groupsForUser:async()=>role==='manager'?[{isManager:true,group:{id:'g'}}]:[],groupMembers:async()=>[]};
mod.exports.registerAdminRoutes({r:router,store,cache:{},cfg:{adminIpsOff:true},monitor:{register:()=>()=>{}},now:Date.now,need:()=> 'person',settings:async()=>({security:{require2faForAdmins:require2fa},limits:{inactiveDays:90}}),staffRole:u=>['admin','auditor','support'].includes(u.role)?u.role:null,admins:[]});
const run=(q,token)=>routes.get('/api/admin/users')({method:'GET',query:new URLSearchParams(q),token});
(async()=>{
 for(const r of ['admin','auditor','support','manager']){role=r;assert.deepEqual(await run('scopeOnly=1'),{scope:r});}
 assert.deepEqual([dirs,memberships,pages],[0,0,0]);
 role='user';await assert.rejects(run('scopeOnly=1'),e=>e.status===403);
 role='admin';disabled=true;await assert.rejects(run('scopeOnly=1'),e=>e.status===403);disabled=false;
 require2fa=true;totpEnabled=false;await assert.rejects(run('scopeOnly=1'),e=>e.status===403);require2fa=false;
 await assert.rejects(run('scopeOnly=1',{scope:'scim'}),e=>e.status===403);
 await run('limit=10');await run('');assert.deepEqual([dirs,memberships,pages],[1,2,1]);
 console.log('Scope route: 4 authorized roles, no catalog reads, 4 denied cases, legacy directory and paged reads passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
