// Exercise the actual route registration with a fake store and fake router, without external deps.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
let ts; try { ts = require('typescript'); } catch { ts = require(path.join(execSync('npm root -g').toString().trim(), 'typescript')); }
function load(file, imports) {
  const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, reportDiagnostics: true });
  assert.equal(out.diagnostics.filter(x => x.category === ts.DiagnosticCategory.Error).length, 0);
  const mod = { exports: {} };
  new Function('require','module','exports',out.outputText)(id => imports[id] || {}, mod, mod.exports);
  return mod.exports;
}
const monitor = load('server/src/adminMonitor.ts', {});
const {registerAdminMore} = load('server/src/routes/adminMore.ts', {'../adminMonitor.js':monitor,'../auth.js':{newId:()=>require('node:crypto').randomUUID()}});
(async () => {
  let reads=0;
  const rows = Array.from({length:27},(_,i)=>({name:'table_'+i,bytes:1000-i,rows:i}));
  const routes = new Map();
  const r = {get:(p,f)=>routes.set(p,f),post(){}};
  registerAdminMore({r,store:{dbTableSizes:async()=>{reads++;return rows}},cache:{},cfg:{},now:Date.now,monitor:new monitor.AdminMonitor(),stats:async()=>({projects:9}),needAdmin:async(c)=>{if(!c.allowed)throw Error('denied')},instances:async()=>[]});
  const request = (p,q='',allowed=true)=>routes.get('/api/admin/storage'+p)({query:new URLSearchParams(q),allowed});
  const summary=await request('/summary'); assert.equal(summary.tableCount,27);assert.equal(summary.tableBytes,rows.reduce((n,x)=>n+x.bytes,0));assert.equal('tables' in summary,false);
  const p1=await request('/tables'),p2=await request('/tables',`offset=${p1.nextOffset}&revision=${p1.revision}`),p3=await request('/tables',`offset=${p2.nextOffset}&revision=${p2.revision}`);
  assert.deepEqual([p1.rows.length,p2.rows.length,p3.rows.length],[10,10,7]);assert.equal(p3.nextOffset,null);assert.deepEqual([...p1.rows,...p2.rows,...p3.rows],rows);
  assert.equal((await request('/tables','offset=20&revision=stale')).offset,0);
  assert.equal((await request('/tables','limit=0&offset=-5')).rows.length,1);assert.equal((await request('/tables','limit=abc')).rows.length,10);
  assert.equal((await request('')).tables.length,27);assert.equal(reads,1);
  for(const p of ['/summary','/tables','']) await assert.rejects(request(p,'',false),/denied/);
  console.log('Storage route: summary, 10/10/7 paging, stale snapshot reset, invalid parameters, legacy API, shared collection and permission checks passed.');
})().catch(e=>{console.error(e);process.exitCode=1});
