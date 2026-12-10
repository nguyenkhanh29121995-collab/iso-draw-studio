"""Chromium fixture for production scrollbar CSS, not full WebGL E2E."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

css = '\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'), args=['--no-sandbox'])
    page = browser.new_page(viewport={'width':1200,'height':1000})
    count = 0
    for theme in ['paper', 'dark', 'contrast']:
        for zoom in [.15, .5, 1, 2]:
            table = lambda i: f'<div style="position:absolute;left:{40+i*540}px;top:40px"><div id="t{i}" class="lbl table table-windowed" style="--table-header:30px;--table-row:26px;width:240px;height:290px;transform:scale({zoom});transform-origin:0 0"><div class="table-heading">SAMPLE</div><div class="col">field_1</div><div class="table-scroll-track"><div class="table-scroll-thumb" style="height:30%;top:0"></div></div></div></div>'
            page.set_content(f'<html data-theme="{theme}"><style>{css}</style><div class="stage" style="width:1100px;height:800px"><div class="labels">{table(0)}{table(1)}</div></div></html>')
            page.mouse.move(1150, 900)
            track = page.locator('#t0 .table-scroll-track')
            thumb = page.locator('#t0 .table-scroll-thumb')
            transparent = lambda loc: loc.evaluate('e=>getComputedStyle(e).backgroundColor') == 'rgba(0, 0, 0, 0)'
            before = track.bounding_box()
            assert transparent(track) and transparent(thumb)
            assert track.evaluate('e=>getComputedStyle(e).pointerEvents') == 'auto'
            page.mouse.move(20, 20)
            # Model the existing renderer picking the table body (labels are pointer-transparent).
            page.locator('#t0').evaluate("e=>e.classList.add('table-scroll-hover')")
            assert not transparent(track) and not transparent(thumb)
            assert transparent(page.locator('#t1 .table-scroll-thumb'))
            page.locator('#t0').evaluate("e=>e.classList.remove('table-scroll-hover')")
            assert transparent(thumb)
            track.hover()
            assert not transparent(thumb)
            assert track.bounding_box() == before
            page.locator('#t0').evaluate("e=>e.classList.add('table-scroll-drag')")
            page.mouse.move(1150, 900)
            assert not transparent(thumb)
            page.locator('#t0').evaluate("e=>e.classList.remove('table-scroll-drag')")
            assert transparent(thumb) and transparent(track)
            assert track.bounding_box() == before
            count += 1
    browser.close()
print(f'PASS {count} hover/drag CSS fixtures (3 themes × 4 zooms)')
