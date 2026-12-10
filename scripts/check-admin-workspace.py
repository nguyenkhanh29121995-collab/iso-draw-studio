"""Chromium geometry check of representative markup from all 19 Admin sections.
This is a CSS fixture test, not an end-to-end test of the React app."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
card='<section class="ag asub"><header class="ag-head"><div class="ag-title"><b>Configuration</b><span class="muted small">Configure this setting</span></div></header><div class="asub-body"><label class="afield"><span>Option</span><input value="Some settings" /></label><label class="afield span2"><span>Long description</span><textarea>Configuration value</textarea></label><label class="ag-kid solo-flat span2"><input type="checkbox" class="pcheck"/><span class="ag-kid-main"><b>Enable setting</b><small>Keep configuration aligned with the form</small></span></label></div></section>'
row='<div class="au"><div class="prow"><input type="checkbox" class="pcheck"/><div class="pmain static"><b>Some user / group</b><span>longemailaddress@example.test · 10 projects</span></div><button class="btn sm">Manage</button></div></div>'
table='<div class="atable-wrap"><table class="atable"><thead><tr>'+''.join(f'<th>Column {i}</th>' for i in range(7))+'</tr></thead><tbody>'+('<tr>'+''.join('<td>Long table data</td>' for _ in range(7))+'</tr>')*30+'</tbody></table></div>'
base=lambda cls,inner: f'<div class="asec {cls}"><h3>Admin section</h3>{inner}</div>'
paired=lambda content: '<div class="admin-pair test-grid">'+content+'</div>'
fixtures={
 'overview':base('', '<div class="admin-overview-grid test-grid"><div class="admin-overview-column">'+card+card+'</div><section class="admin-dashboard-card">'+card+'</section></div>'),
 'system':base('', '<div class="system-health-grid test-grid">'+card*2+'</div>'),
 'users':base('', '<div class="plist admin-users test-grid">'+row*2+row.replace('class="au"','class="au open"')+'</div>'),
 'groups':base('', '<div class="plist admin-users test-grid">'+row*3+'</div>'),
 'broadcast':base('', paired('<section class="admin-dashboard-card">'+card+'</section>'+'<section class="admin-dashboard-card">'+card+'</section>')),
 'projects':base('', '<div class="acts audit-filters"><input class="admin-search inline"/><button class="btn">Filter</button></div>'+table),
 'features':base('', '<div class="ag-grid test-grid">'+card*4+'</div>'),
 'shapes':base('', '<div class="ag-grid shp-grid test-grid">'+card*4+'</div>'),
 'templates':base('', '<div class="ag-grid tsw-grid test-grid">'+card*4+'</div>'),
 'org':base('admin-org-grid test-grid',card.replace('ag asub','ag asub org-pub')+'<div class="plist admin-users">'+row*2+'</div>'),
 'limits':base('admin-settings-grid test-grid',card*4),
 'ai':base('admin-ai-grid test-grid',card+'<section class="admin-dashboard-card admin-ai-report">'+table+'</section>'),
 'appearance':base('admin-settings-grid test-grid',card*4),
 'security':base('admin-settings-grid test-grid',card*4),
 'connectors':base('admin-connectors-grid test-grid','<div class="admin-connector-card">'+card+'</div><div class="admin-connector-card">'+card+'</div>'),
 'maintenance':paired(base('',card)+base('',card)),
 'audit':base('', '<div class="acts audit-filters"><input class="admin-search inline"/><div class="datef-range"><div class="date-f"><input/></div><div class="date-f"><input/></div></div></div>'+table),
 'integrations':base('admin-integrations-grid test-grid','<div class="admin-deferred">'+card+'</div><div class="admin-deferred">'+card+'</div>'),
 'backup':paired(base('',card)+base('',card)),
}
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 page=b.new_page(); count=0
 for w in (360,768,1280,1920,2560):
  page.set_viewport_size({'width':w,'height':900})
  for theme in ('paper','dark'):
   for name,body in fixtures.items():
    page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="admin-page"><header class="admin-top">Admin</header><div class="admin-body"><nav class="admin-nav">Menu</nav><main class="admin-content admin-section-{name}"><fieldset class="ro-fieldset">{body}</fieldset></main></div></div></html>')
    result=page.evaluate('''() => { const content=document.querySelector('.admin-content'), grid=document.querySelector('.test-grid'), row=grid&&[...grid.children].filter(x=>!x.matches('h3,p')); const box=grid?.getBoundingClientRect(); const a=row?.[0]?.getBoundingClientRect(), b=row?.[1]?.getBoundingClientRect(); return {overflow:content.scrollWidth-content.clientWidth, grid:box?.width, a:a?.width,b:b?.width,sameRow:a&&b?Math.abs(a.y-b.y)<2:null}; }''')
    assert result['overflow']<=3,(w,theme,name,result)
    if result['grid'] is not None and result['a'] is not None and result['b'] is not None:
     threshold=976 if name=='system' else 896
     if result['grid']>=threshold+50: assert result['sameRow'] and abs(result['a']-result['b'])<3,(w,theme,name,result)
     if result['grid']<threshold-30: assert not result['sameRow'],(w,theme,name,result)
    count+=1
 b.close()
print(f'{count} section / viewport / theme CSS fixture checks passed')
