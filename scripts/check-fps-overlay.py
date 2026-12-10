"""Production CSS regression: fixed FPS HUD, repeated toggles, overlap and click-through.
Uses representative markup rather than a running React/WebGL application.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
css = '\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
source = Path('src/ui/FpsMeter.tsx').read_text()
assert '{ready && <FpsMeter />}' in Path('src/ui/CanvasView.tsx').read_text()
assert 'return enabled ? <FpsReadout /> : null' in source
assert 'placeFpsOverlay' not in source and 'visibility: hidden' not in '\n'.join(l for l in css.splitlines() if '.fps-meter' in l)
count = 0
with sync_playwright() as p:
 browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 page = browser.new_page()
 for w,h in ((320,640),(480,800),(768,1024),(1024,500),(1440,900),(1920,1080)):
  for theme in ('paper','dark','contrast'):
   for mode in ('normal','presenting','embed'):
    page.set_viewport_size({'width':w,'height':h})
    page.set_content(f'''<html data-theme="{theme}"><style>{css}</style><div id="root"><div class="app {mode}"><header class="topbar">Editor</header><main class="work"><section class="stage"><div class="handles"></div><div class="sbar"></div></section></main></div></div></html>''')
    stage = page.locator('.stage'); before = stage.bounding_box()
    # Simulate mount/unmount exactly as FpsMeter's settings conditional does.
    page.evaluate('''()=>{window.mountFps=()=>{document.querySelector('.stage').insertAdjacentHTML('beforeend','<div class="fps-meter"><div><b class="good">129</b> FPS <span class="muted">· slowest 14 ms</span></div><div class="muted">render 1.2 ms · redraws 129/s</div><div class="muted">10000 shapes · 10000 links</div></div>')}}''')
    page.evaluate('mountFps()'); meter=page.locator('.fps-meter'); orig=meter.bounding_box()
    assert meter.is_visible() and stage.bounding_box()==before
    assert abs(orig['x']+orig['width']-(before['x']+before['width']-12))<1
    assert meter.evaluate('e=>getComputedStyle(e).pointerEvents')=='none'
    if mode != 'embed':
     page.evaluate('''()=>{const m=document.querySelector('.fps-meter').getBoundingClientRect(),s=document.querySelector('.stage').getBoundingClientRect();for(const [id,x] of [['fold',m.right-s.left-30],['fold2',34]]){const h=document.createElement('div');h.className='h h-fold';h.dataset.act='fold';h.id=id;h.style.transform=`translate(${x}px,${m.top-s.top+8}px)`;document.querySelector('.handles').append(h);h.onclick=()=>h.classList.toggle('closed')}}''')
     btn=page.locator('#fold'); btn.hover(); btn.click(); assert 'closed' in btn.get_attribute('class')
     assert meter.is_visible() and meter.bounding_box()==orig
    for _ in range(3):
     meter.evaluate('e=>e.remove()'); assert meter.count()==0 and stage.bounding_box()==before
     page.evaluate('mountFps()'); assert meter.is_visible() and meter.bounding_box()==orig
    assert stage.bounding_box()==before
    count+=1
 browser.close()
print(f'{count} Chromium fixed overlay cases passed (hover, overlap, click-through, repeated remount, unchanged canvas)')
