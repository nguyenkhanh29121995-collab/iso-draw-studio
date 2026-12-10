/** GENERATED from src/core/simulation.ts by scripts/gen-server-core.ts — do not edit by hand. */
/* eslint-disable */
// @ts-nocheck — the app's code, checked by the app's compiler
/** Step-by-step system simulations that belong to a page (v1.29).
 *
 *  A simulation is a list of steps. Every step carries what the diagram should look like while it
 *  runs: state changes applied to nodes and connectors, packet flows along routes of connectors,
 *  a camera pose, HUD metrics and the text shown in the guide.
 *
 *  The whole thing is a pure function of (simulation, time): `frameAt()` rebuilds the state for any
 *  moment from the data alone, so scrubbing, pausing and replaying always land on the same picture
 *  and nothing has to be remembered between frames. Changes are cumulative — a step inherits what
 *  the steps before it did — which is why a step only lists what it alters.
 *
 *  Time comes from one clock (state/sim.ts). The page's keyframe `timeline` is sampled from that
 *  same clock, so the two never run their own playback at once.
 */
export type ShapeEffect = 'none' | 'float' | 'pulse' | 'spin' | 'sway' | 'bounce' | 'alert';

export type SimTone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';
/** How a packet is drawn and what it means; each kind has its own colour and legend entry. */
export type SimFlowKind = 'request' | 'response' | 'heartbeat' | 'slow' | 'write' | 'invalidate' | 'message' | 'error' | 'push' | 'empty';
/** What happens where a packet lands. */
export type SimArrival = 'none' | 'success' | 'fail' | 'reply' | 'enqueue';
/** Connector appearance presets a step can switch between. */
export type SimLine = 'normal' | 'dashed' | 'off' | 'heartbeat' | 'cut' | 'error';
/** Node state a step can switch between (beyond the ok/down a shape already stores). */
export type SimState = 'normal' | 'hot' | 'down' | 'starting';

/** How a block comes into view when a step shows it (and leaves when a step hides it).
 *  rise: drops in from just above with a short spring · pop: grows from small with a slight
 *  overshoot · fade: a pale ghost that firms up · draw: the connectors reaching it are drawn first,
 *  and the block appears when the line arrives · none: there at once. */
export type AppearStyle = 'rise' | 'pop' | 'fade' | 'draw' | 'none';
export const APPEAR_STYLES: AppearStyle[] = ['rise', 'pop', 'fade', 'draw', 'none'];
export const APPEAR_MS = 720, DRAW_MS = 700, EXIT_MS = 480;
/** The glow around the blocks a step points at. */
export const FOCUS_COLORS = ['#2fb36b', '#2f80d0', '#0e9c8f', '#e08a2c', '#c2459a'];
export const DEFAULT_FOCUS_COLOR = FOCUS_COLORS[0];

/** The properties a step may change. Node and connector properties share one list; applying a
 *  connector property to a node (or the other way round) is dropped when the frame is built. */
export type SimProp =
  | 'state' | 'meter' | 'effect' | 'fill' | 'label' | 'sublabel' | 'hidden' | 'count' | 'detail' | 'opacity'
  | 'line' | 'edgeLabel' | 'edgeColor' | 'edgeWidth';

export interface SimChange {
  id: string;
  /** node or connector id on the same page */
  targetId: string;
  prop: SimProp;
  value: string | number | boolean | null;
  /** when inside the step the change lands (default 0 = at the start of the step) */
  atMs?: number;
  /** for 'hidden': how the block enters or leaves (default: the simulation's style) */
  fx?: AppearStyle;
}

export interface SimFlow {
  id: string;
  /** connector ids walked in order; checked against the page when the frame is built */
  route: string[];
  kind: SimFlowKind;
  /** a new packet leaves every intervalMs */
  intervalMs: number;
  /** multiplier on the travel speed (1 = the diagram's normal flow speed) */
  speed: number;
  /** window inside the step; default = the whole step */
  startMs?: number;
  endMs?: number;
  onArrival?: SimArrival;
  /** reverse: walk the route from its last connector back to the first */
  back?: boolean;
  /** v1.34: what the call is called ("GET /orders"): a tag riding with the leading packet, and the event log */
  label?: string;
  /** v1.34: what travels — a packet (default), a person (a user walking the call to the API), a document, a letter */
  carrier?: SimCarrier;
  /** v1.34: the answer shown where it lands ("200 OK", "429 Too many"); by default from onArrival */
  arrivalText?: string;
  /** v1.34: the tag on the answer travelling back (onArrival 'reply'), e.g. "200 · 18 ms" */
  replyLabel?: string;
}
export type SimCarrier = 'packet' | 'actor' | 'doc' | 'mail';
export const SIM_CARRIERS: SimCarrier[] = ['packet', 'actor', 'doc', 'mail'];

export interface SimCallout { id: string; kind: 'insight' | 'warning' | 'tip'; text: string }
export interface SimMetric { id: string; label: string; value: string; tone?: SimTone }
export interface SimAnnotation { id: string; anchorId?: string; text: string; tone?: SimTone }
export interface SimCamera { x: number; y: number; zoom: number; az: number; el: number }

export interface SimStep {
  id: string;
  title: string;
  tag?: { text: string; tone: SimTone };
  durationMs: number;
  explanation?: string;
  callouts?: SimCallout[];
  changes?: SimChange[];
  /** ids lit by the spotlight while the step runs */
  focusIds?: string[];
  camera?: SimCamera;
  flows?: SimFlow[];
  metrics?: SimMetric[];
  annotations?: SimAnnotation[];
}

export interface Simulation {
  /** bumped when the shape of the data changes in a way older readers cannot guess */
  version: 1;
  name?: string;
  steps: SimStep[];
  /** play straight into the next step instead of stopping at its end */
  autoAdvance: boolean;
  loop: boolean;
  /** go to the next page when the last step ends (default: stop) */
  continueToNextPage?: boolean;
  /** how blocks enter and leave unless a change says otherwise (default 'rise') */
  appear?: AppearStyle;
  /** colour of the glowing outline around focused blocks (default green) */
  focusColor?: string;
}

export const SIM_FLOW_KINDS: SimFlowKind[] = ['request', 'response', 'heartbeat', 'slow', 'write', 'invalidate', 'message', 'error', 'push', 'empty'];
export const SIM_LINES: SimLine[] = ['normal', 'dashed', 'off', 'heartbeat', 'cut', 'error'];
export const SIM_STATES: SimState[] = ['normal', 'hot', 'down', 'starting'];
export const SIM_TONES: SimTone[] = ['neutral', 'good', 'warn', 'bad', 'info'];
const ARRIVALS: SimArrival[] = ['none', 'success', 'fail', 'reply', 'enqueue'];
const CALLOUTS: SimCallout['kind'][] = ['insight', 'warning', 'tip'];
const PROPS: SimProp[] = ['state', 'meter', 'effect', 'fill', 'label', 'sublabel', 'hidden', 'count', 'detail', 'opacity', 'line', 'edgeLabel', 'edgeColor', 'edgeWidth'];
const EDGE_PROPS = new Set<SimProp>(['line', 'edgeLabel', 'edgeColor', 'edgeWidth']);
export const isEdgeProp = (prop: SimProp) => EDGE_PROPS.has(prop);

export const MIN_STEP_MS = 400, MAX_STEP_MS = 120_000, MAX_STEPS = 60;

/** Packet colours per kind. Tuned against the paper theme; dark/contrast reuse them with the
 *  diagram's own lighting, and every kind also has a shape in the legend so colour is never alone. */
export const SIM_FLOW_STYLE: Record<SimFlowKind, { color: string; label: string; glyph: string }> = {
  request: { color: '#2f6fd0', label: 'Request', glyph: '●' },
  response: { color: '#1e9e8a', label: 'Response', glyph: '◆' },
  heartbeat: { color: '#8a7fd0', label: 'Heartbeat', glyph: '♥' },
  slow: { color: '#c98a1e', label: 'Slow', glyph: '◐' },
  write: { color: '#7a57c6', label: 'Write', glyph: '■' },
  invalidate: { color: '#c2541f', label: 'Invalidate', glyph: '✕' },
  message: { color: '#3f8f3a', label: 'Queue message', glyph: '▲' },
  error: { color: '#d33b2c', label: 'Error', glyph: '!' },
  push: { color: '#0e8f9c', label: 'Server push', glyph: '➤' },
  empty: { color: '#8d8578', label: 'Empty', glyph: '○' },
};

export const emptySimulation = (): Simulation => ({ version: 1, steps: [], autoAdvance: true, loop: false });

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const str = (v: unknown, fallback = '', max = 400) => typeof v === 'string' ? v.slice(0, max) : fallback;
const pick = <T extends string>(v: unknown, list: T[], fallback: T): T => list.includes(v as T) ? v as T : fallback;

let seq = 0;
export const simId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Read a simulation from untrusted JSON (a file, another instance, an older version). Anything
 *  that does not fit is dropped rather than throwing, like the rest of the schema. */
export function normalizeSimulation(value: unknown): Simulation | undefined {
  if (!value || typeof value !== 'object') return;
  const input = value as Partial<Simulation>;
  if (!Array.isArray(input.steps)) return;
  const seen = new Set<string>();
  const steps: SimStep[] = [];
  for (const raw of input.steps.slice(0, MAX_STEPS)) {
    const step = normalizeStep(raw, seen);
    if (step) steps.push(step);
  }
  if (!steps.length) return;
  return {
    version: 1,
    ...(typeof input.name === 'string' ? { name: str(input.name, '', 120) } : {}),
    steps,
    autoAdvance: input.autoAdvance !== false,
    loop: input.loop === true,
    ...(input.continueToNextPage === true ? { continueToNextPage: true } : {}),
    ...(input.appear && APPEAR_STYLES.includes(input.appear) ? { appear: input.appear } : {}),
    ...(typeof input.focusColor === 'string' && /^#[0-9a-f]{6}$/i.test(input.focusColor) ? { focusColor: input.focusColor } : {}),
  };
}

function normalizeStep(raw: unknown, seen: Set<string>): SimStep | undefined {
  if (!raw || typeof raw !== 'object') return;
  const input = raw as Partial<SimStep>;
  const id = typeof input.id === 'string' && input.id && !seen.has(input.id) ? input.id : simId('s-');
  if (seen.has(id)) return;
  seen.add(id);
  const step: SimStep = {
    id,
    title: str(input.title, 'Step', 160),
    durationMs: isNum(input.durationMs) ? clamp(Math.round(input.durationMs), MIN_STEP_MS, MAX_STEP_MS) : 4000,
  };
  if (input.tag && typeof input.tag === 'object' && typeof input.tag.text === 'string') {
    step.tag = { text: str(input.tag.text, '', 40), tone: pick(input.tag.tone, SIM_TONES, 'neutral') };
  }
  if (typeof input.explanation === 'string') step.explanation = str(input.explanation, '', 2000);
  const ids = new Set<string>();
  if (Array.isArray(input.callouts)) {
    const list = input.callouts.filter((c): c is SimCallout => !!c && typeof c === 'object' && typeof c.text === 'string').slice(0, 8)
      .map((c) => ({ id: uniq(c.id, 'co-', ids), kind: pick(c.kind, CALLOUTS, 'insight'), text: str(c.text, '', 600) }));
    if (list.length) step.callouts = list;
  }
  if (Array.isArray(input.changes)) {
    const list: SimChange[] = [];
    for (const c of input.changes.slice(0, 200)) {
      if (!c || typeof c !== 'object' || typeof c.targetId !== 'string' || !c.targetId) continue;
      if (!PROPS.includes(c.prop as SimProp)) continue;
      const value = normalizeValue(c.prop as SimProp, c.value);
      if (value === undefined) continue;
      list.push({
        id: uniq(c.id, 'ch-', ids), targetId: c.targetId, prop: c.prop as SimProp, value,
        ...(isNum(c.atMs) ? { atMs: clamp(Math.round(c.atMs), 0, MAX_STEP_MS) } : {}),
        ...(c.prop === 'hidden' && c.fx && APPEAR_STYLES.includes(c.fx) ? { fx: c.fx } : {}),
      });
    }
    if (list.length) step.changes = list;
  }
  if (Array.isArray(input.focusIds)) {
    const list = [...new Set(input.focusIds.filter((x): x is string => typeof x === 'string' && !!x))].slice(0, 60);
    if (list.length) step.focusIds = list;
  }
  if (input.camera && typeof input.camera === 'object' && validCamera(input.camera)) step.camera = { ...input.camera };
  if (Array.isArray(input.flows)) {
    const list: SimFlow[] = [];
    for (const f of input.flows.slice(0, 40)) {
      if (!f || typeof f !== 'object' || !Array.isArray(f.route)) continue;
      const route = f.route.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 24);
      if (!route.length) continue;
      list.push({
        id: uniq(f.id, 'fl-', ids), route, kind: pick(f.kind, SIM_FLOW_KINDS, 'request'),
        intervalMs: isNum(f.intervalMs) ? clamp(Math.round(f.intervalMs), 120, 20_000) : 900,
        speed: isNum(f.speed) ? clamp(f.speed, .1, 6) : 1,
        ...(isNum(f.startMs) ? { startMs: clamp(Math.round(f.startMs), 0, MAX_STEP_MS) } : {}),
        ...(isNum(f.endMs) ? { endMs: clamp(Math.round(f.endMs), 0, MAX_STEP_MS) } : {}),
        ...(f.onArrival ? { onArrival: pick(f.onArrival, ARRIVALS, 'none') } : {}),
        ...(f.back === true ? { back: true } : {}),
        ...(typeof f.label === 'string' ? { label: str(f.label, '', 60) } : {}),
        ...(f.carrier && f.carrier !== 'packet' ? { carrier: pick(f.carrier, SIM_CARRIERS, 'packet') } : {}),
        ...(typeof f.arrivalText === 'string' && f.arrivalText.trim() ? { arrivalText: str(f.arrivalText, '', 40) } : {}),
        ...(typeof f.replyLabel === 'string' && f.replyLabel.trim() ? { replyLabel: str(f.replyLabel, '', 40) } : {}),
      });
    }
    if (list.length) step.flows = list;
  }
  if (Array.isArray(input.metrics)) {
    const list = input.metrics.filter((m): m is SimMetric => !!m && typeof m === 'object' && typeof m.label === 'string').slice(0, 10)
      .map((m) => ({ id: uniq(m.id, 'me-', ids), label: str(m.label, '', 40), value: str(String(m.value ?? ''), '', 24), ...(m.tone ? { tone: pick(m.tone, SIM_TONES, 'neutral') } : {}) }));
    if (list.length) step.metrics = list;
  }
  if (Array.isArray(input.annotations)) {
    const list = input.annotations.filter((a): a is SimAnnotation => !!a && typeof a === 'object' && typeof a.text === 'string').slice(0, 20)
      .map((a) => ({ id: uniq(a.id, 'an-', ids), ...(typeof a.anchorId === 'string' && a.anchorId ? { anchorId: a.anchorId } : {}), text: str(a.text, '', 240), ...(a.tone ? { tone: pick(a.tone, SIM_TONES, 'neutral') } : {}) }));
    if (list.length) step.annotations = list;
  }
  return step;
}

function uniq(value: unknown, prefix: string, seen: Set<string>) {
  const id = typeof value === 'string' && value && !seen.has(value) ? value : simId(prefix);
  seen.add(id);
  return id;
}

function validCamera(c: Partial<SimCamera>): c is SimCamera {
  return [c.x, c.y, c.zoom, c.az, c.el].every(isNum) && c.zoom! >= .08 && c.zoom! <= 8 && c.el! > 0 && c.el! < Math.PI / 2;
}

/** Each property accepts one shape of value; anything else means the change is dropped. */
export function normalizeValue(prop: SimProp, value: unknown): SimChange['value'] | undefined {
  switch (prop) {
    case 'state': return SIM_STATES.includes(value as SimState) ? value as string : undefined;
    case 'line': return SIM_LINES.includes(value as SimLine) ? value as string : undefined;
    case 'effect': return typeof value === 'string' && ['none', 'float', 'pulse', 'spin', 'sway', 'bounce', 'alert'].includes(value) ? value : undefined;
    case 'meter': return value === null ? null : isNum(value) ? clamp(Math.round(value), 0, 100) : undefined;
    case 'count': case 'detail': return isNum(value) ? clamp(Math.round(value), 0, 999) : undefined;
    case 'opacity': return isNum(value) ? clamp(value, 0, 1) : undefined;
    case 'edgeWidth': return isNum(value) ? clamp(value, .5, 12) : undefined;
    case 'hidden': return typeof value === 'boolean' ? value : undefined;
    case 'fill': case 'edgeColor': return typeof value === 'string' && /^#[0-9a-f]{3,8}$/i.test(value) ? value : undefined;
    case 'label': case 'sublabel': case 'edgeLabel': return typeof value === 'string' ? value.slice(0, 160) : undefined;
  }
}

/* ------------------------------------------------------------------ timing */

/** Start time of every step plus the total, so any ms maps to a step without a search. */
export function stepTimes(sim: Simulation): { starts: number[]; total: number } {
  const starts: number[] = [];
  let at = 0;
  for (const step of sim.steps) { starts.push(at); at += step.durationMs; }
  return { starts, total: at };
}

export function simDuration(sim: Simulation | undefined) {
  return sim ? stepTimes(sim).total : 0;
}

/** The step playing at `at` (clamped to the first/last step for times outside the run). */
export function stepIndexAt(sim: Simulation, at: number): number {
  const { starts } = stepTimes(sim);
  if (!starts.length) return -1;
  for (let i = starts.length - 1; i >= 0; i--) if (at >= starts[i]) return i;
  return 0;
}

/* --------------------------------------------------------------- the frame */

/** What a node looks like at a moment; only the properties a step actually changed are set. */
export interface SimNodeOverlay {
  state?: SimState; meter?: number | null; effect?: ShapeEffect; fill?: string;
  label?: string; sublabel?: string; hidden?: boolean; count?: number; detail?: number; opacity?: number;
}
export interface SimEdgeOverlay { line?: SimLine; label?: string; color?: string; width?: number }

/** A flow that is running right now, with the time it has been running for. */
export interface SimActiveFlow extends SimFlow { elapsedMs: number }

/** A block coming into view or leaving, and how far along that is. */
export interface SimReveal { kind: 'enter' | 'exit'; style: AppearStyle; /** ms since the change landed */ since: number }

export interface SimFrame {
  /** blocks in the middle of entering or leaving */
  reveals: Map<string, SimReveal>;
  focusColor: string;
  index: number;
  step: SimStep | undefined;
  /** ms since the start of the current step */
  stepAt: number;
  stepStart: number;
  total: number;
  nodes: Map<string, SimNodeOverlay>;
  edges: Map<string, SimEdgeOverlay>;
  flows: SimActiveFlow[];
  focusIds: string[];
  metrics: SimMetric[];
  annotations: SimAnnotation[];
}

const NODE_KEY: Partial<Record<SimProp, keyof SimNodeOverlay>> = {
  state: 'state', meter: 'meter', effect: 'effect', fill: 'fill', label: 'label',
  sublabel: 'sublabel', hidden: 'hidden', count: 'count', detail: 'detail', opacity: 'opacity',
};
const EDGE_KEY: Partial<Record<SimProp, keyof SimEdgeOverlay>> = {
  line: 'line', edgeLabel: 'label', edgeColor: 'color', edgeWidth: 'width',
};

/** Rebuild the whole picture at `at` from the data: every change from earlier steps, then the
 *  changes of the current step that have already landed. Called per frame, so it allocates two
 *  maps and nothing else; the renderer diffs the result against what it last applied. */
export function frameAt(sim: Simulation, at: number): SimFrame {
  const { starts, total } = stepTimes(sim);
  const nodes = new Map<string, SimNodeOverlay>();
  const edges = new Map<string, SimEdgeOverlay>();
  const time = clamp(at, 0, Math.max(0, total));
  const index = sim.steps.length ? Math.max(0, stepIndexAt(sim, time)) : -1;
  const step = index >= 0 ? sim.steps[index] : undefined;
  const stepStart = index >= 0 ? starts[index] : 0;
  const stepAt = time - stepStart;

  const apply = (change: SimChange) => {
    if (isEdgeProp(change.prop)) {
      const key = EDGE_KEY[change.prop]!;
      const overlay = edges.get(change.targetId) ?? {};
      (overlay as Record<string, unknown>)[key] = change.value;
      edges.set(change.targetId, overlay);
    } else {
      const key = NODE_KEY[change.prop]!;
      const overlay = nodes.get(change.targetId) ?? {};
      (overlay as Record<string, unknown>)[key] = change.value;
      nodes.set(change.targetId, overlay);
    }
  };
  // in time order inside each step, so the later of two changes to one property is the one that holds
  const byTime = (list: SimChange[] | undefined) => [...(list ?? [])].sort((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0));
  const shown = new Map<string, { at: number; value: boolean; style: AppearStyle }>();
  const note = (change: SimChange, start: number) => {
    if (change.prop === 'hidden' && typeof change.value === 'boolean')
      shown.set(change.targetId, { at: start + (change.atMs ?? 0), value: change.value, style: change.fx ?? sim.appear ?? 'rise' });
  };
  for (let i = 0; i < index; i++) for (const change of byTime(sim.steps[i].changes)) { apply(change); note(change, starts[i]); }
  if (step) for (const change of byTime(step.changes)) if ((change.atMs ?? 0) <= stepAt) { apply(change); note(change, stepStart); }

  // a block that was just shown animates in; one that was just hidden stays drawn while it leaves
  const reveals = new Map<string, SimReveal>();
  for (const [id, last] of shown) {
    if (last.style === 'none') continue;
    const since = time - last.at;
    if (!last.value) {
      const dur = (last.style === 'draw' ? DRAW_MS : 0) + APPEAR_MS;
      if (since < dur) reveals.set(id, { kind: 'enter', style: last.style, since });
    } else if (since < EXIT_MS) {
      reveals.set(id, { kind: 'exit', style: last.style, since });
      const overlay = nodes.get(id);
      if (overlay) overlay.hidden = false;
    }
  }

  const flows: SimActiveFlow[] = [];
  for (const flow of step?.flows ?? []) {
    const start = flow.startMs ?? 0;
    const end = flow.endMs ?? step!.durationMs;
    if (stepAt >= start && stepAt < Math.max(start, end)) flows.push({ ...flow, elapsedMs: stepAt - start });
  }
  return {
    reveals, focusColor: sim.focusColor ?? DEFAULT_FOCUS_COLOR,
    index, step, stepAt, stepStart, total, nodes, edges, flows,
    focusIds: step?.focusIds ?? [], metrics: step?.metrics ?? [], annotations: step?.annotations ?? [],
  };
}

/* ------------------------------------------------------- reference cleanup */

/** Drop what a deleted node or connector left behind, and nothing else: a step keeps its text,
 *  its other changes and its other flows. A flow whose route lost a connector is removed, since a
 *  broken route cannot be walked; a focus id or annotation anchor simply goes. */
export function removeSimulationTargets(sim: Simulation | undefined, removed: ReadonlySet<string>): Simulation | undefined {
  if (!sim || !removed.size) return sim;
  let touched = false;
  const steps = sim.steps.map((step) => {
    const next: SimStep = { ...step };
    const changes = step.changes?.filter((c) => !removed.has(c.targetId));
    if (changes && changes.length !== step.changes!.length) { touched = true; if (changes.length) next.changes = changes; else delete next.changes; }
    const flows = step.flows?.filter((f) => !f.route.some((id) => removed.has(id)));
    if (flows && flows.length !== step.flows!.length) { touched = true; if (flows.length) next.flows = flows; else delete next.flows; }
    const focus = step.focusIds?.filter((id) => !removed.has(id));
    if (focus && focus.length !== step.focusIds!.length) { touched = true; if (focus.length) next.focusIds = focus; else delete next.focusIds; }
    const annotations = step.annotations?.filter((a) => !a.anchorId || !removed.has(a.anchorId));
    if (annotations && annotations.length !== step.annotations!.length) { touched = true; if (annotations.length) next.annotations = annotations; else delete next.annotations; }
    return next;
  });
  return touched ? { ...sim, steps } : sim;
}

/** Point a copied simulation at the copied page's ids (duplicate page, import). Whatever refers to
 *  something that was not copied goes, the same way removeSimulationTargets drops it. */
export function remapSimulation(sim: Simulation | undefined, idMap: ReadonlyMap<string, string>): Simulation | undefined {
  if (!sim) return sim;
  const to = (id: string) => idMap.get(id);
  const steps = sim.steps.map((step) => {
    const next: SimStep = { ...step };
    delete next.changes; delete next.flows; delete next.focusIds; delete next.annotations;
    const changes = step.changes?.flatMap((c) => { const targetId = to(c.targetId); return targetId ? [{ ...c, targetId }] : []; });
    if (changes?.length) next.changes = changes;
    const flows = step.flows?.flatMap((f) => { const route = f.route.map(to); return route.every(Boolean) ? [{ ...f, route: route as string[] }] : []; });
    if (flows?.length) next.flows = flows;
    const focus = step.focusIds?.flatMap((id) => { const m = to(id); return m ? [m] : []; });
    if (focus?.length) next.focusIds = focus;
    const annotations = step.annotations?.flatMap((a) => {
      if (!a.anchorId) return [{ ...a }];
      const anchorId = to(a.anchorId);
      return anchorId ? [{ ...a, anchorId }] : [];
    });
    if (annotations?.length) next.annotations = annotations;
    return next;
  });
  return { ...sim, steps };
}

/* ----------------------------------------------- the page as the step sees it */

/** Apply a frame to a page and hand back what the canvas should draw.
 *
 *  Only the nodes and connectors a step actually touches become new objects; everything else keeps
 *  its identity, so the renderer's signature check rebuilds just those meshes instead of the whole
 *  scene. The page passed in is never modified — simulated state is a view of the document, so
 *  previewing and presenting leave the saved diagram exactly as it was.
 */
let memo: { page: unknown; key: string; result: unknown } | undefined;

/** What the overlays add up to; while a step runs between two changes this stays the same, so the
 *  canvas is handed the very same object every frame instead of a fresh copy sixty times a second. */
function frameKey(frame: SimFrame) {
  const parts: string[] = [];
  for (const [id, overlay] of frame.nodes) parts.push(id + JSON.stringify(overlay));
  for (const [id, overlay] of frame.edges) parts.push(id + JSON.stringify(overlay));
  for (const flow of frame.flows) parts.push(flow.id + flow.kind + flow.route.join('>'));
  return parts.join('|');
}

export function applyFrame<P extends {
  nodes: readonly unknown[]; edges: readonly unknown[];
}>(page: P, frame: SimFrame): P {
  if (!frame.nodes.size && !frame.edges.size && !frame.flows.length) return page;
  const key = frameKey(frame);
  if (memo && memo.page === page && memo.key === key) return memo.result as P;
  const routed = new Map<string, SimFlowKind>();
  for (const flow of frame.flows) for (const edgeId of flow.route) routed.set(edgeId, flow.kind);

  type AnyNode = Record<string, unknown> & { id: string; style: Record<string, unknown>; text: { title: string; subtitle?: string } };
  type AnyEdge = Record<string, unknown> & { id: string; style: Record<string, unknown> };

  const nodes = (page.nodes as AnyNode[]).map((node) => {
    const overlay = frame.nodes.get(node.id);
    if (!overlay) return node;
    const next: AnyNode = { ...node, style: { ...node.style }, text: { ...node.text } };
    // the shorthand state first, so an explicit meter or effect in the same step still wins
    if (overlay.state) {
      if (overlay.state === 'down') { next.status = 'down'; next.style.effect = 'none'; }
      else if (overlay.state === 'hot') { next.status = 'ok'; next.style.effect = 'alert'; next.meter = typeof node.meter === 'number' && node.meter >= 80 ? node.meter : 92; }
      // "starting" is said with the pulse alone: a lit 3D body turns charcoal when it is made
      // translucent, which reads as broken rather than as coming up
      else if (overlay.state === 'starting') { next.status = 'ok'; next.style.effect = 'pulse'; }
      else { next.status = undefined; next.style.effect = 'none'; }
    }
    if (overlay.meter !== undefined) next.meter = overlay.meter;
    if (overlay.effect !== undefined) next.style.effect = overlay.effect;
    if (overlay.fill !== undefined) { next.style.fill = overlay.fill; next.style.fillEnabled = true; }
    if (overlay.opacity !== undefined) next.style.opacity = overlay.opacity;
    if (overlay.label !== undefined) next.text.title = overlay.label;
    if (overlay.sublabel !== undefined) next.text.subtitle = overlay.sublabel;
    if (overlay.hidden !== undefined) next.hidden = overlay.hidden;
    if (overlay.count !== undefined) next.count = overlay.count;
    if (overlay.detail !== undefined) next.detailCount = overlay.detail;
    return next;
  });

  const edges = (page.edges as AnyEdge[]).map((edge) => {
    const overlay = frame.edges.get(edge.id);
    const kind = routed.get(edge.id);
    if (!overlay && !kind) return edge;
    const next: AnyEdge = { ...edge, style: { ...edge.style } };
    if (overlay?.line) {
      const line = overlay.line;
      next.style.dash = line === 'dashed' || line === 'heartbeat' ? 'dash' : line === 'cut' ? 'dot' : 'solid';
      next.style.opacity = line === 'off' ? .18 : line === 'cut' ? .4 : 1;
      if (line === 'error' || line === 'cut') next.style.color = '#d33b2c';
      if (line === 'off' || line === 'cut') next.style.flow = false;
    }
    if (overlay?.color !== undefined) next.style.color = overlay.color;
    if (overlay?.width !== undefined) next.style.width = overlay.width;
    if (overlay?.label !== undefined) next.label = overlay.label;
    // a connector a flow travels shows the flow's own packets (render/simLayer.ts); its ambient
    // looping flow would put a second, unrelated stream on the same line, so it rests meanwhile
    if (kind) next.style.flow = false;
    return next;
  });
  const result = { ...page, nodes, edges };
  memo = { page, key, result };
  return result;
}
