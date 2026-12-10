/** Regenerates server/src/shapeCatalog.ts (shape type → library group) from src/core/shapes.ts.
 *  Run after adding or regrouping library shapes:  cd server && npx tsx ../scripts/gen-shape-catalog.ts */
import { writeFileSync } from 'node:fs';
import { SHAPES } from '../src/core/shapes';

const entries = SHAPES.map((d) => `  ${JSON.stringify(d.type)}: ${JSON.stringify(d.group)},`).join('\n');
writeFileSync(new URL('../server/src/shapeCatalog.ts', import.meta.url), `/** GENERATED from src/core/shapes.ts by scripts/gen-shape-catalog.ts — do not edit by hand.
 *  Shape type → library group, so the server can apply the admin's shape switches (Admin → Shapes)
 *  without the client's shape catalogue. tests/core/shape-catalog-sync.test.ts fails when it is stale:
 *  regenerate with: cd server && npx tsx ../scripts/gen-shape-catalog.ts */
export const SHAPE_GROUP: Record<string, string> = {
${entries}
};
`);
console.log(`server/src/shapeCatalog.ts: ${SHAPES.length} shapes`);

// v1.38: what a new block of each type looks like, so the server (MCP actions) builds blocks exactly as the
// editor's createNode does. tests/core/shape-catalog-sync.test.ts compares both.
const defaults = Object.fromEntries(SHAPES.map((d) => [d.type, {
  name: d.name, kind: d.kind, geom: d.geom, w: d.w, h: d.h, depth: d.depth, fill: d.fill, stroke: d.stroke, labelPos: d.labelPos, pill: d.pill,
  icon: d.icon, style: d.style, textStyle: d.textStyle, columns: d.columns, group: d.group
}]));
writeFileSync(new URL('../server/src/shapeDefaults.ts', import.meta.url), `/** GENERATED from src/core/shapes.ts by scripts/gen-shape-catalog.ts — do not edit by hand.
 *  How a new block of each type starts (size, colours, label position…), for blocks the server creates
 *  (MCP actions); mirrors createNode in src/core/model.ts. Regenerate with: cd server && npx tsx ../scripts/gen-shape-catalog.ts */
/* eslint-disable */
export interface ShapeDefaults { name: string; kind: string; geom: string; w: number; h: number; depth: number; fill: string; stroke?: string; labelPos: string; pill?: boolean;
  icon?: string; style?: Record<string, unknown>; textStyle?: Record<string, unknown>; columns?: Record<string, unknown>[]; group: string }
export const SHAPE_DEFAULTS: Record<string, ShapeDefaults> = ${JSON.stringify(defaults)};
`);
