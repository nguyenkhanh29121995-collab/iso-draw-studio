"""Check rendered production TSX and CSS; hooks, translations, and API data are mocked."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, subprocess, os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
fixtures=json.loads(subprocess.check_output(['node','scripts/render-room-actions.cjs'],text=True))
count=0
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 page=b.new_page()
 for width in (280,360,460,580,720,1050):
  for theme in ('paper','dark'):
   page.set_viewport_size({'width':width+40,'height':700})
   for name,markup in fixtures.items():
    page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="admin-page"><div class="admin-section-system" style="width:{width}px;max-width:100%">{markup}</div></div></html>')
    for row in page.locator('.system-room-table tbody tr').all():
     buttons=row.locator('.room-action-set button'); n=buttons.count()
     assert n==({'admin':3,'support':1,'auditor':0}[name.split('-')[0]])
     if not n: continue
     rects=buttons.evaluate_all('(els)=>els.map(e=>{const r=e.getBoundingClientRect();return {top:r.top,left:r.left,right:r.right,width:r.width,height:r.height,label:e.getAttribute("aria-label"),title:e.title,disabled:e.disabled}})')
     cell=row.locator('.room-actions').bounding_box()
     assert max(r['top'] for r in rects)-min(r['top'] for r in rects)<.5,(name,width,rects)
     assert rects[0]['left']>=cell['x'] and rects[-1]['right']<=cell['x']+cell['width']+.5,(name,width,rects,cell)
     assert all(r['width']==30 and r['height']==30 and r['label'] and r['title']==r['label'] and r['disabled']==name.endswith('true') for r in rects),(name,width,rects)
    wrap=page.locator('.room-table-wrap')
    assert wrap.bounding_box()['width']<=width+.5
    if width<460: assert wrap.evaluate('(e)=>e.scrollWidth>e.clientWidth')
    count+=1
 b.close()
print(f'{count} production-TSX layout fixtures passed (role, language, busy, lock state, width, theme)')
