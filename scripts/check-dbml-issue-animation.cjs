// Runs against production core modules without frontend dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);
const { createDocument, createNode, createEdge } = require('../src/core/model.ts');
const { parseDbml } = require('../src/core/dbml/parse.ts');
const { pageFromDbml, syncCanvasEdit } = require('../src/core/dbml/patch.ts');
const { lintDbml } = require('../src/core/dbml/lint.ts');
const { applyEdits } = require('../src/core/dbml/refactor.ts');
const { deleteItems, moveNodes } = require('../src/core/ops.ts');
const { command, History } = require('../src/core/history.ts');
const { checkPage } = require('../src/core/pageCheck.ts');
const code = `Table users { id bigint [pk] }
Table orders { id int [pk]
 user_id int
 total_amount double
}
Table items { id int [pk]
 order_id int
}
Ref: orders.user_id > users.id
Ref: items.order_id > orders.id
Dep: orders.total_amount -> items.id
`;
const keys = [{at:0,value:0},{at:1200,value:1}];
function setup() {
 const doc = createDocument('Issue animation'), p = pageFromDbml(doc.pages[0], code).page;
 doc.pages[0]=p;
 const refs = p.edges.filter(e=>e.dbml.startsWith('ref:')), dep=p.edges.find(e=>e.dbml.startsWith('dep:'));
 assert.equal(refs.length,2); assert.equal(dep.style.flow,true); assert.equal(refs[0].style.flow,false);
 refs.forEach((e,i)=>Object.assign(e.style,{flow:i===0,flowSpeed:2+i}));
 Object.assign(dep.style,{flow:false,flowSpeed:3.5});
 p.nodes[0].animation={preset:'bounce',duration:1200,delay:50,easing:'linear',loop:true};
 p.nodes[0].style.effect='pulse';
 p.timeline={duration:5000,loop:true,tracks:[...p.edges.map(e=>({id:'t'+e.id,kind:'connector',target:e.id,group:'Flow',keys})),{id:'shape',kind:'shape',target:p.nodes[0].id,keys},{id:'camera',kind:'camera',keys:[{at:0,value:{x:0,y:0,zoom:1,az:0,el:1}}]}]};
 return {doc,p,refs,dep};
}
const state = p => p.edges.map(e=>[e.id,e.style.flow,e.style.flowSpeed]);
let count=0; const check=(name,fn)=>{fn();count++;console.log('PASS',name)};
const fixes=lintDbml(code,parseDbml(code)).filter(i=>i.fix);
assert(fixes.some(i=>i.rule==='fk-index'));assert(fixes.some(i=>i.rule==='fk-type'));
for(const issue of fixes) check('Actual lint fix: '+issue.rule+' '+issue.message,()=>{
 const {p}=setup(); const text=applyEdits(code,issue.fix.edits());const next=pageFromDbml(p,text);
 assert.deepEqual(next.ast.errors,[]);assert.notEqual(text,code);assert.deepEqual(state(next.page),state(p));assert.equal(next.page.timeline,p.timeline);
 assert.deepEqual(next.page.nodes.find(n=>n.id===p.nodes[0].id).animation,p.nodes[0].animation);
 assert.equal(next.page.nodes.find(n=>n.id===p.nodes[0].id).style.effect,'pulse');
});
check('repeated fixes and auto-arrange preserve flow and track identity',()=>{
 const {p}=setup();let next=p;
 for(let i=0;i<4;i++){const issue=lintDbml(next.dbml,parseDbml(next.dbml)).find(i=>i.fix);if(!issue)break;next=pageFromDbml(next,applyEdits(next.dbml,issue.fix.edits())).page;}
 next=pageFromDbml(next,next.dbml,true).page;assert.deepEqual(state(next),state(p));assert.equal(next.timeline,p.timeline);
});
check('schema delete removes only deleted connector tracks',()=>{
 const {p,refs}=setup();const next=pageFromDbml(p,code.replace('Ref: orders.user_id > users.id\n','')).page;
 assert.deepEqual(state(next),state(p).filter(e=>e[0]!==refs[0].id));assert.deepEqual(next.timeline.tracks,p.timeline.tracks.filter(t=>t.target!==refs[0].id));assert.equal(next.timeline.duration,5000);
});
check('canvas connector delete and DBML write-back preserve all other animation flags',()=>{
 const {doc,p,refs}=setup();const after=deleteItems(p.id,[refs[1].id]).apply(doc).pages[0];const next=syncCanvasEdit(p,after);assert(next);assert.deepEqual(state(next),state(p).filter(e=>e[0]!==refs[1].id));assert.deepEqual(next.timeline.tracks,p.timeline.tracks.filter(t=>t.target!==refs[1].id));
});
check('new connectors still use schema defaults',()=>{
 const {p}=setup();const next=pageFromDbml(p,code+'Ref: items.id > users.id\nDep: users.id -> items.order_id\n').page;assert.deepEqual(state(next).slice(0,p.edges.length),state(p));const newEdges=next.edges.filter(e=>!p.edges.some(o=>o.id===e.id));assert.equal(newEdges.length,2);for(const e of newEdges)assert.equal(e.style.flow,e.dbml.startsWith('dep:'));
});
check('undo/redo an actual issue fix preserves animations and timeline',()=>{
 const {doc,p}=setup(),h=new History(),issue=fixes[0];const after=h.execute(doc,command('Fix issue',d=>({...d,pages:[pageFromDbml(d.pages[0],applyEdits(code,issue.fix.edits())).page]})));
 assert.deepEqual(state(after.pages[0]),state(p));const undone=h.undo(after);assert.deepEqual(undone.pages,doc.pages);assert.deepEqual(h.redo(undone).pages,after.pages);
});
check('model duplicate fix preserves surviving animated arrows',()=>{
 const doc=createDocument('Diagram'),p=doc.pages[0],l=p.activeLayerId;const a=createNode('box',0,0,l),b=createNode('box',200,0,l);p.nodes.push(a,b);const e1=createEdge(a.id,b.id,l,{style:{flow:true,flowSpeed:2}}),e2=createEdge(a.id,b.id,l,{style:{flow:true}});p.edges.push(e1,e2);p.timeline={duration:5000,loop:true,tracks:[{id:'a',kind:'connector',target:e1.id,keys},{id:'b',kind:'connector',target:e2.id,keys}]};const issue=checkPage(p,doc).find(i=>i.rule==='duplicate-edge');assert.equal(issue.id,e2.id);const next=deleteItems(p.id,[issue.id]).apply(doc).pages[0];assert.equal(next.edges[0],e1);assert.equal(next.timeline.tracks[0],p.timeline.tracks[0]);assert.equal(next.timeline.tracks.length,1);
});
console.log(`${count} issue animation checks passed`);
