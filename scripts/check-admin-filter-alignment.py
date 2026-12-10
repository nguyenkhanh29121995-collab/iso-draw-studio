"""Browser geometry test for representative Audit/Projects/Share Links controls.
Uses actual app CSS, not the full React app or backend."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
select='<div class="paper-select"><button class="paper-select-trigger"><span class="paper-select-value">All actions</span><span class="paper-select-chevron">⌄</span></button></div>'
search='<input class="admin-search inline" placeholder="Search by person or target…">'
date='<span class="datef"><button class="datef-btn"><span>05/12/2026 23:59:59</span></button></span>'
def field(cls,label,control): return f'<div class="audit-filter-field audit-filter-{cls}"><span class="muted small">{label}</span>{control}</div>'
fixtures={'audit': '<div class="acts audit-filters audit-log-filters">'+field('action','Action',select)+field('search','Search',search)+field('date','From',date)+field('date','To',date)+'<button class="btn sm audit-filter-export">Download CSV</button></div>', 'projects':'<div class="acts audit-filters">'+search+select*3+'</div>', 'shares':'<div class="acts audit-filters">'+search+select*2+'</div>'}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 page=b.new_page(); count=0
 for w in (360,768,1024,1280,1440,1920,2560):
  page.set_viewport_size({'width':w,'height':900})
  for theme in ('paper','dark'):
   for name,markup in fixtures.items():
    page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="admin-page"><header class="admin-top">Admin</header><div class="admin-body"><nav class="admin-nav">Menu</nav><main class="admin-content admin-section-{name}"><fieldset class="ro-fieldset"><div class="asec">{markup}</div></fieldset></main></div></div></html>')
    locator=page.locator('.audit-filters :is(.paper-select-trigger,.admin-search.inline,.datef-btn,.audit-filter-export)')
    rects=locator.evaluate_all('(els)=>els.map(el=>{const r=el.getBoundingClientRect(); return {x:r.x,y:r.y,b:r.bottom,h:r.height,right:r.right}})')
    bounds=page.locator('.audit-filters').bounding_box()
    assert all(abs(r['h']-40)<.1 and r['x']>=bounds['x']-1 and r['right']<=bounds['x']+bounds['width']+1 for r in rects),(w,theme,name,rects,bounds)
    for i,r in enumerate(rects):
     for s in rects[i+1:]:
      if min(r['b'],s['b'])>max(r['y'],s['y'])+1: assert abs(r['b']-s['b'])<.5,(w,theme,name,rects)
    for i,r in enumerate(rects):
     page.mouse.move(r['x']+5,r['y']+5); page.wait_for_timeout(30)
     now=locator.nth(i).bounding_box(); assert abs(now['y']-r['y'])<.5 and abs(now['height']-r['h'])<.5,(w,theme,name,i,now,r)
    count+=1
    print(w,theme,name,'OK',flush=True)
 b.close()
print(f'{count} filter toolbar / viewport / theme checks passed (including hover).')
