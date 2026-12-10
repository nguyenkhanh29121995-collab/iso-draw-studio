"""Representative Chromium tests: real CSS, DOM pan (not end-to-end WebGL)."""
from pathlib import Path
from statistics import median
from playwright.sync_api import sync_playwright
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1440,'height':900})
    page.set_content('<style>'+css+'</style><div class="stage" style="width:800px;height:600px"><div class="labels" id="layer"></div></div>')
    page.evaluate('''()=>{const l=document.querySelector('#layer'); for(let i=0;i<211;i++){const w=document.createElement('div');w.style.position='absolute';w.style.transform=`translate(${(i%16)*60}px,${Math.floor(i/16)*42}px)`;w.innerHTML=`<div class="lbl table table-windowed" style="--z:1;--fs:13;--table-header:30px;--table-row:26px;width:240px;height:290px;transform:matrix(.25,0,0,.25,0,0);transform-origin:0 0"><div class="table-heading"><div class="t">TABLE_${i}</div></div>${Array.from({length:10},(_,j)=>`<div class="col"><span class="cn"><span class="nm">FIELD_${j}</span></span><i class="ct">varchar(255)</i></div>`).join('')}</div>`;l.append(w);}}''')
    result=page.evaluate('''()=>{const l=document.querySelector('#layer'), all=[...l.children], a=all[0].firstElementChild;const rect=()=>{const r=a.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}}; const base=rect();l.classList.add('pan-layer');l.style.transform='translate3d(-100px, 70px, 0)';const after=rect();let checks=[Math.abs(after.x-base.x+100)<.01,Math.abs(after.y-base.y-70)<.01,after.w===base.w,after.h===base.h,l.querySelectorAll('.col').length===2110,getComputedStyle(l).overflow==='visible',getComputedStyle(l.parentElement).overflow==='hidden'];l.style.transform='';l.classList.remove('pan-layer');checks.push(rect().x===base.x,rect().y===base.y);function run(mode){let ms=[];for(let i=0;i<45;i++){const d=(i%20)*5;const t=performance.now();if(mode==='single'){l.classList.add('pan-layer');l.style.transform=`translate3d(${d}px,${d}px,0)`;}else for(let j=0;j<all.length;j++)all[j].style.transform=`translate(${(j%16)*60+d}px,${Math.floor(j/16)*42+d}px)`;a.getBoundingClientRect();ms.push(performance.now()-t);}return ms.slice(5);}let per=run('per');for(let j=0;j<all.length;j++)all[j].style.transform=`translate(${(j%16)*60}px,${Math.floor(j/16)*42}px)`;let single=run('single');return {checks,per,single};}''')
    assert all(result['checks']), result['checks']
    print(f"{len(result['checks'])} pan CSS checks passed; 211 tables/2110 fields: per-label update median {median(result['per']):.2f} ms, shared layer median {median(result['single']):.2f} ms (synchronous DOM only; not paint/GPU/FPS)")
    count=0
    for theme in ['light','dark']:
        for width in [220,280,340,450]:
            page.set_content('<style>'+css+'</style><div id="panel" style="width:'+str(width)+'px"><div class="kv table-col"><input value="CREATED_BY"><input value="varchar(50)"><button class="ib">PK</button><button class="ib">NN</button><button class="ib">U</button><button class="ib">×</button></div><div class="table-column-actions"><button class="btn">+ Column</button><button class="btn">− Collapse to the header</button></div><ul class="db-index-list"><li><div class="db-index-head"><strong>LOSREP&quot;.&quot;APP_CATEGORY_DATA_APP_CODE_IDX</strong><span class="chip">Unique</span></div><div class="db-index-cols"><code>APP_CODE</code></div></li></ul></div>')
            page.evaluate('(theme)=>document.documentElement.dataset.theme=theme',theme)
            r=page.evaluate('''()=>{const p=document.querySelector('#panel'),cs=[...p.querySelector('.table-col').children].map(e=>e.getBoundingClientRect()),bs=[...p.querySelector('.table-column-actions').children].map(e=>e.getBoundingClientRect());return {width:p.clientWidth,scroll:p.scrollWidth,heights:cs.map(x=>x.height),tops:cs.map(x=>x.top),buttons:bs.map(x=>x.height),buttonTops:bs.map(x=>x.top)}}''')
            assert r['scroll']<=r['width']+1,r
            assert max(r['heights'])-min(r['heights'])<=1,r
            assert max(r['tops'])-min(r['tops'])<=1,r
            assert max(r['buttons'])-min(r['buttons'])<=1,r
            count+=1
    print(f'{count} Inspector layout fixtures passed')
    browser.close()
