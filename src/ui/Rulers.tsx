import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { t } from '../i18n';
import { boundsOf, unionRect } from '../core/model';
import { addGuide, moveGuide, removeGuide } from '../core/ops';
import type { Guide } from '../core/types';
import * as A from '../state/actions';
import { currentPage, useEditor } from '../state/store';
import { registry, runCommand } from '../state/commands';
import { prettyKeys } from '../core/shortcuts';
import { Icon } from './Icon';

const st = () => useEditor.getState();
const R = 20; // ruler thickness, px
const FAR = 1e5;

/** Pick a tick step (plane px) so that labelled ticks are ≥ ~60 screen px apart. */
function stepFor(pxPerUnit: number) {
  for (const s of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000]) if (s * pxPerUnit >= 60) return s;
  return 20000;
}

/**
 * Top/left rulers (2D) and manual guides (2D and 3D). Drag from a ruler to create a guide,
 * drag a guide to move it, drop it back on a ruler or double-click it to delete it.
 */
/** v1.37.1: each ruler is drawn on an off-screen canvas, then copied to the one on the page. Text on a canvas in the
 *  page is resolved against the page's styles (font, direction, language), so every ruler redraw waited for a style
 *  recalc of the whole page — about 10 ms a frame while 1,000 labels moved with the zoom. An off-screen canvas has
 *  no element and no styles to wait for. */
const offOf = new WeakMap<HTMLCanvasElement, OffscreenCanvas>();
const offscreen = (c: HTMLCanvasElement) => {
  if (typeof OffscreenCanvas === 'undefined') return null;
  let o = offOf.get(c);
  if (!o) { o = new OffscreenCanvas(c.width, c.height); offOf.set(c, o); }
  if (o.width !== c.width || o.height !== c.height) { o.width = c.width; o.height = c.height; }
  return o;
};

export function Rulers() {
  const mode = useEditor((s) => s.mode), on = useEditor((s) => s.settings.rulers && !s.present);
  const doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId), present = useEditor((s) => s.present);
  const guides = currentPage({ doc, pageId }).guides ?? [];
  const top = useRef<HTMLCanvasElement>(null), left = useRef<HTMLCanvasElement>(null), svg = useRef<SVGSVGElement>(null);
  const cursor = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<null | { id?: string; axis: Guide['axis']; pos: number; overRuler: boolean }>(null);
  const showRulers = on && mode === '2d';

  // draw rulers + reposition guide lines every frame
  useEffect(() => {
    const r = A.env.renderer; if (!r) return;
    const host = r.host;
    const onMove = (e: PointerEvent) => { const b = r.canvasRect(); cursor.current = { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const onLeave = () => { cursor.current = null; };
    // v1.37: the rulers redraw only when something they show changed, and do nothing at all while
    // hidden with no guides (they used to measure the canvas on every frame, in 3D too)
    let lastSig = '', lastSel: unknown, lastNodes: unknown, lastGuides: unknown = null, colors: { ink: string; bg: string; line: string; theme: string } | null = null;
    host.addEventListener('pointermove', onMove); host.addEventListener('pointerleave', onLeave);
    const off = r.onFrame(() => {
      const g = svg.current;
      const guideList = g ? Array.from(g.querySelectorAll<SVGGElement>('g[data-axis]'), (el) => `${el.dataset.axis}${el.dataset.pos}`).join(',') : '';
      const guides = guideList.length;
      if (!guides && !(showRulers && top.current && left.current)) return;
      const hb = r.canvasRect(), W = hb.width, H = hb.height;
      const v = r.view, cur = cursor.current, s0 = st();
      const sig = [v.x, v.y, v.zoom, v.az, v.el, W, H, guideList, cur?.x, cur?.y, s0.settings.theme].join('|');
      const pg = currentPage(s0), nodes = pg.nodes, guideEls = pg.guides;
      if (sig === lastSig && s0.selection === lastSel && nodes === lastNodes && guideEls === lastGuides) return;
      lastSig = sig; lastSel = s0.selection; lastNodes = nodes; lastGuides = guideEls;
      // guide lines (projected, so they lie on the ground plane in 3D too)
      if (g) {
        for (const el of Array.from(g.querySelectorAll<SVGGElement>('g[data-axis]'))) {
          const axis = el.dataset.axis as Guide['axis'], pos = Number(el.dataset.pos);
          const a = axis === 'x' ? r.planeToScreen(pos, -FAR, 0) : r.planeToScreen(-FAR, pos, 0);
          const b = axis === 'x' ? r.planeToScreen(pos, FAR, 0) : r.planeToScreen(FAR, pos, 0);
          for (const ln of Array.from(el.querySelectorAll('line'))) { ln.setAttribute('x1', String(a.x)); ln.setAttribute('y1', String(a.y)); ln.setAttribute('x2', String(b.x)); ln.setAttribute('y2', String(b.y)); }
          const t = el.querySelector('text');
          if (t) { const m = axis === 'x' ? r.planeToScreen(pos, r.screenToPlane(hb.left, hb.top + 40)?.y ?? 0, 0) : r.planeToScreen(r.screenToPlane(hb.left + 40, hb.top)?.x ?? 0, pos, 0); t.setAttribute('x', String((axis === 'x' ? m.x + 4 : Math.max(R + 4, m.x)))); t.setAttribute('y', String(axis === 'x' ? Math.max(R + 14, m.y) : m.y - 4)); }
        }
      }
      if (!top.current || !left.current) return;
      const dpr = Math.min(2, devicePixelRatio || 1);
      const p0 = r.screenToPlane(hb.left, hb.top), p1 = r.screenToPlane(hb.left + 100, hb.top + 100);
      if (!p0 || !p1) return;
      const kx = 100 / (p1.x - p0.x || 1), ky = 100 / (p1.y - p0.y || 1);
      const sx = (x: number) => (x - p0.x) * kx, sy = (y: number) => (y - p0.y) * ky;
      if (!colors || colors.theme !== s0.settings.theme) {
        const css = getComputedStyle(document.documentElement);
        colors = { theme: s0.settings.theme, ink: css.getPropertyValue('--ink-2').trim() || '#5d594f', bg: css.getPropertyValue('--panel').trim() || '#fbf9f4', line: css.getPropertyValue('--line').trim() || '#ddd6c7' };
      }
      const { ink, bg, line } = colors;
      const sel = (() => { const s = st(), p = currentPage(s); return unionRect(p.nodes.filter((n) => s.selection.has(n.id)).map(boundsOf)); })();
      const draw = (c: HTMLCanvasElement, horiz: boolean) => {
        const len = horiz ? W : H;
        const w = horiz ? len : R, h = horiz ? R : len;
        if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = w + 'px'; c.style.height = h + 'px'; }
        const off = offscreen(c);
        const x = (off?.getContext('2d') ?? c.getContext('2d')!) as CanvasRenderingContext2D; x.setTransform(dpr, 0, 0, dpr, 0, 0);
        x.fillStyle = bg; x.fillRect(0, 0, w, h);
        const k = Math.abs(horiz ? kx : ky), step = stepFor(k), minor = step / (step % 5 === 0 ? 5 : 2);
        const from = horiz ? p0.x : p0.y, to = from + len / (horiz ? kx : ky);
        const lo = Math.min(from, to), hi = Math.max(from, to);
        // selection extent
        if (sel) { x.fillStyle = 'rgba(14,165,154,.18)'; const a = horiz ? sx(sel.x) : sy(sel.y), b = horiz ? sx(sel.x + sel.width) : sy(sel.y + sel.height); if (horiz) x.fillRect(Math.min(a, b), 0, Math.abs(b - a), R); else x.fillRect(0, Math.min(a, b), R, Math.abs(b - a)); }
        x.strokeStyle = ink; x.fillStyle = ink; x.lineWidth = 1; x.textBaseline = 'top';
        x.font = '9.5px ui-monospace, monospace';
        x.beginPath();
        for (let v = Math.floor(lo / minor) * minor; v <= hi; v += minor) {
          const s = Math.round(horiz ? sx(v) : sy(v)) + .5, major = Math.abs(v / step - Math.round(v / step)) < 1e-6, tick = major ? R * .55 : R * .25;
          if (horiz) { x.moveTo(s, R); x.lineTo(s, R - tick); } else { x.moveTo(R, s); x.lineTo(R - tick, s); }
          if (major) {
            const label = String(Math.round(v));
            if (horiz) x.fillText(label, s + 3, 2);
            else { x.save(); x.translate(2, s + 3); x.rotate(Math.PI / 2); x.translate(0, -9); x.fillText(label, 0, 0); x.restore(); }
          }
        }
        x.stroke();
        x.strokeStyle = line; x.beginPath(); if (horiz) { x.moveTo(0, R - .5); x.lineTo(w, R - .5); } else { x.moveTo(R - .5, 0); x.lineTo(R - .5, h); } x.stroke();
        // cursor marker
        const cur = cursor.current;
        if (cur) { x.strokeStyle = '#d8442f'; x.beginPath(); if (horiz) { x.moveTo(cur.x + .5, 0); x.lineTo(cur.x + .5, R); } else { x.moveTo(0, cur.y + .5); x.lineTo(R, cur.y + .5); } x.stroke(); }
        if (off) { const v = c.getContext('2d')!; v.setTransform(1, 0, 0, 1, 0, 0); v.drawImage(off, 0, 0); }
      };
      draw(top.current, true); draw(left.current, false);
    });
    return () => { off(); host.removeEventListener('pointermove', onMove); host.removeEventListener('pointerleave', onLeave); };
  }, [showRulers]);

  /* ---------- dragging (create from ruler, move existing) ---------- */
  const planeAt = (cx: number, cy: number) => A.env.renderer?.screenToPlane(cx, cy) ?? null;
  const overRuler = (cx: number, cy: number, axis: Guide['axis']) => {
    const hb = A.env.renderer?.canvasRect(); if (!hb || !showRulers) return false;
    return axis === 'y' ? cy - hb.top < R + 4 : cx - hb.left < R + 4;
  };
  const begin = (e: RPointerEvent, axis: Guide['axis'], id?: string) => {
    e.preventDefault(); e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const p = planeAt(e.clientX, e.clientY); if (!p) return;
    setDrag({ id, axis, pos: axis === 'x' ? p.x : p.y, overRuler: !id });
  };
  const move = (e: RPointerEvent) => {
    if (!drag) return;
    const p = planeAt(e.clientX, e.clientY); if (!p) return;
    let pos = drag.axis === 'x' ? p.x : p.y;
    if (st().settings.snap && !e.altKey) pos = Math.round(pos / 10) * 10;
    setDrag({ ...drag, pos, overRuler: overRuler(e.clientX, e.clientY, drag.axis) });
  };
  const end = () => {
    if (!drag) return;
    const pid = st().pageId;
    if (drag.id) st().run(drag.overRuler ? removeGuide(pid, drag.id) : moveGuide(pid, drag.id, drag.pos));
    else if (!drag.overRuler) st().run(addGuide(pid, drag.axis, drag.pos));
    setDrag(null);
  };

  if (present) return null;
  const shown = guides.map((g) => (drag?.id === g.id ? { ...g, pos: drag.pos } : g));
  return (
    <>
      <svg ref={svg} className="guides-layer" aria-hidden={!guides.length}>
        {shown.map((g) => (
          <g key={g.id} data-axis={g.axis} data-pos={g.pos} className={'guide' + (drag?.id === g.id ? ' drag' : '') + (drag?.id === g.id && drag.overRuler ? ' del' : '')}>
            <line className="hit" onPointerDown={(e) => begin(e, g.axis, g.id)} onPointerMove={move} onPointerUp={end} onPointerCancel={() => setDrag(null)} onDoubleClick={() => st().run(removeGuide(st().pageId, g.id))} style={{ cursor: g.axis === 'x' ? 'ew-resize' : 'ns-resize' }}><title>{`Guide ${g.axis === 'x' ? 'x' : 'y'} = ${Math.round(g.pos)} — drag to move, drag onto a ruler or double-click to delete`}</title></line>
            <line className="vis" />
            <text>{Math.round(g.pos)}</text>
          </g>
        ))}
        {drag && !drag.id && !drag.overRuler && <g data-axis={drag.axis} data-pos={drag.pos} className="guide drag"><line className="vis" /><text>{Math.round(drag.pos)}</text></g>}
      </svg>
      {showRulers && <>
        <canvas ref={top} className="ruler top" aria-label={t('Horizontal ruler — drag down to add a guide')} onPointerDown={(e) => begin(e, 'y')} onPointerMove={move} onPointerUp={end} />
        <canvas ref={left} className="ruler left" aria-label={t('Vertical ruler — drag right to add a guide')} onPointerDown={(e) => begin(e, 'x')} onPointerMove={move} onPointerUp={end} />
        <button type="button" className="ruler-corner" title={t('Hide rulers') + (registry.keysFor('rulers') ? ' (' + prettyKeys(registry.keysFor('rulers')!) + ')' : '')} aria-label={t('Hide rulers')} onClick={() => runCommand('rulers')}><Icon name="close" size={11} /></button>
      </>}
    </>
  );
}
