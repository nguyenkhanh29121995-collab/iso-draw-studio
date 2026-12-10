import type { EdgeStyle } from './types';

/** Routes are always source -> target; a single arrow at the start points the
 * other way. Bidirectional, unmarked and ER edges default to source -> target. */
export function flowDirection(style: Pick<EdgeStyle, 'arrowStart' | 'arrowEnd'>): 1 | -1 {
  const directional = (head: EdgeStyle['arrowStart']) => head === 'arrow' || head === 'triangle';
  return directional(style.arrowStart) && !directional(style.arrowEnd) ? -1 : 1;
}

/** Sample a packet's distance along a route without negative modulo or NaN
 * for coincident endpoints. A rebuild cannot change the clock of other edges. */
export function flowDistance(length: number, seconds: number, speed: number, phase: number, direction: 1 | -1): number {
  if (!(length > 0) || !Number.isFinite(length)) return 0;
  const distance = Math.max(0, seconds) * 2.6 * Math.max(0, speed) + phase * length;
  const wrapped = ((distance % length) + length) % length;
  return direction === -1 ? length - wrapped : wrapped;
}
