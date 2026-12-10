// Dependency-light regression tests using actual production TypeScript modules.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, f);
const { createDocument, createNode, createEdge, createLayer } = require('../src/core/model.ts');
const { deleteItems, reverseEdges, removeLayer, moveNodes } = require('../src/core/ops.ts');
const { History } = require('../src/core/history.ts');
const { flowDirection, flowDistance } = require('../src/core/flow.ts');
const { timelineConnectorActive, removeTimelineTargets } = require('../src/core/timeline.ts');
const { routeAll, pointAt, polyLength } = require('../src/core/routing.ts');
const { pageToSvg } = require('../src/core/io/svg.ts');
const { toHtmlViewer } = require('../src/core/io/export.ts');
const { diffValue, applyPatch } = require('../src/core/docdiff.ts');
const keys = [{at:0,value:0},{at:1000,value:1}];
function setup() {
 const doc = createDocument('Animation regression'), p=doc.pages[0], L=p.activeLayerId;
 const nodes=Array.from({length:5}, (_,i)=>createNode('arrow', 100+i*200, i%2*150+100,L,{id:'n'+i,style:{effect:'pulse'},animation:{preset:'bounce',duration:1000,delay:0,easing:'linear',loop:true}}));
 const edges=Array.from({length:4},(_,i)=>createEdge(nodes[i].id,nodes[i+1].id,L,{id:'e'+i,router:'straight',style:{flow:true,flowSpeed:1+i*.2}}));
 p.nodes.push(...nodes);p.edges.push(...edges);
 p.timeline={duration:4000,loop:true,tracks:[...nodes.map(n=>({id:'t'+n.id,kind:'shape',target:n.id,group:'Same shape',keys})),...edges.flatMap(e=>[{id:'t'+e.id,kind:'connector',target:e.id,group:'Same arrow',keys},{id:'s'+e.id,kind:'spotlight',target:e.id,group:'Same arrow',keys}]),{id:'cam',kind:'camera',keys:[{at:0,value:{x:0,y:0,zoom:1,az:0,el:1}}]}]};
 return {doc,p,nodes,edges};
}
let count=0;const check=(name,fn)=>{fn();count++;console.log('PASS',name)};
check('delete one connector retains all other same-group tracks, styles, keys and clock',()=>{
 const {doc,p,edges}=setup();const next=deleteItems(p.id,[edges[1].id]).apply(doc).pages[0];
 assert.deepEqual(next.edges,p.edges.filter(e=>e.id!==edges[1].id));assert.equal(next.edges[1],edges[2]);
 const keep=p.timeline.tracks.filter(t=>t.target!==edges[1].id);assert.deepEqual(next.timeline.tracks,keep);keep.forEach((t,i)=>assert.equal(next.timeline.tracks[i],t));
 assert.equal(next.timeline.duration,p.timeline.duration);assert.equal(next.timeline.loop,true);assert.equal(timelineConnectorActive(next.timeline.tracks.find(t=>t.target==='e2'),500,true),true);
});
check('delete arrow shape removes only its incident edges and their tracks; other arrows retain effects',()=>{
 const {doc,p,nodes}=setup();const next=deleteItems(p.id,[nodes[1].id]).apply(doc).pages[0];
 assert.deepEqual(next.nodes.map(n=>n.id),['n0','n2','n3','n4']);assert.deepEqual(next.edges.map(e=>e.id),['e2','e3']);
 assert.deepEqual(next.timeline.tracks,p.timeline.tracks.filter(t=>!['n1','e0','e1'].includes(t.target)));
 assert.equal(next.nodes[1],nodes[2]);assert.equal(next.nodes[1].animation.loop,true);assert.equal(next.nodes[1].style.effect,'pulse');
});
check('undo and redo restore exactly the removed animation tracks',()=>{
 const {doc,p}=setup(),h=new History();const after=h.execute(doc,deleteItems(p.id,['e1']));const restored=h.undo(after);assert.deepEqual(restored.pages,doc.pages);assert.deepEqual(h.redo(restored).pages,after.pages);
});
check('collaboration-style ID patch does not rewrite retained timeline tracks',()=>{
 const {doc,p}=setup();const next=deleteItems(p.id,['e1']).apply(doc);const merged=applyPatch(doc,diffValue(doc,next));assert.deepEqual(merged.pages,next.pages);
});
check('non-removal edit preserves timeline identity',()=>{
 const {doc,p}=setup();const next=moveNodes(p.id,['n0'],10,10).apply(doc);assert.equal(next.pages[0].timeline,p.timeline);
});
check('layer deletion prunes its edges only',()=>{
 const {doc,p}=setup();const layer=createLayer('Extra');p.layers.push(layer);p.edges[0].layerId=layer.id;const next=removeLayer(p.id,layer.id).apply(doc).pages[0];assert.deepEqual(next.timeline.tracks,p.timeline.tracks.filter(t=>t.target!=='e0'));
});
check('cleanup preserves camera and ignores unrelated target IDs',()=>{
 const {p}=setup();assert.equal(removeTimelineTargets(p.timeline,new Set(['missing'])),p.timeline);assert.deepEqual(removeTimelineTargets(p.timeline,new Set(p.nodes.concat(p.edges).map(n=>n.id))).tracks,[p.timeline.tracks.at(-1)]);
});
check('arrowhead direction defaults and start arrow variants',()=>{
 for(const [a,b,expected] of [['none','arrow',1],['arrow','none',-1],['triangle','none',-1],['none','triangle',1],['arrow','arrow',1],['none','none',1],['one','many',1],['circle','none',1]])assert.equal(flowDirection({arrowStart:a,arrowEnd:b}),expected);
});
check('flow advances toward the visible arrowhead, for ordinary and timeline clocks',()=>{
 for(const dir of [1,-1])for(const [t1,t2] of [[.1,.2],[.7,.8]])assert.equal(Math.sign(flowDistance(10,t2,1,0,dir)-flowDistance(10,t1,1,0,dir)),dir);
 assert.equal(flowDistance(0,100,1,0,1),0);assert.equal(flowDistance(0,100,1,0,-1),0);assert.equal(flowDistance(10,0,1,0,-1),10);
});
check('reverse flips ordinary arrow and route in all four routing modes',()=>{
 for(const router of ['straight','orthogonal','curved','manual'])for(const start of [false,true]){
  const {doc,p}=setup(),e=p.edges[0];e.router=router;e.style.arrowStart=start?'arrow':'none';e.style.arrowEnd=start?'none':'arrow';if(router==='manual')e.waypoints=[{x:220,y:200}];
  const before=routeAll(p).get(e.id);const next=reverseEdges(p.id,[e.id]).apply(doc).pages[0],r=next.edges[0],after=routeAll(next).get(r.id);
  assert.equal(r.source.nodeId,e.target.nodeId);assert.equal(r.target.nodeId,e.source.nodeId);assert.equal(r.style.arrowStart,e.style.arrowStart);assert.equal(r.style.arrowEnd,e.style.arrowEnd);assert.deepEqual(r.waypoints,[...e.waypoints].reverse());
  const head=(path,style)=>flowDirection(style)===1?path.at(-1):path[0];assert.notDeepEqual(head(before,e.style),head(after,r.style));
  assert.equal(next.timeline,p.timeline);assert.equal(next.edges[1],p.edges[1]);
 }
});
check('ER cardinality stays attached to entities after reverse',()=>{
 const {doc,p}=setup(),e=p.edges[0];e.style.arrowStart='one';e.style.arrowEnd='zeroMany';const r=reverseEdges(p.id,[e.id]).apply(doc).pages[0].edges[0];assert.equal(r.style.arrowStart,'zeroMany');assert.equal(r.style.arrowEnd,'one');
});
check('SVG and HTML export carry consistent flow directions',()=>{
 const {doc,p}=setup();p.edges[1].style.arrowStart='arrow';p.edges[1].style.arrowEnd='none';const svg=pageToSvg(p,doc,{interactive:true,flowAnimation:true}).svg;
 const find=id=>svg.match(new RegExp(`<g data-id="${id}"[^>]*>.*?<animate[^>]*>`))?.[0];
 assert.match(find('e0'),/data-flow-direction="1".*from="36" to="0"/);assert.match(find('e1'),/data-flow-direction="-1".*from="0" to="36"/);assert.match(toHtmlViewer(doc),/dataset\.flowDirection/);
});
console.log(`${count} animation regression checks passed`);
