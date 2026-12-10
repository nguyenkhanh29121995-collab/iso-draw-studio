/** Paint the DOM label layer (CSS2D labels, badges, connector labels) onto a 2D canvas the way
 *  the browser shows it: each label keeps its own CSS transform (the projected face matrix in 3D),
 *  its box (background, border, radius) and every word exactly where layout put it.
 *
 *  Used by PNG export and by video capture. Rasterising the DOM through an SVG <foreignObject>
 *  is not an option: Chrome marks the canvas as tainted, so toBlob() and captureStream() fail. */

interface Box { x: number; y: number; w: number; h: number; bg: string; border: number; borderColor: string; radius: number; alpha: number }
interface Word { x: number; y: number; h: number; text: string; font: string; color: string; alpha: number; underline: boolean; spacing: string; shadow: ReturnType<typeof parseShadow> }
interface Job { m: DOMMatrix; w: number; h: number; clip: boolean; boxes: Box[]; words: Word[] }

const visibleColor = (c: string) => !!c && c !== 'transparent' && !/rgba\([^)]*,\s*0(\.0+)?\)$/.test(c);

/** The element's full CSS transform as one matrix: transform-origin, then the individual
 *  `translate`, `rotate` and `scale` properties (labels are nudged with `translate`), then `transform`. */
function cssMatrix(node: HTMLElement): DOMMatrix {
  const cs = getComputedStyle(node);
  const [ox, oy] = cs.transformOrigin.split(' ').map((v) => parseFloat(v) || 0);
  const m = new DOMMatrix().translate(ox, oy);
  if (cs.translate && cs.translate !== 'none') {
    const [tx = '0', ty = '0'] = cs.translate.split(/\s+/);
    const len = (v: string, size: number) => v.endsWith('%') ? parseFloat(v) / 100 * size : parseFloat(v) || 0;
    m.translateSelf(len(tx, node.offsetWidth), len(ty, node.offsetHeight));
  }
  if (cs.rotate && cs.rotate !== 'none') {
    const r = /(-?[\d.]+)(deg|rad|turn)\s*$/.exec(cs.rotate);
    const axis = cs.rotate.trim().split(/\s+/);
    const aroundZ = axis.length === 1 || axis[0] === 'z' || (axis.length === 4 && parseFloat(axis[0]) === 0 && parseFloat(axis[1]) === 0);
    if (r && aroundZ) m.rotateSelf(r[2] === 'deg' ? +r[1] : r[2] === 'rad' ? +r[1] * 180 / Math.PI : +r[1] * 360);
  }
  if (cs.scale && cs.scale !== 'none') {
    const [sx, sy] = cs.scale.split(/\s+/).map(Number);
    m.scaleSelf(sx || 1, Number.isFinite(sy) ? sy : sx || 1);
  }
  if (cs.transform && cs.transform !== 'none') m.multiplySelf(new DOMMatrix(cs.transform));
  return m.translateSelf(-ox, -oy);
}

function chainOpacity(el: Element, stop: Element): number {
  let a = 1;
  for (let n: Element | null = el; n && n !== stop; n = n.parentElement) a *= parseFloat(getComputedStyle(n).opacity);
  return Number.isFinite(a) ? a : 1;
}

/** First text-shadow only ("rgb(…) 1px 1px 2px"). */
function parseShadow(v: string): { color: string; x: number; y: number; blur: number } | null {
  if (!v || v === 'none') return null;
  const first = v.split(/,(?![^(]*\))/)[0];
  const color = /(rgba?\([^)]*\)|#[0-9a-f]{3,8}|[a-z]+)/i.exec(first)?.[1] ?? 'rgba(0,0,0,.4)';
  const nums = first.replace(color, '').trim().split(/\s+/).map((n) => parseFloat(n) || 0);
  return { color, x: nums[0] ?? 0, y: nums[1] ?? 0, blur: nums[2] ?? 0 };
}

const caseOf = (text: string, tt: string) => tt === 'uppercase' ? text.toUpperCase() : tt === 'lowercase' ? text.toLowerCase()
  : tt === 'capitalize' ? text.replace(/(^|\s)(\S)/g, (_, a: string, b: string) => a + b.toUpperCase()) : text;

export function paintLabels(ctx: CanvasRenderingContext2D, layer: HTMLElement, scale: number): number {
  const wrappers = Array.from(layer.children) as HTMLElement[];
  const roots: { wrap: HTMLElement; el: HTMLElement }[] = [];
  for (const wrap of wrappers) {
    const el = wrap.firstElementChild as HTMLElement | null;
    if (!el || wrap.style.display === 'none') continue;
    const ws = getComputedStyle(wrap), es = getComputedStyle(el);
    if (ws.visibility === 'hidden' || es.visibility === 'hidden' || ws.display === 'none' || es.display === 'none') continue;
    roots.push({ wrap, el });
  }
  // 1) read every transform first (no style writes in between: one layout pass)
  const layerMatrix = cssMatrix(layer);
  const mats = roots.map(({ wrap, el }) => new DOMMatrix(layerMatrix.toString()).translate(wrap.offsetLeft, wrap.offsetTop).multiply(cssMatrix(wrap))
    .translate(el.offsetLeft, el.offsetTop).multiply(cssMatrix(el)));
  // 2) neutralise transforms so every box can be measured in the label's own, untransformed space
  const saved = roots.map(({ wrap, el }) => [wrap.style.cssText, el.style.cssText] as const);
  for (const { wrap, el } of roots) for (const n of [wrap, el]) {
    n.style.setProperty('transform', 'none', 'important'); n.style.setProperty('rotate', 'none', 'important');
    n.style.setProperty('translate', 'none', 'important'); n.style.setProperty('scale', 'none', 'important');
  }
  const jobs: Job[] = [];
  try {
    roots.forEach(({ el }, i) => {
      const base = el.getBoundingClientRect();
      if (!base.width || !base.height) return;
      const job: Job = { m: mats[i], w: base.width, h: base.height, clip: getComputedStyle(el).overflow !== 'visible', boxes: [], words: [] };
      for (const node of [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))]) {
        if (node.classList.contains('lgrip')) continue; // editing handle, not part of the label
        const cs = getComputedStyle(node);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        const bw = parseFloat(cs.borderTopWidth) || 0;
        if (!visibleColor(cs.backgroundColor) && !(bw && visibleColor(cs.borderTopColor))) continue;
        const r = node.getBoundingClientRect(); if (!r.width || !r.height) continue;
        job.boxes.push({ x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height, bg: cs.backgroundColor, border: bw, borderColor: cs.borderTopColor,
          radius: Math.min(r.height / 2, r.width / 2, parseFloat(cs.borderTopLeftRadius) || 0), alpha: chainOpacity(node, layer) });
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
        const parent = t.parentElement; if (!parent || !t.data.trim() || parent.closest('.lgrip')) continue;
        const cs = getComputedStyle(parent);
        if (cs.visibility === 'hidden') continue;
        const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const alpha = chainOpacity(parent, layer), underline = cs.textDecorationLine.includes('underline');
        const spacing = cs.letterSpacing, shadow = parseShadow(cs.textShadow), tt = cs.textTransform;
        // word by word: each piece is drawn exactly where the browser wrapped it
        for (const m of t.data.matchAll(/\S+/g)) {
          range.setStart(t, m.index!); range.setEnd(t, m.index! + m[0].length);
          const rects = Array.from(range.getClientRects());
          if (rects.length <= 1) {
            const r = rects[0] ?? range.getBoundingClientRect(); if (!r.width) continue;
            job.words.push({ x: r.left - base.left, y: r.top - base.top, h: r.height, text: caseOf(m[0], tt), font, color: cs.color, alpha, underline, spacing, shadow });
          } else {
            // a long word broken across lines: place it character by character
            for (let k = 0; k < m[0].length; k++) {
              range.setStart(t, m.index! + k); range.setEnd(t, m.index! + k + 1);
              const r = range.getBoundingClientRect(); if (!r.width) continue;
              job.words.push({ x: r.left - base.left, y: r.top - base.top, h: r.height, text: caseOf(m[0][k], tt), font, color: cs.color, alpha, underline, spacing, shadow });
            }
          }
        }
      }
      jobs.push(job);
    });
  } finally {
    roots.forEach(({ wrap, el }, i) => { wrap.style.cssText = saved[i][0]; el.style.cssText = saved[i][1]; });
  }
  // 3) paint
  for (const job of jobs) {
    ctx.save();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.transform(job.m.a, job.m.b, job.m.c, job.m.d, job.m.e, job.m.f);
    for (const b of job.boxes) {
      ctx.globalAlpha = b.alpha;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(b.x, b.y, b.w, b.h, b.radius); else ctx.rect(b.x, b.y, b.w, b.h);
      if (visibleColor(b.bg)) { ctx.fillStyle = b.bg; ctx.fill(); }
      if (b.border && visibleColor(b.borderColor)) { ctx.lineWidth = b.border; ctx.strokeStyle = b.borderColor; ctx.stroke(); }
    }
    if (job.clip) { ctx.beginPath(); ctx.rect(0, 0, job.w, job.h); ctx.clip(); }
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    for (const w of job.words) {
      ctx.globalAlpha = w.alpha; ctx.font = w.font; ctx.fillStyle = w.color;
      const lc = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
      if ('letterSpacing' in lc) lc.letterSpacing = w.spacing && w.spacing !== 'normal' ? w.spacing : '0px';
      if (w.shadow) {
        // shadows ignore the canvas transform: scale them by the label's on-screen size
        const k = scale * Math.hypot(job.m.a, job.m.b);
        ctx.shadowColor = w.shadow.color; ctx.shadowOffsetX = w.shadow.x * k; ctx.shadowOffsetY = w.shadow.y * k; ctx.shadowBlur = w.shadow.blur * k;
      } else { ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; }
      const mt = ctx.measureText(w.text);
      const asc = mt.fontBoundingBoxAscent ?? mt.actualBoundingBoxAscent, desc = mt.fontBoundingBoxDescent ?? mt.actualBoundingBoxDescent;
      const baseline = w.y + (w.h - (asc + desc)) / 2 + asc;
      ctx.fillText(w.text, w.x, baseline);
      if (w.underline) { ctx.shadowColor = 'transparent'; ctx.fillRect(w.x, baseline + 1.5, mt.width, Math.max(1, parseFloat(w.font.split(' ')[2]) / 14)); }
    }
    ctx.restore();
  }
  return jobs.length;
}
