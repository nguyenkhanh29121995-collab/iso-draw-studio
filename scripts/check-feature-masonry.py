"""Representative Chromium geometry test with the real TREE labels and production CSS."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from html import escape
import re, os
css = '\n'.join(p.read_text() for p in sorted(Path('src/styles/parts').glob('*.css')))
source = Path('src/ui/admin/shared.tsx').read_text().split('export const TREE:',1)[1].split('/** One save',1)[0]
groups = re.findall(r"key: '([^']+)', label: '([^']+)', hint: [^\n]*?children: \[(.*?)\n    \]", source, re.S)
assert len(groups)==9, len(groups)
global_only = {'signup','guests','oauth','passwordReset','emailVerification'}
vi = dict(re.findall(r"^  '([^']+)': '([^']+)'", Path('src/i18n-vi-admin.ts').read_text(), re.M))
def fixture(mode, lang):
    tr=lambda s: escape(vi.get(s,s) if lang=='vi' else s)
    out=[]
    for key, title, body in groups:
        entries = re.findall(r"\{ key: '([^']+)', label: '([^']+)'",body)
        note = '<small class="muted au-note">'+tr('Sign-up, guest, provider sign-in, password reset and email verification apply to the whole server — set them in Features.')+'</small>' if key=='account' and mode!='view' else ''
        labels = []
        for j,(k,l) in enumerate(entries):
            if mode!='view' and k in global_only: continue
            labels.append(f'<span class="va-feat on">✓ {tr(l)}</span>' if mode=='view' else f'<label class="au-feat"><input type="checkbox" class="pcheck" {"disabled" if j==2 else "checked"}><span>{tr(l)}</span></label>')
        out.append(f'<div class="au-fgroup"><b class="muted small">{tr(title)}</b>{note}{"".join(labels)}</div>')
    wrapper = 'view-as' if mode=='view' else 'admin-user-tab-card' if mode=='user' else 'au-sec'
    return f'<div class="admin-page"><div class="{wrapper}" style="width:100%;padding:0"><div class="au-feats">{"".join(out)}</div><p id="after">Following section</p></div></div>'
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'), args=['--no-sandbox'])
    page=b.new_page(); count=0
    for mode in ['group','user','view']:
      for lang in ['en','vi']:
       for theme in ['light','dark']:
        for width in [280,440,540,790,1090,1440]:
            page.set_viewport_size({'width':width,'height':900})
            page.set_content(f'<html data-theme="{theme}"><style>{css}</style><style>.admin-page{{position:static;display:block;width:100%;height:auto;overflow:visible}}body{{overflow:auto}}</style>{fixture(mode,lang)}</html>')
            r=page.eval_on_selector('.au-feats', '''el=>{let b=el.getBoundingClientRect(), groups=[...el.children].map(e=>({r:e.getBoundingClientRect().toJSON(),fragments:e.getClientRects().length})), lanes={}; for(const g of groups)(lanes[g.r.x.toFixed(1)]??=[]).push(g.r);return {b:b.toJSON(),groups,lanes,after:document.querySelector('#after').getBoundingClientRect().top,scroll:el.scrollWidth,client:el.clientWidth}}''')
            assert len(r['groups'])==9
            assert r['scroll']<=r['client']+1,(mode,lang,theme,width,r)
            for g in r['groups']:
                a=g['r']; assert g['fragments']==1 and a['left']>=r['b']['left']-1 and a['right']<=r['b']['right']+1 and a['bottom']<=r['b']['bottom']+1,(mode,width,g)
            for lane in r['lanes'].values():
                lane.sort(key=lambda a:a['top']); assert abs(lane[0]['top']-r['b']['top']-3)<2,(mode,width,lane)
                for prev,nxt in zip(lane,lane[1:]): assert 13<=nxt['top']-prev['bottom']<=15,(mode,width,prev,nxt)
            assert r['after']>=r['b']['bottom']-1
            if width==280: assert len(r['lanes'])==1
            if width>=1090: assert len(r['lanes'])>=4,(mode,width,r['lanes'].keys())
            if mode!='view':
                cb=page.locator('.au-feats input:not(:disabled)').first; before=cb.is_checked(); cb.click(); assert cb.is_checked()!=before; assert cb.evaluate('(el)=>document.activeElement===el')
            count+=1
    b.close()
    print(f'{count}/{count} feature masonry layout cases passed (3 views, 2 languages, 2 themes, 6 widths)')
