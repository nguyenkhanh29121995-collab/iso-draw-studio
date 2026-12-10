from pathlib import Path
from playwright.sync_api import sync_playwright
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
health=''.join('<div class="hcard"><span>Database health</span><b>103.6 MB</b><small>PostgreSQL</small></div>' for _ in range(8))
bars=''.join('<div class="hbars"><div class="hbars-head"><b>New accounts</b><span>1 in 30 days</span></div><div class="hbars-cols">'+'<span style="height:60%"></span>'*30+'</div></div>' for _ in range(3))
metrics=''.join('<div class="admin-stat"><span>Presence connections</span><b>123</b></div>' for _ in range(11))
rows=''.join('<tr><td class="mono">project_versions_with_a_long_name</td><td class="rt">123456</td><td class="rt">123.5 MB</td></tr>' for _ in range(10))
html=f'''<div class="admin-page"><div class="admin-top">Admin</div><div class="admin-body"><nav class="admin-nav">System status</nav><main class="admin-content admin-section-system"><fieldset class="ro-fieldset"><div class="asec"><h3>System status</h3><div class="system-health-grid"><section class="system-health-column"><div class="hgrid">{health}</div><div class="hgrid three">{health[:0]}<div class="hcard">Active 24h</div><div class="hcard">Active 7 days</div><div class="hcard">Active 30 days</div></div></section><section class="system-health-column"><div class="hbars-grid">{bars}</div><div class="atable-wrap system-top-storage"><table class="atable"><tr><th>Person</th><th>Projects</th><th>Storage</th></tr><tr><td>verylongemailaddresswithoutbreaks@example.test</td><td>3</td><td>30 KB</td></tr></table></div></section></div></div><div class="admin-system-grid"><div class="asec"><h4>Servers</h4><div class="admin-stats live-metrics">{metrics}</div><div class="atable-wrap"><table class="atable system-server-table"><tr><th>Server / Version</th><th>Up for / Seen</th><th>Memory / CPU</th><th>Requests</th><th>Live rooms</th></tr><tr><td>abc234abcd</td><td>1h 20m</td><td>Heap 32 MB / 45 MB</td><td>12345</td><td>2</td></tr></table></div></div><div class="asec"><h4>Storage</h4><div class="admin-stats live-metrics">{metrics[:0]}<div class="admin-stat">Projects</div><div class="admin-stat">Users</div><div class="admin-stat">Sessions</div><div class="admin-stat">Table storage</div></div><section class="storage-table-list"><div class="storage-table-heading"><h4 class="sub-h">Database tables · 27</h4><button class="btn sm">Hide tables</button></div><div class="atable-wrap storage-table-wrap"><table class="atable compact"><thead><tr><th>Table</th><th class="rt">Rows (est.)</th><th class="rt">Size on disk</th></tr></thead><tbody>{rows}</tbody></table></div><div class="storage-page-actions"><span>1–10 / 27</span><button>Previous</button><button>Next</button><button>Refresh</button></div></section></div></div></fieldset></main></div></div>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
 for w in (360,768,1280,1920,2560):
  for theme in ('paper','dark'):
   page=b.new_page(viewport={'width':w,'height':900});page.set_content(f'<html data-theme="{theme}"><style>{css}</style>{html}</html>')
   for selector in ('.system-health-grid','.admin-system-grid'):
    box=page.locator(selector); children=box.locator(':scope > *'); a,c=children.nth(0).bounding_box(),children.nth(1).bounding_box(); parent=box.bounding_box()
    if parent['width']>=976: assert abs(a['width']-c['width'])<2 and abs(a['y']-c['y'])<2,(w,theme,selector,a,c,parent)
    else: assert c['y']>a['y'],(w,theme,selector,a,c,parent)
   for selector in ('.admin-content','.storage-table-wrap','.system-server-table'):
    delta=page.locator(selector).evaluate('(x)=>x.scrollWidth-x.clientWidth'); assert delta<=2,(w,theme,selector,delta)
   page.close()
 b.close()
print('10 viewport/theme combinations: two-column/one-column layout and table overflow checks passed')
