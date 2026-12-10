/** The strip of steps under the canvas (v1.31).
 *
 *  - Each step is as wide as it is long. Its right edge is a handle: drag it (or focus it and use
 *    ← →) to change how long the step lasts.
 *  - Marks along the bottom of a step show when its timed changes land and when its flows run;
 *    dragging a mark moves that moment.
 *  - Steps reorder by dragging (a long press on touch screens) or with Alt + ← → on the keyboard.
 *  - The playhead is moved straight on the DOM from the clock, so playback never re-renders the
 *    panel or the form below it. */
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { MAX_STEP_MS, MIN_STEP_MS, SIM_FLOW_STYLE, type SimStep, type Simulation } from '../../core/simulation';
import { t } from '../../i18n';
import { changeAt, moveStep, nudgeStep, pageSim, sealTyping, shiftFlow, simGesture, simSeek, updateStep } from '../../state/sim';
import { currentPage, useEditor } from '../../state/store';
import { useEscapeLayer } from '../escape';

const fmt = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
/** moves shorter than this are a click, not a drag (px) */
const DRAG_PX = 5;
/** a finger has to rest this long on a step before it lifts for reordering (ms) */
const LONG_PRESS_MS = 380;

type Reorder = { id: string; pointerId: number; x0: number; y0: number; touch: boolean; armed: boolean; timer: number; to: number };
type Resize = { id: string; pointerId: number; x0: number; msPerPx: number; from: SimStep };
type Mark = { stepId: string; kind: 'change' | 'flow'; id: string; pointerId: number; left: number; width: number; duration: number; startMs: number };

export function SimStrip({ steps, selectedId, current, running, readOnly, onPick }: {
  steps: SimStep[]; selectedId?: string; current: number; running: boolean; readOnly: boolean;
  onPick: (index: number) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const reorder = useRef<Reorder | null>(null);
  const resize = useRef<Resize | null>(null);
  const mark = useRef<Mark | null>(null);
  const swallowClick = useRef(false);
  const [lifted, setLifted] = useState<string>();
  const [dropX, setDropX] = useState<number>();
  const [busy, setBusy] = useState(false);
  const total = steps.reduce((sum, s) => sum + s.durationMs, 0);

  /* ---- the playhead follows the clock without React ---- */
  useEffect(() => {
    const place = () => {
      const el = head.current, box = strip.current;
      if (!el || !box) return;
      const s = useEditor.getState(), sim = currentPage(s).simulation;
      if (!s.sim.on || s.sim.pageId !== currentPage(s).id || !sim?.steps.length) { el.style.display = 'none'; return; }
      let start = 0, i = 0;
      for (; i < sim.steps.length - 1 && s.sim.at >= start + sim.steps[i].durationMs; i++) start += sim.steps[i].durationMs;
      const chip = box.querySelector<HTMLElement>(`[data-step="${sim.steps[i].id}"]`);
      if (!chip) { el.style.display = 'none'; return; }
      const frac = Math.max(0, Math.min(1, (s.sim.at - start) / sim.steps[i].durationMs));
      el.style.display = '';
      el.style.transform = `translateX(${(chip.offsetLeft + chip.offsetWidth * frac).toFixed(1)}px)`;
    };
    place();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : undefined;
    if (strip.current) ro?.observe(strip.current);
    const off = useEditor.subscribe((s, p) => { if (s.sim !== p.sim || s.doc !== p.doc || s.pageId !== p.pageId) place(); });
    return () => { off(); ro?.disconnect(); };
  }, [steps.length]);

  /* ---- a finger dragging a lifted step must not scroll the strip (React's touch listeners are passive) ---- */
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const stop = (e: TouchEvent) => { if (reorder.current?.armed || resize.current || mark.current) e.preventDefault(); };
    el.addEventListener('touchmove', stop, { passive: false });
    return () => el.removeEventListener('touchmove', stop);
  }, []);

  const chips = () => [...(strip.current?.querySelectorAll<HTMLElement>('.sim-chip') ?? [])];

  /* ---- reorder ---- */
  const endReorder = (commit: boolean) => {
    const r = reorder.current;
    reorder.current = null;
    window.clearTimeout(r?.timer);
    setLifted(undefined); setDropX(undefined); setBusy(false);
    if (r?.armed) {
      swallowClick.current = true;
      if (commit) {
        const from = steps.findIndex((s) => s.id === r.id);
        if (from >= 0 && r.to !== from) moveStep(r.id, r.to);
      }
    }
  };
  const dropTarget = (r: Reorder, clientX: number) => {
    const box = strip.current!.getBoundingClientRect();
    const others = chips().filter((c) => c.dataset.step !== r.id);
    let to = 0;
    for (const c of others) { const b = c.getBoundingClientRect(); if (clientX > b.left + b.width / 2) to++; }
    // the line goes in the gap the step would land in
    const before = others[to - 1]?.getBoundingClientRect(), after = others[to]?.getBoundingClientRect();
    const x = before && after ? (before.right + after.left) / 2 : before ? before.right + 2 : after ? after.left - 2 : clientX;
    r.to = to;
    setDropX(x - box.left + strip.current!.scrollLeft);
  };
  const onChipDown = (e: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    swallowClick.current = false;
    if (readOnly || e.button !== 0 || reorder.current || resize.current || mark.current) return;
    const touch = e.pointerType === 'touch';
    const r: Reorder = { id, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, touch, armed: false, timer: 0, to: steps.findIndex((s) => s.id === id) };
    const target = e.currentTarget;
    const arm = () => {
      if (reorder.current !== r) return;
      r.armed = true;
      try { target.setPointerCapture(r.pointerId); } catch { /* the pointer is already gone */ }
      setLifted(id); setBusy(true);
      if (touch) navigator.vibrate?.(8);
    };
    if (touch) r.timer = window.setTimeout(arm, LONG_PRESS_MS);
    reorder.current = r;
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== r.pointerId || reorder.current !== r) return;
      const dx = ev.clientX - r.x0, dy = ev.clientY - r.y0;
      if (!r.armed) {
        if (r.touch) { if (Math.hypot(dx, dy) > 8) { window.clearTimeout(r.timer); cleanup(); reorder.current = null; } return; }
        if (Math.abs(dx) < DRAG_PX) return;
        arm();
      }
      dropTarget(r, ev.clientX);
      // near either end of a strip that scrolls (phones), keep it moving
      const box = strip.current!.getBoundingClientRect();
      if (ev.clientX < box.left + 28) strip.current!.scrollLeft -= 10;
      else if (ev.clientX > box.right - 28) strip.current!.scrollLeft += 10;
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId !== r.pointerId) return; cleanup(); if (reorder.current === r) endReorder(ev.type === 'pointerup'); };
    const cleanup = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  /* ---- change a step's length ---- */
  const onEdgeDown = (e: ReactPointerEvent<HTMLSpanElement>, step: SimStep) => {
    if (readOnly || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const chip = e.currentTarget.parentElement!;
    resize.current = { id: step.id, pointerId: e.pointerId, x0: e.clientX, msPerPx: step.durationMs / Math.max(40, chip.offsetWidth), from: step };
    e.currentTarget.setPointerCapture(e.pointerId);
    simGesture.begin(t('Change the length of a step'));
    setBusy(true);
  };
  const onEdgeMove = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const r = resize.current;
    if (!r || e.pointerId !== r.pointerId) return;
    const d = clampMs(r.from.durationMs + (e.clientX - r.x0) * r.msPerPx);
    simGesture.move((sim) => replaceStep(sim, r.from.id, { ...r.from, durationMs: d }));
  };
  const onEdgeUp = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const r = resize.current;
    if (!r || e.pointerId !== r.pointerId) return;
    resize.current = null; setBusy(false);
    if (e.type === 'pointerup') simGesture.end(); else simGesture.cancel();
  };
  const onEdgeKey = (e: ReactKeyboardEvent<HTMLSpanElement>, step: SimStep) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!delta || readOnly) return;
    e.preventDefault();
    updateStep(step.id, { durationMs: clampMs(step.durationMs + delta * (e.shiftKey ? 1000 : 100)) }, `sim:${step.id}:duration`);
  };

  /* ---- move a mark (a timed change or a flow) inside its step ---- */
  const onMarkDown = (e: ReactPointerEvent<HTMLSpanElement>, step: SimStep, kind: 'change' | 'flow', id: string, startMs: number) => {
    if (readOnly || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const lane = e.currentTarget.parentElement!.getBoundingClientRect();
    mark.current = { stepId: step.id, kind, id, pointerId: e.pointerId, left: lane.left, width: Math.max(20, lane.width), duration: step.durationMs, startMs };
    e.currentTarget.setPointerCapture(e.pointerId);
    simGesture.begin(kind === 'change' ? t('Move a change in time') : t('Move a flow in time'));
    setBusy(true);
  };
  const onMarkMove = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const m = mark.current;
    if (!m || e.pointerId !== m.pointerId) return;
    const at = ((e.clientX - m.left) / m.width) * m.duration;
    simGesture.move((sim) => m.kind === 'change' ? changeAt(sim, m.stepId, m.id, at) : shiftFlow(sim, m.stepId, m.id, at));
  };
  const onMarkUp = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const m = mark.current;
    if (!m || e.pointerId !== m.pointerId) return;
    mark.current = null; setBusy(false);
    if (e.type === 'pointerup') simGesture.end(); else simGesture.cancel();
  };

  // Escape puts a drag back where it started
  useEscapeLayer(busy, () => {
    if (reorder.current) endReorder(false);
    if (resize.current || mark.current) { resize.current = null; mark.current = null; simGesture.cancel(); }
    setBusy(false);
  }, 40);
  // a step strip that unmounts mid-drag must not leave a transaction open
  useEffect(() => () => { if (resize.current || mark.current) simGesture.cancel(); }, []);

  const seekBetween = (clientX: number) => {
    // a click on the strip itself (between steps): go to the start of the step that follows
    const list = chips();
    const i = list.findIndex((c) => c.getBoundingClientRect().left >= clientX);
    const index = i < 0 ? list.length - 1 : i;
    const sim = pageSim();
    if (!sim) return;
    let start = 0;
    for (let k = 0; k < index; k++) start += sim.steps[k].durationMs;
    simSeek(start);
  };

  return <div className={'sim-strip' + (lifted ? ' reordering' : '')} ref={strip} role="list" aria-label={t('Steps')}
    onPointerDown={(e) => { if (e.target === e.currentTarget && running) seekBetween(e.clientX); }}>
    {steps.map((s, i) => {
      const timed = (s.changes ?? []).filter((c) => (c.atMs ?? 0) > 0);
      return <div key={s.id} role="listitem" data-step={s.id}
        className={'sim-chip' + (s.id === selectedId ? ' on' : '') + (i === current ? ' live' : '') + (lifted === s.id ? ' lifted' : '')}
        style={{ flexGrow: total ? Math.max(1, (s.durationMs / total) * 100) : 1 }}>
        <button type="button" className="sim-chip-main" aria-current={i === current ? 'step' : undefined}
          aria-keyshortcuts={readOnly ? undefined : 'Alt+ArrowLeft Alt+ArrowRight'}
          title={readOnly ? s.title : `${s.title} — ${t('drag to reorder, or Alt + ← →')}`}
          onPointerDown={(e) => onChipDown(e, s.id)}
          onContextMenu={(e) => { if (reorder.current) e.preventDefault(); }}
          onClick={() => { if (swallowClick.current) { swallowClick.current = false; return; } onPick(i); }}
          onKeyDown={(e) => {
            if (!e.altKey || readOnly || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
            e.preventDefault();
            if (nudgeStep(s.id, e.key === 'ArrowLeft' ? -1 : 1)) {
              // keep the keyboard on the step that moved
              requestAnimationFrame(() => strip.current?.querySelector<HTMLButtonElement>(`[data-step="${s.id}"] .sim-chip-main`)?.focus());
            }
          }}>
          <span className="sim-chip-n">{i + 1}</span>
          <span className="sim-chip-t">{s.title}</span>
          {s.tag && <span className={'tagchip tone-' + s.tag.tone}>{s.tag.text}</span>}
          <span className="sim-chip-d muted">{fmt(s.durationMs)}</span>
        </button>
        {(timed.length > 0 || (s.flows?.length ?? 0) > 0) && <div className="sim-chip-marks" aria-hidden="true">
          {s.flows?.map((f) => {
            const from = f.startMs ?? 0, to = Math.min(s.durationMs, f.endMs ?? s.durationMs);
            const late = from >= s.durationMs;
            return <span key={f.id} className={'sim-mark flow' + (late ? ' late' : '')}
              style={{ left: `${Math.min(100, (from / s.durationMs) * 100)}%`, width: `${Math.max(2, ((Math.max(from, to) - from) / s.durationMs) * 100)}%`, background: SIM_FLOW_STYLE[f.kind].color }}
              title={`${t(SIM_FLOW_STYLE[f.kind].label)} · ${fmt(from)}–${fmt(f.endMs ?? s.durationMs)}`}
              onPointerDown={(e) => onMarkDown(e, s, 'flow', f.id, from)} onPointerMove={onMarkMove} onPointerUp={onMarkUp} onPointerCancel={onMarkUp} />;
          })}
          {timed.map((c) => <span key={c.id} className={'sim-mark change' + ((c.atMs ?? 0) >= s.durationMs ? ' late' : '')}
            style={{ left: `${Math.min(100, ((c.atMs ?? 0) / s.durationMs) * 100)}%` }}
            title={fmt(c.atMs ?? 0)}
            onPointerDown={(e) => onMarkDown(e, s, 'change', c.id, c.atMs ?? 0)} onPointerMove={onMarkMove} onPointerUp={onMarkUp} onPointerCancel={onMarkUp} />)}
        </div>}
        {!readOnly && <span className="sim-chip-edge" role="slider" tabIndex={0}
          aria-label={t('Length of step {n}', { n: i + 1 })} aria-valuemin={MIN_STEP_MS / 1000} aria-valuemax={MAX_STEP_MS / 1000}
          aria-valuenow={s.durationMs / 1000} aria-valuetext={fmt(s.durationMs)} title={t('Drag to change how long this step lasts')}
          onPointerDown={(e) => onEdgeDown(e, s)} onPointerMove={onEdgeMove} onPointerUp={onEdgeUp} onPointerCancel={onEdgeUp}
          onKeyDown={(e) => onEdgeKey(e, s)} onBlur={sealTyping} />}
      </div>;
    })}
    {dropX !== undefined && <div className="sim-drop" style={{ transform: `translateX(${dropX.toFixed(1)}px)` }} aria-hidden="true" />}
    <div className="sim-head" ref={head} aria-hidden="true" />
  </div>;
}

const clampMs = (ms: number) => Math.max(MIN_STEP_MS, Math.min(MAX_STEP_MS, Math.round(ms / 100) * 100));
const replaceStep = (sim: Simulation, id: string, step: SimStep) => { sim.steps = sim.steps.map((s) => s.id === id ? step : s); return sim; };
