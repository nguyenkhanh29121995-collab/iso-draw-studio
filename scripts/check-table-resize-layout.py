"""Production CSS and compiled table helpers, not a full WebGL integration test."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess, os
from playwright.sync_api import sync_playwright
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
with TemporaryDirectory() as tmp:
    subprocess.run(['tsc','--strict','--target','ES2022','--module','ES2022','--outDir',tmp,'src/core/tableLayout.ts'],check=True)
    js=(Path(tmp)/'tableLayout.js').read_text().replace('export ','')
    js+='\nwindow.draw=(capacity,offset=0)=>{const node={columns:Array.from({length:100},(_,i)=>({name:`field_${i+1}`})),tableViewportRows:capacity};const h=tableRowsHeight(100,capacity),el=document.querySelector("#table");el.style.height=`calc(var(--z)*${h}px)`;const rows=visibleTableColumns(windowTableNode(node,offset));el.innerHTML=`<div class="table-heading"><div class="t">SAMPLE</div></div>`+rows.map(c=>`<div class="col" data-col="${c.name}"><span class="cn">${c.name}</span><i class="ct">varchar</i></div>`).join("")+(capacity<100?`<div class="table-scroll-track"><div class="table-scroll-thumb"></div></div>`:"");};'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1000,'height':800}); count=0
    for theme in ['paper','dark']:
      for zoom in [.08,.15,.25,.4,.49,.5,1,2]:
        for capacity in [5,10,20,100]:
          page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="stage"><div class="labels" style="--z:{zoom}"><div class="lbl pos-table table table-windowed" id="table" style="--table-header:calc(var(--z)*30px);--table-row:calc(var(--z)*26px);width:calc(var(--z)*240px);transform:scale({zoom})"></div></div></div></html>')
          page.add_script_tag(content='(()=>{'+js+'})()')
          page.evaluate('c=>draw(c,100-c)',capacity)
          assert page.locator('.col').count()==capacity
          assert page.locator('.col').last.get_attribute('data-col')=='field_100'
          before=page.locator('#table').bounding_box();assert abs(before['height']-(30+26*capacity)*zoom)<1
          assert page.locator('.col:visible').count()==capacity
          assert page.locator('.table-heading').is_visible()
          assert page.locator('#table').evaluate('e=>e.offsetHeight')==30+26*capacity
          page.evaluate('''()=>{const layer=document.querySelector('.labels');layer.style.setProperty('--z','0.08');layer.classList.add('lod-tiny');}''')
          assert page.locator('.col:visible').count()==capacity
          assert page.locator('#table').bounding_box()==before
          assert page.locator('.table-scroll-track').count()==int(capacity<100)
          count+=1
    browser.close()
print(f'PASS {count} responsive continuous table zoom fixtures')
