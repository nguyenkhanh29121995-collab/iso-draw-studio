"""Production CSS regression: diagnostics and canvas never share a bounding box."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
app=Path('src/ui/App.tsx').read_text(); canvas=Path('src/ui/CanvasView.tsx').read_text()
assert app.count('<FpsMeter />') == 2 and '<FpsMeter' not in canvas
assert 'return enabled ? <FpsReadout /> : null' in Path('src/ui/FpsMeter.tsx').read_text()
count=0
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 page=browser.new_page()
 for w,h in ((320,640),(480,800),(768,1024),(1024,500),(1440,900),(1920,1080)):
  for theme in ('paper','dark','contrast'):
   for mode in ('normal','presenting','embed'):
    page.set_viewport_size({'width':w,'height':h})
    page.set_content(f'''<html data-theme="{theme}"><style>{css}</style><div id="root"><div class="app {mode}"><header class="topbar">Editor</header><div class="fps-meter"><div><b class="good">129</b> FPS <span class="muted">· slowest 14 ms</span></div><div class="muted">render 1.2 ms · redraws 129/s</div><div class="muted">10000 shapes · 10000 links</div></div><main class="work"><section class="stage"><div class="handles"><button id="fold" style="position:absolute;pointer-events:auto;top:2px;right:2px;width:22px;height:22px;background:white;color:black">−</button></div><div class="sbar"></div></section></main></div></div></html>''')
    meter=page.locator('.fps-meter'); stage=page.locator('.stage'); btn=page.locator('#fold')
    a,b=meter.bounding_box(),stage.bounding_box()
    assert a['y']+a['height'] <= b['y']+.5 and a['x']+a['width']<=w+.5 and b['height']>0,(w,theme,mode,a,b)
    assert meter.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    if mode != 'embed':
     assert btn.evaluate('e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e}'),(w,h,theme,mode)
     btn.evaluate('e=>e.onclick=()=>e.dataset.clicked="yes"'); btn.click();assert btn.get_attribute('data-clicked')=='yes'
    else:
     assert not btn.is_visible()  # embedded viewer hides editing handles
    # Disabling the meter restores its entire occupied height; no invisible overlay.
    meter.evaluate('e=>e.remove()'); b2=stage.bounding_box();assert abs(b2['height']-b['height']-a['height'])<=1
    count+=1
 browser.close()
print(f'{count} Chromium FPS/canvas non-overlap + clickable collapse control + toggle combinations passed')
