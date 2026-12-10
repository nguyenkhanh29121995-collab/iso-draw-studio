/** v1.35.2 — the simulation/timeline panel has one height for both tabs (switching tabs must not move
 *  the tab bar). It is the timeline's saved height (`isodraw.timeline.layout`), which both tabs read
 *  when they open and write when it is dragged. */
const KEY = 'isodraw.timeline.layout';
export const MOTION_MIN_H = 220;
export const MOTION_DEFAULT_H = 360;
export const clampMotionHeight = (h: number) => Math.round(Math.max(MOTION_MIN_H, Math.min(Math.max(MOTION_MIN_H, (typeof innerHeight === 'number' ? innerHeight : 900) * .7), h)));
export function readMotionHeight(): number {
  try { const h = Number(JSON.parse(localStorage.getItem(KEY) || '{}').height); return clampMotionHeight(h || MOTION_DEFAULT_H); }
  catch { return MOTION_DEFAULT_H; }
}
export function writeMotionHeight(height: number) {
  try { const saved = JSON.parse(localStorage.getItem(KEY) || '{}'); localStorage.setItem(KEY, JSON.stringify({ ...saved, height })); } catch { /* private browsing */ }
}
