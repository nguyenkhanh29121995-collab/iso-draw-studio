/**
 * "Validate diagram": what is wrong or unfinished on a page, beyond broken references.
 *
 *  - error    a reference points nowhere (bindings.ts pageProblems)
 *  - warning  something a reader will trip over: shapes on top of each other, a block sticking out
 *             of its frame, the same connector twice, a decision with one branch
 *  - info     loose ends worth a look: a block nothing connects to, unnamed steps, unlabeled branches
 *
 * Every check has a stable `key` (rule + ids) so the person can hide the ones they mean to keep.
 * Texts are English templates; the panel translates them and fills {a} / {b}.
 */
import type { DiagramDocument, DiagramEdge, DiagramNode, DiagramPage, Id } from './types';
import { pageProblems } from './bindings';
import { shapeDef } from './shapes';

export type CheckLevel = 'error' | 'warning' | 'info';
export type CheckRule = 'integrity' | 'binding' | 'decision-branches' | 'timeline'
  | 'overlap' | 'outside-parent' | 'duplicate-edge' | 'unconnected' | 'branch-labels' | 'untitled' | 'dbml'
  /** seen on screen (SceneRenderer.labelIssues) */
  | 'label-overlap' | 'text-overflow';
export type CheckFix = 'move-inside' | 'drop-edge';
export interface PageCheck {
  key: string;
  rule: CheckRule;
  level: CheckLevel;
  /** the shape or connector to show */
  id: Id;
  /** every item involved (both shapes of an overlap) */
  ids: Id[];
  text: string;
  params?: Record<string, string>;
  fix?: CheckFix;
}

export const LEVEL_ORDER: Record<CheckLevel, number> = { error: 0, warning: 1, info: 2 };

/** Shapes that stand for a step or a system — the ones a connector is expected to reach. */
const GRAPH_GROUPS = new Set(['Cloud & Infrastructure', 'Application', 'Data & Analytics', 'Security & Identity', 'Flowchart', 'BPMN',
  'Network', 'Integration Patterns', 'Kubernetes', 'DevOps & Observability', 'AI & Agents', 'Cloud service tiles', 'Lending & Finance', 'E-commerce & Logistics']);
// a ring is a track things stand on (v1.31): blocks on it are meant to be there
const DECOR_GEOMS = new Set(['note', 'cloud', 'text', 'image', 'ring']);

const graphShape = (n: DiagramNode) => {
  if (n.kind !== 'shape') return false;
  const def = shapeDef(n.type);
  return GRAPH_GROUPS.has(def.group) && !DECOR_GEOMS.has(def.geom);
};
const nameOf = (n: DiagramNode) => n.text.title?.trim() || n.text.subtitle?.trim() || shapeDef(n.type).name;

/** footprint on the plane: the axis-aligned box of the (possibly rotated) shape */
export function footprint(n: DiagramNode) {
  const { x, y, width: w, height: h, rotation } = n.transform;
  const r = ((rotation % 180) + 180) % 180;
  if (!r) return { x, y, w, h };
  const a = (rotation * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const W = w * c + h * s, H = w * s + h * c;
  return { x: x + w / 2 - W / 2, y: y + h / 2 - H / 2, w: W, h: H };
}

function visibleNodes(page: DiagramPage) {
  const hiddenLayers = new Set(page.layers.filter((l) => !l.visible).map((l) => l.id));
  return page.nodes.filter((n) => !n.hidden && !hiddenLayers.has(n.layerId));
}

function ancestors(n: DiagramNode, byId: Map<Id, DiagramNode>) {
  const out = new Set<Id>();
  for (let p = n.parentId ? byId.get(n.parentId) : undefined; p && !out.has(p.id); p = p.parentId ? byId.get(p.parentId) : undefined) out.add(p.id);
  return out;
}

const SOLID = new Set(['shape', 'table']);

/** pairs of solid shapes whose footprints (and heights, in 3D) overlap by a real amount */
function overlaps(nodes: DiagramNode[], byId: Map<Id, DiagramNode>): PageCheck[] {
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const solid = nodes.filter((n) => SOLID.has(n.kind) && !DECOR_GEOMS.has(shapeDef(n.type).geom))
    .map((n) => ({ n, f: footprint(n), up: ancestors(n, byId) }))
    .filter((e) => e.f.w > 0 && e.f.h > 0)
    .sort((a, b) => a.f.x - b.f.x);
  const out: PageCheck[] = [];
  for (let i = 0; i < solid.length; i++) {
    const A = solid[i];
    for (let j = i + 1; j < solid.length; j++) {
      const B = solid[j];
      if (B.f.x >= A.f.x + A.f.w) break; // sorted by x: nothing further right can touch A
      if (A.up.has(B.n.id) || B.up.has(A.n.id)) continue;
      const w = Math.min(A.f.x + A.f.w, B.f.x + B.f.w) - Math.max(A.f.x, B.f.x);
      const h = Math.min(A.f.y + A.f.h, B.f.y + B.f.h) - Math.max(A.f.y, B.f.y);
      if (w <= 4 || h <= 4) continue;
      // stacked in 3D (one sits on top of the other) is a layout, not a collision
      const az = A.n.transform.z, bz = B.n.transform.z;
      const vertical = Math.min(az + Math.max(A.n.transform.depth, 1), bz + Math.max(B.n.transform.depth, 1)) - Math.max(az, bz);
      if (vertical <= 0) continue;
      if (w * h < 0.2 * Math.min(A.f.w * A.f.h, B.f.w * B.f.h)) continue;
      // the later one in the page is drawn on top
      const [first, second] = (order.get(A.n.id) ?? 0) < (order.get(B.n.id) ?? 0) ? [A.n, B.n] : [B.n, A.n];
      const [k1, k2] = A.n.id < B.n.id ? [A.n.id, B.n.id] : [B.n.id, A.n.id];
      out.push({ key: `overlap:${k1}:${k2}`, rule: 'overlap', level: 'warning', id: second.id, ids: [first.id, second.id],
        text: '“{a}” is on top of “{b}”. Move one of them, or put them in a container if one belongs inside the other.', params: { a: nameOf(second), b: nameOf(first) } });
    }
  }
  return out;
}

function outsideParent(nodes: DiagramNode[], byId: Map<Id, DiagramNode>): PageCheck[] {
  const out: PageCheck[] = [];
  for (const n of nodes) {
    const p = n.parentId ? byId.get(n.parentId) : undefined;
    if (!p || (p.kind !== 'container' && p.kind !== 'swimlane') || n.kind === 'text') continue;
    const c = footprint(n), f = footprint(p);
    const sticks = Math.max(f.x - c.x, f.y - c.y, c.x + c.w - (f.x + f.w), c.y + c.h - (f.y + f.h));
    if (sticks <= 4) continue;
    const fits = c.w <= f.w && c.h <= f.h;
    out.push({ key: `outside-parent:${n.id}`, rule: 'outside-parent', level: 'warning', id: n.id, ids: [n.id, p.id],
      text: fits ? '“{a}” sticks out of its frame “{b}”.' : '“{a}” is bigger than its frame “{b}”.', params: { a: nameOf(n), b: nameOf(p) },
      fix: fits ? 'move-inside' : undefined });
  }
  return out;
}

const endKey = (e: DiagramEdge) => `${e.source.nodeId}>${e.target.nodeId}`;

function duplicateEdges(page: DiagramPage, byId: Map<Id, DiagramNode>): PageCheck[] {
  const seen = new Map<string, DiagramEdge>();
  const out: PageCheck[] = [];
  for (const e of page.edges) {
    if (e.dbml || !e.source.nodeId || !e.target.nodeId || !byId.has(e.source.nodeId) || !byId.has(e.target.nodeId)) continue;
    const k = `${endKey(e)}|${(e.label ?? '').trim().toLowerCase()}`;
    const first = seen.get(k);
    if (!first) { seen.set(k, e); continue; }
    out.push({ key: `duplicate-edge:${e.id}`, rule: 'duplicate-edge', level: 'warning', id: e.id, ids: [e.id, first.id],
      text: 'Two connectors go from “{a}” to “{b}”.', params: { a: nameOf(byId.get(e.source.nodeId)!), b: nameOf(byId.get(e.target.nodeId)!) }, fix: 'drop-edge' });
  }
  return out;
}

function looseEnds(page: DiagramPage, nodes: DiagramNode[], byId: Map<Id, DiagramNode>): PageCheck[] {
  const out: PageCheck[] = [];
  const touched = new Set<Id>();
  for (const e of page.edges) { touched.add(e.source.nodeId); touched.add(e.target.nodeId); }
  // a connector that ends on a frame counts for what is inside it, and the other way round
  const reached = (n: DiagramNode) => {
    if (touched.has(n.id)) return true;
    for (const id of ancestors(n, byId)) if (touched.has(id)) return true;
    return false;
  };
  const graph = page.edges.filter((e) => !e.dbml).length >= 2;
  for (const n of nodes) {
    if (!graphShape(n)) continue;
    const title = (n.text.title ?? '').trim() || (n.text.subtitle ?? '').trim();
    if (graph && !reached(n) && !page.nodes.some((c) => c.parentId === n.id && touched.has(c.id)))
      out.push({ key: `unconnected:${n.id}`, rule: 'unconnected', level: 'info', id: n.id, ids: [n.id],
        text: 'Nothing connects to “{a}”.', params: { a: nameOf(n) } });
    if (!title && touched.has(n.id))
      out.push({ key: `untitled:${n.id}`, rule: 'untitled', level: 'info', id: n.id, ids: [n.id],
        text: 'A connected “{a}” has no name.', params: { a: shapeDef(n.type).name } });
  }
  for (const n of nodes) {
    if (n.type !== 'decision') continue;
    const outgoing = page.edges.filter((e) => e.source.nodeId === n.id);
    if (outgoing.length >= 2 && outgoing.some((e) => !(e.label ?? '').trim()))
      out.push({ key: `branch-labels:${n.id}`, rule: 'branch-labels', level: 'info', id: n.id, ids: [n.id, ...outgoing.map((e) => e.id)],
        text: 'Label the branches of “{a}” (for example Yes / No).', params: { a: nameOf(n) } });
  }
  return out;
}

/** Every check for one page, errors first. */
export function checkPage(page: DiagramPage, doc: DiagramDocument): PageCheck[] {
  const byId = new Map(page.nodes.map((n) => [n.id, n]));
  const nodes = visibleNodes(page);
  const problems: PageCheck[] = pageProblems(page, doc).map((p) => ({
    key: `${p.rule}:${p.id}:${p.text}:${JSON.stringify(p.params ?? {})}`, rule: p.rule, level: p.level, id: p.id, ids: [p.id], text: p.text, params: p.params
  }));
  const all = [...problems, ...overlaps(nodes, byId), ...outsideParent(nodes, byId), ...duplicateEdges(page, byId), ...looseEnds(page, nodes, byId)];
  return all.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}

/** The position that puts `n` back inside its frame (nearest move), or undefined when it cannot fit. */
export function insideParent(n: DiagramNode, parent: DiagramNode, pad = 8) {
  const c = footprint(n), f = footprint(parent);
  if (c.w > f.w || c.h > f.h) return undefined;
  const p = Math.min(pad, (f.w - c.w) / 2, (f.h - c.h) / 2);
  const dx = Math.max(f.x + p - c.x, Math.min(0, f.x + f.w - p - (c.x + c.w)));
  const dy = Math.max(f.y + p - c.y, Math.min(0, f.y + f.h - p - (c.y + c.h)));
  return { x: n.transform.x + dx, y: n.transform.y + dy };
}
