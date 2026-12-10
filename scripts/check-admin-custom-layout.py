"""Real Chromium drag/drop and persistence against production CSS + masonry controller.
Representative HTML fixtures; not the full React/backend application."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess, os
from playwright.sync_api import sync_playwright
css='\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
with TemporaryDirectory() as tmp:
    subprocess.run(['tsc','--strict','--noUnusedLocals','--noUnusedParameters','--target','ES2022','--module','ES2022','--lib','ES2022,DOM','--outDir',tmp,'src/ui/admin/masonry.ts'],check=True)
    js=(Path(tmp)/'masonry.js').read_text().replace('export function startAdminMasonry','function startAdminMasonry')+'\nwindow.stopMasonry=startAdminMasonry(document.querySelector(".admin-content"),"test-admin");'
    with sync_playwright() as p:
        b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);page=b.new_page(viewport={'width':1920,'height':900})
        cards=''.join(f'<section id="{k}" class="admin-connector-card connector-summary" data-admin-key="{k}"><div class="connector-summary-head"><b>{k}</b><button>Configure</button></div></section>' for k in 'abcdef')
        html=f'<html data-theme="paper"><style>{css}</style><div class="admin-page"><header class="admin-top">Admin</header><div class="admin-body"><nav class="admin-nav">Menu</nav><main class="admin-content admin-section-connectors admin-layout-edit"><div class="asec admin-connectors-grid"><h3>Connectors</h3>{cards}<div class="connector-editor" data-admin-full hidden><input value="keep me"></div></div></main></div></div></html>'
        # Browser sandbox blocks top-level URLs. Keep a Storage-compatible test double
        # across teardown/remount to verify the persisted order, not actual F5.
        page.set_content(html)
        page.evaluate('''() => { const data = new Map(); const storage = {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k),key:i=>[...data.keys()][i]??null,get length(){return data.size}}; Object.defineProperty(window,'localStorage',{value:storage,configurable:true}); }''')
        def load():
            page.evaluate('window.stopMasonry?.()');page.set_content(html);page.add_script_tag(content='(()=>{'+js+'})()');page.wait_for_timeout(100)
        def pos(k):
            return page.locator('#'+k).bounding_box()
        def drag(a,c,top=5):
            page.locator('#'+a).drag_to(page.locator('#'+c),source_position={'x':20,'y':10},target_position={'x':20,'y':top});page.wait_for_timeout(130)
        load();assert page.locator('[data-admin-movable]').count()==6
        orig={k:pos(k) for k in 'abcdef'}
        assert orig['a']['x']<orig['b']['x']
        drag('a','b');assert abs(pos('a')['x']-orig['b']['x'])<1 and abs(pos('b')['x']-orig['a']['x'])<1
        assert page.evaluate('Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).some(k=>k.includes("test-admin")&&k.includes("connectors"))')
        load();assert abs(pos('a')['x']-orig['b']['x'])<1
        drag('c','b');assert pos('c')['y']<pos('b')['y']
        page.locator('#b').focus();page.keyboard.press('Alt+ArrowUp');page.wait_for_timeout(100);assert pos('b')['y']<pos('c')['y']
        page.evaluate('document.querySelector(".connector-editor").hidden=false');page.wait_for_timeout(100);assert page.locator('.connector-editor').bounding_box()['width']>pos('a')['width']*1.9
        page.evaluate('document.querySelector(".admin-content").classList.remove("admin-layout-edit")');page.wait_for_timeout(100);assert page.locator('[data-admin-movable]').count()==0
        assert not page.locator('#a').get_attribute('draggable')
        page.set_viewport_size({'width':768,'height':900});page.wait_for_timeout(100);assert abs(pos('a')['x']-pos('b')['x'])<1
        page.evaluate('document.querySelector(".admin-content").dispatchEvent(new Event("admin-layout-reset"))');page.wait_for_timeout(100);assert pos('a')['y']<pos('b')['y']<pos('c')['y']
        page.set_viewport_size({'width':1920,'height':900});page.wait_for_timeout(100);assert abs(pos('a')['x']-orig['a']['x'])<1
        page.evaluate('window.stopMasonry()');assert not page.locator('.admin-connectors-grid').evaluate('(el)=>el.classList.contains("admin-masonry-ready")')
        print('PASS: native drag/drop swap, same-column insertion, keyboard reorder, storage remount (test double), full-width editor, exit, narrow fallback and reset')
        # Representative directory and connector markup at small and wide viewport.
        for width in (360,768,1280,1920,2560):
            for theme in ('paper','dark'):
                page.set_viewport_size({'width':width,'height':900})
                table='<div class="atable-wrap admin-user-table-wrap"><table class="atable admin-user-table"><thead><tr>'+''.join(f'<th>Column {i}</th>' for i in range(8))+'</tr></thead><tbody><tr>'+''.join(f'<td>Example {i} long.account@example.com</td>' for i in range(8))+'</tr></tbody></table></div>'
                page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="admin-page"><header class="admin-top">Admin</header><div class="admin-body"><nav class="admin-nav">Menu</nav><main class="admin-content"><div class="asec admin-user-list">{table}</div><div class="asec admin-connectors-grid">{cards}</div></main></div></div></html>')
                page.add_script_tag(content='(()=>{'+js+'})()');page.wait_for_timeout(80)
                assert page.locator('.admin-content').evaluate('(el)=>el.scrollWidth-el.clientWidth')<=3,(width,theme)
                assert page.locator('.admin-user-table-wrap').evaluate('(el)=>el.scrollWidth>=el.clientWidth')
                page.evaluate('window.stopMasonry()')
        print('PASS: directory local scrolling and connector layout at 5 widths × 2 themes')
        b.close()
