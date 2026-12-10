/** The form for one simulation step: what the viewer reads, how long it lasts, what it changes on
 *  the diagram, what moves along the connectors and where the camera looks. Everything here runs
 *  through the undoable commands in state/sim.ts. */
import { useState } from 'react';
import { Select } from '../Select';
import { resolveRoute, routeEdgesOf, routeProblem, orderRoute } from '../../core/simPackets';
import {
  APPEAR_STYLES, MAX_STEP_MS, MIN_STEP_MS, SIM_FLOW_KINDS, SIM_CARRIERS, type SimCarrier, SIM_FLOW_STYLE, SIM_LINES, SIM_STATES, SIM_TONES, simId,
  type AppearStyle, type SimArrival, type SimCallout, type SimFlow, type SimFlowKind, type SimStep, type SimTone,
} from '../../core/simulation';
import { t } from '../../i18n';
import {
  addFlow, cancelRoute, clearChange, finishRoute, nudgeStep, removeFlow, routeFromSelection, sealTyping, setChange,
  setChangeAt, setChangeFx, setFocus, setStepCamera, startRoute, undoRoutePick, updateFlow, useRouteDraft,
} from '../../state/sim';
import { currentPage, useEditor } from '../../state/store';
import * as A from '../../state/actions';
import { Icon } from '../Icon';

const STATE_LABEL: Record<string, string> = { normal: 'Normal', hot: 'Overloaded', down: 'Down', starting: 'Starting' };
export const APPEAR_LABEL: Record<AppearStyle, string> = { rise: 'Appear: rise', pop: 'Appear: pop', fade: 'Appear: fade in', draw: 'Appear: after its connectors', none: 'Appear: at once' };
const ARRIVAL_LABEL: Record<SimArrival, string> = { none: 'On arrival: nothing', success: 'On arrival: success ring', fail: 'On arrival: failure ring', reply: 'On arrival: reply comes back', enqueue: 'On arrival: queued' };
const CALLOUT_KINDS: SimCallout['kind'][] = ['insight', 'warning', 'tip'];
const CALLOUT_NAME: Record<SimCallout['kind'], string> = { insight: 'Insight', warning: 'Watch out', tip: 'Tip' };
/** What each changed property is called in the list of changes. Own keys ('prop:…') so the words
 *  cannot collide with the same English word used elsewhere in the app. */
const PROP_LABEL: Record<string, string> = {
  state: 'prop:state', meter: 'prop:meter', effect: 'prop:effect', fill: 'prop:fill', label: 'prop:label',
  sublabel: 'prop:sublabel', hidden: 'prop:hidden', count: 'prop:count', detail: 'prop:detail', opacity: 'prop:opacity',
  line: 'prop:line', edgeLabel: 'prop:edgeLabel', edgeColor: 'prop:edgeColor', edgeWidth: 'prop:edgeWidth',
};
/** The property's name in the interface language; English shows the plain word, not the key. */
const propWord = (prop: string) => { const key = PROP_LABEL[prop] ?? prop, v = t(key); return v === key ? prop.replace(/([A-Z])/g, ' $1').toLowerCase() : v; };
// own keys: 'Cut', 'Line' and 'Off' already mean other things elsewhere in the app
const LINE_LABEL: Record<string, string> = {
  normal: 'Line: normal', dashed: 'Line: dashed', off: 'Line: hidden',
  heartbeat: 'Line: heartbeat', cut: 'Line: broken', error: 'Line: error',
};

export function SimStepForm({ step, index, count, readOnly, onChange, onRemove }: {
  step: SimStep; index: number; count: number; readOnly: boolean;
  /** `merge` names the field being typed in, so a burst of keystrokes is one undo step */
  onChange: (patch: Partial<SimStep>, merge?: string) => void; onRemove: () => void;
}) {
  const typed = (field: string) => `sim:${step.id}:${field}`;
  const page = useEditor(currentPage);
  const selection = useEditor((s) => s.selection);
  const [tab, setTab] = useState<'text' | 'changes' | 'flows'>('text');
  const name = (id: string): string => {
    const n = page.nodes.find((x) => x.id === id);
    if (n) return n.text.title || t('Unnamed');
    const e = page.edges.find((x) => x.id === id);
    if (!e) return t('Unnamed');
    if (e.label) return e.label;
    const end = (nid: string) => page.nodes.find((x) => x.id === nid)?.text.title || '?';
    return `${end(e.source.nodeId)} → ${end(e.target.nodeId)}`;
  };
  const picked = [...selection];
  const pickedNodes = picked.filter((id) => page.nodes.some((n) => n.id === id));
  const pickedEdges = picked.filter((id) => page.edges.some((e) => e.id === id));

  return <div className="sim-form" id="sim-step-form">
    <div className="sim-form-h">
      <span className="sim-form-n">{t('Step {n}', { n: index + 1 })}</span>
      <div className="tabs sm">
        {(['text', 'changes', 'flows'] as const).map((id) => <button key={id} type="button" role="tab" aria-selected={tab === id}
          className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
          {id === 'text' ? t('Text') : id === 'changes' ? t('Changes') : t('Flows')}
          {id === 'changes' && step.changes?.length ? <span className="chip-n">{step.changes.length}</span> : null}
          {id === 'flows' && step.flows?.length ? <span className="chip-n">{step.flows.length}</span> : null}
        </button>)}
      </div>
      <span className="grow" />
      <button type="button" className="ib" disabled={readOnly || index === 0} title={t('Move this step earlier (Alt + ←)')} aria-label={t('Move this step earlier')}
        onClick={() => nudgeStep(step.id, -1)}><Icon name="chevronLeft" size={15} /></button>
      <button type="button" className="ib" disabled={readOnly || index >= count - 1} title={t('Move this step later (Alt + →)')} aria-label={t('Move this step later')}
        onClick={() => nudgeStep(step.id, 1)}><Icon name="chevronRight" size={15} /></button>
      <button type="button" className="ib" disabled={readOnly} title={t('Delete this step')} aria-label={t('Delete this step')} onClick={onRemove}><Icon name="trash" size={15} /></button>
    </div>

    {tab === 'text' && <div className="sim-form-b">
      <label className="field"><span>{t('Title')}</span>
        <input value={step.title} disabled={readOnly} maxLength={160} onBlur={sealTyping} onChange={(e) => onChange({ title: e.target.value }, typed('title'))} /></label>
      <label className="field"><span>{t('Duration')}</span>
        <Num label={t('Duration')} suffix="s" disabled={readOnly} value={step.durationMs / 1000} min={MIN_STEP_MS / 1000} max={MAX_STEP_MS / 1000}
          onValue={(v) => v !== undefined && onChange({ durationMs: Math.round(v * 10) * 100 }, typed('duration'))} /></label>
      <label className="field"><span>{t('Badge')}</span>
        <input value={step.tag?.text ?? ''} disabled={readOnly} maxLength={40} placeholder={t('e.g. Peak hour')} onBlur={sealTyping}
          onChange={(e) => onChange({ tag: e.target.value ? { text: e.target.value, tone: step.tag?.tone ?? 'neutral' } : undefined }, typed('badge'))} /></label>
      {step.tag && <label className="field"><span>{t('Badge colour')}</span>
        <Select value={step.tag.tone} disabled={readOnly} onChange={(e) => onChange({ tag: { text: step.tag!.text, tone: e.target.value as SimTone } })}>
          {SIM_TONES.map((tone) => <option key={tone} value={tone}>{t(tone)}</option>)}
        </Select></label>}
      <label className="field col"><span>{t('Explanation')}</span>
        <textarea rows={3} value={step.explanation ?? ''} disabled={readOnly} maxLength={2000} onBlur={sealTyping}
          placeholder={t('What is happening, in a sentence or two. The viewer reads this beside the diagram.')}
          onChange={(e) => onChange({ explanation: e.target.value || undefined }, typed('explanation'))} /></label>
      <div className="sim-row">
        <button type="button" className="btn sm" disabled={readOnly || !picked.length}
          title={t('Light up what is selected on the canvas while this step runs')}
          onClick={() => setFocus(step.id, picked)}><Icon name="target" size={14} /> {t('Focus on selection')}</button>
        {step.focusIds?.length ? <button type="button" className="btn sm" disabled={readOnly} onClick={() => setFocus(step.id, [])}>{t('Clear focus ({n})', { n: step.focusIds.length })}</button> : null}
        <button type="button" className="btn sm" disabled={readOnly}
          title={t('Remember the camera as it is now; the step moves there when it starts')}
          onClick={() => { const c = A.env.renderer?.sessionCamera; if (c) setStepCamera(step.id, { x: c.x, y: c.y, zoom: c.zoom, az: c.az, el: c.el }); }}>
          <Icon name="fit" size={14} /> {step.camera ? t('Update camera') : t('Save camera')}</button>
        {step.camera && <button type="button" className="btn sm" disabled={readOnly} onClick={() => setStepCamera(step.id, undefined)}>{t('Clear camera')}</button>}
      </div>

      <div className="sim-sub">
        <div className="sim-sub-h"><b>{t('Measurements')}</b><span className="muted small">{t('Chips across the top of the canvas while this step runs.')}</span>
          <button type="button" className="btn xs" disabled={readOnly || (step.metrics?.length ?? 0) >= 10}
            onClick={() => onChange({ metrics: [...(step.metrics ?? []), { id: simId('me-'), label: t('Latency'), value: '40 ms', tone: 'neutral' }] })}><Icon name="plus" size={12} /> {t('Add')}</button></div>
        {step.metrics?.map((m, i) => <div className="sim-row sim-line" key={m.id}>
          <input aria-label={t('Name')} value={m.label} disabled={readOnly} maxLength={40} onBlur={sealTyping} onChange={(e) => onChange({ metrics: step.metrics!.map((x, j) => j === i ? { ...x, label: e.target.value } : x) }, typed(`metric:${m.id}:label`))} />
          <input aria-label={t('Value')} className="mono" value={m.value} disabled={readOnly} maxLength={24} onBlur={sealTyping} onChange={(e) => onChange({ metrics: step.metrics!.map((x, j) => j === i ? { ...x, value: e.target.value } : x) }, typed(`metric:${m.id}:value`))} />
          <Select aria-label={t('Badge colour')} value={m.tone ?? 'neutral'} disabled={readOnly} onChange={(e) => onChange({ metrics: step.metrics!.map((x, j) => j === i ? { ...x, tone: e.target.value as SimTone } : x) })}>
            {SIM_TONES.map((tone) => <option key={tone} value={tone}>{t(tone)}</option>)}</Select>
          <button type="button" className="ib xs" disabled={readOnly} aria-label={t('Remove')} onClick={() => onChange({ metrics: step.metrics!.filter((_, j) => j !== i) })}><Icon name="close" size={13} /></button>
        </div>)}
      </div>

      <div className="sim-sub">
        <div className="sim-sub-h"><b>{t('Callouts')}</b><span className="muted small">{t('Short notes under the explanation.')}</span>
          <button type="button" className="btn xs" disabled={readOnly || (step.callouts?.length ?? 0) >= 8}
            onClick={() => onChange({ callouts: [...(step.callouts ?? []), { id: simId('co-'), kind: 'insight', text: '' }] })}><Icon name="plus" size={12} /> {t('Add')}</button></div>
        {step.callouts?.map((c, i) => <div className="sim-row sim-line" key={c.id}>
          <Select aria-label={t('Kind')} value={c.kind} disabled={readOnly} onChange={(e) => onChange({ callouts: step.callouts!.map((x, j) => j === i ? { ...x, kind: e.target.value as SimCallout['kind'] } : x) })}>
            {CALLOUT_KINDS.map((k) => <option key={k} value={k}>{t(CALLOUT_NAME[k])}</option>)}</Select>
          <input className="grow" aria-label={t('Text')} value={c.text} disabled={readOnly} maxLength={600} onBlur={sealTyping} onChange={(e) => onChange({ callouts: step.callouts!.map((x, j) => j === i ? { ...x, text: e.target.value } : x) }, typed(`callout:${c.id}`))} />
          <button type="button" className="ib xs" disabled={readOnly} aria-label={t('Remove')} onClick={() => onChange({ callouts: step.callouts!.filter((_, j) => j !== i) })}><Icon name="close" size={13} /></button>
        </div>)}
      </div>

      <div className="sim-sub">
        <div className="sim-sub-h"><b>{t('Notes on blocks')}</b><span className="muted small">{t('A small label pinned above a block during this step.')}</span>
          <button type="button" className="btn xs" disabled={readOnly || !pickedNodes.length}
            onClick={() => onChange({ annotations: [...(step.annotations ?? []), ...pickedNodes.map((id) => ({ id: simId('an-'), anchorId: id, text: name(id), tone: 'neutral' as SimTone }))] })}><Icon name="plus" size={12} /> {t('Pin to selection')}</button></div>
        {step.annotations?.map((a, i) => <div className="sim-row sim-line" key={a.id}>
          <span className="muted small sim-anchor">{a.anchorId ? name(a.anchorId) : '—'}</span>
          <input className="grow" aria-label={t('Text')} value={a.text} disabled={readOnly} maxLength={240} onBlur={sealTyping} onChange={(e) => onChange({ annotations: step.annotations!.map((x, j) => j === i ? { ...x, text: e.target.value } : x) }, typed(`note:${a.id}`))} />
          <Select aria-label={t('Badge colour')} value={a.tone ?? 'neutral'} disabled={readOnly} onChange={(e) => onChange({ annotations: step.annotations!.map((x, j) => j === i ? { ...x, tone: e.target.value as SimTone } : x) })}>
            {SIM_TONES.map((tone) => <option key={tone} value={tone}>{t(tone)}</option>)}</Select>
          <button type="button" className="ib xs" disabled={readOnly} aria-label={t('Remove')} onClick={() => onChange({ annotations: step.annotations!.filter((_, j) => j !== i) })}><Icon name="close" size={13} /></button>
        </div>)}
      </div>
    </div>}

    {tab === 'changes' && <div className="sim-form-b">
      <p className="muted small">{t('Select a block or a connector on the canvas, then set what this step does to it. A step inherits everything the steps before it changed.')}</p>
      {!picked.length && <p className="muted small">{t('Nothing is selected.')}</p>}
      {pickedNodes.map((id) => <div className="sim-target" key={id}>
        <b>{name(id)}</b>
        <div className="sim-row">
          <label className="field sm"><span>{t('State')}</span>
            <Select disabled={readOnly} value={String(step.changes?.find((c) => c.targetId === id && c.prop === 'state')?.value ?? '')}
              onChange={(e) => e.target.value ? setChange(step.id, id, 'state', e.target.value) : clearChange(step.id, id, 'state')}>
              <option value="">{t('unchanged')}</option>
              {SIM_STATES.map((s) => <option key={s} value={s}>{t(STATE_LABEL[s])}</option>)}
            </Select></label>
          <label className="field sm"><span>{t('Load %')}</span>
            <Num label={t('Load %')} digits={0} step={5} optional placeholder={t('unchanged')} disabled={readOnly} min={0} max={100}
              value={numOrUndef(step.changes?.find((c) => c.targetId === id && c.prop === 'meter')?.value)}
              onValue={(v) => v === undefined ? clearChange(step.id, id, 'meter') : setChange(step.id, id, 'meter', v, undefined, typed(`${id}:meter`))} /></label>
          <label className="field sm"><span>{t('Label')}</span>
            <input disabled={readOnly} placeholder={t('unchanged')} onBlur={sealTyping}
              value={String(step.changes?.find((c) => c.targetId === id && c.prop === 'label')?.value ?? '')}
              onChange={(e) => e.target.value === '' ? clearChange(step.id, id, 'label') : setChange(step.id, id, 'label', e.target.value, undefined, typed(`${id}:label`))} /></label>
          {(() => {
            const vis = step.changes?.find((c) => c.targetId === id && c.prop === 'hidden');
            return <>
              <label className="field sm"><span>{t('Visibility')}</span>
                <Select disabled={readOnly} value={vis ? (vis.value ? 'hide' : 'show') : ''}
                  onChange={(e) => e.target.value ? setChange(step.id, id, 'hidden', e.target.value === 'hide') : clearChange(step.id, id, 'hidden')}>
                  <option value="">{t('unchanged')}</option>
                  <option value="show">{t('Appears in this step')}</option>
                  <option value="hide">{t('Leaves in this step')}</option>
                </Select></label>
              {vis && <label className="field sm"><span>{t('How')}</span>
                <Select disabled={readOnly} value={vis.fx ?? ''} onChange={(e) => setChangeFx(step.id, id, (e.target.value || undefined) as AppearStyle | undefined)}>
                  <option value="">{t('Simulation default')}</option>
                  {APPEAR_STYLES.map((a) => <option key={a} value={a}>{t(APPEAR_LABEL[a])}</option>)}
                </Select></label>}
            </>;
          })()}
        </div>
      </div>)}
      {pickedEdges.map((id) => <div className="sim-target" key={id}>
        <b>{name(id)}</b>
        <div className="sim-row">
          <label className="field sm"><span>{t('Line style')}</span>
            <Select disabled={readOnly} value={String(step.changes?.find((c) => c.targetId === id && c.prop === 'line')?.value ?? '')}
              onChange={(e) => e.target.value ? setChange(step.id, id, 'line', e.target.value) : clearChange(step.id, id, 'line')}>
              <option value="">{t('unchanged')}</option>
              {SIM_LINES.map((l) => <option key={l} value={l}>{t(LINE_LABEL[l])}</option>)}
            </Select></label>
        </div>
      </div>)}
      {step.changes?.length ? <ul className="sim-list">
        {[...step.changes].sort((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0)).map((c) => <li key={c.id} className={(c.atMs ?? 0) >= step.durationMs ? 'late' : undefined}>
          <span className="grow">{name(c.targetId)} · {propWord(c.prop)} → <b>{String(c.value)}</b></span>
          <label className="sim-mini" title={t('When it happens, counted from the start of the step')}>{t('Happens at')}
            <Num label={t('Happens at (seconds into the step)')} suffix="s" disabled={readOnly} value={(c.atMs ?? 0) / 1000} min={0} max={Math.max(0, step.durationMs - 100) / 1000}
              onValue={(v) => v !== undefined && setChangeAt(step.id, c.id, v * 1000, typed(`at:${c.id}`))} /></label>
          <button type="button" className="ib xs" disabled={readOnly} aria-label={t('Remove')} onClick={() => clearChange(step.id, c.targetId, c.prop)}><Icon name="close" size={13} /></button>
        </li>)}
      </ul> : null}
    </div>}

    {tab === 'flows' && <SimFlows step={step} readOnly={readOnly} pickedEdges={pickedEdges} typed={typed} />}
  </div>;
}

const numOrUndef = (v: unknown) => (typeof v === 'number' ? v : undefined);
const fmtNum = (v: number | undefined, digits: number) => (v === undefined ? '' : (Math.round(v * 10 ** digits) / 10 ** digits).toFixed(digits));

/** A number box that lets the person type freely (v1.31). While it has focus it shows exactly what
 *  was typed; a valid number inside the limits is applied as it is typed (one undo step for the
 *  burst); leaving the box puts back the last good value. ↑ ↓ step it. `optional` boxes may be
 *  emptied, which reports undefined. */
function Num({ value, onValue, min, max, step = 0.1, digits = 1, optional, disabled, label, placeholder, suffix, title }: {
  value: number | undefined; onValue: (v: number | undefined) => void; min: number; max: number; step?: number; digits?: number;
  optional?: boolean; disabled?: boolean; label: string; placeholder?: string; suffix?: string; title?: string;
}) {
  const [draft, setDraft] = useState<string>();
  const parse = (raw: string) => { const x = raw.trim().replace(',', '.'); return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(x) ? Number(x) : undefined; };
  const clampV = (v: number) => Math.min(max, Math.max(min, v));
  return <span className="sim-num">
    <input type="text" inputMode="decimal" aria-label={label} disabled={disabled} placeholder={placeholder} title={title}
      value={draft ?? fmtNum(value, digits)}
      onFocus={() => setDraft(fmtNum(value, digits))}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (!raw.trim() && optional) { if (value !== undefined) onValue(undefined); return; }
        const n = parse(raw);
        if (n !== undefined && n >= min && n <= max && n !== value) onValue(n);
      }}
      onBlur={() => {
        const n = parse(draft ?? '');
        if (n !== undefined) { const c = clampV(n); if (c !== value) onValue(c); }
        setDraft(undefined);
        sealTyping();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.currentTarget.blur(); return; }
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const c = clampV(Math.round(((value ?? min) + (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1)) * 1000) / 1000);
        setDraft(fmtNum(c, digits));
        if (c !== value) onValue(c);
      }} />
    {suffix && <span className="sim-num-s" aria-hidden="true">{suffix}</span>}
  </span>;
}

/** Flows of a step: add one from the selection (put in walking order for you) or by clicking the
 *  connectors on the canvas; each flow says where it runs and warns when its route is broken. */
function SimFlows({ step, readOnly, pickedEdges, typed }: {
  step: SimStep; readOnly: boolean; pickedEdges: string[]; typed: (field: string) => string;
}) {
  const page = useEditor(currentPage);
  const draft = useRouteDraft((s) => s.draft);
  const drawing = draft?.stepId === step.id ? draft : null;
  const edges = routeEdgesOf(page.edges);
  const nodeName = (id: string) => page.nodes.find((n) => n.id === id)?.text.title || t('Unnamed');
  const path = (route: string[], back?: boolean) => {
    const r = resolveRoute(route, edges, back);
    return r ? r.nodes.map(nodeName).join(' → ') : undefined;
  };
  const addFromSelection = () => {
    const route = routeFromSelection(pickedEdges);
    if (!route) { useEditor.getState().notify(t('Those connectors do not make one path. Pick connectors that follow each other, or draw the route on the canvas.')); return; }
    addFlow(step.id, { route });
  };
  return <div className="sim-form-b">
    <p className="muted small">{t('A flow sends packets along connectors, from one block to the next. Select the connectors it travels (any order), or draw the route by clicking them on the canvas.')}</p>
    {drawing ? <div className="sim-route-draw" role="status">
      <Icon name="connector" size={15} />
      <span className="grow">{drawing.route.length
        ? <>{t('Route: {n} connector(s)', { n: drawing.route.length })} · <b>{path(drawing.route) ?? '…'}</b></>
        : t('Click the connectors on the canvas, in order.')}</span>
      <button type="button" className="btn xs" disabled={!drawing.route.length} onClick={undoRoutePick}>{t('Undo last')}</button>
      <button type="button" className="btn xs" onClick={cancelRoute}>{t('Cancel')}</button>
      <button type="button" className="btn xs primary" disabled={!drawing.route.length} onClick={finishRoute}><Icon name="check" size={12} /> {t('Done')}</button>
    </div> : <div className="sim-row">
      <button type="button" className="btn sm" disabled={readOnly || !pickedEdges.length} onClick={addFromSelection}>
        <Icon name="plus" size={14} /> {t('Flow along {n} connector(s)', { n: pickedEdges.length })}</button>
      <button type="button" className="btn sm" disabled={readOnly || !page.edges.length} onClick={() => startRoute(step.id)}
        title={t('Click the connectors on the canvas one after another; Enter or Done keeps the route')}>
        <Icon name="connector" size={14} /> {t('Draw a route')}</button>
    </div>}
    {step.flows?.length ? <ul className="sim-list">
      {step.flows.map((flow) => <FlowRow key={flow.id} step={step} flow={flow} readOnly={readOnly} edges={edges} path={path} typed={typed}
        redrawing={drawing?.flowId === flow.id} />)}
    </ul> : null}
  </div>;
}

const CARRIER_LABEL: Record<SimCarrier, string> = { packet: 'Packet', actor: 'Person', doc: 'Document', mail: 'Letter' };

function FlowRow({ step, flow, readOnly, edges, path, typed, redrawing }: {
  step: SimStep; flow: SimFlow; readOnly: boolean; edges: ReturnType<typeof routeEdgesOf>; path: (route: string[], back?: boolean) => string | undefined;
  typed: (field: string) => string; redrawing: boolean;
}) {
  const problem = routeProblem(flow.route, edges);
  const fixed = problem?.why === 'gap' ? orderRoute(flow.route, edges) : undefined;
  const where = path(flow.route, flow.back);
  return <li className={'sim-flow' + (problem ? ' broken' : '') + (redrawing ? ' redrawing' : '')}>
    <div className="sim-flow-h">
      <span className="sim-dot" style={{ background: SIM_FLOW_STYLE[flow.kind].color }} aria-hidden="true">{SIM_FLOW_STYLE[flow.kind].glyph}</span>
      <Select disabled={readOnly} aria-label={t('Kind')} value={flow.kind} onChange={(e) => updateFlow(step.id, flow.id, { kind: e.target.value as SimFlowKind })}>
        {SIM_FLOW_KINDS.map((k) => <option key={k} value={k}>{t(SIM_FLOW_STYLE[k].label)}</option>)}
      </Select>
      <span className="sim-flow-path grow" title={where}>{where ?? t('{n} hop(s)', { n: flow.route.length })}</span>
      <button type="button" className="ib xs" disabled={readOnly} title={t('Draw this route again on the canvas')} aria-label={t('Draw this route again on the canvas')}
        onClick={() => startRoute(step.id, flow.id)}><Icon name="connector" size={13} /></button>
      <button type="button" className="ib xs" disabled={readOnly} aria-label={t('Remove')} onClick={() => removeFlow(step.id, flow.id)}><Icon name="close" size={13} /></button>
    </div>
    {problem && <p className="sim-warn" role="alert">
      <Icon name="alert" size={13} />
      <span className="grow">{problem.why === 'missing'
        ? t('Connector {n} of this route no longer exists — no packets run.', { n: problem.at + 1 })
        : problem.why === 'empty' ? t('This flow has no connectors.')
          : t('Connector {n} does not meet connector {m} — no packets run.', { n: problem.at + 1, m: problem.at })}</span>
      {fixed && <button type="button" className="btn xs" disabled={readOnly} onClick={() => updateFlow(step.id, flow.id, { route: fixed })}>{t('Put in order')}</button>}
      <button type="button" className="btn xs" disabled={readOnly} onClick={() => startRoute(step.id, flow.id)}>{t('Redraw')}</button>
    </p>}
    <div className="sim-row sim-flow-b">
      <label className="sim-mini">{t('Speed')}<Num label={t('Speed')} suffix="×" disabled={readOnly} value={flow.speed} min={.1} max={6}
        onValue={(v) => v !== undefined && updateFlow(step.id, flow.id, { speed: v }, typed(`flow:${flow.id}:speed`))} /></label>
      <label className="sim-mini">{t('Every')}<Num label={t('Every (ms)')} suffix="ms" digits={0} step={50} disabled={readOnly} value={flow.intervalMs} min={120} max={20000}
        onValue={(v) => v !== undefined && updateFlow(step.id, flow.id, { intervalMs: v }, typed(`flow:${flow.id}:every`))} /></label>
      <label className="sim-mini">{t('From')}<Num label={t('From (s)')} suffix="s" disabled={readOnly} value={(flow.startMs ?? 0) / 1000} min={0} max={Math.max(0, step.durationMs - 100) / 1000}
        onValue={(v) => v !== undefined && updateFlow(step.id, flow.id, { startMs: Math.round(v * 10) * 100 || undefined }, typed(`flow:${flow.id}:from`))} /></label>
      <label className="sim-mini">{t('Until')}<Num label={t('Until (s)')} suffix="s" optional placeholder="—" title={t('Empty: runs until the step ends')} disabled={readOnly}
        value={flow.endMs === undefined ? undefined : flow.endMs / 1000} min={0.1} max={step.durationMs / 1000}
        onValue={(v) => updateFlow(step.id, flow.id, { endMs: v === undefined ? undefined : Math.round(v * 10) * 100 }, typed(`flow:${flow.id}:until`))} /></label>
      <Select disabled={readOnly} aria-label={t('On arrival')} value={flow.onArrival ?? 'none'} onChange={(e) => updateFlow(step.id, flow.id, { onArrival: e.target.value as SimArrival })}>
        {(Object.keys(ARRIVAL_LABEL) as SimArrival[]).map((k) => <option key={k} value={k}>{t(ARRIVAL_LABEL[k])}</option>)}
      </Select>
      <label className="sim-mini"><input type="checkbox" className="pcheck" disabled={readOnly} checked={!!flow.back} onChange={(e) => updateFlow(step.id, flow.id, { back: e.target.checked || undefined })} />{t('Reverse')}</label>
    </div>
    {/* v1.34: what travels and what it says — a person carrying "POST /orders", the "201 Created" where it lands */}
    <div className="sim-row sim-flow-b sim-flow-say">
      <Select disabled={readOnly} aria-label={t('Carried by')} value={flow.carrier ?? 'packet'}
        onChange={(e) => updateFlow(step.id, flow.id, { carrier: e.target.value === 'packet' ? undefined : e.target.value as SimCarrier })}>
        {SIM_CARRIERS.map((c) => <option key={c} value={c}>{t(CARRIER_LABEL[c])}</option>)}
      </Select>
      <input className="grow" aria-label={t('Call')} placeholder={t('Call, e.g. POST /orders')} maxLength={60} disabled={readOnly} value={flow.label ?? ''}
        onBlur={sealTyping} onChange={(e) => updateFlow(step.id, flow.id, { label: e.target.value || undefined }, typed(`flow:${flow.id}:label`))} />
      <input className="sim-say-st" aria-label={t('Answer on arrival')} placeholder={flow.onArrival === 'fail' ? '500' : flow.onArrival === 'enqueue' ? t('Queued') : '200 OK'} maxLength={40} disabled={readOnly} value={flow.arrivalText ?? ''}
        title={t('Shown where the call lands; empty: from what happens on arrival')}
        onBlur={sealTyping} onChange={(e) => updateFlow(step.id, flow.id, { arrivalText: e.target.value || undefined }, typed(`flow:${flow.id}:status`))} />
      {flow.onArrival === 'reply' && <input className="sim-say-st" aria-label={t('Reply tag')} placeholder={t('Reply, e.g. 200 · 18 ms')} maxLength={40} disabled={readOnly} value={flow.replyLabel ?? ''}
        onBlur={sealTyping} onChange={(e) => updateFlow(step.id, flow.id, { replyLabel: e.target.value || undefined }, typed(`flow:${flow.id}:reply`))} />}
    </div>
  </li>;
}
