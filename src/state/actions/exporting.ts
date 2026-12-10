/** Editor actions: downloads and exports (PNG, SVG, JSON, draw.io, HTML, print, PDF). */
import { liveSnapshot } from '../liveData';
import { iconsReady } from '../../core/icons';
import { pageBounds } from '../../core/model';
import { paperMm, paperTiles, tileRects } from '../../core/paper';
import type { DiagramPage } from '../../core/types';
import { env, page, st } from './base';

/* ---------------------------------------------------------------- export */

export function download(data: Blob | string, name: string, mime = 'application/octet-stream') {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  // a file made from a project on the server is noted in the audit log (v1.22)
  void import('../cloud').then((C) => C.reportExport(name)).catch(() => undefined);
}
export const fileBase = () => (st().doc.name || 'diagram').normalize('NFC').replace(/[^\p{L}\p{N}_\- ]+/gu, '').trim().replace(/\s+/g, '-') || 'diagram';

export async function exportPng(o: { scale: number; transparent: boolean; fit: boolean; editable?: boolean }) {
  await iconsReady();
  const r = env.renderer; if (!r) return;
  const p = page();
  // the colour the stage shows (page colour, else the theme paper): labels were laid out against it
  const stageBg = getComputedStyle(r.host).backgroundColor;
  const bg = p.background.color || (stageBg && !/rgba\([^)]*,\s*0\)$/.test(stageBg) && stageBg !== 'transparent' ? stageBg : '#f4f1e9');
  const res = await r.exportPng({ ...o, background: bg, bounds: pageBounds(p) });
  let blob = res.blob;
  if (o.editable !== false) {
    // editable PNG: the whole project travels inside the image (re-import it, or open it in diagrams.net)
    try {
      const [{ addTextChunks }, { toJson }, { toDrawioXml }] = await Promise.all([import('../../core/io/png'), import('../../core/io/export'), import('../../core/io/drawio')]);
      const bytes = await addTextChunks(new Uint8Array(await blob.arrayBuffer()), [
        { keyword: 'isodraw', text: toJson(st().doc), compress: true },
        { keyword: 'mxfile', text: encodeURIComponent(toDrawioXml(st().doc)) }
      ]);
      blob = new Blob([bytes as BlobPart], { type: 'image/png' });
    } catch (e) { console.warn('could not embed diagram data', e); }
  }
  download(blob, `${fileBase()}-${p.name}.png`);
  return res;
}
export function displayDocument() {
  const state = st(), source = liveSnapshot(state);
  return source ? { ...state.doc, dataSnapshot: source } : state.doc;
}

export async function exportSvg(o: { transparent: boolean; scale: number; dark?: boolean }) {
  const { pageToSvg } = await import('../../core/io/svg'); // v1.36: not in the start-up download
  await iconsReady();
  const { svg } = pageToSvg(page(), displayDocument(), { transparent: o.transparent, scale: o.scale, flowAnimation: true, dark: o.dark });
  download(svg, `${fileBase()}-${page().name}.svg`, 'image/svg+xml');
}
/** The document cut down to one page (export "this page"): tour stops on other pages go too. */
function onlyPage<D extends { pages: DiagramPage[]; tour?: { pageId: string }[] }>(doc: D, pageId: string): D {
  return { ...doc, pages: doc.pages.filter((p) => p.id === pageId), ...(doc.tour ? { tour: doc.tour.filter((x) => x.pageId === pageId) } : {}) };
}
/** file name: the project, plus the page when only one page goes out */
const exportBase = (whole: boolean) => whole || st().doc.pages.length < 2 ? fileBase()
  : `${fileBase()}-${(page().name || 'page').replace(/[^\p{L}\p{N}\- ]+/gu, '').trim().replace(/\s+/g, '-') || 'page'}`;
/** Export options: `whole` = every page of the project; otherwise only the page on screen. */
export const exportJson = async (o: { whole?: boolean } = {}) => { const { toJson } = await import('../../core/io/export'); const d = o.whole ? st().doc : onlyPage(st().doc, st().pageId); download(toJson(d), `${exportBase(!!o.whole)}.isodraw.json`, 'application/json'); };
export const exportDrawio = async (o: { whole?: boolean } = {}) => { const { toDrawioXml } = await import('../../core/io/drawio'); const d = o.whole ? st().doc : onlyPage(st().doc, st().pageId); download(toDrawioXml(d), `${exportBase(!!o.whole)}.drawio`, 'application/xml'); };
export const exportHtml = async (o: { dark?: boolean; whole?: boolean } = {}) => { await iconsReady(); const { toHtmlViewer } = await import('../../core/io/export'); const d = o.whole ? displayDocument() : onlyPage(displayDocument(), st().pageId); download(toHtmlViewer(d, o), `${exportBase(!!o.whole)}-viewer.html`, 'text/html'); };

/** Print the SVG pages directly so the browser can retain vector paths and text.
 *  A page with a paper size prints one sheet per tile at 100 % (draw.io's page view);
 *  "fit to drawing" prints the whole page scaled onto one A4 landscape sheet as before. */
export async function printVectorPdf(allPages = true, dark = false) {
  const { pageToSvg, cropSvg } = await import('../../core/io/svg'); // v1.36: not in the start-up download
  await iconsReady();
  const doc = displayDocument(), pages = allPages ? doc.pages : [page()];
  const frame = document.createElement('iframe');
  frame.title = 'Vector PDF print view';
  Object.assign(frame.style, { position: 'fixed', width: '1px', height: '1px', left: '-10px', top: '0', border: '0' });
  const sections: string[] = [], pageCss: string[] = [];
  let n = 0;
  pages.forEach((p, index) => {
    const result = pageToSvg(p, doc, { vectorPrint: true, dark });
    // page-local filter and clip IDs get distinct names in the print document (one copy per sheet)
    const local = (svg: string) => { const id = n++; return { id, svg: svg.replace(/(id="|url\(#|href="#)([\w-]+)/g, (_, prefix, name) => prefix + 'p' + id + '-' + name) }; };
    const tiles = paperTiles(p.paper, pageBounds(p));
    if (!tiles) {
      const { id, svg } = local(result.svg);
      pageCss.push(`section.pg${id} { height: 175mm; }`);
      sections.push(`<section class="pg${id}">${svg}</section>`);
      return;
    }
    const { sheet } = tiles, aw = sheet.w - sheet.margin * 2, ah = sheet.h - sheet.margin * 2;
    pageCss.push(`@page sheet${index} { size: ${sheet.w}mm ${sheet.h}mm; margin: ${sheet.margin}mm; }`);
    for (const r of tileRects(tiles)) {
      const { id, svg } = local(cropSvg(result.svg, result.origin, r, `${aw.toFixed(2)}mm`, `${ah.toFixed(2)}mm`));
      pageCss.push(`section.pg${id} { page: sheet${index}; height: ${(ah - .5).toFixed(2)}mm; place-items: start; }`);
      sections.push(`<section class="pg${id}">${svg}</section>`);
    }
  });
  frame.onload = async () => {
    const target = frame.contentWindow;
    if (!target) { frame.remove(); return; }
    await target.document.fonts.ready;
    target.addEventListener('afterprint', () => frame.remove(), { once: true });
    target.focus();
    target.print();
  };
  frame.srcdoc = `<!doctype html><html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>
    @page { size: A4 landscape; margin: 8mm; }
    body { margin: 0; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    section { display: grid; place-items: center; break-after: page; overflow: hidden; }
    ${pageCss.join('\n')}
    section:last-child { break-after: auto; }
    svg { width: 100%; height: 100%; }
    </style><body>${sections.join('')}</body></html>`;
  document.body.append(frame);
}

/** PDF: every page (or, with a paper size, every sheet tile) rendered from its SVG to a JPEG,
 *  then packed by the tiny PDF writer. Tiles print at 100 % on their sheet. */
export async function exportPdf(allPages = true) {
  const { pageToSvg, cropSvg } = await import('../../core/io/svg'); // v1.36: not in the start-up download
  await iconsReady();
  const doc = displayDocument(), pages = allPages ? doc.pages : [page()];
  const out: { jpeg: Uint8Array; width: number; height: number; sheetMm?: { w: number; h: number; margin: number } }[] = [];
  const rasterise = async (svg: string, w: number, h: number) => {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('SVG render failed')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    const x = c.getContext('2d')!; x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', .92));
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height };
  };
  for (const p of pages) {
    const tiles = paperTiles(p.paper, pageBounds(p));
    if (!tiles) {
      const { svg, width, height } = pageToSvg(p, doc, { scale: 2 });
      out.push({ ...(await rasterise(svg, width, height)), sheetMm: paperMm(p.paper) ?? undefined });
      continue;
    }
    const full = pageToSvg(p, doc, {});
    // ~200 dpi: sharp on paper without huge files
    const k = 200 / 96;
    for (const r of tileRects(tiles)) {
      const w = r.width * k, h = r.height * k;
      out.push({ ...(await rasterise(cropSvg(full.svg, full.origin, r, w.toFixed(0), h.toFixed(0)), w, h)), sheetMm: tiles.sheet });
    }
  }
  const { jpegsToPdf } = await import('../../core/io/export');
  download(new Blob([jpegsToPdf(out) as BlobPart], { type: 'application/pdf' }), `${fileBase()}.pdf`);
}
