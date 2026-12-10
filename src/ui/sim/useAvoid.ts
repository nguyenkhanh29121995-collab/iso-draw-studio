/** v1.33 — cards over the canvas keep out of each other's way. A corner card (the numbers in the top
 *  left, the step guide in the top right) checks a few times a second where the panels are (the
 *  simulation panel and the timeline, which the user can move and resize): a panel over the card's
 *  corner pushes the card down below it, and a panel under the card caps the card's height so the
 *  card ends above it. A card the user moved by hand keeps its place; only its height is capped. */
import { useEffect, type RefObject } from 'react';

const OBSTACLES = '.sim-panel, .timeline-body';
const GAP = 8;

/** dx: a sideways shift (v1.34) — past a tall panel docked on the left (+) or the right (−) */
export interface Room { top: number; maxHeight?: number; dx: number }

/** Where a card that wants to sit at `want` (px from the canvas top) can go, given the panels.
 *  Rects are relative to the canvas. Exported for tests. */
export function roomFor(card: { left: number; right: number; height: number }, want: number, stageH: number,
  panels: { left: number; right: number; top: number; bottom: number }[], fixed = false, stageW = Infinity): Room {
  // tall panels (docked on a side) push the card sideways, not down
  const tall = (p: { top: number; bottom: number }) => p.bottom - p.top > stageH * .6;
  let dx = 0;
  if (!fixed) for (const p of panels) if (tall(p) && p.right > card.left + dx && p.left < card.right + dx) {
    const onLeft = (p.left + p.right) / 2 < stageW / 2;
    dx = onLeft ? p.right + GAP - card.left : p.left - GAP - card.right;
  }
  card = { ...card, left: card.left + dx, right: card.right + dx };
  const across = panels.filter((p) => !tall(p) && p.right > card.left && p.left < card.right);
  let top = want;
  if (!fixed) {
    // panels in the upper half that cover the card's corner: go below them (several may stack)
    for (let moved = true, k = 0; moved && k < 4; k++) {
      moved = false;
      for (const p of across) if (p.top < stageH / 2 && p.top < top + Math.min(card.height, 60) && p.bottom > top - GAP) { top = p.bottom + GAP; moved = true; }
    }
  }
  const below = across.filter((p) => p.top >= top).map((p) => p.top);
  const floor = below.length ? Math.min(...below) - GAP : undefined;
  return { top: Math.round(top), maxHeight: floor !== undefined ? Math.max(80, Math.round(floor - top)) : undefined, dx: Math.round(dx) };
}

export function useAvoid(ref: RefObject<HTMLElement | null>, want: number, opts: { fixed?: () => boolean; cap?: boolean } = {}) {
  useEffect(() => {
    let last = '', applied = 0;
    const tick = () => {
      const el = ref.current, stage = el?.closest<HTMLElement>('.stage'); if (!el || !stage) return;
      const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
      // the card's own place across the canvas (a moved card counts where it is now), without the
      // sideways shift this hook applied last time
      const card = { left: r.left - s.left - applied, right: r.right - s.left - applied, height: el.scrollHeight || r.height };
      const panels = [...stage.querySelectorAll<HTMLElement>(OBSTACLES)].map((p) => p.getBoundingClientRect())
        .filter((p) => p.width && p.height).map((p) => ({ left: p.left - s.left, right: p.right - s.left, top: p.top - s.top, bottom: p.bottom - s.top }));
      const room = roomFor(card, want, s.height, panels, opts.fixed?.(), s.width);
      const key = `${room.top}|${room.maxHeight ?? ''}|${room.dx}`;
      if (key === last) return;
      last = key;
      el.style.setProperty('--avoid-top', `${room.top}px`);
      el.style.setProperty('--avoid-dx', `${room.dx}px`); applied = room.dx;
      if (opts.cap !== false && room.maxHeight !== undefined) el.style.setProperty('--avoid-maxh', `${room.maxHeight}px`);
      else el.style.removeProperty('--avoid-maxh');
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [ref, want]); // eslint-disable-line react-hooks/exhaustive-deps
}
