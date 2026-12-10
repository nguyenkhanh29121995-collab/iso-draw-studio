"""Chromium geometry regression: real CSS + Masonry, representative search result markup.
Run from the repository root with tsc, Chromium and Python Playwright installed.
"""
from pathlib import Path
from tempfile import TemporaryDirectory
import os, subprocess
from playwright.sync_api import sync_playwright

css = '\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
with TemporaryDirectory() as tmp:
    subprocess.run(['tsc','--strict','--target','ES2022','--module','ES2022','--lib','ES2022,DOM','--outDir',tmp,'src/ui/admin/masonry.ts'],check=True)
    js = (Path(tmp)/'masonry.js').read_text().replace('export function startAdminMasonry','function startAdminMasonry')
    js += '\nwindow.stopMasonry=startAdminMasonry(document.querySelector(".admin-content"));'

# Match the production wrappers and table headings, including a sticky master switch.
def result(kind):
    if kind=='members': return '<div id="results" class="gm-list admin-search-results"><div id="rows"></div></div>'
    if kind=='permissions': return '<div id="results" class="shp-ov-list admin-search-results"><div class="shp-ov-row all"><b>All shapes</b><span class="tri">Inherit On Off</span></div><div id="rows"></div></div>'
    if kind in ['shapes','templates']: return f'<div id="results" class="admin-catalog-results admin-search-results"><div id="rows" class="ag-grid {"shp" if kind=="shapes" else "tsw"}-grid"></div></div>'
    if kind=='audit': return '<div class="audit-table"><div class="audit-row head"><span>When</span><span>Who</span><span>Action</span><span>Target</span><span></span></div><div id="results" class="audit-scroll admin-search-results"><div id="rows"></div></div></div>'
    heads={'users':['✓','Account','Role & security','Status','Projects','Storage','Last active','Actions'],'projects':['Project','Owner','Pages','Size','Last edited','People · links','Actions'],'shares':['✓','Project','Access','Created by','Created','Expires','Actions']}[kind]
    cls={'users':'user','projects':'project','shares':'share'}[kind]
    return f'<div id="results" class="atable-wrap admin-search-results {"admin-user-table-wrap" if kind=="users" else ""}"><table class="atable admin-{cls}-table"><thead><tr>'+''.join(f'<th {"class=chk" if h=="✓" else ""}>{h}</th>' for h in heads)+'</tr></thead><tbody id="rows"></tbody></table></div>'

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    page=browser.new_page(); count=0
    for width in [360,1920]:
      for theme in ['paper','dark']:
       for kind in ['members','permissions','shapes','templates','audit','users','projects','shares']:
        page.set_viewport_size({'width':width,'height':900})
        block=f'<section class="au-sec" data-card="search"><h5>Search</h5><input id="query" class="admin-search" aria-label="Search">{result(kind)}<div id="after" class="acts admin-search-pager"><button class="btn sm">Save / Next</button></div></section>'
        other='<section class="au-sec" data-card="other"><h5>Other configuration</h5><div style="height:150px"></div><input id="draft" value="unsaved"></section>'
        page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="admin-page"><header class="admin-top">Admin</header><div class="admin-body"><main class="admin-content"><div class="asec"><div class="au-cols">{block}{other}</div></div></main></div></div></html>')
        page.add_script_tag(content='(()=>{'+js+'})()')
        page.evaluate('''kind=>{
          const q=document.querySelector('#query'), rows=document.querySelector('#rows');
          const render=()=>{const n=q.value==='none'?0:q.value==='one'?1:36;
            const txt=q.value==='one'?'A':'Very long example name and email address for testing';
            const parts=[]; for(let i=0;i<n;i++){
              if(kind==='members')parts.push(`<div class="gm-row"><label class="au-feat"><input type="checkbox" class="pcheck"><span>${txt} ${i}</span></label></div>`);
              else if(kind==='permissions')parts.push(`<div class="shp-ov-row"><span class="shp-ov-name">${txt}</span><span class="tri">Inherit On Off</span></div>`);
              else if(kind==='shapes'||kind==='templates')parts.push(`<section class="ag" data-card="${i}"><header class="ag-head"><b>${txt} ${i}</b></header><div style="height:${i%4*15+25}px"></div></section>`);
              else if(kind==='audit')parts.push(`<div class="audit-row"><span>10:00</span><span>${txt}</span><span>Created</span><span>Project</span><span></span></div>`);
              else {const cells=[...rows.parentElement.querySelectorAll('th')];parts.push('<tr>'+cells.map((th,j)=>`<td ${th.className==='chk'?'class="chk"':''}>${th.className==='chk'?'<input type="checkbox">':j===cells.length-1?'<button class="btn xs">Manage</button>':txt}</td>`).join('')+'</tr>');}
            }
            if(!n)parts.push(rows.tagName==='TBODY'?`<tr><td colspan="${rows.parentElement.querySelectorAll('th').length}">No matches.</td></tr>`:'<p class="admin-search-empty">No matches.</p>');
            rows.innerHTML=parts.join('');document.querySelector('#results').scrollTop=0;
          };q.addEventListener('input',render);render();
        }''',kind)
        page.wait_for_timeout(45)
        page.locator('#query').focus()
        def geom():
            return page.evaluate('''()=>{const box=e=>{let r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]};return {boxes:['#query','#results','#after','[data-card=other]'].map(x=>box(document.querySelector(x))), columns:[...document.querySelectorAll('#results th')].map(box),contentOverflow:document.querySelector('.admin-content').scrollWidth-document.querySelector('.admin-content').clientWidth,focus:document.activeElement.id,draft:document.querySelector('#draft').value,scroll:document.querySelector('#results').scrollTop}}''')
        before=geom()
        assert before['contentOverflow']<=2,(width,theme,kind,before)
        for term in ['one','none','']:
            page.locator('#query').fill(term);page.wait_for_timeout(45);after=geom()
            for a,b in zip(before['boxes']+before['columns'],after['boxes']+after['columns']):
                assert max(abs(x-y) for x,y in zip(a,b))<=1,(width,theme,kind,term,a,b)
            assert after['focus']=='query' and after['draft']=='unsaved' and after['scroll']==0 and after['contentOverflow']<=2,(kind,after)
        page.evaluate('window.stopMasonry()');count+=1; print(width,theme,kind, 'PASS',flush=True)
    browser.close()
    print(f'{count}/{count} search layout cases passed (8 result types, 2 widths, 2 themes; one, zero, restored results)')
