/**
 * Auto-arrange for database pages, like dbdiagram's picker: four ways to lay the tables out.
 *  - lr:        left to right along the foreign keys (a referenced table before the tables pointing at it)
 *  - pipeline:  left to right along the data lineage; table groups become stages (one column each)
 *  - snowflake: the most connected tables in the centre, the tables around them in rings
 *  - compact:   a tight rectangle, related tables kept near each other
 * Everything works on "units": a table, or a table group with its tables inside.
 */
import { runLayout, type LLink } from '../layout';

export type ArrangeKind = 'lr' | 'pipeline' | 'snowflake' | 'compact';
export const ARRANGE_KINDS: readonly ArrangeKind[] = ['lr', 'pipeline', 'snowflake', 'compact'];
export const isArrangeKind = (v: unknown): v is ArrangeKind => typeof v === 'string' && (ARRANGE_KINDS as readonly string[]).includes(v);

export interface Unit { id: string; width: number; height: number }
type Pos = Map<string, { x: number; y: number }>;

const GAP_X = 120, GAP_Y = 60;

/** Top-left corner of every unit. `links` go from a referenced (parent / upstream) unit to the one
 *  that points at it; `lineage` holds only the data-lineage ones (Dep). */
export function arrangeUnits(kind: ArrangeKind, units: Unit[], links: LLink[], lineage: LLink[] = []): Pos {
  if (!units.length) return new Map();
  if (units.length === 1) return new Map([[units[0].id, { x: 0, y: 0 }]]);
  const clean = dedupe(links, units);
  switch (kind) {
    case 'pipeline': return normalize(pipeline(units, dedupe(lineage, units).length ? dedupe(lineage, units) : clean));
    case 'snowflake': return normalize(snowflake(units, clean));
    case 'compact': return normalize(compact(units, clean));
    default: return runLayout(units.map((u) => ({ ...u, x: 0, y: 0 })), clean, { kind: clean.length ? 'hierarchical' : 'grid', direction: 'LR', gapX: GAP_X, gapY: GAP_Y });
  }
}

/** one link per pair, both ends known, no loops */
function dedupe(links: LLink[], units: Unit[]): LLink[] {
  const ids = new Set(units.map((u) => u.id)), seen = new Set<string>(), out: LLink[] = [];
  for (const l of links) {
    if (l.from === l.to || !ids.has(l.from) || !ids.has(l.to)) continue;
    const k = l.from + '\u0000' + l.to;
    if (!seen.has(k)) { seen.add(k); out.push(l); }
  }
  return out;
}

/** shift so the arrangement starts at (0, 0), snapped to 10 px */
function normalize(pos: Pos): Pos {
  let x0 = Infinity, y0 = Infinity;
  for (const p of pos.values()) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); }
  const out: Pos = new Map();
  for (const [id, p] of pos) out.set(id, { x: Math.round((p.x - x0) / 10) * 10, y: Math.round((p.y - y0) / 10) * 10 });
  return out;
}

/* ------------------------------------------------------------------ pipeline */
/** Columns by longest path from the sources (cycles broken where they block); unlinked units go in
 *  their own columns at the end, in the order of the code. */
function pipeline(units: Unit[], links: LLink[]): Pos {
  const linked = new Set(links.flatMap((l) => [l.from, l.to]));
  const inFlow = units.filter((u) => linked.has(u.id)), loose = units.filter((u) => !linked.has(u.id));
  const layer = new Map<string, number>();
  if (inFlow.length) {
    const pending = new Map(inFlow.map((u) => [u.id, 0]));
    for (const l of links) pending.set(l.to, (pending.get(l.to) ?? 0) + 1);
    const out = new Map<string, string[]>();
    for (const l of links) (out.get(l.from) ?? out.set(l.from, []).get(l.from)!).push(l.to);
    const left = new Set(inFlow.map((u) => u.id));
    const ready = inFlow.filter((u) => pending.get(u.id) === 0).map((u) => u.id);
    for (const id of inFlow.map((u) => u.id)) layer.set(id, 0);
    while (left.size) {
      // a cycle: start from the remaining unit with the fewest unmet inputs (first in the code on a tie)
      if (!ready.length) { const pick = inFlow.filter((u) => left.has(u.id)).sort((a, b) => pending.get(a.id)! - pending.get(b.id)!)[0]; ready.push(pick.id); }
      const id = ready.shift()!;
      if (!left.has(id)) continue;
      left.delete(id);
      for (const to of out.get(id) ?? []) {
        if (!left.has(to)) continue;
        layer.set(to, Math.max(layer.get(to)!, layer.get(id)! + 1));
        pending.set(to, pending.get(to)! - 1);
        if (pending.get(to) === 0) ready.push(to);
      }
    }
  }
  const cols: Unit[][] = [];
  for (const u of inFlow) (cols[layer.get(u.id)!] ??= []).push(u);
  // order inside a column: next to the units that feed it (barycentre of the previous columns)
  const rank = new Map<string, number>();
  cols.forEach((col, ci) => {
    if (ci) {
      const preds = (id: string) => links.filter((l) => l.to === id && rank.has(l.from)).map((l) => rank.get(l.from)!);
      const key = new Map(col.map((u, i) => { const p = preds(u.id); return [u.id, p.length ? p.reduce((a, b) => a + b, 0) / p.length : i]; }));
      col.sort((a, b) => key.get(a.id)! - key.get(b.id)!);
    }
    col.forEach((u, i) => rank.set(u.id, i));
  });
  // unlinked units: columns no taller than the tallest stage (or a square-ish block when nothing links)
  const tallest = Math.max(0, ...cols.map(colHeight));
  const limit = Math.max(tallest, Math.sqrt(loose.reduce((a, u) => a + (u.width + GAP_X) * (u.height + GAP_Y), 0)));
  let cur: Unit[] = [];
  for (const u of loose) {
    if (cur.length && colHeight([...cur, u]) > limit) { cols.push(cur); cur = []; }
    cur.push(u);
  }
  if (cur.length) cols.push(cur);
  const H = Math.max(...cols.map(colHeight));
  const pos: Pos = new Map();
  let x = 0;
  for (const col of cols.filter(Boolean)) {
    let y = (H - colHeight(col)) / 2;
    for (const u of col) { pos.set(u.id, { x, y }); y += u.height + GAP_Y; }
    x += Math.max(...col.map((u) => u.width)) + GAP_X + 40;
  }
  return pos;
}
const colHeight = (col: Unit[]) => (col?.length ? col.reduce((a, u) => a + u.height, 0) + GAP_Y * (col.length - 1) : 0);

/* ------------------------------------------------------------------ snowflake */
/** Each connected part: its most connected unit in the middle, the rest on rings around it, every
 *  branch in its own slice of the circle (a radial tree), then nudged apart where boxes touch.
 *  The biggest part comes first; smaller parts and lone tables are packed beside it. */
function snowflake(units: Unit[], links: LLink[]): Pos {
  const by = new Map(units.map((u) => [u.id, u]));
  const nb = new Map<string, Set<string>>(units.map((u) => [u.id, new Set()]));
  for (const l of links) { nb.get(l.from)!.add(l.to); nb.get(l.to)!.add(l.from); }
  const deg = (id: string) => nb.get(id)!.size;
  const seen = new Set<string>(), parts: string[][] = [];
  for (const u of units) {
    if (seen.has(u.id)) continue;
    const part: string[] = [], q = [u.id]; seen.add(u.id);
    while (q.length) { const id = q.shift()!; part.push(id); for (const o of nb.get(id)!) if (!seen.has(o)) { seen.add(o); q.push(o); } }
    parts.push(part);
  }
  parts.sort((a, b) => b.length - a.length);
  const placed: { pos: Pos; w: number; h: number }[] = [];
  const singles: Unit[] = [];
  for (const part of parts) {
    if (part.length === 1) { singles.push(by.get(part[0])!); continue; }
    placed.push(bounds(radialTree(part, by, nb, deg), by));
  }
  // lay the parts out like units of a compact block: the big flake first, the rest beside it
  const blocks: Unit[] = placed.map((p, i) => ({ id: '#part' + i, width: p.w, height: p.h }));
  const pack = compact([...blocks, ...singles], []);
  const out: Pos = new Map();
  placed.forEach((p, i) => { const o = pack.get('#part' + i)!; for (const [id, q] of p.pos) out.set(id, { x: q.x + o.x, y: q.y + o.y }); });
  for (const s of singles) out.set(s.id, pack.get(s.id)!);
  return out;
}

function radialTree(part: string[], by: Map<string, Unit>, nb: Map<string, Set<string>>, deg: (id: string) => number): Pos {
  const area = (id: string) => by.get(id)!.width * by.get(id)!.height;
  const hub = [...part].sort((a, b) => deg(b) - deg(a) || area(b) - area(a) || part.indexOf(a) - part.indexOf(b))[0];
  // BFS tree from the hub; the busiest neighbours first so they get the widest slices
  const kids = new Map<string, string[]>(), depth = new Map<string, number>([[hub, 0]]), q = [hub];
  while (q.length) {
    const id = q.shift()!;
    const next = [...nb.get(id)!].filter((o) => !depth.has(o)).sort((a, b) => deg(b) - deg(a));
    for (const o of next) { depth.set(o, depth.get(id)! + 1); q.push(o); }
    kids.set(id, next);
  }
  const leaves = new Map<string, number>();
  const count = (id: string): number => { const k = kids.get(id)!; const n = k.length ? k.reduce((a, c) => a + count(c), 0) : 1; leaves.set(id, n); return n; };
  count(hub);
  const diag = (id: string) => Math.hypot(by.get(id)!.width, by.get(id)!.height);
  // the slice of the circle each unit gets, centred on its angle
  const angle = new Map<string, number>(), wedge = new Map<string, number>();
  const assign = (id: string, a0: number, a1: number) => {
    angle.set(id, (a0 + a1) / 2); wedge.set(id, a1 - a0);
    const k = kids.get(id)!, total = k.reduce((a, c) => a + leaves.get(c)!, 0);
    let a = a0;
    for (const c of k) { const w = ((a1 - a0) * leaves.get(c)!) / total; assign(c, a, a + w); a += w; }
  };
  assign(hub, -Math.PI / 2, Math.PI * 1.5);
  // ring radii: far enough from the ring inside, and wide enough that neighbours on a ring do not meet
  const rings: string[][] = [];
  for (const id of part) (rings[depth.get(id)!] ??= []).push(id);
  const radius: number[] = [0];
  for (let r = 1; r < rings.length; r++) {
    const inner = Math.max(...rings[r - 1].map(diag)) / 2, here = Math.max(...rings[r].map(diag)) / 2;
    let R = radius[r - 1] + inner + here + GAP_Y;
    for (const id of rings[r]) R = Math.max(R, (diag(id) + GAP_Y) / Math.max(0.05, Math.min(wedge.get(id)!, Math.PI)));
    radius.push(R);
  }
  const pos: Pos = new Map();
  for (const id of part) {
    const u = by.get(id)!, R = radius[depth.get(id)!], a = angle.get(id)!;
    pos.set(id, { x: Math.cos(a) * R - u.width / 2, y: Math.sin(a) * R - u.height / 2 });
  }
  separate(pos, by);
  return pos;
}

/** push overlapping boxes apart along the shorter overlap (a few rounds) */
function separate(pos: Pos, by: Map<string, Unit>, margin = 40) {
  const ids = [...pos.keys()];
  for (let round = 0; round < 60; round++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = pos.get(ids[i])!, b = pos.get(ids[j])!, A = by.get(ids[i])!, B = by.get(ids[j])!;
      const ox = Math.min(a.x + A.width, b.x + B.width) + margin - Math.max(a.x, b.x);
      const oy = Math.min(a.y + A.height, b.y + B.height) + margin - Math.max(a.y, b.y);
      if (ox <= 0 || oy <= 0) continue;
      moved = true;
      if (ox < oy) { const d = ox / 2 + 1, s = a.x + A.width / 2 <= b.x + B.width / 2 ? 1 : -1; a.x -= d * s; b.x += d * s; }
      else { const d = oy / 2 + 1, s = a.y + A.height / 2 <= b.y + B.height / 2 ? 1 : -1; a.y -= d * s; b.y += d * s; }
    }
    if (!moved) break;
  }
}

/** the arrangement moved to start at (0, 0), with its size */
function bounds(pos: Pos, by: Map<string, Unit>): { pos: Pos; w: number; h: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [id, p] of pos) { const u = by.get(id)!; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + u.width); y1 = Math.max(y1, p.y + u.height); }
  const out: Pos = new Map();
  for (const [id, p] of pos) out.set(id, { x: p.x - x0, y: p.y - y0 });
  return { pos: out, w: x1 - x0, h: y1 - y0 };
}

/* ------------------------------------------------------------------ compact */
/** Masonry: every unit goes to the column that is shortest so far; the column count is the one that
 *  makes the block fit a wide screen best. Units are taken in relationship order (breadth-first from
 *  the busiest table), so related tables land near each other. */
function compact(units: Unit[], links: LLink[]): Pos {
  const order = relatedOrder(units, links);
  let best: { score: number; pos: Pos } | null = null;
  for (let c = 1; c <= order.length; c++) {
    const colH = new Array<number>(c).fill(0), colW = new Array<number>(c).fill(0), cell: [Unit, number, number][] = [];
    for (const u of order) {
      let k = 0; for (let i = 1; i < c; i++) if (colH[i] < colH[k] - 1) k = i;
      cell.push([u, k, colH[k]]); colH[k] += u.height + GAP_Y; colW[k] = Math.max(colW[k], u.width);
    }
    const xs: number[] = []; let x = 0;
    for (let i = 0; i < c; i++) { xs.push(x); x += colW[i] + (colW[i] ? 80 : 0); }
    const W = x - 80, H = Math.max(...colH) - GAP_Y;
    const score = Math.max(W / 1.6, H);
    if (!best || score < best.score - 1) best = { score, pos: new Map(cell.map(([u, k, y]) => [u.id, { x: xs[k], y }])) };
    if (W > H * 3) break; // only getting wider from here
  }
  return best!.pos;
}

function relatedOrder(units: Unit[], links: LLink[]): Unit[] {
  if (!links.length) return [...units].sort((a, b) => b.height - a.height); // tallest first packs tighter
  const by = new Map(units.map((u) => [u.id, u]));
  const nb = new Map<string, string[]>(units.map((u) => [u.id, []]));
  for (const l of links) { nb.get(l.from)!.push(l.to); nb.get(l.to)!.push(l.from); }
  const seen = new Set<string>(), out: Unit[] = [];
  const starts = [...units].sort((a, b) => nb.get(b.id)!.length - nb.get(a.id)!.length);
  for (const s of starts) {
    if (seen.has(s.id)) continue;
    const q = [s.id]; seen.add(s.id);
    while (q.length) { const id = q.shift()!; out.push(by.get(id)!); for (const o of nb.get(id)!) if (!seen.has(o)) { seen.add(o); q.push(o); } }
  }
  return out;
}
