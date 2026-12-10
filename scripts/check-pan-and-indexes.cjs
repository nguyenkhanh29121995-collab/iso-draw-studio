const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const {labelPanOffset} = require('../src/render/panFrame.ts');
const {parseDbml} = require('../src/core/dbml/parse.ts');
const {tableInViewport} = require('../src/render/tableLod.ts');
let count=0; function test(name,fn){fn();count++;console.log('PASS',name);}
const a={x:0,y:0,zoom:.5,az:0,el:Math.PI/2,width:1200,height:800,origin:{x:600,y:400}};
test('pure pan translates the whole orthographic label layer',()=>assert.deepEqual(labelPanOffset(a,{...a,x:100,y:200,origin:{x:550,y:300}}),{x:-50,y:-100}));
test('rebase before culling margin is exhausted',()=>{assert(labelPanOffset(a,{...a,origin:{x:840,y:640}}));assert.equal(labelPanOffset(a,{...a,origin:{x:841,y:400}}),undefined);assert(tableInViewport({x:1300,y:10,width:50,height:30},1200,800,384));});
test('zoom, orbit, resize and missing base require a full refresh',()=>{for(const patch of [{zoom:.51},{az:.1},{el:1},{width:1201},{height:801}])assert.equal(labelPanOffset(a,{...a,...patch}),undefined);assert.equal(labelPanOffset(undefined,a),undefined);});
test('nonfinite projection never reaches CSS',()=>assert.equal(labelPanOffset(a,{...a,origin:{x:NaN,y:0}}),undefined));
test('DBML index names retain embedded quotes and unique flags',()=>{const ast=parseDbml(`Table LOSREP.APP_CATEGORY_DATA {\n APP_CODE varchar(50)\n ID bigint\n indexes {\n (APP_CODE) [name: 'LOSREP"."APP_CATEGORY_DATA_APP_CODE_IDX']\n (ID) [unique, name: 'LOSREP"."SYS_C00562720']\n }\n}`);assert.deepEqual(ast.errors,[]);const [a,b]=ast.tables[0].indexes;assert.equal(a.name,'LOSREP"."APP_CATEGORY_DATA_APP_CODE_IDX');assert.equal(a.columns[0].name,'APP_CODE');assert.equal(b.name,'LOSREP"."SYS_C00562720');assert.equal(b.columns[0].name,'ID');assert.equal(b.unique,true);});
test('composite index keeps order, type and primary flag',()=>{const ast=parseDbml(`Table foo {\n a int\n b int\n indexes {\n (a, b) [pk, name: 'PK_FOO']\n (b) [type: hash, unique]\n }\n}`);assert.deepEqual(ast.errors,[]);const [a,b]=ast.tables[0].indexes;assert.deepEqual(a.columns.map(x=>x.name),['a','b']);assert(a.pk);assert.equal(b.type,'hash');assert(b.unique);});
console.log(`${count} checks passed`);
