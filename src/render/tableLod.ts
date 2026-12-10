import type { Rect, Vec2 } from '../core/types';

/** Table labels stay laid out at model size. Project the entire face, including
 * every visible field, at the actual camera scale. Round numerical noise so a
 * pure camera pan does not rewrite a stable CSS transform. */
export function projectedTableMatrix(origin: Vec2, x: Vec2, y: Vec2): string {
  const stable = (v: number) => Number(v.toFixed(9));
  return `matrix(${stable(x.x - origin.x)}, ${stable(x.y - origin.y)}, ${stable(y.x - origin.x)}, ${stable(y.y - origin.y)}, 0, 0)`;
}

/** Orthographic projection of a rotated/scaled rectangular table face. Use its
 * whole bounds, not the anchor, so partial tables never lose their labels. */
export function projectedTableBounds(origin: Vec2, x: Vec2, y: Vec2, width: number, height: number): Rect {
  const rx = Math.abs(x.x - origin.x) * width / 2 + Math.abs(y.x - origin.x) * height / 2;
  const ry = Math.abs(x.y - origin.y) * width / 2 + Math.abs(y.y - origin.y) * height / 2;
  return { x: origin.x - rx, y: origin.y - ry, width: 2 * rx, height: 2 * ry };
}
export function tableInViewport(b: Rect, width: number, height: number, margin = 160): boolean {
  return b.x + b.width >= -margin && b.y + b.height >= -margin && b.x <= width + margin && b.y <= height + margin;
}

/** Batch all horizontal divider strips into one mesh, preserving world-space thickness. */
export function tableDividerVertices(width: number, height: number, header: number, row: number, rows: number, elevation: number): number[] {
  const vertices: number[] = [], x = width * .48, half = Math.min(.01, row / 4) / 2;
  for (let i = 1; i < rows; i++) {
    const z = -height / 2 + header + i * row, a = z - half, b = z + half;
    vertices.push(-x, elevation, a, -x, elevation, b, x, elevation, b,
                  -x, elevation, a, x, elevation, b, x, elevation, a);
  }
  return vertices;
}
