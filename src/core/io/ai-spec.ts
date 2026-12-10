/**
 * v1.36 — "AI draws the diagram" (MCP): an AI model decides which blocks a diagram needs and how they
 * connect, and sends that as a small JSON spec. This turns the spec into a ready DiagramPage — the
 * same blocks, groups and connectors a person would place, laid out with the app's own layout — so
 * the editor's 2D/3D renderer draws it like any other page.
 *
 * Shared by both delivery paths (see mcp/README.md): the MCP server builds the page itself before it
 * writes it to a cloud project, and an editor tab connected to the local MCP bridge builds it on
 * receipt. Pure: no DOM, no store.
 */
import { runLayout, type LayoutKind } from '../layout';
import { createEdge, createNode, createPage } from '../model';
import { SHAPES, SHAPE_MAP } from '../shapes';
import type { ArrowHead, Dash, DiagramNode, DiagramPage } from '../types';
import { fitContainers } from './text-import';

export interface AiSpecNode {
  /** the AI's own id for the block, used by `edges` and `group` (not kept in the document) */
  id: string;
  label: string;
  subtitle?: string;
  /** a shape type from the catalogue (`aiShapeCatalog`); unknown or missing → a plain process box */
  shape?: string;
  /** id of the group this block sits in */
  group?: string;
  /** fill colour, #rgb or #rrggbb */
  color?: string;
  /** a longer note shown as the block's tooltip */
  note?: string;
}
export interface AiSpecGroup { id: string; label: string; parent?: string; color?: string }
export interface AiSpecEdge {
  from: string;
  to: string;
  label?: string;
  style?: Dash;
  /** where the arrow heads go (default: at `to`) */
  arrow?: 'end' | 'start' | 'both' | 'none';
}
export interface AiDiagramSpec {
  /** the new page's name */
  title?: string;
  layout?: LayoutKind;
  direction?: 'LR' | 'TB';
  groups?: AiSpecGroup[];
  nodes: AiSpecNode[];
  edges?: AiSpecEdge[];
}

/** Hard limits: one call draws one readable page, and a runaway model cannot flood a project. */
export const AI_SPEC_LIMITS = { nodes: 300, edges: 600, groups: 60, text: 200, note: 2000 } as const;
const LAYOUTS: LayoutKind[] = ['hierarchical', 'tree', 'radial', 'circle', 'grid', 'organic'];
const DASHES: Dash[] = ['solid', 'dashed', 'dotted'];
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const FALLBACK_SHAPE = 'process';

export class AiSpecError extends Error {}

const str = (v: unknown, what: string, max: number = AI_SPEC_LIMITS.text): string => {
  if (typeof v !== 'string' || !v.trim()) throw new AiSpecError(`${what} must be a non-empty string`);
  return v.trim().slice(0, max);
};
const optStr = (v: unknown, max: number = AI_SPEC_LIMITS.text) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/** Check a spec that came from outside (a model, the network) and say plainly what is wrong. */
export function parseAiSpec(input: unknown): AiDiagramSpec {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AiSpecError('The diagram spec must be an object with a "nodes" array');
  const raw = input as Record<string, unknown>;
  if (!Array.isArray(raw.nodes) || !raw.nodes.length) throw new AiSpecError('"nodes" must be a non-empty array');
  const groupsIn = raw.groups === undefined ? [] : raw.groups, edgesIn = raw.edges === undefined ? [] : raw.edges;
  if (!Array.isArray(groupsIn)) throw new AiSpecError('"groups" must be an array');
  if (!Array.isArray(edgesIn)) throw new AiSpecError('"edges" must be an array');
  if (raw.nodes.length > AI_SPEC_LIMITS.nodes) throw new AiSpecError(`At most ${AI_SPEC_LIMITS.nodes} nodes per page`);
  if (edgesIn.length > AI_SPEC_LIMITS.edges) throw new AiSpecError(`At most ${AI_SPEC_LIMITS.edges} edges per page`);
  if (groupsIn.length > AI_SPEC_LIMITS.groups) throw new AiSpecError(`At most ${AI_SPEC_LIMITS.groups} groups per page`);

  const ids = new Set<string>();
  const claim = (id: string, what: string) => { if (ids.has(id)) throw new AiSpecError(`Duplicate id "${id}" (${what})`); ids.add(id); };
  const groups: AiSpecGroup[] = groupsIn.map((g, i) => {
    const o = (g ?? {}) as Record<string, unknown>;
    const id = str(o.id, `groups[${i}].id`, 80); claim(id, 'group');
    return { id, label: str(o.label, `groups[${i}].label`), parent: optStr(o.parent, 80), color: typeof o.color === 'string' && HEX.test(o.color) ? o.color : undefined };
  });
  const groupIds = new Set(groups.map((g) => g.id));
  for (const g of groups) if (g.parent !== undefined && (!groupIds.has(g.parent) || g.parent === g.id)) throw new AiSpecError(`Group "${g.id}" has an unknown parent "${g.parent}"`);
  // a parent chain must end: no group may contain itself
  for (const g of groups) {
    const seen = new Set<string>();
    for (let p: string | undefined = g.id; p; p = groups.find((x) => x.id === p)?.parent) {
      if (seen.has(p)) throw new AiSpecError(`Groups "${g.id}" … form a loop`);
      seen.add(p);
    }
  }
  const nodes: AiSpecNode[] = raw.nodes.map((n, i) => {
    const o = (n ?? {}) as Record<string, unknown>;
    const id = str(o.id, `nodes[${i}].id`, 80); claim(id, 'node');
    const group = optStr(o.group, 80);
    if (group !== undefined && !groupIds.has(group)) throw new AiSpecError(`Node "${id}" is in an unknown group "${group}"`);
    return { id, label: str(o.label, `nodes[${i}].label`), subtitle: optStr(o.subtitle), shape: optStr(o.shape, 80), group,
      color: typeof o.color === 'string' && HEX.test(o.color) ? o.color : undefined, note: optStr(o.note, AI_SPEC_LIMITS.note) };
  });
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: AiSpecEdge[] = edgesIn.map((e, i) => {
    const o = (e ?? {}) as Record<string, unknown>;
    const from = str(o.from, `edges[${i}].from`, 80), to = str(o.to, `edges[${i}].to`, 80);
    for (const end of [from, to]) if (!nodeIds.has(end)) throw new AiSpecError(`Edge ${i} points at an unknown node "${end}"${groupIds.has(end) ? ' (connect blocks, not groups)' : ''}`);
    const arrow = o.arrow === 'start' || o.arrow === 'both' || o.arrow === 'none' ? o.arrow : 'end';
    return { from, to, label: optStr(o.label), style: DASHES.includes(o.style as Dash) ? o.style as Dash : undefined, arrow };
  });
  return {
    title: optStr(raw.title, 80),
    layout: LAYOUTS.includes(raw.layout as LayoutKind) ? raw.layout as LayoutKind : undefined,
    direction: raw.direction === 'LR' || raw.direction === 'TB' ? raw.direction : undefined,
    groups, nodes, edges,
  };
}

/** The page the spec describes, laid out and ready to add to a document. `warnings` lists what was
 *  adjusted (an unknown shape drawn as a plain box), so the model can be told and do better. */
export function pageFromAiSpec(input: unknown): { page: DiagramPage; warnings: string[] } {
  const spec = parseAiSpec(input);
  const warnings: string[] = [];
  const page = createPage(spec.title ?? 'AI diagram');
  const L = page.layers[0].id;
  const made = new Map<string, DiagramNode>();

  // groups first, parents before children, so containers sit under their blocks
  const depth = (g: AiSpecGroup): number => { let d = 0; for (let p = g.parent; p; p = spec.groups!.find((x) => x.id === p)?.parent) d++; return d; };
  for (const g of [...spec.groups!].sort((a, b) => depth(a) - depth(b))) {
    const c = createNode('container', 0, 0, L, { text: { title: g.label }, ...(g.color ? { style: { fill: g.color } } : {}) });
    made.set(g.id, c); page.nodes.push(c);
  }
  for (const g of spec.groups!) if (g.parent) made.get(g.id)!.parentId = made.get(g.parent)!.id;

  for (const n of spec.nodes) {
    let type = n.shape ?? FALLBACK_SHAPE;
    if (!SHAPE_MAP[type]) { warnings.push(`Unknown shape "${type}" for "${n.label}" — drawn as "${FALLBACK_SHAPE}". Call list_shapes for valid types.`); type = FALLBACK_SHAPE; }
    const kind = SHAPE_MAP[type].kind;
    if (kind === 'container' || kind === 'swimlane') warnings.push(`"${n.label}" uses the group shape "${type}"; put it in "groups" to hold other blocks.`);
    const node = createNode(type, 0, 0, L, { text: { title: n.label, subtitle: n.subtitle }, tooltip: n.note, ...(n.color ? { style: { fill: n.color } } : {}) });
    if (n.group) node.parentId = made.get(n.group)!.id;
    made.set(n.id, node); page.nodes.push(node);
  }
  const head = (on: boolean): ArrowHead => (on ? 'arrow' : 'none');
  for (const e of spec.edges!) {
    page.edges.push(createEdge(made.get(e.from)!.id, made.get(e.to)!.id, L, {
      label: e.label,
      style: { dash: e.style ?? 'solid', arrowEnd: head(e.arrow === 'end' || e.arrow === 'both'), arrowStart: head(e.arrow === 'start' || e.arrow === 'both') },
    }));
  }
  layoutAiPage(page, spec);
  fitContainers(page);
  return { page, warnings };
}

/** Lay out each group's blocks inside it, then the top level — deepest groups first, so a group is
 *  sized around its laid-out children before it is placed among its siblings. */
function layoutAiPage(page: DiagramPage, spec: AiDiagramSpec) {
  const kind = spec.layout ?? 'hierarchical';
  const direction = spec.direction ?? (kind === 'hierarchical' ? 'LR' : undefined);
  const parentOf = new Map(page.nodes.map((n) => [n.id, n.parentId]));
  // an edge between blocks in different groups pulls on the two ancestors that share a parent
  const under = (id: string, parent: string | undefined): string | undefined => {
    for (let cur: string | undefined = id; cur; cur = parentOf.get(cur)) if (parentOf.get(cur) === parent) return cur;
    return undefined;
  };
  const levels = [...new Set(page.nodes.filter((n) => n.kind === 'container').map((n) => n.id))];
  const depthOf = (id: string) => { let d = 0; for (let p = parentOf.get(id); p; p = parentOf.get(p)) d++; return d; };
  levels.sort((a, b) => depthOf(b) - depthOf(a));
  for (const parent of [...levels, undefined]) {
    const kids = page.nodes.filter((n) => n.parentId === parent);
    if (!kids.length) continue;
    const links = page.edges.map((e) => ({ from: under(e.source.nodeId, parent), to: under(e.target.nodeId, parent) }))
      .filter((l): l is { from: string; to: string } => !!l.from && !!l.to && l.from !== l.to);
    const pos = runLayout(kids.map((n) => ({ id: n.id, ...n.transform })), links, { kind, direction, gapX: 80, gapY: 60 });
    const shift = (n: DiagramNode, dx: number, dy: number) => {
      n.transform.x += dx; n.transform.y += dy;
      for (const c of page.nodes) if (c.parentId === n.id) shift(c, dx, dy);
    };
    for (const n of kids) { const p = pos.get(n.id); if (p) shift(n, p.x - n.transform.x, p.y - n.transform.y); }
    if (parent) fitContainers({ ...page, nodes: page.nodes.filter((n) => n.id === parent || n.parentId === parent) } as DiagramPage);
  }
}

/** The shapes a model may use, in the compact form an MCP tool returns: type, name, group. `query`
 *  narrows by words in the type, name or group (e.g. "database", "queue", "AI"). */
export function aiShapeCatalog(query?: string): { type: string; name: string; group: string }[] {
  const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return SHAPES
    .filter((d) => d.kind !== 'table' && d.kind !== 'text')
    .filter((d) => !words.length || words.every((w) => `${d.type} ${d.name} ${d.group}`.toLowerCase().includes(w)))
    .map((d) => ({ type: d.type, name: d.name, group: d.group }));
}
