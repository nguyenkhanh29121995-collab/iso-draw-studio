"""Check page overflow states in Chromium with production CSS and representative markup."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
src=Path('src/ui/CanvasView.tsx').read_text()
assert 'className="ib pg-more"' in src and 'aria-expanded={listOpen}' in src
assert '<span className="lb">{p.name}</span><span className="pg-check"' in src
rows=''.join(f'<button class="mi{" cur" if i==6 else ""}" role="menuitemradio" aria-checked="{str(i==6).lower()}"><span class="pg-no">{i}</span><span class="lb">{"A very long page name that must truncate when the menu becomes narrow" if i==8 else "Database"}</span><span class="pg-check" aria-hidden="true">{"✓" if i==6 else ""}</span></button>' for i in range(1,9))
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']); page=b.new_page(); n=0
 for w in (320,480,1024,1920):
  for theme in ('paper','dark','contrast'):
   page.set_viewport_size({'width':w,'height':700})
   page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="pages" style="position:fixed;bottom:0;left:10px;width:280px"><div class="pg-tail"><button class="ib pg-more" aria-expanded="false"><svg class="ic" width="16" height="16" viewBox="0 0 16 16"><circle cx="3" cy="8" r="1" fill="currentColor"/><circle cx="8" cy="8" r="1" fill="currentColor"/><circle cx="13" cy="8" r="1" fill="currentColor"/></svg><span class="pg-count">+7</span></button></div></div><div class="ctx menu pg-list" style="left:8px;top:auto;bottom:44px;max-height:460px"><div class="mh">All pages · 8</div><div class="pg-rows">{rows}</div></div></html>')
   button=page.locator('.pg-more'); before=button.bounding_box();button.hover();page.wait_for_timeout(150)
   hover=button.evaluate('(e)=>getComputedStyle(e).backgroundColor')
   button.evaluate('(e)=>e.setAttribute("aria-expanded","true")'); page.mouse.move(w-2,2);page.wait_for_timeout(150)
   assert button.bounding_box()==before,(theme,w,before,button.bounding_box())
   colors=button.evaluate('''e=>{const s=getComputedStyle(e),probe=document.createElement('span');probe.style.color='var(--accent-soft)';e.append(probe);const expected=getComputedStyle(probe).color;probe.remove();return [s.backgroundColor,s.color,getComputedStyle(e.querySelector('.pg-count')).color,expected]}''')
   assert colors[0]==colors[3]==hover and colors[0]!=colors[1] and colors[1]==colors[2],(theme,w,colors,hover)
   for row in page.locator('.pg-rows .mi').all():
    a,bx,c=[row.locator('.'+cl).bounding_box() for cl in ('pg-no','lb','pg-check')];r=row.bounding_box()
    assert a['x']-r['x']<=9 and a['x']+a['width']<=bx['x'] and bx['x']+bx['width']<=c['x'] and r['x']+r['width']-(c['x']+c['width'])<=9,(theme,w,a,bx,c,r)
   assert page.locator('.pg-check').all_text_contents().count('✓')==1
   button.evaluate('(e)=>e.setAttribute("aria-expanded","false")'); page.wait_for_timeout(150)
   assert button.evaluate('(e)=>getComputedStyle(e).backgroundColor')!=hover
   n+=1
 b.close()
print(f'{n} page overflow layout / hover / open-state combinations passed')
