"""Compare label-layer layout cost with 211 ten-row tables. This is NOT a WebGL FPS benchmark."""
from pathlib import Path
from statistics import median
from playwright.sync_api import sync_playwright
import os
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1920,'height':1080})
    page.set_content('<style>'+css+'</style><div class="stage" style="width:1920px;height:1080px"><div class="labels" id="layer"></div></div>')
    page.evaluate('''()=>{let layer=document.querySelector('#layer');for(let i=0;i<211;i++){const wrap=document.createElement('div');wrap.style.position='absolute';wrap.style.left=(i%16*112)+'px';wrap.style.top=(Math.floor(i/16)*72)+'px';wrap.innerHTML=`<div class="lbl table table-windowed" style="--fs:13;--table-header:calc(var(--z)*30px);--table-row:calc(var(--z)*26px);width:calc(var(--z)*240px);height:calc(var(--z)*290px)"><div class="table-heading"><div class="t">TABLE_${i}</div></div>${Array.from({length:10},(_,j)=>`<div class="col"><span class="cn"><span class="nm">FIELD_${j}</span></span><i class="ct">varchar(255)</i></div>`).join('')}<div class="table-scroll-track"><div class="table-scroll-thumb" style="height:20%"></div></div></div>`;layer.append(wrap);}}''')
    result=page.evaluate('''()=>{const layer=document.querySelector('#layer'),els=[...layer.querySelectorAll('.lbl.table')];function run(mode){for(const el of els){el.style.setProperty('--z',mode==='stable'?'1':'inherit');el.style.transform='none';}let times=[];for(let i=0;i<36;i++){const z=.08+(i%18)*.025;const t=performance.now();if(mode==='stable'){for(const el of els)el.style.transform=`matrix(${z},0,0,${z},0,0)`;}else{layer.style.setProperty('--z',String(z));}document.body.getBoundingClientRect();let h=els[210].offsetHeight;times.push(performance.now()-t);}return times.slice(6);}let a=[],b=[];for(let i=0;i<3;i++){a.push(...run('legacy'));b.push(...run('stable'));}return {legacy:a,stable:b,count:layer.querySelectorAll('.col').length,baseHeight:els[0].offsetHeight};}''')
    assert result['count']==2110 and result['baseHeight']==290
    print(f"211 tables / 2110 rows; median synchronous DOM update+layout (full detail): legacy {median(result['legacy']):.2f} ms, transform-only {median(result['stable']):.2f} ms. Not GPU/FPS.")
    browser.close()
