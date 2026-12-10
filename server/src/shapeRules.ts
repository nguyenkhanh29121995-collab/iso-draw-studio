/** Server side of the admin's shape switches (Admin → Shapes): a save may not ADD blocks whose shape
 *  is switched off for this user. Blocks that were already in the project stay (they may come from a
 *  co-editor who is allowed to use them, or predate the switch), so existing diagrams never break.
 *  Same resolution as the client (src/core/shapeAccess.ts): global master AND group AND shape, then
 *  each override layer in order, the most specific key of a layer winning. Only ordinary blocks
 *  (kind "shape") are checked; containers, text and tables are structure, not library shapes. */
import { SHAPE_GROUP } from './shapeCatalog.js';

export interface ShapeRules { enabled: boolean; off: string[]; layers: Record<string, boolean>[] }

export function shapeChecker(rules: ShapeRules): (type: string) => boolean {
  if (rules.enabled && !rules.off.length && !rules.layers.length) return () => true;
  const off = new Set(rules.off);
  return (type) => {
    const group = SHAPE_GROUP[type];
    if (group === undefined) return true; // not a library shape (image, custom SVG, unknown)
    let v = rules.enabled && !off.has('g:' + group) && !off.has('s:' + type);
    for (const layer of rules.layers) { const x = layer['s:' + type] ?? layer['g:' + group] ?? layer['*']; if (x !== undefined) v = x; }
    return v;
  };
}

type Doc = { pages?: { nodes?: { id?: unknown; type?: unknown; kind?: unknown }[] }[] } | null | undefined;
const shapeBlocks = (doc: Doc) => {
  const out = new Map<string, string>();
  for (const p of Array.isArray(doc?.pages) ? doc!.pages : []) for (const n of Array.isArray(p?.nodes) ? p.nodes! : [])
    if (n && n.kind === 'shape' && typeof n.id === 'string' && typeof n.type === 'string') out.set(n.id, n.type);
  return out;
};

/** Shape types of blocks that are new in `next` (not in `prev`) and switched off for this user. */
export function addedDisallowed(prev: Doc, next: Doc, allowed: (type: string) => boolean): string[] {
  const before = shapeBlocks(prev), bad = new Set<string>();
  for (const [id, type] of shapeBlocks(next)) if (!before.has(id) && !allowed(type)) bad.add(type);
  return [...bad].sort();
}
