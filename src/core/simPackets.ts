/** Discrete packets on a simulation flow (v1.29, phase 2) — the part that is pure arithmetic.
 *
 *  A flow is a route of connectors. Packet k leaves the first node at k × interval and travels the
 *  route at a constant speed, so where every packet is at a moment follows from that moment alone:
 *  scrubbing, pausing or replaying lands on the same picture with nothing remembered in between.
 *  The renderer only turns the distances returned here into positions on its own geometry.
 */
import { flowDirection } from './flow';
import type { SimFlow, SimFlowKind, SimLine, SimState } from './simulation';
import type { DiagramEdge } from './types';

export interface RouteEdge { id: string; source: string; target: string; /** arrow points target → source */ back: boolean }
export interface RouteHop { edgeId: string; /** walked source → target */ forward: boolean }
export interface ResolvedRoute { hops: RouteHop[]; /** node ids from where the packet leaves to where it lands */ nodes: string[] }

/** Walk the connectors of a route in order. Consecutive connectors must share a node; a route that
 *  does not hang together is refused (undefined) rather than drawn as packets jumping between lines. */
export function resolveRoute(route: string[], edges: ReadonlyMap<string, RouteEdge>, back = false): ResolvedRoute | undefined {
  const list = route.map((id) => edges.get(id));
  if (!list.length || list.some((e) => !e)) return;
  const es = list as RouteEdge[];
  const hops: RouteHop[] = [];
  let cur: string;
  if (es.length === 1) {
    const forward = !es[0].back;
    hops.push({ edgeId: es[0].id, forward });
  } else {
    const next = es[1];
    const joins = (n: string) => n === next.source || n === next.target;
    if (joins(es[0].target)) hops.push({ edgeId: es[0].id, forward: true });
    else if (joins(es[0].source)) hops.push({ edgeId: es[0].id, forward: false });
    else return;
  }
  const first = es[0];
  let nodes = [hops[0].forward ? first.source : first.target, hops[0].forward ? first.target : first.source];
  cur = nodes[1];
  for (let i = 1; i < es.length; i++) {
    const e = es[i];
    if (e.source === cur) { hops.push({ edgeId: e.id, forward: true }); cur = e.target; }
    else if (e.target === cur) { hops.push({ edgeId: e.id, forward: false }); cur = e.source; }
    else return;
    nodes.push(cur);
  }
  if (back) {
    hops.reverse();
    for (const h of hops) h.forward = !h.forward;
    nodes = nodes.reverse();
  }
  return { hops, nodes };
}

/** The connectors of a page as routes see them (which way each arrow points). */
export function routeEdgesOf(edges: readonly Pick<DiagramEdge, 'id' | 'source' | 'target' | 'style'>[]): Map<string, RouteEdge> {
  const out = new Map<string, RouteEdge>();
  for (const e of edges) out.set(e.id, { id: e.id, source: e.source.nodeId, target: e.target.nodeId, back: flowDirection(e.style) === -1 });
  return out;
}

/** Put connectors picked in any order (a box selection, clicks out of order) in walking order.
 *  Undefined when they do not make one unbranched path. The walk follows the arrows when it can,
 *  so a flow picked from the end backwards still runs the way the diagram points. */
export function orderRoute(ids: readonly string[], edges: ReadonlyMap<string, RouteEdge>): string[] | undefined {
  const es = [...new Set(ids)].map((id) => edges.get(id));
  if (!es.length || es.some((e) => !e)) return;
  const list = es as RouteEdge[];
  if (list.length === 1) return [list[0].id];
  const at = new Map<string, RouteEdge[]>();
  for (const e of list) for (const n of [e.source, e.target]) { const bucket = at.get(n); if (bucket) bucket.push(e); else at.set(n, [e]); }
  if ([...at.values()].some((b) => b.length > 2)) return; // a branch: more than one way on
  const ends = [...at].filter(([, b]) => b.length === 1).map(([n]) => n);
  if (ends.length !== 2 && ends.length !== 0) return;
  // the arrow on the end connector leaves this node: start here
  const leaves = (n: string) => { const e = at.get(n)![0]; return e.back ? e.target === n : e.source === n; };
  const start = ends.length ? (leaves(ends[0]) || !leaves(ends[1]) ? ends[0] : ends[1]) : (list[0].back ? list[0].target : list[0].source);
  const order: string[] = [], used = new Set<string>();
  let cur = start;
  while (order.length < list.length) {
    const e = at.get(cur)?.find((x) => !used.has(x.id));
    if (!e) return; // two separate pieces
    used.add(e.id);
    order.push(e.id);
    cur = e.source === cur ? e.target : e.source;
  }
  return order;
}

/** Grow a route by one connector clicked on the canvas: it must touch the route's last block
 *  (or, while it is one connector long, either end of it), or its first block. */
export function extendRoute(route: readonly string[], id: string, edges: ReadonlyMap<string, RouteEdge>): string[] | undefined {
  if (!edges.has(id) || route.includes(id)) return;
  if (!route.length) return [id];
  // both ends may accept it (a route one connector long); keep the walk that follows the arrows
  const options = [[...route, id], [id, ...route]].filter((r) => resolveRoute(r, edges));
  if (!options.length) return;
  return options.sort((a, b) => withArrows(b, edges) - withArrows(a, edges))[0];
}

/** How many hops of a route are walked the way their arrows point. */
function withArrows(route: string[], edges: ReadonlyMap<string, RouteEdge>) {
  const r = resolveRoute(route, edges);
  return r ? r.hops.filter((h) => h.forward !== edges.get(h.edgeId)!.back).length : -1;
}

/** What is wrong with a stored route, for the warning beside it: a connector that no longer
 *  exists, or the first connector (by position) that does not meet the one before it. */
export function routeProblem(route: readonly string[], edges: ReadonlyMap<string, RouteEdge>): { at: number; why: 'missing' | 'gap' | 'empty' } | undefined {
  if (!route.length) return { at: 0, why: 'empty' };
  const missing = route.findIndex((id) => !edges.has(id));
  if (missing >= 0) return { at: missing, why: 'missing' };
  if (resolveRoute([...route], edges)) return;
  for (let i = 1; i < route.length; i++) if (!resolveRoute(route.slice(0, i + 1), edges)) return { at: i, why: 'gap' };
  return { at: 0, why: 'gap' };
}

/** Where a route stops being passable: a broken or hidden connector stops packets half way along
 *  it; a node that is down stops them just before they reach it. A route that starts at a node
 *  that is down sends nothing. */
export interface RouteBlock { hop: number; frac: number; at: 'link' | 'node'; nodeId?: string; edgeId?: string }
export function routeBlock(route: ResolvedRoute, nodeState: (id: string) => SimState | undefined, edgeLine: (id: string) => SimLine | undefined): RouteBlock | 'dead' | undefined {
  if (nodeState(route.nodes[0]) === 'down') return 'dead';
  for (let i = 0; i < route.hops.length; i++) {
    const line = edgeLine(route.hops[i].edgeId);
    if (line === 'cut' || line === 'off') return { hop: i, frac: .5, at: 'link', edgeId: route.hops[i].edgeId };
    const reached = route.nodes[i + 1];
    if (nodeState(reached) === 'down') return { hop: i, frac: .9, at: 'node', nodeId: reached };
  }
  return undefined;
}

/** Route is "hot" when the node it lands on is overloaded: packets wait there in a visible queue. */
export const routeLandsHot = (route: ResolvedRoute, nodeState: (id: string) => SimState | undefined) =>
  nodeState(route.nodes[route.nodes.length - 1]) === 'hot';

/** Plane pixels per millisecond at speed 1; a kind can be naturally faster or slower. */
export const BASE_SPEED = .24;
const KIND_SPEED: Partial<Record<SimFlowKind, number>> = { slow: .45, heartbeat: 1.4, push: 1.2, empty: .8 };
export const packetSpeed = (flow: Pick<SimFlow, 'speed' | 'kind'>) => BASE_SPEED * flow.speed * (KIND_SPEED[flow.kind] ?? 1);

/** How long the arrival (or failure) ring lingers, and how long a packet waits at a hot node. */
export const FX_MS = 650, HOT_DWELL_MS = 1400, QUEUE_GAP = 16;
/** Never more than this many packets drawn for one flow, however short its interval. */
export const MAX_PACKETS_PER_FLOW = 40;

export type PacketPhase = 'travel' | 'queued' | 'arrived' | 'blocked';
export interface Packet {
  k: number;
  /** distance along the route, plane px */
  d: number;
  phase: PacketPhase;
  /** ms since the packet arrived or was stopped (rings fade with it); 0 while travelling */
  age: number;
  /** ms since the packet left */
  life: number;
}

export interface ScheduleInput {
  /** ms since the flow started */
  elapsed: number;
  intervalMs: number;
  /** plane px per ms */
  speed: number;
  /** route length, plane px */
  total: number;
  /** distance at which packets are stopped (a broken link or a down node), if any */
  blockD?: number;
  /** packets wait this long at the end before leaving (a hot node) */
  dwellMs?: number;
  /** the flow stops emitting after this many ms (its window), already-sent packets finish */
  emitUntil?: number;
}

/** Every packet that is visible at `elapsed`, in order of departure. Pure: same input, same list. */
export function schedulePackets(input: ScheduleInput): Packet[] {
  const { elapsed, intervalMs, speed, total } = input;
  if (!(total > 0) || !(speed > 0) || !(intervalMs > 0) || elapsed < 0) return [];
  const dwell = Math.max(0, input.dwellMs ?? 0);
  const stopAt = input.blockD !== undefined ? Math.max(0, Math.min(total, input.blockD)) : total;
  const travelMs = stopAt / speed;
  // how long a packet stays on screen after it leaves: travel, then a wait, then its ring
  const visibleMs = travelMs + (input.blockD !== undefined ? FX_MS : dwell + FX_MS);
  const lastK = Math.floor(Math.min(elapsed, input.emitUntil ?? Infinity) / intervalMs);
  const firstK = Math.max(0, Math.ceil((elapsed - visibleMs) / intervalMs), lastK - MAX_PACKETS_PER_FLOW + 1);
  const out: Packet[] = [];
  for (let k = firstK; k <= lastK; k++) {
    const life = elapsed - k * intervalMs;
    if (life < 0) continue;
    if (life < travelMs) { out.push({ k, d: life * speed, phase: 'travel', age: 0, life }); continue; }
    const age = life - travelMs;
    if (input.blockD !== undefined) { if (age < FX_MS) out.push({ k, d: stopAt, phase: 'blocked', age, life }); continue; }
    if (age < dwell) out.push({ k, d: total, phase: 'queued', age, life });
    else if (age - dwell < FX_MS) out.push({ k, d: total, phase: 'arrived', age: age - dwell, life });
  }
  // a hot node keeps its queue in a visible line: each waiting packet sits one gap behind the one
  // ahead of it, and a packet still on its way cannot run into the back of the line
  if (dwell > 0) {
    let slot = 0;
    for (const p of out) if (p.phase === 'queued') { p.d = Math.max(0, total - slot * QUEUE_GAP); slot++; }
    const tail = total - slot * QUEUE_GAP;
    for (const p of out) if (p.phase === 'travel' && p.d > tail) p.d = Math.max(0, tail);
  }
  return out;
}

/** Replies leave the far end when each request has been served, and walk the route backwards. */
export function replyElapsed(input: Pick<ScheduleInput, 'elapsed' | 'speed' | 'total' | 'dwellMs'>) {
  return input.elapsed - input.total / input.speed - Math.max(0, input.dwellMs ?? 0);
}
