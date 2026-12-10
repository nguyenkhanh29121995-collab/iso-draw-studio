"""Chromium regression using production CSS and the actual freeze guard (mocked React/store)."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os, subprocess
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
# Transpile the production module; only the React lifecycle and store are mocked.
script="""const fs=require('fs'), ts=require(process.argv[1]); const s=fs.readFileSync('src/ui/freeze.ts','utf8'); console.log(ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)"""
ts=os.environ.get('TYPESCRIPT_MODULE',subprocess.check_output(['npm','root','-g'],text=True).strip()+'/typescript')
js=subprocess.check_output(['node','-e',script,ts],text=True)
mock='''window.state={dialog:null,present:false,set(v){Object.assign(this,v)}};window.cleanup=()=>{};const exports={};function require(n){return n==='react'?{useLayoutEffect(fn){window.cleanup=fn()}}:{useEditor:{getState:()=>window.state}}}'''
actions='<div class="room-action-set"><button class="btn xs room-action" title="Save now" aria-label="Save now">▣</button><button class="btn xs room-action" title="Lock room" aria-label="Lock room">♙</button><button class="btn xs room-action" title="Close" aria-label="Close">×</button></div>'
row='<tr><td><b>Very long project name for collaboration</b><div class="muted small">v198</div></td><td><span class="tagchip">Guest</span></td><td><span class="tagchip ok">saved</span></td><td>25e88a376429<div class="muted small">1 tabs · 0 log rows</div></td><td class="rt room-actions">'+actions+'</td></tr>'
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 page=b.new_page(); n=0
 for w in (320,460,580,720,1050):
  for theme in ('paper','dark'):
   page.set_viewport_size({'width':w+40,'height':700})
   page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="admin-page"><div class="admin-section-system" style="width:{w}px;max-width:100%"><div class="atable-wrap room-table-wrap"><table class="atable compact system-room-table"><colgroup><col><col><col><col><col class="room-actions-col"></colgroup><thead><tr><th>Project</th><th>Who is in it</th><th>State</th><th>Server</th><th class="rt room-actions-heading">Actions</th></tr></thead><tbody>{row*2}</tbody></table></div></div></div></html>')
   for tr in page.locator('tbody tr').all():
    rects=tr.locator('button').evaluate_all('(els)=>els.map(e=>{const r=e.getBoundingClientRect();return {top:r.top,left:r.left,right:r.right,bottom:r.bottom}})')
    cell=tr.locator('.room-actions').bounding_box()
    assert max(r['top'] for r in rects)-min(r['top'] for r in rects)<1,(w,theme,rects)
    assert rects[0]['left']>=cell['x'] and rects[-1]['right']<=cell['x']+cell['width']+.5,(w,theme,rects,cell)
   assert page.locator('.room-table-wrap').bounding_box()['width']<=w+.5
   n+=1
 page.set_viewport_size({'width':1000,'height':700})
 page.set_content(f'''<style>{css}</style><div class="app ro frozen"><div class="topbar"><button id="edit">Edit</button></div><div class="frz-ok"><button id="nav">Open my projects</button></div><div class="work"><div class="lib"><button id="shape">Shape</button></div><div class="stage" style="width:300px;height:200px;background:white"><canvas id="canvas" width="200" height="100"></canvas><button id="stagebtn">Timeline</button></div><div class="side"><input id="inspector"></div></div><div class="frz-ok room-admin-dialog"><button id="admin">Admin</button></div></div><script>{mock}\n{js}\nwindow.start=()=>exports.useFreezeGuard(true,true);window.hits={{}};for(const id of ['edit','shape','stagebtn','nav','admin','canvas']) document.getElementById(id).addEventListener(id==='canvas'?'pointerdown':'click',()=>window.hits[id]=(window.hits[id]||0)+1);</script>''')
 page.evaluate('start()')
 assert page.locator('.topbar').evaluate('(e)=>e.inert')
 assert page.locator('.lib').evaluate('(e)=>e.inert')
 assert page.locator('.side').evaluate('(e)=>e.inert')
 assert page.evaluate('document.querySelector("#inspector").focus();document.activeElement.id!=="inspector"')
 page.evaluate('for(const id of ["edit","shape","stagebtn","nav","admin"]) document.getElementById(id).click();document.getElementById("canvas").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true}))')
 assert page.evaluate('hits')=={'nav':1,'admin':1,'canvas':1},page.evaluate('hits')
 page.evaluate('document.querySelector(".work").insertAdjacentHTML("beforeend",\'<div class="dbml"><button>DBML</button></div>\')')
 page.wait_for_function('document.querySelector(".dbml").inert')
 page.evaluate('cleanup();document.querySelector(".app").classList.remove("frozen","ro");document.getElementById("edit").click()')
 assert not page.locator('.lib').evaluate('(e)=>e.inert')
 assert not page.locator('.dbml').evaluate('(e)=>e.inert')
 assert page.evaluate('hits.edit')==1
 b.close()
print(f'{n} room table layout combinations + freeze/inert/restore checks passed')
