// Render the real ServersAndRooms TSX with deterministic data and a minimal JSX runtime.
// No browser API, React lifecycle, or backend is invoked by this layout fixture.
const fs = require('fs');
const ts = require(process.env.TYPESCRIPT_MODULE || require('child_process').execSync('npm root -g', {encoding:'utf8'}).trim()+'/typescript');
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const Fragment = Symbol('Fragment');
const html = x => Array.isArray(x) ? x.map(html).join('') : x == null || typeof x === 'boolean' ? '' : typeof x === 'object' ? x.html : esc(x);
function jsx(tag, props) {
  if (typeof tag === 'function') return tag(props);
  if (tag === Fragment) return {html:html(props.children)};
  const attrs = Object.entries(props).filter(([k,v]) => k !== 'children' && k !== 'key' && k !== 'ref' && !k.startsWith('on') && v != null && v !== false).map(([k,v]) => ` ${k==='className'?'class':k}="${esc(v===true?'':v)}"`).join('');
  return {html:`<${tag}${attrs}>${['col','input','br'].includes(tag)?'':html(props.children)+`</${tag}>`}`};
}
const runtime = {jsx,jsxs:jsx,Fragment};
function load(file, deps) {
 const m={exports:{}};
 const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
 if(js.diagnostics.some(d=>d.category===ts.DiagnosticCategory.Error)) throw Error('TSX syntax failure: '+file);
 new Function('require','exports','module',js.outputText)(name=>{if(name==='react/jsx-runtime') return runtime;if(name in deps) return deps[name];throw Error('Unmocked dependency '+name);},m.exports,m);
 return m.exports;
}
const {Icon}=load('src/ui/Icon.tsx',{'../core/icons':{ICONS:{},isSolidIcon:()=>false}});
const out={};
for(const scope of ['admin','support','auditor']) for(const lang of ['en','vi']) for(const busy of [false,true]) {
 const room = (id,name,locked)=>({projectId:id,name,version:198,instance:{id:'i1',host:'25e88a376429'},people:[{userId:'u1',name:'Guest',email:'guest@example.invalid',tabs:1,canEdit:!locked}],tabs:1,logRows:0,unsaved:false});
 const rooms=[room('r1','E-commerce Platform Architecture',false),room('r2','Database Design',true)];
 const labels={'Save now':'Lưu ngay','Lock room':'Khóa phòng','Enable':'Mở khóa','Close':'Đóng','Actions':'Thao tác'};
 let i=0;
 const {ServersAndRooms}=load('src/ui/admin/AdminLive.tsx',{
  react:{useCallback:f=>f,useEffect:()=>{},useRef:()=>({current:undefined}),useState:v=>[i++===0&&busy?'r1save':v,()=>{}]},
  './useAdminPolling':{}, './useAdminLive':{useAdminTopic:key=>({data:key==='rooms'?{rooms,lockedRooms:[rooms[1]]}:undefined})},
  '../../i18n':{t:s=>lang==='vi'?labels[s]||s:s},'../../state/cloudAdmin':{},'../Icon':{Icon},'../Select':{},'./shared':{fmtAgo:()=>'',fmtBytes:()=>'',useLock:()=>()=>{}}
 });
 out[`${scope}-${lang}-${busy}`]=html(ServersAndRooms({scope}));
}
console.log(JSON.stringify(out));
