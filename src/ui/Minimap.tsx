import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { t } from '../i18n';
import { boundsOf, isNodeVisible, pageBounds } from '../core/model';
import * as A from '../state/actions';
import { currentPage, useEditor } from '../state/store';
import { Icon } from './Icon';

/** Outline window (draw.io): top-down overview + camera viewport polygon; click/drag to navigate. */
function minimapPreference(key: string, fallback: boolean) {
  try { const value = localStorage.getItem(key); return value === null ? fallback : value === 'true'; }
  catch { return fallback; }
}

export function Minimap() {
  const on = useEditor((s) => s.settings.minimap && !s.present);
  // v1.28 (C6): starts folded (a new key, so everyone gets the quieter canvas once); remembered after
  const [open, setOpen] = useState(() => minimapPreference("isodraw.minimapOpen.v128", false));
  const [expanded, setExpanded] = useState(() => minimapPreference("isodraw.minimapExpanded", false));
  useEffect(() => {
    try {
      localStorage.setItem("isodraw.minimapOpen.v128", String(open));
      localStorage.setItem("isodraw.minimapExpanded", String(expanded));
    } catch { /* storage unavailable */ }
  }, [open, expanded]);
  const cv = useRef<HTMLCanvasElement>(null);
  const xf = useRef<{ x0: number; y0: number; k: number; ox: number; oy: number } | null>(null);
  useEffect(() => {
    const r = A.env.renderer; if (!r || !on || !open) return;
    let lastDraw = 0, lastKey = '';
    let cachedPage: ReturnType<typeof currentPage> | undefined;
    let cachedBounds: ReturnType<typeof pageBounds> = null;
    let cachedNodes: { node: ReturnType<typeof currentPage>['nodes'][number]; bounds: ReturnType<typeof boundsOf> }[] = [];
    let lastSelection: unknown;
    const outline = document.createElement('canvas');
    let outlinePage: typeof cachedPage, outlineSelection: unknown, outlineKey = '';
    const pen = outline.getContext('2d');
    return r.onFrame(() => {
      const now = performance.now();
      if (now - lastDraw < 66) return;
      const c = cv.current; if (!c) return;
      const x = c.getContext('2d'); if (!x) return;
      const s = useEditor.getState(), p = currentPage(s);
      const W = c.width, H = c.height;
      const v = r.view, key = [v.x, v.y, v.zoom, v.az, v.el, r.routeVersion, r.host.clientWidth, r.host.clientHeight, W, H].join('|');
      if (p === cachedPage && key === lastKey && lastSelection === s.selection) return;
      lastDraw = now; lastKey = key; lastSelection = s.selection;
      if (p !== cachedPage) {
        cachedPage = p;
        cachedNodes = p.nodes.filter(n => n.kind !== 'group' && isNodeVisible(p, n)).map(node => ({ node, bounds: boundsOf(node) }));
        cachedBounds = pageBounds(p);
      }
      const hb = r.host.getBoundingClientRect();
      const corners = [[0, 0], [hb.width, 0], [hb.width, hb.height - 46], [0, hb.height - 46]].map(([a, b]) => r.screenToPlane(hb.left + a, hb.top + b)).filter((q): q is { x: number; y: number } => !!q);
      const pb = cachedBounds ?? { x: 0, y: 0, width: 100, height: 100 };
      let x0 = pb.x, y0 = pb.y, x1 = pb.x + pb.width, y1 = pb.y + pb.height;
      for (const q of corners) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
      const pad = 40; x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
      const k = Math.min(W / (x1 - x0), H / (y1 - y0)), ox = (W - (x1 - x0) * k) / 2, oy = (H - (y1 - y0) * k) / 2;
      xf.current = { x0, y0, k, ox, oy };
      const X = (v: number) => ox + (v - x0) * k, Y = (v: number) => oy + (v - y0) * k;
      // Most pans stay inside the page extents: the overview is unchanged and
      // only its camera polygon moves. Cache the static drawing separately.
      const mapKey = [W, H, x0, y0, k, ox, oy, r.routeVersion].join('|');
      if (pen && (outlinePage !== p || outlineSelection !== s.selection || outlineKey !== mapKey)) {
        if (outline.width !== W || outline.height !== H) { outline.width = W; outline.height = H; }
        pen.clearRect(0, 0, W, H);
        for (const { node: n, bounds: b } of cachedNodes) {
          pen.globalAlpha = n.kind === 'container' || n.kind === 'swimlane' ? .55 : 1;
          pen.fillStyle = n.status === 'down' ? '#bdb6aa' : n.style.fill; pen.strokeStyle = s.selection.has(n.id) ? '#5fae3f' : n.style.stroke; pen.lineWidth = s.selection.has(n.id) ? 3 : 1;
          pen.beginPath(); pen.rect(X(b.x), Y(b.y), Math.max(2, b.width * k), Math.max(2, b.height * k)); pen.fill(); pen.stroke();
        }
        pen.globalAlpha = 1;
        pen.strokeStyle = '#8a8475'; pen.lineWidth = 1;
        for (const e of p.edges) { const pts = r.routeOf(e.id); if (!pts) continue; pen.beginPath(); pts.forEach((q, i) => (i ? pen.lineTo(X(q.x), Y(q.y)) : pen.moveTo(X(q.x), Y(q.y)))); pen.stroke(); }
        outlinePage = p; outlineSelection = s.selection; outlineKey = mapKey;
      }
      x.clearRect(0, 0, W, H);
      if (pen) x.drawImage(outline, 0, 0);
      if (corners.length === 4) { x.beginPath(); corners.forEach((q, i) => (i ? x.lineTo(X(q.x), Y(q.y)) : x.moveTo(X(q.x), Y(q.y)))); x.closePath(); x.fillStyle = 'rgba(14,165,154,.08)'; x.fill(); x.strokeStyle = '#0ea59a'; x.lineWidth = 2.5; x.stroke(); }
    });
  }, [on, open]);
  if (!on) return null;
  const go = (e: RPointerEvent) => {
    const t = xf.current, c = cv.current, r = A.env.renderer; if (!t || !c || !r) return;
    const b = c.getBoundingClientRect(), px = ((e.clientX - b.left) / b.width) * c.width, py = ((e.clientY - b.top) / b.height) * c.height;
    const x = (px - t.ox) / t.k + t.x0, y = (py - t.oy) / t.k + t.y0;
    r.view.goal = null; r.view.x = x; r.view.y = y;
  };
  return (
    <div className={'minimap' + (open ? '' : ' closed') + (expanded ? ' expanded' : '')} aria-label={t('Minimap')}>
      <header><span title={t('Minimap')}>{t('Map')}</span><div className="map-actions">
        {open && <><button type="button" className="ib xs" title={t('Fit diagram')} aria-label={t('Fit diagram from minimap')} onClick={A.fit}><Icon name="fit" size={14} /></button>
        <button type="button" className="ib xs" title={expanded ? t('Smaller minimap') : t('Larger minimap')} aria-label={expanded ? t('Smaller minimap') : t('Larger minimap')} onClick={() => setExpanded(!expanded)}><Icon name="fullscreen" size={14} /></button></>}
        <button type="button" className="ib xs" aria-label={open ? t('Collapse minimap') : t('Expand minimap')} onClick={() => setOpen(!open)}><Icon name={open ? 'minus' : 'fullscreen'} size={14} /></button></div></header>
      {open && <canvas ref={cv} width={380} height={230} onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); go(e); }} onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && go(e)}
        onDoubleClick={() => A.env.renderer?.setZoom(Math.min(8, (A.env.renderer?.view.zoom ?? 1) * 1.35))} />}
    </div>
  );
}
