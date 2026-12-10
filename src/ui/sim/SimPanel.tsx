/** The simulation editor: the strip of steps under the canvas, the transport and the step form.
 *  It edits the document through state/sim.ts commands (undo/redo) and plays through the one
 *  clock in the store — previewing changes nothing in the saved diagram. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Select } from '../Select';
import { APPEAR_STYLES, DEFAULT_FOCUS_COLOR, FOCUS_COLORS, stepIndexAt, stepTimes, type AppearStyle } from '../../core/simulation';
import { isPageFullyLocked } from '../../core/layerLock';
import { t } from '../../i18n';
import {
  addStep, exportSimVideo, removeStep, removeSimulation, setSimOptions, simFit, simPause, simPlay, simReplay, simSeek,
  simSpeed, simStart, simStep, simStop, updateStep,
} from '../../state/sim';
import { currentPage, useEditor } from '../../state/store';
import { Icon } from '../Icon';
import { useFloatDrag } from '../useFloatDrag';
import { registry } from '../../state/commands';
import { prettyKeys } from '../../core/shortcuts';
import { useWide } from './useWide';
import { APPEAR_LABEL, SimStepForm } from './SimStepForm';
import { SimStrip } from './SimStrip';
import { MotionCorner, MotionTabs } from '../MotionTabs';
import { clampMotionHeight, readMotionHeight, writeMotionHeight } from '../motionHeight';

const fmt = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
/** " (Alt+Shift+S)" on the Preview button's tooltip, as the user has it bound */
const previewKeysOf = () => { const k = registry.keysFor('simPreview'); return k ? ` (${prettyKeys(k)})` : ''; };

/** The step playing right now on this page, or -1 — a number, so the panel re-renders when the
 *  step changes and not on every tick of the clock (v1.31). */
const currentIndex = (s: ReturnType<typeof useEditor.getState>) => {
  if (!s.sim.on || s.sim.pageId !== s.pageId) return -1;
  const sim = currentPage(s).simulation;
  return sim?.steps.length ? stepIndexAt(sim, s.sim.at) : -1;
};

export function SimPanel() {
  const page = useEditor(currentPage);
  const sim = page.simulation;
  const readOnly = useEditor((s) => s.readOnly) || isPageFullyLocked(page);
  const running = useEditor((s) => s.sim.on && s.sim.pageId === s.pageId);
  const playing = useEditor((s) => s.sim.playing);
  const speed = useEditor((s) => s.sim.speed);
  const current = useEditor(currentIndex);
  const [selected, setSelected] = useState<string | undefined>();
  const [settings, setSettings] = useState(false);
  const [recording, setRecording] = useState(0);
  // v1.31: while a preview runs the form folds away, so the canvas has room to show the run; it
  // opens again on "Back to editing" (and can be opened or folded by hand at any time)
  const [formOpen, setFormOpen] = useState(true);
  const [height, setHeight] = useState(readMotionHeight);
  const sizing = useRef<{ id: number; y: number; h: number } | null>(null);
  // v1.32.1: the panel can be moved off the part of the drawing it hides (not on phones, where it is a sheet)
  const wide = useWide();
  // v1.34 dock layout: at the bottom it moves and resizes from both edges (as before); docked at the
  // top it resizes from both edges; on a side it takes the canvas height and resizes from its inner edge
  const dock = useEditor((s) => s.settings.simDock ?? 'bottom');
  const side = dock === 'left' || dock === 'right';
  const drag = useFloatDrag(side ? 'simPanel.side' : 'simPanel', wide, { minWidth: side ? 340 : 560, movable: dock === 'bottom' });
  const wasRunning = useRef<boolean | null>(null);
  useEffect(() => {
    if (wasRunning.current === running) return;
    const first = wasRunning.current === null;
    wasRunning.current = running;
    if (first && !running) return;
    // docked on a side the panel has the whole height: the form stays open while the preview runs
    const d = useEditor.getState().settings.simDock;
    if (d === 'left' || d === 'right') return;
    setFormOpen(!running);
  }, [running]);
  // v1.35: folding or opening the form glides the panel to its new height instead of jumping
  // (FLIP: the top bar starts where it was and slides). The 1.34 "keep the bar under the pointer"
  // gap is gone — it could leave a folded panel hanging in the middle of the canvas.
  const lastTop = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = drag.ref.current; if (!el) return;
    const before = lastTop.current, now = el.getBoundingClientRect().top;
    lastTop.current = now;
    if (before === null || Math.abs(now - before) < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    el.animate?.([{ transform: `translateY(${before - now}px)` }, { transform: 'translateY(0)' }], { duration: 220, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }, [formOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { const el = drag.ref.current; if (el) lastTop.current = el.getBoundingClientRect().top; });
  // the canvas just got bigger or smaller: frame the step again in the room it has now, unless
  // the camera was moved by hand
  useEffect(() => {
    if (useEditor.getState().sim.on && !useEditor.getState().sim.cameraHeld) requestAnimationFrame(() => simFit());
  }, [formOpen]);

  const steps = sim?.steps ?? [];
  const { starts, total } = sim ? stepTimes(sim) : { starts: [] as number[], total: 0 };
  const step = steps.find((s) => s.id === selected) ?? (current >= 0 ? steps[current] : steps[0]);

  // the step being edited follows playback, so the form always shows what is on screen
  useEffect(() => { if (running && current >= 0) setSelected(steps[current]?.id); }, [current, running]); // eslint-disable-line react-hooks/exhaustive-deps
  // closing the panel ends the preview — unless the panel closed because Present took over the run
  useEffect(() => () => { if (!useEditor.getState().present) simStop(); }, []);

  // the panel's grips, the same with and without steps (v1.36.1)
  const heightGrip = <button type="button" className="timeline-height-grip" aria-label={t('Resize the panel height')} title={t('Drag to resize the panel height')}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); sizing.current = { id: e.pointerId, y: e.clientY, h: height }; }}
      onPointerMove={(e) => { const z = sizing.current; if (z && z.id === e.pointerId) setHeight(clampMotionHeight(z.h + (dock === 'top' ? e.clientY - z.y : z.y - e.clientY))); }}
      onPointerUp={(e) => { if (sizing.current?.id === e.pointerId) { sizing.current = null; writeMotionHeight(height); } }}
      onPointerCancel={() => { sizing.current = null; }}
      onKeyDown={(e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const h = clampMotionHeight(height + ((e.key === 'ArrowUp') !== (dock === 'top') ? 20 : -20)); setHeight(h); writeMotionHeight(h); } }} />;
  const moveGrip = wide && dock === 'bottom' && <button type="button" className="ib sim-grip" {...drag.handle}
        title={t('Drag to move the panel · arrow keys move it · double-click or Home puts it back')}
        aria-label={t('Move the simulation panel')}><Icon name="grip" size={16} /></button>;
  if (!sim || !steps.length) {
    return <div className={'sim-panel sim-empty' + (wide && !side ? ' fixed-h' : '')} ref={drag.ref as React.RefObject<HTMLDivElement>}
      style={{ ...drag.style, ...(wide && !side ? { height: height + 'px', maxHeight: 'none' } : {}) }}>
      {wide && !side && heightGrip}
      <MotionCorner which="sim" />
      <div className="sim-top sim-empty-top" {...(wide ? drag.header : {})}>{moveGrip}<MotionTabs /></div>
      <div>
        <b>{t('No simulation on this page yet')}</b>
        <p className="muted small">{t('A simulation walks through your diagram step by step: what changes, what moves between the blocks, and what the viewer should read at each point.')}</p>
      </div>
      <button type="button" className="btn primary" disabled={readOnly} onClick={() => { const id = addStep({ title: t('Step 1') }); setSelected(id); }}>
        <Icon name="plus" size={15} /> {t('Create a simulation')}
      </button>
    </div>;
  }

  const index = step ? steps.indexOf(step) : -1;
  const previewKeys = previewKeysOf();
  // v1.35.2: with the form open the panel is as tall as the timeline tab (one height, dragged from the
  // grip on top), so switching tabs leaves the tab bar where it is; the form scrolls inside
  const fixedH = wide && !side && !!step && formOpen;
  return <div className={'sim-panel' + (step && formOpen ? ' form-open' : '') + (fixedH ? ' fixed-h' : '') + (drag.moved ? ' moved' : '') + (drag.dragging ? ' dragging' : '')} ref={drag.ref as React.RefObject<HTMLDivElement>}
    style={{ ...drag.style, ...(fixedH ? { height: height + 'px', maxHeight: 'none' } : {}) }}>
    {fixedH && heightGrip}
    <MotionCorner which="sim" />
    {wide && <>
      {dock !== 'left' && <button type="button" className="float-edge l" {...drag.edge('left')} aria-label={t('Resize the simulation panel from its left edge')}
        title={t('Drag to change the width · ← → · double-click: default width')} />}
      {dock !== 'right' && <button type="button" className="float-edge r" {...drag.edge('right')} aria-label={t('Resize the simulation panel from its right edge')}
        title={t('Drag to change the width · ← → · double-click: default width')} />}
    </>}
    <div className="sim-top" {...(wide ? drag.header : {})}>
      {moveGrip}
      <MotionTabs />
      <div className="sim-transport">
        <button type="button" className="ib" title={t('Previous step')} aria-label={t('Previous step')} onClick={() => simStep(-1)}><Icon name="chevronLeft" size={16} /></button>
        <button type="button" className="ib sim-play" title={playing ? t('Pause') : t('Play')} aria-label={playing ? t('Pause') : t('Play')}
          onClick={() => (playing ? simPause() : simPlay())}><Icon name={playing ? 'pause' : 'play'} size={16} /></button>
        <button type="button" className="ib" title={t('Next step')} aria-label={t('Next step')} onClick={() => simStep(1)}><Icon name="chevronRight" size={16} /></button>
        <button type="button" className="ib" title={t('Replay')} aria-label={t('Replay')} onClick={simReplay}><Icon name="replay" size={16} /></button>
      </div>
      <SimClock total={total} />
      <label className="sim-speed">{t('Speed')}
        <Select value={speed} onChange={(e) => simSpeed(Number(e.target.value))} aria-label={t('Playback speed')}>
          {[.25, .5, 1, 1.5, 2, 4].map((x) => <option key={x} value={x}>{x}×</option>)}
        </Select>
      </label>
      <span className="grow" />
      <button type="button" className="btn sm" disabled={!!recording} title={t('Record the whole simulation as a video, with each step\'s caption')}
        onClick={() => { setRecording(1); void exportSimVideo((p) => setRecording(Math.max(1, Math.round(p * 100)))).finally(() => setRecording(0)); }}>
        <Icon name="film" size={14} /> {recording ? t('Recording') + ` ${recording}%` : t('Video')}</button>
      <button type="button" className={'ib' + (settings ? ' on' : '')} aria-expanded={settings} title={t('Simulation settings')} aria-label={t('Simulation settings')} onClick={() => setSettings(!settings)}><Icon name="settings" size={16} /></button>
      <button type="button" className="ib" aria-expanded={formOpen} aria-controls="sim-step-form"
        title={formOpen ? t('Fold the step form away') : t('Show the step form')} aria-label={formOpen ? t('Fold the step form away') : t('Show the step form')}
        onClick={() => setFormOpen(!formOpen)}><Icon name={formOpen ? 'chevronDown' : 'chevronUp'} size={16} /></button>
      {running
        ? <button type="button" className="btn sm" title={t('Back to editing') + previewKeys} onClick={simStop}>{t('Back to editing')}</button>
        : <button type="button" className="btn sm" title={t('Preview') + previewKeys} onClick={() => simStart(index >= 0 ? index : 0)}>{t('Preview')}</button>}
      <button type="button" className="btn sm primary" disabled={readOnly} onClick={() => { const id = addStep({}, index >= 0 ? index : steps.length - 1); setSelected(id); }}>
        <Icon name="plus" size={14} /> {t('Step')}
      </button>
    </div>

    {settings && <div className="sim-settings" role="group" aria-label={t('Simulation settings')}>
      <label className="field sm"><span>{t('Blocks appear')}</span>
        <Select disabled={readOnly} value={sim.appear ?? 'rise'} onChange={(e) => setSimOptions({ appear: e.target.value as AppearStyle })}>
          {APPEAR_STYLES.map((a) => <option key={a} value={a}>{t(APPEAR_LABEL[a])}</option>)}
        </Select></label>
      <div className="field sm"><span>{t('Focus outline')}</span>
        <div className="sim-swatches" role="radiogroup" aria-label={t('Focus outline')}>
          {FOCUS_COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={(sim.focusColor ?? DEFAULT_FOCUS_COLOR) === c} disabled={readOnly}
            className={(sim.focusColor ?? DEFAULT_FOCUS_COLOR) === c ? 'on' : ''} style={{ background: c }} title={c} aria-label={c} onClick={() => setSimOptions({ focusColor: c })} />)}
        </div></div>
      <label className="chk"><input type="checkbox" className="pcheck" disabled={readOnly} checked={sim.autoAdvance} onChange={(e) => setSimOptions({ autoAdvance: e.target.checked })} /><span>{t('Go on to the next step by itself')}</span></label>
      <label className="chk"><input type="checkbox" className="pcheck" disabled={readOnly} checked={sim.loop} onChange={(e) => setSimOptions({ loop: e.target.checked })} /><span>{t('Loop')}</span></label>
      <label className="chk"><input type="checkbox" className="pcheck" disabled={readOnly} checked={!!sim.continueToNextPage} onChange={(e) => setSimOptions({ continueToNextPage: e.target.checked || undefined })} /><span>{t('When presenting, go on to the next page at the end')}</span></label>
      <span className="grow" />
      <button type="button" className="btn sm danger" disabled={readOnly} onClick={() => { simStop(); removeSimulation(); }}>{t('Delete simulation')}</button>
    </div>}

    <SimStrip steps={steps} selectedId={step?.id} current={current} running={running} readOnly={readOnly}
      onPick={(i) => { setSelected(steps[i].id); if (running) simSeek(starts[i]); }} />

    {step && formOpen && <SimStepForm key={step.id} step={step} index={index} count={steps.length} readOnly={readOnly}
      onChange={(patch, merge) => updateStep(step.id, patch, merge)}
      onRemove={() => { removeStep(step.id); setSelected(undefined); }} />}
  </div>;
}

/** "3.4s / 12.0s" — re-renders ten times a second at most, on its own. */
function SimClock({ total }: { total: number }) {
  const tenths = useEditor((s) => (s.sim.on && s.sim.pageId === s.pageId ? Math.floor(s.sim.at / 100) : 0));
  return <span className="sim-time">{fmt(tenths * 100)} / {fmt(total)}</span>;
}
