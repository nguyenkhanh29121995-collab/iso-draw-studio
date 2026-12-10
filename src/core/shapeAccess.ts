/** Which built-in library shapes a user may add (set by admins, see Admin → Shapes).
 *
 *  Keys: '*' = every library shape, 'g:<library group>' = one group (its English name, as in
 *  SHAPE_GROUPS), 's:<shape type>' = one shape.
 *
 *  Resolution for one shape:
 *    1. global: enabled && group not in `off` && shape not in `off`
 *    2. each override layer in order (the user's groups combined, then the user's own switches):
 *       the most specific key present in that layer (shape > group > '*') replaces the result.
 *  So a user / group switch can turn a shape on even when it is off for everyone else.
 *
 *  Shapes already in a diagram keep rendering; the switches only decide what can be ADDED. */
import { SHAPE_MAP, SHAPES, type ShapeDef } from './shapes';

export interface ShapeRules {
  enabled: boolean;
  off: string[];
  layers?: Record<string, boolean>[];
}

export const ALL_SHAPES_ON: ShapeRules = { enabled: true, off: [], layers: [] };
export const shapeKey = (type: string) => 's:' + type;
export const groupKey = (group: string) => 'g:' + group;

/** Global part only (no per-user layers). */
export function globallyAllowed(rules: ShapeRules, def: Pick<ShapeDef, 'type' | 'group'>, off = new Set(rules.off)): boolean {
  return rules.enabled !== false && !off.has(groupKey(def.group)) && !off.has(shapeKey(def.type));
}

/** One layer's say about a shape: true / false, or undefined when the layer is silent. */
export function layerSays(layer: Record<string, boolean>, def: Pick<ShapeDef, 'type' | 'group'>): boolean | undefined {
  return layer[shapeKey(def.type)] ?? layer[groupKey(def.group)] ?? layer['*'];
}

/** A fast checker for many shapes at once. Types that are not library shapes (images, tables…)
 *  are always allowed. */
export function shapeFilter(rules: ShapeRules | undefined): (type: string) => boolean {
  if (!rules || (rules.enabled !== false && !rules.off.length && !rules.layers?.length)) return () => true;
  const off = new Set(rules.off), layers = rules.layers ?? [];
  const memo = new Map<string, boolean>();
  return (type: string) => {
    let v = memo.get(type);
    if (v !== undefined) return v;
    const def = SHAPE_MAP[type];
    if (!def) v = true;
    else {
      v = globallyAllowed(rules, def, off);
      for (const layer of layers) { const x = layerSays(layer, def); if (x !== undefined) v = x; }
    }
    memo.set(type, v);
    return v;
  };
}

/** Blocks (kind "shape") whose shape is switched off become a plain allowed shape (rounded
 *  rectangle, else rectangle / process) so imported files and templates still open. Containers,
 *  text and tables are structure and stay as they are. Returns how many blocks changed. */
export function replaceDisallowed<T extends { type: string; kind?: string }>(nodes: T[], ok: (type: string) => boolean): { nodes: T[]; changed: number } {
  const fallback = ['rounded', 'rect', 'process'].find(ok);
  if (!fallback) return { nodes, changed: 0 };
  let changed = 0;
  const out = nodes.map((n) => {
    if (n.kind !== 'shape' || !SHAPE_MAP[n.type] || ok(n.type)) return n;
    changed++;
    return { ...n, type: fallback };
  });
  return { nodes: changed ? out : nodes, changed };
}

/** How many library shapes the rules allow (for counters in the admin panel). */
export function countAllowed(rules: ShapeRules): number {
  const ok = shapeFilter(rules);
  return SHAPES.reduce((n, d) => n + (ok(d.type) ? 1 : 0), 0);
}
