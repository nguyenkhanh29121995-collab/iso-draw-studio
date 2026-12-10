"""Browser checks for the native disabled fieldset, using production CSS and representative markup."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
rows=''.join(f'<div class="gm-row"><label class="au-feat"><input type="checkbox" class="pcheck" {"checked" if i==0 else ""}><span>Guest {i} <small>guest{i}@example.test</small></span></label><button class="btn xs">Make manager</button></div>' for i in range(30))
html=f'''<div class="admin-page"><div class="au open"><div class="prow"><div class="pmain static"><b>Team</b></div><button id="toggle" class="btn sm">Lock group</button><button id="close" class="btn sm primary">Close</button></div><div class="au-body"><div class="group-edit-status" role="status">Group settings</div><fieldset class="group-edit-fields"><div class="au-cols"><section class="au-sec"><h5>Group</h5><label class="afield">Name<input id="draft" value="Unsaved name"></label><label class="afield">Max projects<input type="number" value="12"></label><h5>Members</h5><input class="admin-search" value="Guest"/><div class="gm-list admin-search-results">{rows}</div><h5>Danger zone</h5><button class="btn sm danger">Delete group…</button></section><section class="au-sec"><h5>Features for this group</h5><div class="au-feats"><div class="au-fgroup"><label class="au-feat"><input type="checkbox" checked>Share with people</label></div></div><h5>Shapes for this group</h5><div class="tri"><button type="button" role="radio">Inherit</button><button type="button" role="radio">On</button><button type="button" role="radio">Off</button></div><h5>Templates for this group</h5><div class="tri"><button type="button" role="radio">Inherit</button><button type="button" role="radio">On</button><button type="button" role="radio">Off</button></div><div class="acts"><button id="save" class="btn sm primary">Save group</button></div></section></div></fieldset></div></div></div>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']); page=b.new_page(); count=0
 for width in [360,768,1200,1920]:
  for theme in ['light','dark']:
   page.set_viewport_size({'width':width,'height':900})
   page.set_content(f'<html data-theme="{theme}"><style>{css}</style><style>.admin-page{{position:static;display:block;width:100%;height:auto;overflow:visible}}body{{overflow:auto}}</style>{html}</html>')
   page.evaluate('''()=>{const f=document.querySelector('fieldset'), status=document.querySelector('.group-edit-status'), list=document.querySelector('.gm-list');list.scrollTop=150;window.row=list.firstElementChild;window.clicks=0;f.addEventListener('click',()=>window.clicks++);document.querySelector('#toggle').onclick=()=>{f.disabled=!f.disabled;status.classList.toggle('locked',f.disabled);status.textContent=f.disabled?'Group is locked. Enable it to edit settings.':'Group settings';document.querySelector('#toggle').textContent=f.disabled?'Enable':'Lock group';}}''')
   def snapshot(): return page.evaluate('''()=>{const l=document.querySelector('.gm-list');return {scroll:l.scrollTop,rect:[l.offsetWidth,l.offsetHeight,l.getBoundingClientRect().left,l.getBoundingClientRect().top+window.scrollY],draft:document.querySelector('#draft').value,rows:l.children.length,same:l.firstElementChild===window.row,checked:l.querySelector('input').checked}}''')
   old=snapshot(); assert old['scroll']>0
   page.locator('#toggle').click(); assert page.locator('fieldset').evaluate('(f)=>f.disabled'); assert page.locator('fieldset input:enabled,fieldset button:enabled').count()==0
   assert page.locator('#toggle').is_enabled() and page.locator('#close').is_enabled()
   page.evaluate("document.querySelector('#save').click();document.querySelector('.gm-row input').click();document.querySelector('#draft').focus()")
   assert page.evaluate('window.clicks')==0
   assert page.evaluate("document.activeElement.id!=='draft'")
   assert snapshot()==old,(width,theme,old,snapshot())
   page.locator('#toggle').click(); assert page.locator('#save').is_enabled() and page.locator('#draft').is_enabled()
   assert snapshot()==old,(width,theme,old,snapshot())
   page.locator('#draft').fill('Edited again'); assert page.locator('#draft').input_value()=='Edited again'
   count+=1
 b.close();print(f'{count}/{count} group editor lock/unlock layout cases passed (4 widths, 2 themes; representative markup)')
