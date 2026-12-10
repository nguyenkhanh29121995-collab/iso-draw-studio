/** Step simulations in Present mode (v1.29, phase 4). Presenting a page that has a simulation
 *  starts it from the first step; changing page starts that page's own (or stops it); leaving
 *  Present stops it, so the canvas shows the document again. ← / → step, Space plays and pauses —
 *  never while the person is typing — and the fly-through tour keeps its keys on pages without one. */
import { useServerConfig } from '../../state/config';
import { useEffect, useRef } from 'react';
import { stepIndexAt } from '../../core/simulation';
import { t } from '../../i18n';
import { simFit, simPlay, simReplay, simStart, simStep, simStop, simToggle } from '../../state/sim';
import { currentPage, useEditor } from '../../state/store';
import { Icon } from '../Icon';

const typing = (e: KeyboardEvent) => {
  const el = e.target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

export function useSimPresent() {
  const present = useEditor((s) => s.present);
  const pageId = useEditor((s) => s.pageId);
  const allowed = useServerConfig((s) => s.features.simulation !== false);
  const has = useEditor((s) => !!currentPage(s).simulation?.steps.length) && allowed;
  useEffect(() => {
    if (!present) { if (useEditor.getState().sim.on) simStop(); return; }
    if (has) { simStart(0); simPlay(); } else simStop();
  }, [present, pageId, has]);
  useEffect(() => {
    if (!present || !has) return;
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); e.stopPropagation(); simStep(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); e.stopPropagation(); simStep(-1); }
      else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); simToggle(); }
      else if (e.key === 'Home') { e.preventDefault(); simReplay(); }
      else if (e.key.toLowerCase() === 'f' && !e.shiftKey) { e.preventDefault(); simFit(); }
    };
    // capture: the page's other keys (tour, canvas shortcuts) do not also act on the same press
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [present, has]);
  return has;
}

/** The step on screen — a number, so the controls re-render when the step changes, not every frame. */
const stepIndex = (s: ReturnType<typeof useEditor.getState>) => {
  const sim = currentPage(s).simulation;
  return sim?.steps.length ? Math.max(0, stepIndexAt(sim, s.sim.at)) : 0;
};

export function SimPresentControls() {
  const playing = useEditor((s) => s.sim.playing);
  const index = useEditor(stepIndex);
  const sim = useEditor((s) => currentPage(s).simulation);
  if (!sim?.steps.length) return null;
  const step = sim.steps[index];
  return <>
    <button type="button" className="ib" aria-label={t('Previous step')} title={t('Previous step') + ' (←)'} onClick={() => simStep(-1)}><Icon name="chevronLeft" size={16} /></button>
    <button type="button" className="ib on" aria-label={playing ? t('Pause') : t('Play')} title={(playing ? t('Pause') : t('Play')) + ' (Space)'} onClick={simToggle}><Icon name={playing ? 'pause' : 'play'} size={16} /></button>
    <span className="pp sim-pp" title={step?.title}>{t('Step {n} of {total}', { n: index + 1, total: sim.steps.length })} · {step?.title}</span>
    <button type="button" className="ib" aria-label={t('Next step')} title={t('Next step') + ' (→)'} onClick={() => simStep(1)}><Icon name="chevronRight" size={16} /></button>
    <button type="button" className="ib" aria-label={t('Replay')} title={t('Replay') + ' (Home)'} onClick={simReplay}><Icon name="replay" size={16} /></button>
    <button type="button" className="ib" aria-label={t('Frame this step again')} title={t('Frame this step again') + ' (F)'} onClick={simFit}><Icon name="fit" size={16} /></button>
    <span className="sep" />
  </>;
}

/** The embedded viewer (v1.31): a page with a simulation gets a small player in the embed bar —
 *  play, step back and forth, stop — with the same keys as Present (← → Space) once the frame has
 *  the keyboard. `&play=1` in the embed link starts it by itself when the diagram has loaded. */
export function SimEmbedControls() {
  const has = useEditor((s) => !!currentPage(s).simulation?.steps.length);
  const on = useEditor((s) => s.sim.on && s.sim.pageId === s.pageId);
  const playing = useEditor((s) => s.sim.playing);
  const index = useEditor(stepIndex);
  const total = useEditor((s) => currentPage(s).simulation?.steps.length ?? 0);
  const auto = useRef(typeof location !== 'undefined' && new URLSearchParams(location.search).get('play') === '1');
  useEffect(() => { if (auto.current && has) { auto.current = false; simStart(0); simPlay(); } }, [has]);
  // another page without a simulation of its own: nothing keeps playing
  useEffect(() => { if (!has && useEditor.getState().sim.on) simStop(); }, [has]);
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      if (e.key === 'ArrowRight') { e.preventDefault(); simStep(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); simStep(-1); }
      else if (e.key === ' ') { e.preventDefault(); simToggle(); }
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [on]);
  if (!has) return null;
  if (!on) return <button type="button" className="btn sm primary" onClick={() => { simStart(0); simPlay(); }}><Icon name="play" size={14} /> {t('Play the simulation')}</button>;
  return <div className="embed-sim" role="group" aria-label={t('Simulation')}>
    <button type="button" className="ib" aria-label={t('Previous step')} title={t('Previous step') + ' (←)'} onClick={() => simStep(-1)}><Icon name="chevronLeft" size={16} /></button>
    <button type="button" className="ib on" aria-label={playing ? t('Pause') : t('Play')} title={(playing ? t('Pause') : t('Play')) + ' (Space)'} onClick={simToggle}><Icon name={playing ? 'pause' : 'play'} size={16} /></button>
    <span className="embed-sim-n">{t('Step {n} of {total}', { n: index + 1, total })}</span>
    <button type="button" className="ib" aria-label={t('Next step')} title={t('Next step') + ' (→)'} onClick={() => simStep(1)}><Icon name="chevronRight" size={16} /></button>
    <button type="button" className="ib" aria-label={t('Stop the simulation')} title={t('Stop the simulation')} onClick={simStop}><Icon name="close" size={15} /></button>
  </div>;
}
