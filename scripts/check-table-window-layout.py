"""Representative Chromium fixture using the production CSS and compiled row-window helpers.
Not a WebGL or full application integration test.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess, os
from playwright.sync_api import sync_playwright
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
with TemporaryDirectory() as tmp:
    subprocess.run(['tsc','--strict','--target','ES2022','--module','ES2022','--outDir',tmp,'src/core/tableLayout.ts'],check=True)
    js=(Path(tmp)/'tableLayout.js').read_text().replace('export ','')
    js+='\nwindow.windowTableNode=windowTableNode;window.visibleTableColumns=visibleTableColumns;window.tableRowsHeight=tableRowsHeight;'
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1000,'height':800}); count=0
    for theme in ['paper','dark']:
      for zoom in [.15,.5,1,2]:
        for total in [11,100,500]:
          page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="stage" style="width:1000px;height:800px"><div class="labels {"lod-tiny" if zoom<.22 else ""}" style="--z:{zoom}"><div id="wrap" style="position:absolute;left:130px;top:30px"><div class="lbl pos-table table table-windowed" id="table" style="--table-header:calc(var(--z)*30px);--table-row:calc(var(--z)*26px);width:calc(var(--z)*240px);height:calc(var(--z)*290px);transform:scale({zoom})"></div></div></div></div></html>')
          page.add_script_tag(content='(()=>{'+js+'})()')
          page.evaluate('''total=>{const node={columns:Array.from({length:total},(_,i)=>({name:`field_${i+1}`}))}; window.draw=offset=>{const table=document.querySelector('#table'), rows=visibleTableColumns(windowTableNode(node,offset)); table.innerHTML='<div class="table-heading"><div class="t">SAMPLE</div></div>'+rows.map(c=>`<div class="col" data-col="${c.name}"><span class="cn"><span class="nm">${c.name}</span></span><i class="ct">varchar</i></div>`).join('')+'<div class="table-scroll-track"><div class="table-scroll-thumb"></div></div>';const fraction=Math.max(.08,10/total);const thumb=table.querySelector('.table-scroll-thumb');thumb.style.height=(fraction*100)+'%';thumb.style.top=(offset/(total-10)*(1-fraction)*100)+'%';};draw(0);}''',total)
          before=page.locator('#table').bounding_box()
          assert page.locator('.col').count()==10
          assert page.locator('#table').evaluate('e=>getComputedStyle(e).visibility')=='visible'
          assert abs(before['height']-290*zoom)<1
          page.evaluate('total=>draw(total-10)',total)
          assert page.locator('.col').last.get_attribute('data-col')==f'field_{total}'
          assert page.locator('#table').bounding_box()==before
          assert page.locator('.table-scroll-track').evaluate('e=>getComputedStyle(e).pointerEvents')=='auto'
          # pan and copy equivalent DOM wrappers; labels must remain visible and independent
          page.evaluate('''()=>{const w=document.querySelector('#wrap');w.style.left='-300px';w.style.left='130px';const c=w.cloneNode(true);c.id='copy';c.firstElementChild.id='copy-table';c.style.left='500px';w.parentElement.appendChild(c);draw(0);}''')
          assert page.locator('#copy-table .col').last.get_attribute('data-col')==f'field_{total}'
          assert page.locator('#table .col').first.get_attribute('data-col')=='field_1'
          assert page.locator('#copy-table').evaluate('e=>getComputedStyle(e).visibility')=='visible'
          count+=1
    browser.close()
print(f'PASS {count} CSS/row-window fixtures (2 themes × 4 zooms × 3 table sizes)')
