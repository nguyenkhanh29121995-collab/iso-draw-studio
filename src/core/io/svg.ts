import { flowDirection } from '../flow';
import { shownColumns, visibleTableColumns, tableLayout, capTablePage } from '../tableLayout';
import { resolveBoundPage } from '../bindings';
import { fontStack } from '../fonts';
/** Vector export of a page (2D projection, draw.io-like). Also used by the HTML viewer export. */
import { resolvePlaceholders } from '../text';
import { ICONS, isSolidIconPath } from '../icons';
import { boundsOf, isNodeVisible, pageBounds, foldCollapsed } from '../model';
import { lineJumps, pointAt, routeAll, SHARED_ROUTES } from '../routing';
import { shapeDef } from '../shapes';
import type { DiagramDocument, DiagramNode, DiagramPage, Vec2 } from '../types';
import { ER_HEADS } from '../types';
import { escAttr, escText } from './xml';

export interface SvgOptions { transparent?: boolean; padding?: number; scale?: number; interactive?: boolean; flowAnimation?: boolean; vectorPrint?: boolean; /** dark theme: smart-invert the drawing on a dark page */ dark?: boolean }

const PAPER = '#f3eee3';

export function pageToSvg(page: DiagramPage, doc: DiagramDocument, o: SvgOptions = {}): { svg: string; width: number; height: number; origin: { x: number; y: number } } {
  page = capTablePage(resolveBoundPage(page, doc.dataSnapshot, doc.tokens));
  const pad = o.padding ?? 24, k = o.scale ?? 1;
  const b = pageBounds(page) ?? { x: 0, y: 0, width: 200, height: 100 };
  const W = (b.width + pad * 2) * k, H = (b.height + pad * 2) * k;
  const tx = (x: number) => Math.round((x - b.x + pad) * 100) / 100, ty = (y: number) => Math.round((y - b.y + pad) * 100) / 100;
  let defs = `<filter id="sh" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="2" dy="3" stdDeviation="3" flood-color="#2b2a27" flood-opacity=".18"/></filter>`;
  let g = '';
  const iconDefs = new Map<string, string>();
  if (!o.transparent) g += `<rect x="0" y="0" width="${W / k}" height="${H / k}" fill="${page.background.color || PAPER}"/>`;
  const visible = page.nodes.filter((n) => isNodeVisible(page, n) && n.kind !== 'group');
  let gi = 0;
  for (const n0 of visible) {
    const n = n0.text.title.includes('%') || n0.text.subtitle?.includes('%') ? { ...n0, text: { title: resolvePlaceholders(n0.text.title, n0, page, doc), subtitle: n0.text.subtitle ? resolvePlaceholders(n0.text.subtitle, n0, page, doc) : undefined } } : n0;
    const r = n.transform, x = tx(r.x), y = ty(r.y), w = r.width, h = r.height, s = n.style, def = shapeDef(n.type);
    let fill = s.fillEnabled ? (n.status === 'down' ? '#bdb6aa' : s.fill) : 'none';
    if (s.fillEnabled && s.gradient) { const id = 'gr' + gi++; defs += `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.fill}"/><stop offset="1" stop-color="${s.gradientTo}"/></linearGradient>`; fill = `url(#${id})`; }
    const stroke = s.strokeEnabled ? (n.status === 'down' ? '#d8442f' : s.stroke) : 'none';
    const dash = s.strokeDash === 'dashed' ? ' stroke-dasharray="7 5"' : s.strokeDash === 'dotted' ? ' stroke-dasharray="1.5 4" stroke-linecap="round"' : '';
    const a = `fill="${fill}" fill-opacity="${s.fillOpacity}" stroke="${stroke}" stroke-width="${s.strokeWidth}"${dash}${!o.vectorPrint && s.shadow && n.kind !== 'container' && n.kind !== 'swimlane' ? ' filter="url(#sh)"' : ''}`;
    const rot = r.rotation ? ` transform="rotate(${r.rotation} ${x + w / 2} ${y + h / 2})"` : '';
    const meta = o.interactive ? ` data-id="${escAttr(n.id)}"${n.tooltip ? ` data-tip="${escAttr(n.tooltip)}"` : ''}${n.link ? ` data-link="${escAttr(n.link)}"` : ''} style="cursor:${n.link || n.tooltip ? 'pointer' : 'default'}"` : '';
    let body = '';
    const geom = def.geom, rr = s.rounded === false ? 0 : Math.min(s.rounded && !s.radius ? Math.min(w, h) * .13 : s.radius, w / 2, h / 2);
    switch (geom) {
      case 'ellipse': case 'sphere': case 'cloud': body = geom === 'cloud' ? cloudPath(x, y, w, h, a) : `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" ${a}/>`; break;
      case 'poly': { const points = n.customPoints ?? def.poly;
        body = points?.length ? n.type === 'freehand'
          ? `<polyline points="${points.map(([px, py]) => `${x + px * w},${y + py * h}`).join(' ')}" fill="none" stroke="${stroke}" stroke-width="${s.strokeWidth}" stroke-linejoin="round" stroke-linecap="round"/>`
          : `<polygon points="${points.map(([px, py]) => `${x + px * w},${y + py * h}`).join(' ')}" ${a}/>`
          : `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${a}/>`; break; }
      case 'diamond': body = `<polygon points="${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}" ${a}/>`; break;
      case 'hexagon': body = `<polygon points="${x + w * .25},${y} ${x + w * .75},${y} ${x + w},${y + h / 2} ${x + w * .75},${y + h} ${x + w * .25},${y + h} ${x},${y + h / 2}" ${a}/>`; break;
      case 'triangle': case 'cone': case 'pyramid': body = `<polygon points="${x + w / 2},${y} ${x + w},${y + h} ${x},${y + h}" ${a}/>`; break;
      case 'parallelogram': body = `<polygon points="${x + w * .18},${y} ${x + w},${y} ${x + w * .82},${y + h} ${x},${y + h}" ${a}/>`; break;
      case 'pill': body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" ${a}/>`; break;
      case 'ring': {
        const band = Math.max(5, Math.min(w, h) / 2 * .26), rx = w / 2, ry = h / 2, ix = rx - band, iy = ry - band, cx = x + rx, cy = y + ry;
        const loop = (ax: number, ay: number) => `M${cx - ax} ${cy}a${ax} ${ay} 0 1 0 ${ax * 2} 0a${ax} ${ay} 0 1 0 ${-ax * 2} 0z`;
        body = `<path fill-rule="evenodd" d="${loop(rx, ry)}${loop(ix, iy)}" ${a}/>`; break;
      }
      case 'document': body = `<path d="M${x} ${y}h${w}v${h * .82}c${-w * .25} ${-h * .2} ${-w * .5} ${h * .25} ${-w * .75} ${h * .05}c${-w * .12} ${-h * .08} ${-w * .2} ${-h * .08} ${-w * .25} 0z" ${a}/>`; break;
      case 'note': body = `<path d="M${x} ${y}h${w - 14}l14 14v${h - 14}h${-w}z" ${a}/><path d="M${x + w - 14} ${y}v14h14" fill="none" stroke="${stroke}" stroke-width="${s.strokeWidth}"/>`; break;
      case 'arrow': body = `<polygon points="${x},${y + h * .3} ${x + w * .6},${y + h * .3} ${x + w * .6},${y} ${x + w},${y + h / 2} ${x + w * .6},${y + h} ${x + w * .6},${y + h * .7} ${x},${y + h * .7}" ${a}/>`; break;
      case 'cylinder': { const e = Math.min(14, h * .16); body = `<path d="M${x} ${y + e}v${h - 2 * e}a${w / 2} ${e} 0 0 0 ${w} 0v${-(h - 2 * e)}" ${a}/><ellipse cx="${x + w / 2}" cy="${y + e}" rx="${w / 2}" ry="${e}" ${a}/>`; break; }
      case 'lifeline': body = `<path d="M${x + w / 2} ${y}v${h}" stroke="${s.stroke}" stroke-width="${Math.max(1, s.strokeWidth)}" stroke-dasharray="8 6" fill="none"/>`; break;
      case 'text': body = ''; break;
      case 'image': { const as = n.assetId ? doc.assets[n.assetId] : undefined; body = as ? `<image x="${x}" y="${y}" width="${w}" height="${h}" href="${as.dataUrl}" preserveAspectRatio="xMidYMid slice"/><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${stroke}" stroke-width="1"/>` : `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${a}/>`; break; }
      case 'container': body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rr}" ${a.replace(/stroke-width="[^"]*"/, `stroke-width="${s.strokeWidth}"`)}${s.strokeDash === 'solid' && def.type === 'container' ? ' stroke-dasharray="7 5"' : ''}/>`; break;
      case 'swimlane': {
        body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${a}/>`;
        let off = 0; for (const l of n.lanes ?? []) {
          if (n.lanesVertical) { body += `<rect x="${x + off}" y="${y}" width="${l.size}" height="${h}" fill="none" stroke="${stroke}"/><text x="${x + off + l.size / 2}" y="${y + 18}" text-anchor="middle" font-size="12" font-weight="700" fill="${n.textStyle.color}">${escText(l.title)}</text>`; }
          else { body += `<rect x="${x}" y="${y + off}" width="${w}" height="${l.size}" fill="none" stroke="${stroke}"/><rect x="${x}" y="${y + off}" width="28" height="${l.size}" fill="${s.fill}" stroke="${stroke}"/><text transform="translate(${x + 18} ${y + off + l.size / 2}) rotate(-90)" text-anchor="middle" font-size="12" font-weight="700" fill="${n.textStyle.color}">${escText(l.title)}</text>`; }
          off += l.size;
        } break;
      }
      case 'table': {
        const cols = visibleTableColumns(n);
        const { header, row } = tableLayout(h, cols.length);
        const clip = `table-${gi++}`;
        defs += `<clipPath id="${clip}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rr}"/></clipPath>`;
        let contents = `<rect x="${x}" y="${y}" width="${w}" height="${header}" fill="${s.stroke === '#2b2a27' ? '#ece6fa' : s.stroke}"/>`;
        const inset = Math.min(10, w / 8), half = Math.max(0, w / 2 - inset);
        const text = n.textStyle;
        if (text.position !== 'hidden') {
          const titleY = y + header * (n.text.subtitle ? .32 : .5);
          contents += `<text x="${x + inset}" y="${titleY}" dominant-baseline="central" font-size="${Math.min(text.fontSize, header * (n.text.subtitle ? .45 : .85))}" font-weight="${text.weight ?? 700}" fill="${text.color}">${escText(n.text.title)}</text>`;
          if (n.text.subtitle) contents += `<text x="${x + inset}" y="${y + header * .74}" dominant-baseline="central" font-size="${Math.min(text.fontSize * .82, header * .35)}" fill="${text.color}">${escText(n.text.subtitle)}</text>`;
        }
        for (const [i, col] of cols.entries()) {
          const top = y + header + i * row;
          if (i > 0) contents += `<path d="M${x + inset} ${top}h${w - 2 * inset}" stroke="#dcd3c2"/>`;
          if (text.position === 'hidden') continue;
          const nameClip = `table-name-${gi++}`, typeClip = `table-type-${gi++}`;
          defs += `<clipPath id="${nameClip}"><rect x="${x + inset}" y="${top}" width="${half}" height="${row}"/></clipPath><clipPath id="${typeClip}"><rect x="${x + w / 2}" y="${top}" width="${half}" height="${row}"/></clipPath>`;
          const style = `y="${top + row / 2}" dominant-baseline="central" font-size="${Math.min(text.fontSize * .9, row * .85)}"`;
          const path = col.name.split('.'), depth = path.length - 1;
          const mark = col.pk ? 'PK ' : col.key === 'partition' ? 'P ' : col.key === 'sort' ? 'S ' : col.key === 'clustering' ? 'C ' : col.fk ? 'FK ' : '';
          contents += `<text x="${x + inset + depth * 10}" ${style} fill="${text.color}" clip-path="url(#${nameClip})">${depth ? '└ ' : ''}${mark}${escText(path[depth])}</text><text x="${x + w - inset}" ${style} text-anchor="end" fill="#766f61" clip-path="url(#${typeClip})">${escText(col.type)}</text>`;
        }
        const total = shownColumns(n).length;
        if (total > cols.length && text.position !== 'hidden') contents += `<rect x="${x + w - 50}" y="${y + 1}" width="49" height="${Math.max(0, header - 2)}" fill="${s.stroke === '#2b2a27' ? '#ece6fa' : s.stroke}"/><text x="${x + w - 4}" y="${y + header / 2}" dominant-baseline="central" text-anchor="end" font-size="${Math.min(10, header * .6)}" fill="${text.color}">+${total - cols.length}</text>`;
        body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rr}" ${a}/><g clip-path="url(#${clip})" font-family="${escAttr(fontStack(text.fontFamily))}"${text.italic ? ' font-style="italic"' : ''}>${contents}</g>`;
        break;
      }
      default: body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${geom === 'box' || geom === 'server' ? Math.min(rr, 3) : rr}" ${a}/>`;
    }
    if (s.glow && !o.vectorPrint) body = `<g style="filter:drop-shadow(0 0 6px ${s.glowColor})">${body}</g>`;
    if (s.glass && body) {
      // glass: translucent body plus a soft sheen over the upper half
      if (!defs.includes('id="glass"')) defs += `<linearGradient id="glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset=".5" stop-color="#fff" stop-opacity=".12"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`;
      body = `<g opacity=".72">${body}</g><rect x="${x + 2}" y="${y + 2}" width="${Math.max(0, w - 4)}" height="${Math.max(0, h * .5)}" rx="${Math.max(0, rr - 2)}" fill="url(#glass)"/>`;
    }
    if (s.sketch && body && !o.vectorPrint) {
      // hand-drawn: wobbly outlines drawn twice (like a pencil going round again) and a hachure fill
      if (!defs.includes('id="sketch"')) defs += `<filter id="sketch" x="-6%" y="-6%" width="112%" height="112%"><feTurbulence type="fractalNoise" baseFrequency=".022" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="6"/></filter>`
        + `<filter id="sketch2" x="-6%" y="-6%" width="112%" height="112%"><feTurbulence type="fractalNoise" baseFrequency=".03" numOctaves="2" seed="23"/><feDisplacementMap in="SourceGraphic" scale="5"/></filter>`;
      const solid = /^#[0-9a-f]{6}$/i.test(fill);
      let hatched = body;
      if (solid) {
        const pid = 'hach' + fill.slice(1).toLowerCase();
        const ink = shade(fill, .7);
        if (!defs.includes(`id="${pid}"`)) defs += `<pattern id="${pid}" patternUnits="userSpaceOnUse" width="9" height="9" patternTransform="rotate(-40)"><rect width="9" height="9" fill="${fill}" fill-opacity=".38"/><path d="M-1 4.5 Q 3 3.9 5 4.6 T 10 4.3" fill="none" stroke="${ink}" stroke-width="1.7" stroke-linecap="round"/></pattern>`;
        hatched = body.split(`fill="${fill}"`).join(`fill="url(#${pid})"`);
      }
      const outline = solid ? body.split(`fill="${fill}"`).join('fill="none"') : body;
      body = `<g filter="url(#sketch)">${hatched}</g>${s.strokeEnabled ? `<g filter="url(#sketch2)" transform="translate(1.6 -1.2)" opacity=".7">${outline}</g>` : ''}`;
    }
    if (s.multiple && body && n.kind !== 'container' && n.kind !== 'swimlane' && n.kind !== 'text') {
      body = `<g transform="translate(10 -10)" opacity=".55">${body}</g><g transform="translate(5 -5)" opacity=".8">${body}</g>${body}`;
    }
    // icon + label
    const t = n.textStyle;
    let label = '';
    let labelX = x + w / 2, labelY = y + h / 2;
    const icon = n.icon ? ICONS[n.icon] : undefined;
    // hand-made icon nudge / size (kept around the icon's own centre, like the canvas)
    const ik = Math.max(.3, Math.min(4, n.iconScale ?? 1)), iox = n.iconOffsetX ?? 0, ioy = n.iconOffsetY ?? 0;
    const iconAt = (reg: Map<string, string>, d: string, ix: number, iy: number, size: number, color: string) =>
      placeIcon(reg, d, ix + size / 2 + iox - size * ik / 2, iy + size / 2 + ioy - size * ik / 2, size * ik, color);
    const wrapWidth = t.labelWidth && t.labelWidth > 0 ? t.labelWidth : t.position === 'inside' ? Math.max(20, w - (n.icon && w >= 110 ? 64 : 24)) : Math.max(120, w + 20);
    const lines = t.wrap === false ? (n.text.title || '').split('\n') : wrapText(n.text.title || '', wrapWidth, t.fontSize);
    const lineHeight = Number.isFinite(t.lineHeight) ? t.lineHeight! : 1.2;
    const fw = t.weight ?? (t.bold ? 700 : 600), fsz = t.fontSize, it = t.italic ? ' font-style="italic"' : '';
    if (n.kind !== 'table' && t.position !== 'hidden' && (n.text.title || n.text.subtitle)) {
      if (t.position === 'top' || n.kind === 'container') {
        const ix = icon ? 22 : 0;
        labelX = x + 12 + ix; labelY = y + 20;
        if (icon && n.kind === 'container') label += iconAt(iconDefs, icon, x + 10, y + 8, 16, s.stroke);
        label += `<text x="${x + 12 + ix}" y="${y + 20}" font-size="${fsz}" font-weight="700"${it} fill="${t.color}">${escText(n.text.title)}</text>`;
        if (n.text.subtitle) label += `<text x="${x + 12 + ix}" y="${y + 36}" font-size="${fsz - 2}" fill="#766f61">${escText(n.text.subtitle)}</text>`;
      } else if (t.position === 'below' || t.position === 'under' || t.position === 'above') {
        if (icon) label += iconAt(iconDefs, icon, x + w / 2 - 14, y + h / 2 - 14, 28, !s.strokeEnabled && s.stroke ? s.stroke : '#2b2a27');
        const yy = t.position !== 'above' ? y + h + fsz + 6 : y - 8 - (lines.length - 1) * fsz * lineHeight;
        labelY = yy;
        label += textBlock(lines, x + w / 2, yy, fsz, fw, t.color, 'middle', it, lineHeight);
        if (n.text.subtitle) label += `<text x="${x + w / 2}" y="${yy + lines.length * fsz * lineHeight}" font-size="${fsz - 2}" fill="#766f61" text-anchor="middle">${escText(n.text.subtitle)}</text>`;
      } else {
        const hasIcon = !!icon && w >= 110;
        const ax = t.align === 'left' || hasIcon ? x + (hasIcon ? 52 : 12) : t.align === 'right' ? x + w - 12 : x + w / 2;
        const anchor = t.align === 'left' || hasIcon ? 'start' : t.align === 'right' ? 'end' : 'middle';
        if (hasIcon) label += iconAt(iconDefs, icon!, x + 14, y + h / 2 - 13, 26, s.stroke === '#2b2a27' ? '#2b2a27' : s.stroke);
        const total = lines.length + (n.text.subtitle ? 1 : 0);
        const y0 = y + h / 2 - ((total - 1) * fsz * lineHeight) / 2 + fsz * .35;
        labelX = ax; labelY = y0;
        label += textBlock(lines, ax, y0, fsz, fw, t.color, anchor, it, lineHeight);
        if (n.text.subtitle) label += `<text x="${ax}" y="${y0 + lines.length * fsz * lineHeight}" font-size="${fsz - 2}" fill="#766f61" text-anchor="${anchor}">${escText(n.text.subtitle)}</text>`;
      }
    } else if (n.kind !== 'table' && icon && w < 110) label += iconAt(iconDefs, icon, x + w / 2 - 14, y + h / 2 - 14, 28, !s.strokeEnabled && s.stroke ? s.stroke : '#2b2a27');
    if (t.rotation && Number.isFinite(t.rotation)) label = `<g transform="rotate(${t.rotation} ${labelX} ${labelY})">${label}</g>`;
    const offsetX = Number.isFinite(t.offsetX) ? t.offsetX : 0;
    const offsetY = Number.isFinite(t.offsetY) ? t.offsetY : 0;
    const tracking = Number.isFinite(t.letterSpacing) ? t.letterSpacing : 0;
    const textOpacity = Number.isFinite(t.opacity) ? t.opacity : 1;
    if (label) label = `<g font-family="${escAttr(fontStack(t.fontFamily))}" transform="translate(${offsetX} ${offsetY})" letter-spacing="${tracking}" opacity="${textOpacity}"${t.underline ? ' text-decoration="underline"' : ''}>${label}</g>`;
    const hasBg = !!t.background && /^#[0-9a-f]{6}$/i.test(t.background), hasBorder = !!t.border && /^#[0-9a-f]{6}$/i.test(t.border);
    if (label && t.position !== 'hidden' && (hasBg || hasBorder)) {
      if (n.kind === 'text') label = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${hasBg ? t.background : 'none'}"${hasBorder ? ` stroke="${t.border}"` : ''}/>${label}`;
      else {
        // approximate box around the label block, anchored like the text
        const [pt, pr, pb, pl] = t.spacing ?? [t.padding ?? 4, t.padding ?? 6, t.padding ?? 4, t.padding ?? 6];
        const longest = Math.max(...lines.map((l) => l.length), (n.text.subtitle ?? '').length * .85);
        const bw = Math.min(wrapWidth, longest * fsz * .56) + pl + pr, bh = (lines.length + (n.text.subtitle ? 1 : 0)) * fsz * lineHeight + pt + pb;
        const anchorX = labelX, bx = t.align === 'left' || (n.icon && w >= 110 && t.position === 'inside') ? anchorX - pl : t.align === 'right' ? anchorX - bw + pr : anchorX - bw / 2;
        const by = labelY - fsz * .9 - pt;
        label = `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="4" fill="${hasBg ? t.background : 'none'}"${hasBorder ? ` stroke="${t.border}"` : ''}/>${label}`;
      }
    }
    if (label && t.textShadow) label = `<g style="filter:drop-shadow(0 1px 2px rgba(0,0,0,.35))">${label}</g>`;
    if (n.meter != null) label += `<g transform="translate(${x + w / 2 - 34} ${y - 26})"><rect width="68" height="18" rx="9" fill="#fbf8f1" stroke="#2b2a27"/><rect x="8" y="6" width="30" height="6" rx="3" fill="#e4dccb"/><rect x="8" y="6" width="${(30 * n.meter) / 100}" height="6" rx="3" fill="${n.meter >= 85 ? '#d8442f' : n.meter >= 70 ? '#e0873f' : '#6fb64f'}"/><text x="56" y="13" font-size="10" text-anchor="middle" fill="#2b2a27">${Math.round(n.meter)}%</text></g>`;
    if (n.status === 'down') label += `<g transform="translate(${x + w / 2 - 30} ${y - 26})"><rect width="60" height="18" rx="9" fill="#fde3de" stroke="#b3321f"/><text x="30" y="13" font-size="10" text-anchor="middle" fill="#b3321f" font-weight="700">▲ DOWN</text></g>`;
    g += `<g${meta}${rot} opacity="${s.opacity}">${body}${label}</g>`;
  }
  // edges
  const routes = routeAll(foldCollapsed(page), 16, SHARED_ROUTES);
  const byId = new Map(page.nodes.map((n) => [n.id, n]));
  // Line jumps only need the earlier connectors whose box overlaps this one: bucket them on a coarse grid.
  const CELL = 400, buckets = new Map<string, number[]>(), earlierRoutes: Vec2[][] = [];
  const boxOf = (pts: Vec2[]) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); } return { x0, y0, x1, y1 }; };
  const cellsOf = (bx: { x0: number; y0: number; x1: number; y1: number }) => { const out: string[] = []; for (let cx = Math.floor(bx.x0 / CELL); cx <= Math.floor(bx.x1 / CELL); cx++) for (let cy = Math.floor(bx.y0 / CELL); cy <= Math.floor(bx.y1 / CELL); cy++) out.push(cx + ':' + cy); return out; };
  for (const e of page.edges) {
    const pts = routes.get(e.id); if (!pts) continue;
    const src = byId.get(e.source.nodeId), dst = byId.get(e.target.nodeId);
    if ((src && !isNodeVisible(page, src)) || (dst && !isNodeVisible(page, dst))) continue;
    const cells = cellsOf(boxOf(pts)), near = new Set<number>();
    for (const c of cells) for (const i of buckets.get(c) ?? []) near.add(i);
    const display = lineJumps(pts, [...near].sort((x, y) => x - y).map((i) => earlierRoutes[i]));
    const idx = earlierRoutes.push(pts) - 1;
    for (const c of cells) { const list = buckets.get(c); if (list) list.push(idx); else buckets.set(c, [idx]); }
    const s = e.style, col = s.color, P = display.map((p) => ({ x: tx(p.x), y: ty(p.y) }));
    const d = compactPathD(P);
    const dash = s.dash === 'dashed' ? '8 6' : s.dash === 'dotted' ? '1.5 5' : s.flow && o.flowAnimation ? '10 8' : '';
    const anim = s.flow && o.flowAnimation ? `<animate attributeName="stroke-dashoffset" from="${flowDirection(s) === 1 ? 36 : 0}" to="${flowDirection(s) === 1 ? 0 : 36}" dur="${(1 / Math.max(.2, s.flowSpeed)).toFixed(2)}s" repeatCount="indefinite"/>` : '';
    const meta = o.interactive ? ` data-id="${escAttr(e.id)}" data-flow-direction="${flowDirection(s)}"${e.tooltip ? ` data-tip="${escAttr(e.tooltip)}"` : ''}` : '';
    g += `<g${meta} opacity="${s.opacity}"><path d="${d}" fill="none" stroke="${col}" stroke-width="${s.width}" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}${s.dash === 'dotted' ? ' stroke-linecap="round"' : ''}>${anim}</path>`;
    g += head(P[P.length - 1], P[P.length - 2], s.arrowEnd, col, s.width) + head(P[0], P[1], s.arrowStart, col, s.width);
    if (e.label) { const m = pointAt(P, .5), tw = e.label.length * 7 + 14; g += `<rect x="${m.x - tw / 2}" y="${m.y - 10}" width="${tw}" height="20" rx="10" fill="#ece6fa" stroke="#dcd3c2"/><text x="${m.x}" y="${m.y + 4}" font-size="11.5" text-anchor="middle" fill="#2b2a27">${escText(e.label)}</text>`; }
    g += '</g>';
  }
  if (o.dark) {
    // Smart invert (lightness flipped, hues kept) so pastel diagrams read on a dark page.
    defs += `<filter id="dk" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0"/><feColorMatrix type="hueRotate" values="180"/></filter>`;
    g = `<g filter="url(#dk)">${g}</g>`;
  }
  for (const [d, id] of iconDefs) defs += `<symbol id="${id}" viewBox="0 0 24 24"><path d="${d}" ${isSolidIconPath(d) ? 'stroke="none"' : 'fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'}/></symbol>`;
  const rootFont = fontStack();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W.toFixed(0)}" height="${H.toFixed(0)}" viewBox="0 0 ${(W / k).toFixed(2)} ${(H / k).toFixed(2)}" font-family="${escAttr(rootFont)}"><defs>${defs}</defs>${compactSvgMarkup(g, escAttr(rootFont))}</svg>`;
  return { svg, width: W, height: H, origin: { x: b.x - pad, y: b.y - pad } };
}

/** Greedy word wrap by an estimated glyph width (sans ≈ 0.56 em); explicit line breaks are kept. */
export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  const per = Math.max(1, Math.floor(maxWidth / (fontSize * .56)));
  const out: string[] = [];
  for (const para of text.split('\n')) {
    if (para.length <= per) { out.push(para); continue; }
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      if ((line + word).trimEnd().length > per && line.trim()) { out.push(line.trimEnd()); line = word.trimStart(); }
      else line += word;
      while (line.trimEnd().length > per) { out.push(line.slice(0, per)); line = line.slice(per).trimStart(); }
    }
    out.push(line.trimEnd());
  }
  return out;
}

function textBlock(lines: string[], x: number, y: number, fs: number, fw: number, color: string, anchor: string, it: string, lineHeight: number) {
  return `<text x="${x}" y="${y}" font-size="${fs}" font-weight="${fw}"${it} fill="${color}" text-anchor="${anchor}">${lines.map((l, i) => `<tspan x="${x}" dy="${i ? fs * lineHeight : 0}">${escText(l)}</tspan>`).join('')}</text>`;
}
/** Icons are written once as <symbol>s and placed with <use>. The id comes from the path itself,
 *  so several SVGs inlined in one HTML page can share ids without clashing. */
function placeIcon(reg: Map<string, string>, d: string, x: number, y: number, size: number, color: string) {
  let id = reg.get(d);
  if (!id) { let h = 0x811c9dc5; for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d.charCodeAt(i), 16777619); id = 'ic' + (h >>> 0).toString(36); reg.set(d, id); }
  return `<use href="#${id}" x="${x}" y="${y}" width="${size}" height="${size}" ${isSolidIconPath(d) ? 'fill' : 'stroke'}="${color}"/>`;
}

/** Polyline as the shortest path data: absolute start, then relative h/v/l steps with trimmed numbers. */
export function compactPathD(P: Vec2[]): string {
  // work in integer hundredths: exact, and much faster than toFixed() on long connectors
  const f = (c: number) => { const s = String(c / 100); return s.charCodeAt(0) === 48 && s.length > 1 ? s.slice(1) : s.startsWith('-0.') ? '-' + s.slice(2) : s; };
  const join = (a: string, b: string) => a + (b.charCodeAt(0) === 45 ? '' : ' ') + b;
  let cx = Math.round(P[0].x * 100), cy = Math.round(P[0].y * 100), d = 'M' + join(f(cx), f(cy));
  for (let i = 1; i < P.length; i++) {
    const nx = Math.round(P[i].x * 100), ny = Math.round(P[i].y * 100), dx = nx - cx, dy = ny - cy;
    if (!dx && !dy) continue;
    d += !dy ? 'h' + f(dx) : !dx ? 'v' + f(dy) : 'l' + join(f(dx), f(dy));
    cx = nx; cy = ny; // track the rounded position so rounding never accumulates
  }
  return d;
}

const GEOM_ATTR = /\s(d|points|transform|x|y|cx|cy|r|rx|ry|width|height|dy)="([^"]*)"/g;
const DEFAULT_ATTRS = / (?:opacity="1"|fill-opacity="1"|letter-spacing="0"|transform="translate\(0 0\)")(?=[ />])/g;
/** Shrink the markup without changing the picture: round coordinates to 2 decimals,
 *  drop attributes that only restate SVG defaults, and drop font-family where it repeats the root's. */
export function compactSvgMarkup(svg: string, rootFont: string): string {
  const font = ` font-family="${rootFont}"`;
  return svg.replace(/<[^>]+>/g, (tag) => {
    if (tag.startsWith('</') || tag.startsWith('<svg')) return tag;
    let t = tag.replace(GEOM_ATTR, (_m, name: string, v: string) => ` ${name}="${v.replace(/-?\d*\.\d{3,}(?:e-?\d+)?/g, (num) => String(+(+num).toFixed(2)))}"`);
    t = t.replace(DEFAULT_ATTRS, '');
    if (t.includes(font)) t = t.split(font).join('');
    return t;
  });
}
function cloudPath(x: number, y: number, w: number, h: number, a: string) {
  return `<path d="M${x + w * .25} ${y + h * .9}a${w * .2} ${h * .22} 0 0 1 0-${h * .44}a${w * .24} ${h * .3} 0 0 1 ${w * .42}-${h * .12}a${w * .2} ${h * .24} 0 0 1 ${w * .18} ${h * .56}z" ${a}/>`;
}
function head(tip: Vec2, from: Vec2 | undefined, kind: string, col: string, w: number) {
  if (!from || kind === 'none') return '';
  const L = Math.hypot(tip.x - from.x, tip.y - from.y) || 1, ux = (tip.x - from.x) / L, uy = (tip.y - from.y) / L, s = 9 + w * 1.5;
  if (ER_HEADS.has(kind)) {
    // crow's foot: | one, ⋔ many, o zero (the line itself runs to the tip)
    const k = s * 1.05, at = (d: number, side = 0) => [tip.x - ux * d * k - uy * side * k, tip.y - uy * d * k + ux * side * k];
    const line = (a: number[], b: number[]) => `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${col}" stroke-width="${w}"/>`;
    const bar = (d: number) => line(at(d, .5), at(d, -.5));
    const ring = (d: number) => { const c = at(d); return `<circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="${(k * .26).toFixed(1)}" fill="#fbf8f1" stroke="${col}" stroke-width="${w}"/>`; };
    const crow = () => [-.55, 0, .55].map((sd) => line(at(1), at(0, sd))).join('');
    return kind === 'one' ? bar(.55) : kind === 'oneOne' ? bar(.45) + bar(.8) : kind === 'many' ? crow() : kind === 'oneMany' ? crow() + bar(1.3)
      : kind === 'zeroOne' ? bar(.45) + ring(1.05) : crow() + ring(1.42);
  }
  const bx = tip.x - ux * s, by = tip.y - uy * s, px = -uy * s * .5, py = ux * s * .5;
  if (kind === 'circle') return `<circle cx="${tip.x - ux * s * .45}" cy="${tip.y - uy * s * .45}" r="${s * .4}" fill="${col}"/>`;
  if (kind === 'diamond') return `<polygon points="${tip.x},${tip.y} ${tip.x - ux * s * .5 + px},${tip.y - uy * s * .5 + py} ${tip.x - ux * s},${tip.y - uy * s} ${tip.x - ux * s * .5 - px},${tip.y - uy * s * .5 - py}" fill="#fbf8f1" stroke="${col}" stroke-width="${w * .8}"/>`;
  if (kind === 'triangle') return `<polygon points="${tip.x},${tip.y} ${bx + px},${by + py} ${bx - px},${by - py}" fill="#fbf8f1" stroke="${col}" stroke-width="${w * .8}"/>`;
  return `<polygon points="${tip.x},${tip.y} ${bx + px},${by + py} ${bx - px},${by - py}" fill="${col}"/>`;
}

export function nodeBox(n: DiagramNode) { return boundsOf(n); }

/** The same SVG cropped to one region of the diagram (diagram px), drawn at `outW × outH`.
 *  Used to print and export one sheet per paper tile. */
export function cropSvg(svg: string, origin: { x: number; y: number }, r: { x: number; y: number; width: number; height: number }, outW: string, outH: string): string {
  return svg.replace(/^<svg([^>]*?) width="[^"]*" height="[^"]*" viewBox="[^"]*"/,
    `<svg$1 width="${outW}" height="${outH}" viewBox="${(r.x - origin.x).toFixed(2)} ${(r.y - origin.y).toFixed(2)} ${r.width.toFixed(2)} ${r.height.toFixed(2)}" preserveAspectRatio="xMinYMin meet"`);
}

/** #rrggbb scaled towards black by `k` (1 = unchanged). */
function shade(hex: string, k: number): string {
  const v = parseInt(hex.slice(1), 16), c = (x: number) => Math.round(Math.max(0, Math.min(255, x * k))).toString(16).padStart(2, '0');
  return `#${c(v >> 16 & 255)}${c(v >> 8 & 255)}${c(v & 255)}`;
}
