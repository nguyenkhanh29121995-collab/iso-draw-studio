/** How much of the canvas the panels cover, per side, in CSS pixels.
 *
 *  The shape library, the Format panel, the timeline and the simulation dock all float over the
 *  drawing. Fit and the step camera frame the diagram inside what is left, so nothing important
 *  ends up behind glass. Kept out of CanvasView so the state layer can read it without importing
 *  a React component.
 */
export interface CanvasInset { left: number; top: number; right: number; bottom: number }

// v1.29: the simulation's guide card and its row of numbers float over the canvas too
const PANELS = '.work > .side, .work > .lib, .timeline-body, .sim-panel, .sim-guide, .sim-tl';

export function canvasInset(host: HTMLElement): CanvasInset {
  return canvasInsets(host)[0];
}

/** The ways to keep clear of the panels (v1.31). A card in a corner — the step guide in the top
 *  right — can be stepped around sideways (keep left of it) or downwards (keep below it); which is
 *  better depends on the drawing's shape, so both are offered and Fit keeps the one that lets the
 *  drawing be largest. The first one is the classic side-by-side answer. */
export function canvasInsets(host: HTMLElement): CanvasInset[] {
  const sr = host.getBoundingClientRect();
  let left = 0, right = 0, top = 0, bottom = 0;
  const corners: DOMRect[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(PANELS)) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
    const ix = Math.min(r.right, sr.right) - Math.max(r.left, sr.left);
    const iy = Math.min(r.bottom, sr.bottom) - Math.max(r.top, sr.top);
    if (ix <= 1 || iy <= 1) continue;
    // a card in a corner (on phones the guide is a sheet across the bottom: handled below as one)
    if (el.matches('.sim-guide') && r.height < sr.height * .7 && r.width < sr.width * 0.8) { corners.push(r); continue; }
    // the simulation panel and the timeline are docked along the bottom — also when a floating side
    // panel leaves them less than the whole width (tablets). Since v1.32.1 the simulation panel can be moved:
    // moved into the upper half it keeps the drawing below it instead of above it
    if (el.matches('.sim-panel, .timeline-body')) {
      // v1.34: docked on a side (tall): the drawing keeps beside it
      if (r.height > sr.height * .6) { if (r.left + r.width / 2 < sr.left + sr.width / 2) left = Math.max(left, r.right - sr.left); else right = Math.max(right, sr.right - r.left); }
      else if (r.top + r.height / 2 < sr.top + sr.height / 2) top = Math.max(top, r.bottom - sr.top);
      else bottom = Math.max(bottom, sr.bottom - r.top);
    }
    else if (r.width >= sr.width * 0.8 && r.top - sr.top < sr.height * .3) top = Math.max(top, r.bottom - sr.top);   // a strip along the top
    else if (r.width >= sr.width * 0.8) bottom = Math.max(bottom, sr.bottom - r.top);   // a bottom sheet
    else if (r.height < sr.height * .2 && r.top - sr.top < 80) top = Math.max(top, r.bottom - sr.top);    // a short row near the top (the numbers)
    else if (r.left + r.width / 2 > sr.left + sr.width / 2) right = Math.max(right, sr.right - r.left);
    else left = Math.max(left, r.right - sr.left);
  }
  const bar = host.querySelector<HTMLElement>('.sbar')?.offsetHeight ?? 0;
  bottom = Math.max(bottom, bar);
  const side = { left, top, right, bottom }, below = { left, top, right, bottom };
  // which side a corner card is on is judged against what the panels leave free, not the whole
  // canvas: on a tablet the Format panel floats over the right part, and a card in the free part's
  // right corner sits left of the canvas's own middle (v1.31)
  const mid = sr.left + left + (sr.width - left - right) / 2;
  for (const r of corners) {
    if (r.left + r.width / 2 > mid) side.right = Math.max(side.right, sr.right - r.left);
    else side.left = Math.max(side.left, r.right - sr.left);
    below.top = Math.max(below.top, r.bottom - sr.top);
  }
  return corners.length ? [side, below] : [side];
}
