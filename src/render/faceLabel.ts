import type { Geom } from '../core/shapes';

/** Coordinates in the node's unrotated face, in document pixels. */
export interface FaceLabelLayout {
  x: number; y: number; width: number; height: number;
  icon?: { x: number; y: number; size: number };
}

/** Keep the label and its icon inside a conservative flat portion of each face. */
function inPolygon(x: number, y: number, points: [number, number][]) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

const polygonAreas = new WeakMap<[number, number][], [number, number, number, number]>();
function polygonArea(points: [number, number][]): [number, number, number, number] {
  const cached = polygonAreas.get(points);
  if (cached) return cached;
  let best: [number, number, number, number] = [.49, .49, .02, .02], score = 0;
  for (const cx of [.15, .25, .35, .45, .55, .65, .75, .85]) for (const cy of [.15, .25, .35, .45, .55, .65, .75, .85]) {
    for (const w of [.7, .6, .5, .4, .3, .2, .1, .05]) for (const h of [.7, .6, .5, .4, .3, .2, .1, .05]) {
      const x = cx - w / 2, y = cy - h / 2;
      if (x < .03 || y < .03 || x + w > .97 || y + h > .97) continue;
      if (![.02, .18, .34, .5, .66, .82, .98].every((fx) =>
        [.02, .18, .34, .5, .66, .82, .98].every((fy) => inPolygon(x + w * fx, y + h * fy, points)))) continue;
      const s = w * h - (Math.abs(cx - .5) + Math.abs(cy - .5)) * .015;
      if (s > score) { score = s; best = [x, y, w, h]; }
    }
  }
  polygonAreas.set(points, best);
  return best;
}

export function faceLabelLayout(geom: Geom, width: number, height: number, hasIcon: boolean, points?: [number, number][]): FaceLabelLayout {
  const w = Math.max(1, width), h = Math.max(1, height);
  // Fractions are in the shape's own top face. Rounded and pointed outlines
  // cannot use the rectangular bounds used for hit testing and selection.
  let bounds: [number, number, number, number];
  switch (geom) {
    case 'cloud': bounds = [.27, .25, .58, .50]; break;
    case 'diamond': case 'pyramid': bounds = [.27, .27, .46, .46]; break;
    case 'triangle': case 'cone': bounds = [.29, .43, .42, .36]; break;
    case 'ellipse': case 'cylinder': case 'sphere': bounds = [.19, .22, .62, .56]; break;
    case 'hexagon': bounds = [.17, .16, .66, .68]; break;
    case 'parallelogram': bounds = [.22, .13, .56, .74]; break;
    case 'arrow': bounds = [.11, .39, .60, .22]; break;
    case 'document': bounds = [.10, .12, .80, .65]; break;
    case 'poly': bounds = points && points.length >= 3 ? polygonArea(points) : [.23, .23, .54, .54]; break;
    case 'pill': {
      const inset = Math.min(w * .22, h * .28);
      bounds = [inset / w, .15, (w - 2 * inset) / w, .70];
      break;
    }
    default: bounds = [Math.min(8 / w, .16), Math.min(7 / h, .16), 1 - 2 * Math.min(8 / w, .16), 1 - 2 * Math.min(7 / h, .16)];
  }
  let [x, y, boxW, boxH] = bounds.map((fraction, i) => fraction * (i % 2 ? h : w)) as [number, number, number, number];
  if (!hasIcon) return { x, y, width: boxW, height: boxH };

  // On a wide rectangular card the icon and label share one row. Cloud is a
  // special case: its icon fits to the left of the small central flat area.
  if (geom === 'cloud' && w >= 140 && h >= 70) {
    return { x, y, width: boxW, height: boxH,
      icon: { x: Math.max(18, x - 22), y: h / 2, size: Math.min(22, h * .25) } };
  }
  const rectangular = ['box', 'card', 'server', 'queue', 'container', 'swimlane', 'table', 'image', 'note', 'document'].includes(geom);
  if (rectangular && boxW >= 105 && boxH >= 30) {
    const gap = Math.min(42, boxW * .30);
    const icon = { x: x + gap * .42, y: y + boxH / 2, size: Math.min(28, boxH * .50, gap * .60) };
    x += gap; boxW -= gap;
    return { x, y, width: boxW, height: boxH, icon };
  }
  // Pointed or small faces use a short centred icon above the title.
  const iconHeight = Math.min(25, boxH * .34);
  const icon = { x: x + boxW / 2, y: y + iconHeight / 2, size: Math.min(22, iconHeight * .85, boxW * .38) };
  y += iconHeight; boxH -= iconHeight;
  return { x, y, width: boxW, height: boxH, icon };
}
