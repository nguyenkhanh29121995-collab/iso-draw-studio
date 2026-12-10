/** v1.32.1 — a card over the canvas (the simulation panel, the step guide) that the user can move
 *  out of the way: drag its handle or an empty part of its header, or focus the handle and use the
 *  arrow keys (Shift: bigger steps). Double-click or Home puts it back. The offset is remembered
 *  per card in this browser (not in the document) and the card is kept inside the canvas, also when
 *  the canvas resizes, so it can never be lost off screen. */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';

export interface Offset { x: number; y: number }
const ZERO: Offset = { x: 0, y: 0 };
const KEY = (id: string) => `isodraw.float.${id}`;
const load = (id: string): Offset => {
  try { const v = JSON.parse(localStorage.getItem(KEY(id)) ?? 'null'); if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) return { x: v.x, y: v.y }; } catch { /* storage blocked */ }
  return ZERO;
};
const save = (id: string, o: Offset) => {
  try { if (!o.x && !o.y) localStorage.removeItem(KEY(id)); else localStorage.setItem(KEY(id), JSON.stringify(o)); } catch { /* storage blocked */ }
};

/** Clamp an offset so the card (its rect without the offset = `home`) stays inside `area`: wholly when
 *  it fits; a card wider or taller than the canvas keeps its left edge and its header in view, so its
 *  handle can always be reached. */
export function clampOffset(o: Offset, home: { left: number; top: number; width: number; height: number }, area: { left: number; top: number; width: number; height: number }): Offset {
  const range = (start: number, size: number, aStart: number, aSize: number): [number, number] => {
    const lo = aStart - start, hi = aStart + aSize - start - size;
    return lo <= hi ? [lo, hi] : [lo, lo]; // too big: pinned to the start edge (left / top)
  };
  const [x0, x1] = range(home.left, home.width, area.left, area.width), [y0, y1] = range(home.top, home.height, area.top, area.height);
  return { x: Math.round(Math.max(x0, Math.min(x1, o.x))), y: Math.round(Math.max(y0, Math.min(y1, o.y))) };
}

/** Elements inside a header that keep their own click: the drag starts only from the rest. */
const INTERACTIVE = 'button:not([data-drag-handle]), a, input, select, textarea, label, summary, [role="tab"], [contenteditable="true"]';

export interface FloatOptions {
  /** v1.32.2: the card's width can be dragged from its left and right edges (px); undefined = not resizable */
  minWidth?: number;
  /** a width saved by an older version, used when this card has none of its own yet */
  legacyWidth?: number;
  /** v1.34: false for a docked card (top, left, right): it keeps its place, only its width changes */
  movable?: boolean;
}

const loadWidth = (id: string): number | undefined => {
  try { const v = Number(localStorage.getItem(KEY(id) + '.w')); return Number.isFinite(v) && v > 0 ? Math.round(v) : undefined; } catch { return undefined; }
};
const saveWidth = (id: string, w: number | undefined) => {
  try { if (w === undefined) localStorage.removeItem(KEY(id) + '.w'); else localStorage.setItem(KEY(id) + '.w', String(Math.round(w))); } catch { /* storage blocked */ }
};

/** Follow one pointer until it is released, wherever that happens: listeners on the window (not only
 *  on the element, whose pointer capture can be lost — a touch gesture, a window that loses focus),
 *  and Escape or the window losing focus cancel the gesture (v1.34). */
function track(e: { pointerId: number; currentTarget: EventTarget }, move: (ev: PointerEvent) => void, end: (cancelled: boolean) => void) {
  const el = e.currentTarget as HTMLElement;
  try { el.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
  let done = false;
  const finish = (cancelled: boolean) => {
    if (done) return; done = true;
    window.removeEventListener('pointermove', onMove, true); window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onCancel, true); window.removeEventListener('keydown', onKey, true); window.removeEventListener('blur', onCancel);
    try { el.releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
    end(cancelled);
  };
  const onMove = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) move(ev); };
  const onUp = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) finish(false); };
  const onCancel = () => finish(true);
  const onKey = (ev: globalThis.KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(true); } };
  window.addEventListener('pointermove', onMove, true); window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onCancel, true); window.addEventListener('keydown', onKey, true); window.addEventListener('blur', onCancel);
}

export function useFloatDrag(id: string, enabled = true, opts: FloatOptions = {}) {
  const ref = useRef<HTMLElement | null>(null);
  const resizable = opts.minWidth !== undefined;
  const movable = opts.movable !== false;
  const [width, setWidth] = useState<number | undefined>(() => (resizable ? loadWidth(id) ?? opts.legacyWidth : undefined));
  const widthRef = useRef(width); widthRef.current = width;
  // where the user put the card (saved), and where it is shown: the same, pulled inside the canvas
  // when the card or the canvas is too small for it right now — so a card that grows for a moment
  // (a form opening) and shrinks again goes back to the place the user chose
  const wanted = useRef<Offset>(enabled && movable ? load(id) : ZERO);
  const [offset, setOffset] = useState<Offset>(wanted.current);
  const [dragging, setDragging] = useState(false);
  const shown = useRef(offset); shown.current = offset;

  const area = () => (ref.current?.closest('.stage') ?? ref.current?.parentElement)?.getBoundingClientRect();
  /** where the card is laid out before it is moved: offsetLeft/Top ignore `translate`, so this is
   *  right even between a new offset being chosen and React drawing it */
  const home = () => {
    const el = ref.current; if (!el) return undefined;
    const parent = el.offsetParent as HTMLElement | null;
    const p = parent?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return { left: p.left + (parent?.clientLeft ?? 0) + el.offsetLeft, top: p.top + (parent?.clientTop ?? 0) + el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
  };
  const show = useCallback(() => {
    const h = home(), a = area(), w = wanted.current;
    const next = h && a ? clampOffset(w, h, a) : w;
    if (next.x !== shown.current.x || next.y !== shown.current.y) { shown.current = next; setOffset(next); }
    return next;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** the user moved the card: what they see becomes what they want */
  const place = useCallback((o: Offset, persist = true) => {
    wanted.current = o;
    const next = show();
    wanted.current = next;
    if (persist) save(id, next);
  }, [id, show]);

  // docked (not movable): no offset at all; movable again: the place saved for it comes back
  useEffect(() => { wanted.current = enabled && movable ? load(id) : ZERO; show(); }, [enabled, movable, id]); // eslint-disable-line react-hooks/exhaustive-deps
  // the canvas or the card changed size: show the wanted place again, as far as it fits
  useEffect(() => {
    if (!enabled || typeof ResizeObserver === 'undefined') return;
    const el = ref.current, stage = el?.closest('.stage'); if (!el) return;
    const ro = new ResizeObserver(() => { show(); });
    ro.observe(el); if (stage) ro.observe(stage);
    show();
    return () => ro.disconnect();
  }, [enabled, show]);

  const onPointerDown = (e: RPointerEvent<HTMLElement>) => {
    // the handle sits inside the header: when it already started the drag, the header leaves it alone
    if (!enabled || !movable || e.button !== 0 || !ref.current || e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    if (target.closest(INTERACTIVE) && !target.closest('[data-drag-handle]')) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, start = shown.current;
    let moved = false;
    track(e, (ev) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) { moved = true; setDragging(true); }
      place({ x: start.x + dx, y: start.y + dy }, false);
    }, (cancelled) => {
      if (!moved) return;
      if (cancelled) place(start, false); // Escape: back to where the drag began
      save(id, wanted.current); setDragging(false);
    });
  };
  const reset = () => place(ZERO);
  const onDoubleClick = (e: { target: EventTarget }) => { if (!(e.target as HTMLElement).closest(INTERACTIVE) || (e.target as HTMLElement).closest('[data-drag-handle]')) reset(); };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const step = e.shiftKey ? 48 : 12;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (e.key === 'Home') { e.preventDefault(); reset(); return; }
    const v = d[e.key]; if (!v || !movable) return;
    e.preventDefault(); e.stopPropagation();
    place({ x: shown.current.x + v[0], y: shown.current.y + v[1] });
  };
  /** Drag an edge: the other edge stays where it is (the card may be centred or start-aligned by its
   *  container: the offset makes up for whatever the layout does with the new width). */
  const area0 = () => area();
  const setEdge = (side: 'left' | 'right', start: { left: number; right: number }, w: number, persist: boolean) => {
    const el = ref.current, a = area0(); if (!el) return;
    // as wide as the canvas allows from the edge that stays: up to its left side when the left edge
    // is dragged, up to its right side when the right one is
    const max = a ? (side === 'left' ? start.right - a.left : a.left + a.width - start.left) : Infinity, min = Math.min(opts.minWidth ?? 0, max);
    const next = Math.round(Math.max(min, Math.min(max, w)));
    el.style.width = `${next}px`; // laid out now, so the home position below is the new one
    widthRef.current = next; setWidth(next);
    // a docked card keeps its outer edge by itself (its container is anchored there)
    if (movable) {
      const h = home(); if (!h) return;
      const x = side === 'left' ? start.right - next - h.left : start.left - h.left;
      place({ x, y: shown.current.y }, persist);
    }
    if (persist) saveWidth(id, next);
  };
  const edgeDown = (side: 'left' | 'right') => (e: RPointerEvent<HTMLElement>) => {
    if (!enabled || !resizable || e.button !== 0 || !ref.current) return;
    e.preventDefault(); e.stopPropagation();
    const r = ref.current.getBoundingClientRect(), sx = e.clientX, w0 = r.width, startOffset = shown.current, startWidth = widthRef.current;
    let moved = false;
    track(e, (ev) => {
      const dx = ev.clientX - sx;
      if (!moved && Math.abs(dx) < 2) return;
      if (!moved) { moved = true; setDragging(true); }
      setEdge(side, { left: r.left, right: r.right }, side === 'right' ? w0 + dx : w0 - dx, false);
    }, (cancelled) => {
      if (!moved) return;
      setDragging(false);
      if (cancelled) { // Escape: the width and place it had
        const el = ref.current; if (el) el.style.width = startWidth !== undefined ? `${startWidth}px` : '';
        widthRef.current = startWidth; setWidth(startWidth); place(startOffset, false);
      }
      save(id, wanted.current); saveWidth(id, widthRef.current);
    });
  };
  const resetWidth = () => {
    const el = ref.current; if (el) el.style.width = '';
    widthRef.current = undefined; setWidth(undefined); saveWidth(id, undefined);
    requestAnimationFrame(() => show());
  };
  const edgeKey = (side: 'left' | 'right') => (e: KeyboardEvent<HTMLElement>) => {
    if (!ref.current) return;
    if (e.key === 'Home') { e.preventDefault(); resetWidth(); return; }
    const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const r = ref.current.getBoundingClientRect(), step = (e.shiftKey ? 64 : 16) * d;
    // the right edge moves with → on the right handle; the left edge moves with ← on the left handle
    setEdge(side, { left: r.left, right: r.right }, side === 'right' ? r.width + step : r.width - step, true);
  };
  const edge = (side: 'left' | 'right') => ({
    onPointerDown: edgeDown(side), onKeyDown: edgeKey(side), onDoubleClick: resetWidth,
  });

  const moved = !!(offset.x || offset.y);
  const style: Record<string, string> = {};
  // `translate`, not `transform`: the cards slide in with transform animations of their own
  if (moved) style.translate = `${offset.x}px ${offset.y}px`;
  if (resizable && width !== undefined) { style.width = `${width}px`; style.maxWidth = '100%'; }
  return {
    ref, offset, moved, dragging, reset, width, resetWidth,
    style: Object.keys(style).length ? style : undefined,
    /** spread on the header: drag from its empty parts */
    header: { onPointerDown, onDoubleClick },
    /** spread on the handle button: drag, arrows, Home, double-click */
    handle: { onPointerDown, onDoubleClick, onKeyDown, 'data-drag-handle': '' as const },
    /** spread on a button at the card's left or right edge: drag to change the width, ← → , Home, double-click */
    edge,
  };
}
