/** Which built-in templates a user may start from (set by admins, see Admin → Templates).
 *
 *  Keys: '*' = every template, 'c:<category>' = one category, 't:<id>' = one template.
 *  Resolution, like the shape library (shapeAccess.ts):
 *    1. global: enabled && category not in `off` && template not in `off`
 *    2. each override layer in order (the user's groups combined, then the user's own switches):
 *       the most specific key in that layer (template > category > '*') replaces the result.
 *  The Templates feature switch stays the ceiling (off there: no templates at all). */
import { TEMPLATE_META } from './templateMeta';

export type TemplateCategory = 'architecture' | 'flowchart' | 'general' | 'database';
export interface TemplateEntry { id: string; name: string; description: string; category: TemplateCategory }
export interface TemplateRules { enabled: boolean; off: string[]; layers?: Record<string, boolean>[] }

export const TEMPLATE_CATEGORIES: [TemplateCategory, string][] = [['architecture', 'Architecture'], ['flowchart', 'Flowchart'], ['general', 'General'], ['database', 'Database']];

/** Every template the Templates dialog offers, the two database starters included. */
export const TEMPLATE_CATALOG: TemplateEntry[] = [
  { id: 'dbml', name: 'Database diagram (DBML)', category: 'database', description: 'Write tables in DBML like dbdiagram.io — the diagram draws itself, and canvas edits go back into the code. Exports SQL.' },
  { id: 'nosql', name: 'NoSQL database diagram', category: 'database', description: 'Nested documents, partition / sort keys and indexes; exports mongosh, Mongoose, CQL, DynamoDB or mappings, and migration scripts.' },
  ...TEMPLATE_META.map((t) => ({ id: t.id, name: t.name, description: t.description, category: t.category as TemplateCategory })),
];
const BY_ID = new Map(TEMPLATE_CATALOG.map((t) => [t.id, t]));

export const ALL_TEMPLATES_ON: TemplateRules = { enabled: true, off: [], layers: [] };
export const templateKey = (id: string) => 't:' + id;
export const categoryKey = (c: string) => 'c:' + c;

export function layerSaysTemplate(layer: Record<string, boolean>, t: Pick<TemplateEntry, 'id' | 'category'>): boolean | undefined {
  return layer[templateKey(t.id)] ?? layer[categoryKey(t.category)] ?? layer['*'];
}

/** A checker for template ids. Ids not in the catalog (organisation templates) are always allowed. */
export function templateFilter(rules: TemplateRules | undefined): (id: string) => boolean {
  if (!rules || (rules.enabled !== false && !rules.off.length && !rules.layers?.length)) return () => true;
  const off = new Set(rules.off), layers = rules.layers ?? [];
  return (id: string) => {
    const t = BY_ID.get(id);
    if (!t) return true;
    let v = rules.enabled !== false && !off.has(categoryKey(t.category)) && !off.has(templateKey(t.id));
    for (const layer of layers) { const x = layerSaysTemplate(layer, t); if (x !== undefined) v = x; }
    return v;
  };
}
