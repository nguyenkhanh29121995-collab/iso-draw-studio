/** v1.36 — the simulation's words (call names riding with their packet, the answer travelling back,
 *  status chips where a call lands) painted on a 2D canvas, for the exported video. On screen they are
 *  DOM elements over the 3D canvas (SimOverlay › SimTags), which a recording does not see. Same look:
 *  a white tag with a dot in the flow's colour, a dashed tag for the reply, a coloured chip that rises
 *  and fades for the status; tags in the same place stack instead of overlapping. */
import type { SimTag } from './simLayer';

export const STATUS_FILL: Record<SimTag['tone'], string> = { ok: '#1f9d55', fail: '#d8442f', queued: '#c98a12', info: '#4a5568' };

/** Where each tag goes: status chips first, then from the bottom up; a tag that would overlap one
 *  already placed moves just above it (at most six times). Shared by the screen and the video. */
export function stackTags<T extends { kind: SimTag['kind']; x: number; y: number }>(tags: T[], size: (t: T) => { w: number; h: number }, lift: (t: T) => number) {
  const order = [...tags].sort((a, b) => (a.kind === 'status' ? 0 : 1) - (b.kind === 'status' ? 0 : 1) || b.y - a.y);
  const placed: { l: number; r: number; t: number; b: number }[] = [];
  return order.map((g) => {
    const { w, h } = size(g);
    let y = g.y - lift(g);
    for (let i = 0; i < 6; i++) {
      const hit = placed.find((o) => g.x - w / 2 < o.r && g.x + w / 2 > o.l && y - h < o.b && y > o.t);
      if (!hit) break;
      y = hit.t - 3;
    }
    placed.push({ l: g.x - w / 2, r: g.x + w / 2, t: y - h, b: y });
    return { tag: g, x: g.x, y, w, h };
  });
}

/** How a status chip moves over its life: rises up to 18 px, pops in over 160 ms, fades in its last quarter. */
export function statusMotion(age: number) {
  const rise = Math.min(1, age / 1400);
  return { lift: rise * 18, opacity: rise < .75 ? 1 : 1 - (rise - .75) / .25, scale: age < 160 ? .7 + age / 160 * .3 : 1 };
}

/** Paint the tags (screen px of the 3D view) on `ctx`, scaled by `scale` (video px per screen px). */
export function paintSimTags(ctx: CanvasRenderingContext2D, tags: (SimTag & { x: number; y: number })[], scale = 1) {
  if (!tags.length) return;
  ctx.save();
  ctx.scale(scale, scale);
  const font = (g: SimTag) => `600 ${g.kind === 'status' ? 12 : 11}px ui-sans-serif, system-ui, sans-serif`;
  const size = (g: SimTag) => {
    ctx.font = font(g);
    const text = ctx.measureText(g.text).width;
    return g.kind === 'status' ? { w: text + 18, h: 22 } : { w: text + 14 + (g.kind === 'call' ? 12 : 0), h: 19 };
  };
  for (const p of stackTags(tags, size, (g) => g.kind === 'status' ? statusMotion(g.age).lift : 0)) {
    const g = p.tag;
    const m = g.kind === 'status' ? statusMotion(g.age) : { opacity: 1, scale: 1 };
    if (m.opacity <= 0) continue;
    ctx.save();
    ctx.globalAlpha = m.opacity;
    // the tag's anchor is its bottom middle (CSS: translate(-50%, -100%))
    ctx.translate(p.x, p.y);
    if (m.scale !== 1) ctx.scale(m.scale, m.scale);
    const l = -p.w / 2, t = -p.h;
    ctx.beginPath();
    ctx.roundRect?.(l, t, p.w, p.h, g.kind === 'status' ? p.h / 2 : 6) ?? ctx.rect(l, t, p.w, p.h);
    if (g.kind === 'status') { ctx.fillStyle = STATUS_FILL[g.tone]; ctx.fill(); }
    else {
      ctx.shadowColor = 'rgba(0, 0, 0, .14)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
      ctx.fillStyle = '#fbf9f4'; ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = g.color; ctx.globalAlpha = m.opacity * .7; ctx.lineWidth = 1;
      if (g.kind === 'reply') ctx.setLineDash([3, 2]);
      ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = m.opacity;
    }
    let x = l + (g.kind === 'status' ? 9 : 7);
    if (g.kind === 'call') { ctx.fillStyle = g.color; ctx.beginPath(); ctx.arc(x + 3.5, t + p.h / 2, 3.5, 0, Math.PI * 2); ctx.fill(); x += 12; }
    ctx.font = font(g);
    ctx.fillStyle = g.kind === 'status' ? '#fff' : '#2b2a27';
    ctx.textBaseline = 'middle';
    ctx.fillText(g.text, x, t + p.h / 2 + .5);
    ctx.restore();
  }
  ctx.restore();
}
