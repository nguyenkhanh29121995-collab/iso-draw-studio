"""Chromium regression: production CSS with representative Admin markup (no backend)."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
header='<thead><tr><th class="chk"><input type="checkbox" class="pcheck"></th><th>Project</th><th>Access</th><th>Created by</th><th>Created</th><th>Expires</th><th></th></tr></thead>'
row='<tr><td class="chk"><input type="checkbox" class="pcheck"></td><td><b>Example project</b><div class="muted small">owner: Admin</div></td><td>view only</td><td>Admin</td><td>Today</td><td>never</td><td class="acts-cell"><button class="btn xs">Copy</button></td></tr>'
markup='''<div class="admin-layout-toolbar"><button class="btn sm admin-layout-reset" disabled>Reset layout</button><button class="btn sm admin-layout-toggle" aria-pressed="false">Customize layout<span class="admin-layout-toggle-mark"></span></button></div><div class="asec"><div class="acts admin-share-actions"><button class="btn sm danger">Revoke selected (0)</button><button class="btn sm">Clean up expired links</button><div class="admin-share-feedback" role="status"></div></div><div class="atable-wrap"><table class="atable admin-share-table">'''+header+'<tbody>'+row*4+'</tbody></table></div></div>'
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 page=b.new_page(); count=0
 for w in (360,768,1280,1920,2560):
  page.set_viewport_size({'width':w,'height':900})
  for theme in ('paper','dark'):
   page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="admin-page"><header class="admin-top">Admin</header><div class="admin-body"><nav class="admin-nav">Menu</nav><main class="admin-content admin-section-projects">{markup}</main></div></div></html>')
   table=page.locator('.atable'); first=page.locator('tbody td.chk').first
   assert first.evaluate('(e)=>getComputedStyle(e).display')=='table-cell'
   assert first.bounding_box()['width'] <= 45,(w,theme,first.bounding_box())
   r=page.locator('tbody tr').evaluate_all('(els)=>els.map(e=>{const r=e.getBoundingClientRect();return [r.y,r.bottom]})')
   assert all(abs(a[1]-b[0])<1 for a,b in zip(r,r[1:])),r
   before=table.bounding_box(); toggle=page.locator('.admin-layout-toggle'); toggle_before=toggle.bounding_box()
   for variant in ('success','error',''):
    page.locator('.admin-share-feedback').evaluate('(e,v)=>e.innerHTML=v?`<span class="admin-action-notice ${v}"><span>${v==="error"?"Could not copy link":"Link copied"}</span></span>`:""',variant)
    assert abs(table.bounding_box()['y']-before['y'])<.5,(w,theme,variant,before,table.bounding_box())
   toggle.evaluate('(e)=>{e.classList.add("primary"); e.setAttribute("aria-pressed","true"); e.lastElementChild.textContent="−"; e.previousElementSibling.disabled=false}')
   after=toggle.bounding_box(); assert all(abs(after[k]-toggle_before[k])<.5 for k in ('x','y','width','height')),(w,theme,toggle_before,after)
   count+=1
 b.close()
print(f'{count} Chromium layout combinations passed')
