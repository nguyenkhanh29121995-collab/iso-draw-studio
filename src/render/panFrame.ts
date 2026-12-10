import type { Vec2 } from '../core/types';

export interface LabelPanFrame {
  x: number; y: number; zoom: number; az: number; el: number;
  width: number; height: number; origin: Vec2;
}
/** The projected origin moves by the same amount as every world point during
 * orthographic pan. Rebase before reaching the padded label-culling margin. */
export function labelPanOffset(base: LabelPanFrame | undefined, next: LabelPanFrame, limit = 240): Vec2 | undefined {
  if (!base || base.zoom !== next.zoom || base.az !== next.az || base.el !== next.el ||
      base.width !== next.width || base.height !== next.height) return;
  const x = next.origin.x - base.origin.x, y = next.origin.y - base.origin.y;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > limit || Math.abs(y) > limit) return;
  return { x, y };
}
