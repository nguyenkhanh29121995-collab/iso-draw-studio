from playwright.sync_api import sync_playwright
from pathlib import Path
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
html='''<div class="admin-page"><header class="admin-top"><b>Admin panel</b></header><div class="admin-body"><nav class="admin-nav">System</nav><div class="admin-content admin-section-overview"><fieldset class="ro-fieldset"><div class="asec"><h3>Overview</h3><div class="admin-overview-grid"><section class="admin-dashboard-card"><h4>Features</h4><div class="ag"><div class="ag-head"><label class="pswitch"><input id="switch" type="checkbox"><span class="knob"></span></label><b>Switch</b></div><div class="ag-kids"><label class="ag-kid"><input id="a" class="pcheck" type="checkbox"><span class="ag-kid-main"><b>Feature</b><small>Details</small></span></label><label class="afield"><input id="b" class="pcheck" type="checkbox"><span>Form field</span></label><label class="au-feat"><input id="c" type="checkbox"><span>Feature permission</span></label></div></div><table class="atable"><tbody><tr><td class="chk"><input id="d" type="checkbox" class="pcheck"></td><td>Link</td></tr></tbody></table></section><section class="admin-dashboard-card"><div class="people-bar"><input id="e" class="pcheck" type="checkbox"><div class="bulk-bar"><b>0 selected</b><button class="btn xs" disabled>Lock</button><button class="btn xs" disabled>Enable</button><button class="btn xs" disabled>Sign out everywhere</button><button class="btn xs" disabled>Clear selection</button></div></div><div class="au-feat" id="row">Below toolbar</div></section><section class="admin-dashboard-card">Browser errors</section></div></div></fieldset></div></div></div>'''
checks=0
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),args=['--no-sandbox'])
 for width in [360,768,1280,1920,2560]:
  for theme in ['paper','dark']:
   page=b.new_page(viewport={'width':width,'height':900})
   page.set_content(f'<html data-theme="{theme}"><head><style>{css}</style></head><body>{html}</body></html>')
   loc=page.locator('.asec');content=page.locator('.admin-content'); box=loc.bounding_box(); cbox=content.bounding_box(); assert box['width']<=cbox['width']+1,(width,theme,box,cbox)
   if width>=1920: assert box['width']>1240,(width,box)
   for id in ['a','b','c','d','e','switch']:
    inp=page.locator('#'+id); before=inp.bounding_box(); row=page.locator('#row').bounding_box()
    for state in ['checked','indeterminate','unchecked']:
     inp.evaluate('(el,state)=>{el.checked=state==="checked";el.indeterminate=state==="indeterminate"}',state)
     after=inp.bounding_box(); assert before==after,(width,theme,id,state,before,after)
     assert row==page.locator('#row').bounding_box(),(width,theme,id,state)
     checks+=1
   page.locator('.bulk-bar b').evaluate('(el)=>el.textContent="999 selected"'); page.locator('.bulk-bar button').evaluate_all('(els)=>els.forEach(el=>el.disabled=false)'); assert row==page.locator('#row').bounding_box()
   page.close()
 b.close()
print(f'{checks} checkbox/switch state checks; 10 viewport/theme layouts passed')
