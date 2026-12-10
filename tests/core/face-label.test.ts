import { expect, test } from 'vitest';
import { SHAPES } from '../../src/core/shapes';
import { faceLabelLayout } from '../../src/render/faceLabel';
import { outline, S } from '../../src/render/shapes3d';

function inside(x: number, y: number, vertices: { x: number; y: number }[]) {
  let hit = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const a = vertices[i], b = vertices[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

test('every library shape has a bounded 3D label and icon region', () => {
  for (const shape of SHAPES) {
    for (const [width, height] of [[shape.w, shape.h], [40, 30], [400, 120]]) for (const hasIcon of [false, true]) {
      const face = faceLabelLayout(shape.geom, width, height, hasIcon, shape.poly);
      expect(face.x, shape.type).toBeGreaterThanOrEqual(0);
      expect(face.y, shape.type).toBeGreaterThanOrEqual(0);
      expect(face.width, shape.type).toBeGreaterThan(0);
      expect(face.height, shape.type).toBeGreaterThan(0);
      expect(face.x + face.width, shape.type).toBeLessThanOrEqual(width);
      expect(face.y + face.height, shape.type).toBeLessThanOrEqual(height);
      if (face.icon) {
        expect(face.icon.x - face.icon.size / 2, shape.type).toBeGreaterThanOrEqual(0);
        expect(face.icon.x + face.icon.size / 2, shape.type).toBeLessThanOrEqual(width);
        expect(face.icon.y - face.icon.size / 2, shape.type).toBeGreaterThanOrEqual(0);
        expect(face.icon.y + face.icon.size / 2, shape.type).toBeLessThanOrEqual(height);
      }
    }
  }
});

test('Cloud reserves an icon gutter and keeps the entire label inside its face', () => {
  const face = faceLabelLayout('cloud', 170, 90, true);
  expect(face.icon).toBeDefined();
  expect(face.icon!.x + face.icon!.size / 2).toBeLessThan(face.x);
  expect(face.x + face.width).toBeLessThan(170 * .9);
  expect(face.y + face.height).toBeLessThan(90 * .8);
});

test('3D labels stay on the face of every outlined library shape', () => {
  const planar = new Set(['box', 'card', 'ellipse', 'diamond', 'hexagon', 'triangle', 'pill', 'parallelogram', 'document', 'note', 'cloud', 'arrow', 'poly']);
  for (const shape of SHAPES.filter((item) => planar.has(item.geom) && item.type !== 'freehand')) {
    const w = shape.w, h = shape.h;
    const polygon = outline(shape.geom, w * S, h * S, 0, shape.poly)
      .getPoints(48).map((p) => ({ x: p.x / S + w / 2, y: -p.y / S + h / 2 }));
    for (const hasIcon of [false, true]) {
      const face = faceLabelLayout(shape.geom, w, h, hasIcon, shape.poly);
      for (const fx of [.04, .5, .96]) for (const fy of [.04, .5, .96]) {
        const x = face.x + face.width * fx, y = face.y + face.height * fy;
        expect(inside(x, y, polygon), `${shape.type} (${shape.geom}) label (${x}, ${y})`).toBe(true);
      }
      if (face.icon) {
        expect(inside(face.icon.x, face.icon.y, polygon), `${shape.type} icon outside face`).toBe(true);
      }
    }
  }
});
