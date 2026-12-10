// Run production command dispatch and FPS component with mocked store/React/RAF.
const assert = require('node:assert/strict'), fs = require('fs'), vm = require('vm'), ts = require('typescript');
const state={settings:{fpsMeter:false,shortcuts:{}},selection:new Set(),setSettings(p){Object.assign(this.settings,p)}};
let blocked=false, now=0, rafId=0, rafs=new Map(), cleanup, snapshot;
const useEditor=Object.assign(fn=>fn(state),{getState:()=>state});
const store={useEditor,currentPage:()=>({nodes:[],edges:[]})};
const actions={env:{renderer:{frameMs:1.5,drawsPerSec:10}}};
const react={useState:init=>[snapshot??init,v=>{snapshot=v}],useEffect:f=>{cleanup=f()}};
const jsx=(type,props)=>({type,props});
const modules={'./store':store,'../state/store':store,'./actions':actions,'../state/actions':actions,'./config':{feature:()=>true},'./cloud':{accessBlocked:()=>blocked},'../ui/escape':{isEscape:()=>false},'../i18n':{t:v=>v},react,'react/jsx-runtime':{jsx,jsxs:jsx}};
function load(file){const r=ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}});assert.equal(r.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,file);const m={exports:{}};vm.runInNewContext(r.outputText,{module:m,exports:m.exports,require:p=>{assert(p in modules,p);return modules[p]},performance:{now:()=>now},requestAnimationFrame:fn=>{rafs.set(++rafId,fn);return rafId},cancelAnimationFrame:id=>rafs.delete(id),console});return m.exports;}
const shortcuts=modules['../core/shortcuts']=load('src/core/shortcuts.ts');
const {registry,handleKey,runCommand}=load('src/state/commands.ts');
const {FpsMeter}=load('src/ui/FpsMeter.tsx');
let count=0;function check(name,f){f();count++;console.log('PASS',name)}
function press(overrides={}){let prevented=false;handleKey({key:'F',code:'KeyF',ctrlKey:false,metaKey:false,altKey:true,shiftKey:true,preventDefault(){prevented=true},...overrides});return prevented;}
check('default binding is unique and handles macOS alternate key',()=>{assert.equal(shortcuts.DEFAULT_SHORTCUTS.filter(s=>shortcuts.normalizeCombo(s.keys)==='Alt+Shift+F').length,1);assert.equal(registry.resolve('Alt+Shift+F'),'fpsMeter');assert.equal(registry.resolve(shortcuts.comboFromEvent({key:'ƒ',code:'KeyF',ctrlKey:false,metaKey:false,altKey:true,shiftKey:true})),'fpsMeter')});
check('command and keyboard use same setting',()=>{assert(press());assert(state.settings.fpsMeter);runCommand('fpsMeter');assert(!state.settings.fpsMeter)});
check('held shortcut does not toggle repeatedly',()=>{press();assert(press({repeat:true}));assert(state.settings.fpsMeter);press();assert(!state.settings.fpsMeter)});
check('input and access lock do not toggle',()=>{press({target:{tagName:'INPUT'}});assert(!state.settings.fpsMeter);blocked=true;press();assert(!state.settings.fpsMeter);blocked=false;state.roomLocked=true;press();assert(!state.settings.fpsMeter);state.roomLocked=false});
check('presentation supports FPS shortcut',()=>{state.present=true;press();assert(state.settings.fpsMeter);press();state.present=false;assert(!state.settings.fpsMeter)});
check('rebind and reset',()=>{registry.setBinding('fpsMeter','Alt+Shift+J');assert.equal(registry.resolve('Alt+Shift+F'),undefined);press({key:'J',code:'KeyJ'});assert(state.settings.fpsMeter);registry.reset();press();assert(!state.settings.fpsMeter)});
check('FPS mount, sample and cleanup on three repeated toggles',()=>{for(let i=0;i<3;i++){assert.equal(FpsMeter(),null);runCommand('fpsMeter');snapshot=undefined;const element=FpsMeter();assert.equal(element.type().props.className,'fps-meter');assert.equal(rafs.size,1);const [id,fn]=rafs.entries().next().value;rafs.delete(id);now+=1001;fn(now);assert.equal(snapshot.fps,1);assert.equal(snapshot.render,1.5);cleanup();assert.equal(rafs.size,0);runCommand('fpsMeter');assert.equal(FpsMeter(),null)}});
console.log(`${count} FPS shortcut and lifecycle checks passed`);
