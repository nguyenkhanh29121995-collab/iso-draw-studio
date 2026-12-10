"""Chromium geometry regression for the production masonry controller + CSS.
Representative fixtures, not the full React application. Requires tsc and Python Playwright.
Run from repository root: python scripts/check-admin-masonry.py
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess, os
from playwright.sync_api import sync_playwright
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
tmp=TemporaryDirectory()
subprocess.run(['tsc','--strict','--target','ES2022','--module','ES2022','--lib','ES2022,DOM','--outDir',tmp.name,'src/ui/admin/masonry.ts'],check=True)
js=(Path(tmp.name)/'masonry.js').read_text().replace('export function startAdminMasonry','function startAdminMasonry')+'\nwindow.stopMasonry=startAdminMasonry(document.querySelector(".admin-content"));'
classes=['ag-grid shp-grid','ag-grid tsw-grid','ag-grid','admin-settings-grid','admin-connectors-grid','admin-integrations-grid','admin-org-grid','admin-ai-grid','admin-overview-grid','admin-users plist','au-cols','admin-pair','system-health-grid','admin-system-grid']

def item(cls,i,h):
 c='ag asub' if cls=='admin-settings-grid' else 'admin-connector-card' if cls=='admin-connectors-grid' else 'admin-deferred' if cls=='admin-integrations-grid' else 'org-pub' if cls=='admin-org-grid' else 'asub' if cls=='admin-ai-grid' else 'au' if cls=='admin-users plist' else 'admin-dashboard-card'
 return f'<section class="{c}" data-card="{i}"><button>Card {i}</button><div class="body" style="height:{h}px"></div></section>'

with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']); page=b.new_page();count=0
 for width in (360,768,1280,1920,2560):
  page.set_viewport_size({'width':width,'height':900})
  for theme in ('paper','dark'):
   for cls in classes:
    cards=''.join(item(cls,i,h) for i,h in enumerate((340,70,110,56,200,85,72)))
    page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="admin-page"><header class="admin-top">Admin</header><div class="admin-body"><nav class="admin-nav">Menu</nav><main class="admin-content"><fieldset class="ro-fieldset"><div class="asec"><div class="{cls}" id="grid">{cards}</div></div></fieldset></main></div></div></html>')
    page.add_script_tag(content='(()=>{'+js+'})()');page.wait_for_timeout(60)
    def geometry():
     return page.evaluate('''() => { const g=document.querySelector('#grid'), content=document.querySelector('.admin-content');return {active:g.classList.contains('admin-masonry-ready'), overflow:content.scrollWidth-content.clientWidth, width:g.clientWidth, rects:[...g.children].map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})} }''')
    def check(g):
     assert g['overflow']<=3,(width,theme,cls,g)
     lanes={}
     for r in g['rects']:
      lanes.setdefault(round(r['x']),[]).append(r)
     if g['active']:
      assert len(lanes)==2,(width,cls,g)
      for lane in lanes.values():
       lane.sort(key=lambda r:r['y'])
       for a,c in zip(lane,lane[1:]):
        gap=c['y']-a['y']-a['h'];assert abs(gap-16)<1,(width,theme,cls,gap,g)
     else:
      assert len(lanes)==1,(width,cls,g)
    g=geometry();check(g)
    if g['active']:
     page.evaluate('''() => { const x=document.querySelector('[data-card="0"] .body');x.style.height='20px'; }''');page.wait_for_timeout(90);g2=geometry();check(g2);assert [r['x'] for r in g['rects']]==[r['x'] for r in g2['rects']],(cls,g,g2)
     page.evaluate('''() => { const g=document.querySelector('#grid'), el=g.children[2].cloneNode(true);el.dataset.card='8';g.append(el); }''');page.wait_for_timeout(90);check(geometry())
    page.evaluate('window.stopMasonry()')
    count+=1
 # Full-width editor, focus/DOM identity, and responsive resize with the same mounted nodes.
 page.set_viewport_size({'width':1920,'height':900})
 cards=''.join(item('admin-users plist',i,h) for i,h in enumerate((250,50,180,75,200,85,72)))
 page.set_content(f'<html data-theme="paper"><style>{css}</style><div class="admin-page"><header class="admin-top">Admin</header><div class="admin-body"><nav class="admin-nav">Menu</nav><main class="admin-content"><div class="asec"><div class="admin-users plist" id="grid">{cards}</div></div></main></div></div></html>')
 page.add_script_tag(content='(()=>{'+js+'})()');page.wait_for_timeout(100)
 page.evaluate('''() => { const x=document.querySelector('[data-card="2"]');x.classList.add('open'); const input=document.createElement('input');input.value='keep me';x.append(input);input.focus();window.testInput=input; }''');page.wait_for_timeout(100)
 assert page.evaluate('''() => {const g=document.querySelector('#grid');const x=g.children[2].getBoundingClientRect();return Math.abs(x.width-g.clientWidth)<2 && [...g.children].slice(0,2).every(el=>el.getBoundingClientRect().bottom<=x.top-15) && [...g.children].slice(3).every(el=>el.getBoundingClientRect().top>=x.bottom+15) && document.activeElement===window.testInput && window.testInput.value==='keep me';}''')
 page.set_viewport_size({'width':768,'height':900});page.wait_for_timeout(150)
 assert page.evaluate('''() => {const g=document.querySelector('#grid');return !g.classList.contains('admin-masonry-ready') && [...g.children].every(el=>Math.abs(el.getBoundingClientRect().width-g.clientWidth)<2) && document.activeElement===window.testInput;}''')
 page.set_viewport_size({'width':1920,'height':900});page.wait_for_timeout(150)
 assert page.evaluate("document.querySelector('#grid').classList.contains('admin-masonry-ready')")
 page.evaluate('window.stopMasonry()')
 assert page.evaluate("!document.querySelector('#grid').classList.contains('admin-masonry-ready') && !document.querySelector('#grid').style.getPropertyValue('--admin-masonry-tracks')")
 b.close()
print(f'{count} layout combinations passed (including collapse + append when two columns active)')

print("Full-width editor, focus identity, responsive resize and cleanup checks passed")
