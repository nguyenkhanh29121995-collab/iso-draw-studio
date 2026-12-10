/** JSON, standalone HTML viewer and PDF (from raster pages) writers. */
import { migrate, type MigrationResult } from '../schema';
import type { DiagramDocument } from '../types';
import { pageToSvg } from './svg';
import { escText } from './xml';
import { pageBounds } from '../model';
import { ease, sample } from '../timeline';

export const toJson = (doc: DiagramDocument, pretty = true) => JSON.stringify(doc, null, pretty ? 1 : 0);

export function fromJson(text: string): MigrationResult {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { throw new Error('Invalid JSON: ' + (e as Error).message); }
  // clipboard fragments are not documents
  if (raw && typeof raw === 'object' && 'isodrawFragment' in (raw as object)) throw new Error('This is a copied selection, paste it on the canvas instead.');
  return migrate(raw);
}

/**
 * Read-only interactive viewer: page tabs, pan/zoom, tooltips, links, flow animation.
 * The full project JSON is embedded so the file can be re-opened for editing.
 */
export function toHtmlViewer(doc: DiagramDocument, o: { dark?: boolean } = {}): string {
  const pages = doc.pages.map((p) => {
    const bounds = pageBounds(p);
    return { id: p.id, name: p.name, timeline: p.timeline, origin: { x: bounds?.x ?? 0, y: bounds?.y ?? 0 }, svg: pageToSvg(p, doc, { interactive: true, flowAnimation: true }).svg };
  });
  const data = JSON.stringify(doc).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html lang="en" data-theme="${o.dark ? 'dark' : 'light'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escText(doc.name)}</title>
<style>body{margin:0;font:13px/1.45 Inter,"Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif;background:#f3eee3;color:#2b2a27;height:100vh;display:grid;grid-template-rows:auto 1fr}
header{display:flex;gap:6px;align-items:center;padding:8px 12px;background:#fbf8f1;border-bottom:1px solid #dcd3c2;overflow-x:auto}header b{margin-right:8px;white-space:nowrap}
button{font:inherit;border:1px solid #dcd3c2;background:#fbf8f1;border-radius:8px;padding:6px 10px;cursor:pointer;white-space:nowrap}button.on{background:#b9e08d;border-color:#6fa24a;font-weight:700}
#v{overflow:hidden;position:relative;cursor:grab;touch-action:none}#v svg{position:absolute;left:0;top:0;transform-origin:0 0}
#tip{position:fixed;background:#2b2a27;color:#fbf8f1;padding:6px 9px;border-radius:7px;max-width:280px;pointer-events:none;display:none;white-space:pre-wrap}
#theme{margin-left:auto}
html[data-theme=dark] body{background:#1c1b18;color:#ece7db}html[data-theme=dark] header{background:#24231f;border-color:#3a3830}
html[data-theme=dark] button{background:#2c2a25;border-color:#3a3830;color:#ece7db}html[data-theme=dark] button.on{background:#5f7d3a;border-color:#8fbf5a}
html[data-theme=dark] #v svg{filter:invert(1) hue-rotate(180deg)}html[data-theme=dark] #tip{background:#ece7db;color:#1c1b18}</style></head>
<body><header><b>${escText(doc.name)}</b><span id="tabs"></span><button id="play" hidden>Play timeline</button><input id="seek" aria-label="Timeline playhead" type="range" min="0" value="0" hidden><button id="theme" title="Light / dark">◐</button></header><main id="v"></main><div id="tip"></div>
<script type="application/json" id="isodraw-data">${data}</script>
<script>(()=>{const r=document.documentElement,k='isodraw.viewer.theme';try{const s=localStorage.getItem(k);if(s)r.dataset.theme=s}catch(e){}document.getElementById('theme').onclick=()=>{r.dataset.theme=r.dataset.theme==='dark'?'light':'dark';try{localStorage.setItem(k,r.dataset.theme)}catch(e){}}})();
const P=${JSON.stringify(pages).replace(/</g, '\\u003c')};let cur=0,z=1,ox=0,oy=0;const v=document.getElementById('v'),tip=document.getElementById('tip');
const play=document.getElementById('play'),seek=document.getElementById('seek');
let frame=0,started=false;const originalFlow=new WeakMap();
const interpolate=(a,b,t)=>a+(b-a)*t;
const read=${sample.toString()};
const ease=${ease.toString()};
function scrub(time){
  const p=P[cur],svg=v.querySelector('svg');
  const timeline=p.timeline;if(!timeline)return;
  seek.value=String(time);
  const elements=new Map(Array.from(svg.querySelectorAll('[data-id]'),e=>[e.dataset.id,e]));
  for(const track of timeline.tracks){
    if(track.kind==='camera'){
      const cam=read(track.keys,time,(a,b,t)=>({x:interpolate(a.x,b.x,ease(t,track.easing)),y:interpolate(a.y,b.y,ease(t,track.easing)),zoom:interpolate(a.zoom,b.zoom,ease(t,track.easing))}));
      if(cam){z=cam.zoom;ox=v.clientWidth/2-(cam.x-p.origin.x+24)*z;oy=v.clientHeight/2-(cam.y-p.origin.y+24)*z;apply()}
      continue;
    }
    const value=read(track.keys,time,(a,b,t)=>interpolate(a,b,ease(t,track.easing))),g=elements.get(track.target);
    if(!g||value===undefined)continue;
    if(track.kind==='spotlight'){
      const p=Math.max(0,Math.min(1,value));
      g.style.visibility='';g.style.opacity=String(.54+.46*p);
      g.style.filter='saturate('+(.52+.48*p)+') brightness('+(.92+.08*p)+')';
      continue;
    }
    g.style.visibility=value>0?'':'hidden';
    if(track.kind==='shape'){g.style.transformBox='fill-box';g.style.transformOrigin='center';g.style.scale=String(Math.max(.001,value))}
    else {const path=g.querySelector('path');if(path){const animation=path.querySelector('animate');if(animation&&!originalFlow.has(path))originalFlow.set(path,{animation:animation.cloneNode(true),dash: path.style.strokeDasharray,offset:path.style.strokeDashoffset});animation?.remove();if(!path.getAttribute('stroke-dasharray'))path.style.strokeDasharray='10 8';path.style.strokeDashoffset=String(-value*36*(Number(g.dataset.flowDirection)===-1?-1:1))}}
  }
  if(time>=timeline.duration)for(const path of svg.querySelectorAll('path')){const saved=originalFlow.get(path);if(saved){path.style.strokeDasharray=saved.dash;path.style.strokeDashoffset=saved.offset;if(!path.querySelector('animate'))path.appendChild(saved.animation.cloneNode(true))}}
}
function stop(){if(frame)cancelAnimationFrame(frame);frame=0;play.textContent='Play timeline'}
seek.oninput=()=>{stop();started=true;scrub(+seek.value)};
play.onclick=()=>{
  if(frame){stop();return}
  const timeline=P[cur].timeline;if(!timeline)return;
  const start=performance.now()-(started&&+seek.value<timeline.duration?+seek.value:0);
  started=true;play.textContent='Pause timeline';
  function tick(now){const t=now-start;scrub(timeline.loop?t%timeline.duration:Math.min(t,timeline.duration));if(!timeline.loop&&t>=timeline.duration){stop();return}frame=requestAnimationFrame(tick)}
  frame=requestAnimationFrame(tick);
};
function show(i){stop();started=false;cur=i;const timeline=P[i].timeline;play.hidden=seek.hidden=!timeline?.tracks.some(t=>t.keys.length);seek.max=timeline?.duration||0;seek.value=0;v.innerHTML=P[i].svg;const s=v.querySelector('svg');const r=v.getBoundingClientRect(),w=+s.getAttribute('width'),h=+s.getAttribute('height');z=Math.min(r.width/w,r.height/h,1.5)*.95;ox=(r.width-w*z)/2;oy=(r.height-h*z)/2;apply();
document.getElementById('tabs').innerHTML=P.map((p,k)=>'<button class="'+(k===i?'on':'')+'" data-p="'+k+'">'+p.name.replace(/[<&]/g,'')+'</button>').join(' ')}
function apply(){const s=v.querySelector('svg');if(s)s.style.transform='translate('+ox+'px,'+oy+'px) scale('+z+')'}
document.getElementById('tabs').onclick=e=>{const b=e.target.closest('[data-p]');if(b)show(+b.dataset.p)};
let drag=null;v.onpointerdown=e=>{const g=e.target.closest('[data-link]');if(g){const l=g.dataset.link;if(l.startsWith('#page:')){const k=P.findIndex(p=>p.id===l.slice(6)||p.name===l.slice(6));if(k>=0)show(k)}else window.open(l,'_blank','noopener');return}drag={x:e.clientX-ox,y:e.clientY-oy};v.setPointerCapture(e.pointerId)};
v.onpointermove=e=>{if(drag){ox=e.clientX-drag.x;oy=e.clientY-drag.y;apply();return}const g=e.target.closest('[data-tip]');if(g){tip.style.display='block';tip.textContent=g.dataset.tip;tip.style.left=e.clientX+12+'px';tip.style.top=e.clientY+12+'px'}else tip.style.display='none'};
v.onpointerup=()=>drag=null;v.onwheel=e=>{e.preventDefault();const r=v.getBoundingClientRect(),mx=e.clientX-r.left,my=e.clientY-r.top,k=Math.exp(-e.deltaY*.0015);ox=mx-(mx-ox)*k;oy=my-(my-oy)*k;z*=k;apply()};
addEventListener('keydown',e=>{if(e.key==='ArrowRight')show(Math.min(P.length-1,cur+1));if(e.key==='ArrowLeft')show(Math.max(0,cur-1))});show(0);</script></body></html>`;
}

/** Minimal PDF writer: one JPEG image per page, page size = image size in points (1px = 0.75pt). */
export function jpegsToPdf(pages: { jpeg: Uint8Array; width: number; height: number; sheetMm?: { w: number; h: number; margin: number } }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (b: Uint8Array | string) => { const u = typeof b === 'string' ? enc.encode(b) : b; parts.push(u); len += u.length; };
  const obj = (n: number, body: (string | Uint8Array)[]) => { offsets[n] = len; push(`${n} 0 obj\n`); body.forEach(push); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const n = pages.length;
  // 1 catalog, 2 pages, then per page: page, content, image
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, ['<< /Type /Catalog /Pages 2 0 R >>']);
  obj(2, [`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`]);
  pages.forEach((p, i) => {
    // points: 1 pt = 1/72 in. With a sheet, the image is scaled to fit inside the margins and centred.
    const base = 3 + i * 3, mm = 72 / 25.4;
    let pw: string, ph: string, content: string;
    if (p.sheetMm) {
      const W = p.sheetMm.w * mm, H = p.sheetMm.h * mm, m = p.sheetMm.margin * mm;
      const k = Math.min((W - 2 * m) / p.width, (H - 2 * m) / p.height), dw = p.width * k, dh = p.height * k;
      pw = W.toFixed(2); ph = H.toFixed(2);
      content = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${((W - dw) / 2).toFixed(2)} ${((H - dh) / 2).toFixed(2)} cm /Im${i} Do Q`;
    } else {
      pw = (p.width * 0.75).toFixed(2); ph = (p.height * 0.75).toFixed(2);
      content = `q ${pw} 0 0 ${ph} 0 0 cm /Im${i} Do Q`;
    }
    obj(base, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im${i} ${base + 2} 0 R >> >> /Contents ${base + 1} 0 R >>`]);
    obj(base + 1, [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`]);
    obj(base + 2, [`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, '\nendstream']);
  });
  const xref = len;
  const total = 3 + n * 3;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
