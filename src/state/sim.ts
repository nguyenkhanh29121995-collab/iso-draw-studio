/** Editing and playing a page's step simulation (v1.29).
 *
 *  Every change to the data goes through `run(command(...))`, so the simulation shares the
 *  document's undo/redo with everything else. Playback is the opposite: it only touches
 *  `store.sim`, which is view state, so scrubbing or presenting never writes to the document
 *  and never marks the project as edited.
 */
import { feature } from './config';
import { create } from 'zustand';
import { command, editPage, typing, type Command } from '../core/history';
import { extendRoute, orderRoute, routeEdgesOf } from '../core/simPackets';
import {
  type AppearStyle, type SimFlow, type SimFrame, type SimStep, type Simulation, type SimChange, type SimProp,
  MAX_STEPS, MAX_STEP_MS, MIN_STEP_MS, emptySimulation, frameAt, normalizeValue, simDuration, simId, stepTimes,
} from '../core/simulation';
import { t } from '../i18n';
import { SIM_OFF, currentPage, history, useEditor, type SimPlayback } from './store';
import type { DiagramPage } from '../core/types';

const st = () => useEditor.getState();
export const pageSim = (pageId?: string): Simulation | undefined => {
  const s = st();
  const page = pageId ? s.doc.pages.find((p) => p.id === pageId) : currentPage(s);
  return page?.simulation;
};

/* ------------------------------------------------------------- the clock */

/** One rAF loop for the whole app. It advances `sim.at` and nothing else; the renderer and the
 *  panels read that value, so a pause or a scrub lands everyone on the same moment. */
let frame = 0, last = 0;

function tick(now: number) {
  frame = 0;
  const s = st();
  const sim = pageSim();
  if (!s.sim.playing || !sim) { last = 0; return; }
  const dt = last ? Math.min(250, now - last) : 0;
  last = now;
  const { starts, total } = stepTimes(sim);
  let at = s.sim.at + dt * s.sim.speed;
  // without auto-advance each step stops on its own last frame and waits for Next
  if (!sim.autoAdvance) {
    const next = starts.find((start) => start > s.sim.at);
    if (next !== undefined && at >= next) { s.set({ sim: { ...s.sim, at: next - 1, playing: false } }); return; }
  }
  if (at >= total) {
    if (sim.loop) at = total ? at % total : 0;
    else {
      s.set({ sim: { ...s.sim, at: total, playing: false } });
      // presenting, and the author asked for it: carry on with the next page's simulation (or just
      // the next page); by default the run simply ends on its last frame
      if (s.present && sim.continueToNextPage) continueOnNextPage();
      return;
    }
  }
  s.set({ sim: { ...s.sim, at } });
  frame = requestAnimationFrame(tick);
}

function continueOnNextPage() {
  const s = st();
  const i = s.doc.pages.findIndex((p) => p.id === s.pageId);
  const next = s.doc.pages[i + 1];
  if (!next) return;
  s.setPage(next.id);
  setTimeout(() => { if (st().present && feature('simulation') && pageSim(next.id)?.steps.length) { simStart(0); simPlay(); } }, 60);
}

function pump() {
  if (frame) return;
  last = 0;
  frame = requestAnimationFrame(tick);
}

function patch(next: Partial<SimPlayback>) {
  const s = st();
  s.set({ sim: { ...s.sim, ...next } });
  if (next.playing) pump();
}

/** Show the simulation on the canvas from the beginning of `index` (default: where it stands). */
export function simStart(index?: number) {
  const s = st();
  const sim = pageSim();
  // v1.34: an administrator can switch the simulation off for everyone, a group or one person
  if (!sim?.steps.length || !feature('simulation')) return;
  const page = currentPage(s);
  const { starts } = stepTimes(sim);
  const at = index === undefined ? (s.sim.pageId === page.id ? s.sim.at : 0) : starts[Math.max(0, Math.min(starts.length - 1, index))] ?? 0;
  patch({ on: true, pageId: page.id, at, cameraHeld: false });
}

export function simPlay() {
  const sim = pageSim();
  if (!sim?.steps.length) return;
  const s = st();
  if (!s.sim.on || s.sim.pageId !== currentPage(s).id) simStart();
  const { starts, total } = stepTimes(sim);
  let at = st().sim.at >= total ? 0 : st().sim.at;
  // paused on the last frame of a step (no auto-advance): Play goes on into the next one
  const next = starts.find((start) => start > at);
  if (next !== undefined && next - at <= 2) at = next;
  patch({ playing: true, at, cameraHeld: false });
}

export const simPause = () => patch({ playing: false });
export const simToggle = () => (st().sim.playing ? simPause() : simPlay());

/** Jump to a moment. Used by the scrubber, by Previous/Next and by replay; always deterministic. */
export function simSeek(at: number) {
  const sim = pageSim();
  if (!sim) return;
  patch({ at: Math.max(0, Math.min(simDuration(sim), at)), on: true, pageId: currentPage(st()).id, cameraHeld: false });
}

export function simStep(delta: 1 | -1) {
  const sim = pageSim();
  if (!sim?.steps.length) return;
  const s = st();
  const { starts, total } = stepTimes(sim);
  let current = 0;
  if (s.sim.at >= total) current = starts.length - 1;
  else for (let i = starts.length - 1; i >= 0; i--) if (s.sim.at >= starts[i]) { current = i; break; }
  // going back inside a step that has been running for a moment restarts it, like a video player
  const restart = delta === -1 && s.sim.at - starts[current] > 400;
  const next = restart ? current : Math.max(0, Math.min(starts.length - 1, current + delta));
  if (!restart && next === current && delta === 1) {
    if (sim.loop) { simSeek(0); return; }
    patch({ at: total, playing: false });
    return;
  }
  patch({ at: starts[next], cameraHeld: false });
}

export function simReplay() {
  simSeek(0);
  patch({ playing: true });
}

/** Leave simulated state: the canvas goes back to exactly what the document says. */
export function simStop() {
  const { speed, guideHidden, recording } = st().sim;
  if (recording) return; // the recorder owns the clock until it is done
  st().set({ sim: { ...SIM_OFF, speed, guideHidden } });
  if (frame) { cancelAnimationFrame(frame); frame = 0; }
}

/** Frame the current step again (its camera, or the blocks it points at), and resume steering. */
export const simFit = () => patch({ cameraHeld: false, fitSeq: st().sim.fitSeq + 1 });
export const simToggleGuide = () => patch({ guideHidden: !st().sim.guideHidden });

export const simSpeed = (speed: number) => patch({ speed: Math.max(.25, Math.min(4, speed)) });
/** The person panned or zoomed by hand: stop steering the camera until Fit or the next step. */
export const simHoldCamera = () => { if (st().sim.on && !st().sim.cameraHeld) patch({ cameraHeld: true }); };

let lastFrame: { sim: Simulation; at: number; frame: SimFrame } | undefined;
/** The frame to draw right now, or undefined when the canvas shows the document itself. The
 *  canvas, the overlay and the panel all ask within one tick; they share one computed frame. */
export function simFrame(): SimFrame | undefined {
  const s = st();
  const sim = pageSim();
  if (!s.sim.on || !sim?.steps.length || s.sim.pageId !== currentPage(s).id) return;
  if (lastFrame && lastFrame.sim === sim && lastFrame.at === s.sim.at) return lastFrame.frame;
  const frame = frameAt(sim, s.sim.at);
  lastFrame = { sim, at: s.sim.at, frame };
  return frame;
}

/* ----------------------------------------------------------------- edits */

const simCommand = (label: string, fn: (sim: Simulation) => Simulation | void): Command =>
  command(label, (doc) => editPage(doc, st().pageId, (draft) => {
    const current = draft.page.simulation ?? emptySimulation();
    const next = fn(structuredClone(current));
    draft.page.simulation = (next ?? current).steps.length ? (next ?? current) : undefined;
  }));

/** One undoable edit. `merge` names the field being typed in: the keystrokes of one burst in it
 *  become a single undo step instead of one per letter (v1.31). */
const edit = (label: string, fn: (sim: Simulation) => Simulation | void, merge?: string) => {
  const cmd = simCommand(label, fn);
  return st().run(merge ? typing(cmd, merge) : cmd);
};

/** The field lost focus: the next keystroke starts its own undo step. */
export const sealTyping = () => history.seal();

/** A drag on the step strip (a step's end, a timing marker): the canvas follows every move,
 *  the whole drag is one undo step, Escape puts everything back. */
export const simGesture = {
  begin(label: string) { if (!history.inTransaction) st().begin(label); },
  move(fn: (sim: Simulation) => Simulation | void) { if (history.inTransaction) st().preview(simCommand('', fn)); },
  end() { if (history.inTransaction) st().commit(); },
  cancel() { if (history.inTransaction) st().cancel(); },
};

export function addStep(partial: Partial<SimStep> = {}, after?: number) {
  const sim = pageSim();
  if (sim && sim.steps.length >= MAX_STEPS) { st().notify(t('A simulation holds at most {n} steps', { n: MAX_STEPS })); return; }
  const step: SimStep = {
    id: simId('s-'),
    title: partial.title ?? t('Step {n}', { n: (sim?.steps.length ?? 0) + 1 }),
    durationMs: partial.durationMs ?? 4000,
    ...partial,
  };
  edit(t('Add simulation step'), (next) => {
    const at = after === undefined ? next.steps.length : Math.max(0, Math.min(next.steps.length, after + 1));
    next.steps.splice(at, 0, step);
    return next;
  });
  return step.id;
}

export const removeStep = (id: string) => edit(t('Delete simulation step'), (next) => {
  next.steps = next.steps.filter((step) => step.id !== id);
  return next;
});

export const updateStep = (id: string, patchStep: Partial<SimStep>, merge?: string) => edit(t('Edit simulation step'), (next) => {
  next.steps = next.steps.map((step) => step.id === id ? { ...step, ...patchStep } : step);
  return next;
}, merge);

/** A step's length, kept inside the limits; timed changes and flows past the new end move in. */
export const resizeStep = (sim: Simulation, id: string, durationMs: number) => {
  const d = Math.max(MIN_STEP_MS, Math.min(MAX_STEP_MS, Math.round(durationMs / 100) * 100));
  sim.steps = sim.steps.map((step) => step.id === id ? { ...step, durationMs: d } : step);
  return sim;
};

/** Move a step one place earlier (-1) or later (+1) — the keyboard way to reorder. */
export function nudgeStep(id: string, delta: -1 | 1) {
  const sim = pageSim(), from = sim?.steps.findIndex((step) => step.id === id) ?? -1;
  if (!sim || from < 0) return false;
  const to = from + delta;
  if (to < 0 || to >= sim.steps.length) return false;
  moveStep(id, to);
  return true;
}

/** Move a step to another position; `to` is the index it should end up at. */
export const moveStep = (id: string, to: number) => edit(t('Reorder simulation steps'), (next) => {
  const from = next.steps.findIndex((step) => step.id === id);
  if (from < 0) return next;
  const [step] = next.steps.splice(from, 1);
  next.steps.splice(Math.max(0, Math.min(next.steps.length, to)), 0, step);
  return next;
});

export const setSimOptions = (patchSim: Partial<Pick<Simulation, 'name' | 'autoAdvance' | 'loop' | 'continueToNextPage' | 'appear' | 'focusColor'>>) =>
  edit(t('Edit simulation'), (next) => ({ ...next, ...patchSim }));

export const removeSimulation = () => st().run(command(t('Delete simulation'), (doc) =>
  editPage(doc, st().pageId, (draft) => { draft.page.simulation = undefined; })));

/* ------------------------------------------------- changes, flows, focus */

export function setChange(stepId: string, targetId: string, prop: SimProp, value: unknown, atMs?: number, merge?: string) {
  const clean = normalizeValue(prop, value);
  if (clean === undefined) return;
  edit(t('Edit simulation step'), (next) => {
    next.steps = next.steps.map((step) => {
      if (step.id !== stepId) return step;
      const changes = [...(step.changes ?? [])];
      const i = changes.findIndex((c) => c.targetId === targetId && c.prop === prop);
      // a new value keeps the moment it was already set to happen at
      const at = atMs ?? (i >= 0 ? changes[i].atMs : undefined);
      const change: SimChange = { id: i >= 0 ? changes[i].id : simId('ch-'), targetId, prop, value: clean, ...(at ? { atMs: at } : {}), ...(i >= 0 && changes[i].fx ? { fx: changes[i].fx } : {}) };
      if (i >= 0) changes[i] = change; else changes.push(change);
      return { ...step, changes };
    });
    return next;
  }, merge);
}

/** When, inside its step, a change happens (0 = as the step starts). */
export const changeAt = (sim: Simulation, stepId: string, changeId: string, atMs: number) => {
  sim.steps = sim.steps.map((step) => {
    if (step.id !== stepId) return step;
    const limit = Math.max(0, step.durationMs - 100);
    const at = Math.max(0, Math.min(limit, Math.round(atMs / 100) * 100));
    return { ...step, changes: (step.changes ?? []).map((c) => {
      if (c.id !== changeId) return c;
      const copy = { ...c }; if (at) copy.atMs = at; else delete copy.atMs;
      return copy;
    }) };
  });
  return sim;
};
export const setChangeAt = (stepId: string, changeId: string, atMs: number, merge?: string) =>
  edit(t('Edit simulation step'), (next) => changeAt(next, stepId, changeId, atMs), merge);

/** How a block shown or hidden by this step enters or leaves (undefined = the simulation's style). */
export const setChangeFx = (stepId: string, targetId: string, fx: AppearStyle | undefined) => edit(t('Edit simulation step'), (next) => {
  next.steps = next.steps.map((step) => step.id !== stepId ? step : {
    ...step, changes: (step.changes ?? []).map((c) => {
      if (c.targetId !== targetId || c.prop !== 'hidden') return c;
      const copy = { ...c }; if (fx) copy.fx = fx; else delete copy.fx;
      return copy;
    }),
  });
  return next;
});

export const clearChange = (stepId: string, targetId: string, prop: SimProp) => edit(t('Edit simulation step'), (next) => {
  next.steps = next.steps.map((step) => {
    if (step.id !== stepId) return step;
    const changes = (step.changes ?? []).filter((c) => !(c.targetId === targetId && c.prop === prop));
    const copy = { ...step }; if (changes.length) copy.changes = changes; else delete copy.changes;
    return copy;
  });
  return next;
});

export function addFlow(stepId: string, flow: Partial<SimFlow> & { route: string[] }) {
  const full: SimFlow = { id: simId('fl-'), kind: 'request', intervalMs: 900, speed: 1, ...flow };
  edit(t('Add a flow'), (next) => {
    next.steps = next.steps.map((step) => step.id === stepId ? { ...step, flows: [...(step.flows ?? []), full] } : step);
    return next;
  });
  return full.id;
}

export const updateFlow = (stepId: string, flowId: string, patchFlow: Partial<SimFlow>, merge?: string) => edit(t('Edit a flow'), (next) => {
  next.steps = next.steps.map((step) => step.id === stepId
    ? { ...step, flows: (step.flows ?? []).map((flow) => {
      if (flow.id !== flowId) return flow;
      const copy: SimFlow = { ...flow, ...patchFlow };
      // undefined in the patch clears the field instead of storing an empty key
      for (const key of Object.keys(patchFlow) as (keyof SimFlow)[]) if (patchFlow[key] === undefined) delete copy[key];
      return copy;
    }) } : step);
  return next;
}, merge);

/** Slide a flow inside its step, keeping how long it runs (a drag on its bar in the strip). */
export const shiftFlow = (sim: Simulation, stepId: string, flowId: string, startMs: number) => {
  sim.steps = sim.steps.map((step) => {
    if (step.id !== stepId) return step;
    return { ...step, flows: (step.flows ?? []).map((flow) => {
      if (flow.id !== flowId) return flow;
      const length = (flow.endMs ?? step.durationMs) - (flow.startMs ?? 0);
      const latest = flow.endMs === undefined ? step.durationMs - 100 : step.durationMs - length;
      const start = Math.max(0, Math.min(Math.max(0, latest), Math.round(startMs / 100) * 100));
      const copy: SimFlow = { ...flow };
      if (start) copy.startMs = start; else delete copy.startMs;
      if (flow.endMs !== undefined) copy.endMs = start + length;
      return copy;
    }) };
  });
  return sim;
};

export const removeFlow = (stepId: string, flowId: string) => edit(t('Delete a flow'), (next) => {
  next.steps = next.steps.map((step) => {
    if (step.id !== stepId) return step;
    const flows = (step.flows ?? []).filter((flow) => flow.id !== flowId);
    const copy = { ...step }; if (flows.length) copy.flows = flows; else delete copy.flows;
    return copy;
  });
  return next;
});

export const setFocus = (stepId: string, ids: string[]) => edit(t('Edit simulation step'), (next) => {
  next.steps = next.steps.map((step) => {
    if (step.id !== stepId) return step;
    const copy = { ...step }; if (ids.length) copy.focusIds = [...new Set(ids)]; else delete copy.focusIds;
    return copy;
  });
  return next;
});

/** Store the camera the person has set up on the canvas as this step's view. */
export const setStepCamera = (stepId: string, camera: SimStep['camera']) => edit(t('Edit simulation step'), (next) => {
  next.steps = next.steps.map((step) => {
    if (step.id !== stepId) return step;
    const copy = { ...step }; if (camera) copy.camera = camera; else delete copy.camera;
    return copy;
  });
  return next;
});

/* ------------------------------------------------ templates in your language */

/** A built-in simulation template, in the app's language (v1.31). Templates are written in English;
 *  their Vietnamese lives in the dictionary under 'tpl:' keys, so a short word such as "Normal" can
 *  never take the place of the same word somewhere else in the interface. Text without a
 *  translation stays as it is. */
export function localizeTemplatePage(page: DiagramPage): DiagramPage {
  const w = (s: string) => { const k = 'tpl:' + s, v = t(k); return v === k ? s : v; };
  const ws = (s: string | undefined) => (s ? w(s) : s);
  page.name = w(page.name);
  page.nodes = page.nodes.map((n) => ({ ...n, text: { ...n.text, title: w(n.text.title), ...(n.text.subtitle ? { subtitle: w(n.text.subtitle) } : {}) } }));
  page.edges = page.edges.map((e) => (e.label ? { ...e, label: w(e.label) } : e));
  const sim = page.simulation;
  if (sim) page.simulation = {
    ...sim, ...(sim.name ? { name: w(sim.name) } : {}),
    steps: sim.steps.map((step) => ({
      ...step, title: w(step.title),
      ...(step.explanation ? { explanation: w(step.explanation) } : {}),
      ...(step.tag ? { tag: { ...step.tag, text: w(step.tag.text) } } : {}),
      ...(step.metrics ? { metrics: step.metrics.map((m) => ({ ...m, label: w(m.label), value: w(m.value) })) } : {}),
      ...(step.callouts ? { callouts: step.callouts.map((c) => ({ ...c, text: w(c.text) })) } : {}),
      ...(step.annotations ? { annotations: step.annotations.map((a) => ({ ...a, text: w(a.text) })) } : {}),
      ...(step.changes ? { changes: step.changes.map((c) => (typeof c.value === 'string' && (c.prop === 'label' || c.prop === 'sublabel' || c.prop === 'edgeLabel') ? { ...c, value: w(c.value) } : c)) } : {}),
      ...(step.flows ? { flows: step.flows.map((f) => (f.label ? { ...f, label: ws(f.label) } : f)) } : {}),
    })),
  };
  return page;
}

/* ------------------------------------------------------- drawing a route */

/** A flow's route being picked on the canvas (v1.31): each connector clicked joins the route if it
 *  touches one of its ends; clicking an end again takes it off; a box selection is put in walking
 *  order. The route stays selected, so the canvas shows it as it grows. */
export interface RouteDraft { pageId: string; stepId: string; flowId?: string; route: string[] }
export const useRouteDraft = create<{ draft: RouteDraft | null }>(() => ({ draft: null }));
let unwatch: (() => void) | undefined;

export function startRoute(stepId: string, flowId?: string) {
  const s = st();
  const edges = routeEdgesOf(currentPage(s).edges);
  const flow = flowId ? pageSim()?.steps.find((x) => x.id === stepId)?.flows?.find((f) => f.id === flowId) : undefined;
  const route = flow ? flow.route.filter((id) => edges.has(id)) : [];
  unwatch?.();
  useRouteDraft.setState({ draft: { pageId: s.pageId, stepId, flowId, route } });
  s.select(route);
  unwatch = useEditor.subscribe((next, prev) => {
    const d = useRouteDraft.getState().draft;
    if (!d) return;
    // another page, Present, or the step itself went away: drop the draft
    if (next.pageId !== d.pageId || next.present || !pageSim()?.steps.some((x) => x.id === d.stepId)) { cancelRoute(); return; }
    if (next.selection !== prev.selection) pickForRoute([...next.selection]);
  });
}

function pickForRoute(ids: string[]) {
  const d = useRouteDraft.getState().draft;
  if (!d) return;
  if (ids.length === d.route.length && ids.every((id) => d.route.includes(id))) return; // our own re-selection
  const edges = routeEdgesOf(currentPage(st()).edges);
  const fresh = ids.filter((id) => edges.has(id) && !d.route.includes(id));
  let route = d.route;
  if (fresh.length === 1) {
    const grown = extendRoute(d.route, fresh[0], edges);
    if (grown) route = grown;
    else st().notify(t('That connector does not touch either end of the route'));
  } else if (fresh.length > 1) {
    const ordered = orderRoute([...d.route, ...fresh], edges);
    if (ordered) route = ordered;
    else st().notify(t('Those connectors do not make one path'));
  } else if (ids.length === 1 && d.route.length && (ids[0] === d.route[0] || ids[0] === d.route[d.route.length - 1])) {
    route = ids[0] === d.route[d.route.length - 1] ? d.route.slice(0, -1) : d.route.slice(1);
  }
  useRouteDraft.setState({ draft: { ...d, route } });
  st().select(route);
}

/** Take the last connector off the route being drawn. */
export function undoRoutePick() {
  const d = useRouteDraft.getState().draft;
  if (!d?.route.length) return;
  const route = d.route.slice(0, -1);
  useRouteDraft.setState({ draft: { ...d, route } });
  st().select(route);
}

/** Keep the route: a new flow, or the flow it was redrawn for. */
export function finishRoute() {
  const d = useRouteDraft.getState().draft;
  endRoute();
  if (!d?.route.length) return;
  if (d.flowId) updateFlow(d.stepId, d.flowId, { route: d.route });
  else addFlow(d.stepId, { route: d.route });
}

export function cancelRoute() { endRoute(); }

function endRoute() {
  unwatch?.();
  unwatch = undefined;
  if (useRouteDraft.getState().draft) useRouteDraft.setState({ draft: null });
}

/** Connectors picked in any order on the canvas, as a route — or why they cannot be one. */
export function routeFromSelection(ids: string[]): string[] | undefined {
  const edges = routeEdgesOf(currentPage(st()).edges);
  return orderRoute(ids.filter((id) => edges.has(id)), edges);
}

/* ----------------------------------------------------------------- video */

/** Record the page's simulation from the first step to the last, with each step's title and
 *  explanation painted as a caption (the guide card is HTML and is not part of the 3D canvas). */
export async function exportSimVideo(onProgress?: (p: number) => void) {
  const A = await import('./actions');
  const { paintSimTags } = await import('../render/simTagPaint');
  const r = A.env.renderer;
  const sim = pageSim();
  if (!r || !sim?.steps.length) return;
  const { starts, total } = stepTimes(sim);
  const wasSpeed = st().sim.speed;
  const { leftOpen, rightOpen } = st();
  // the recording is the whole canvas: the panels step aside so the step camera frames for it
  st().set({ leftOpen: false, rightOpen: false });
  patch({ recording: true, playing: false, speed: 1 });
  st().notify(t('Recording the simulation…'));
  await new Promise((res) => setTimeout(res, 450));
  simStart(0); patch({ playing: false, fitSeq: st().sim.fitSeq + 1 });
  await new Promise((res) => setTimeout(res, 700));
  const caption = (ctx: CanvasRenderingContext2D, at: number, w: number, h: number) => {
    // v1.36: the call names, answers and status chips are HTML over the canvas on screen — paint them too
    paintSimTags(ctx, r.simTagsOnScreen(), w / Math.max(1, r.host.clientWidth));
    let i = 0; for (let k = starts.length - 1; k >= 0; k--) if (at >= starts[k]) { i = k; break; }
    const step = sim.steps[i];
    const pad = Math.round(w * .02), size = Math.max(14, Math.round(h * .028));
    const lines = [`${t('Step {n} of {total}', { n: i + 1, total: sim.steps.length })} · ${step.title}`];
    if (step.explanation) lines.push(step.explanation.length > 140 ? step.explanation.slice(0, 137) + '…' : step.explanation);
    const boxH = pad + lines.length * size * 1.45 + pad * .6;
    ctx.save();
    ctx.fillStyle = 'rgba(251, 249, 244, .94)'; ctx.strokeStyle = 'rgba(43, 42, 39, .35)';
    ctx.beginPath(); ctx.roundRect?.(pad, h - boxH - pad, w - pad * 2, boxH, 12); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#2b2a27';
    lines.forEach((line, n) => {
      ctx.font = `${n ? 400 : 700} ${n ? Math.round(size * .86) : size}px system-ui, sans-serif`;
      ctx.fillText(line, pad * 2, h - boxH - pad + pad + size * (n * 1.45 + .9), w - pad * 4);
    });
    ctx.restore();
  };
  try {
    const video = await import('../core/io/video');
    const blob = await video.sceneVideo3d(r, total, (at) => patch({ at }), onProgress, caption);
    A.download(blob, `${st().doc.name}-simulation.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`, blob.type || 'video/webm');
    st().notify(t('Simulation video saved'));
  } catch (e) { st().notify((e as Error).message); }
  finally { patch({ speed: wasSpeed, recording: false }); st().set({ leftOpen, rightOpen }); }
}
