import { portPosition } from '../core/model';
import type { DiagramNode, Side, Vec2 } from '../core/types';

/** Closest point on the projected perimeter, independent of camera tilt. */
export function projectedPerimeterPort(node: DiagramNode, cursor: Vec2, project: (point: Vec2) => Vec2) {
  let best: { portId: string; distance: number } | undefined;
  for (const side of ['n', 'e', 's', 'w'] as Side[]) {
    const a = project(portPosition(node, side, 0)), b = project(portPosition(node, side, 1));
    const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const t = Math.max(0, Math.min(1, ((cursor.x - a.x) * dx + (cursor.y - a.y) * dy) / length2));
    const distance = Math.hypot(cursor.x - a.x - t * dx, cursor.y - a.y - t * dy);
    if (!best || distance < best.distance) best = { portId: `@${side}:${Math.round(t * 10000) / 10000}`, distance };
  }
  return best ?? { portId: '@e:0.5', distance: Infinity };
}
