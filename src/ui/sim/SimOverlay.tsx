/** What the viewer reads while a simulation runs, over the canvas (v1.29, phase 4):
 *  - the guide card: "Step n/N", the badge, the title, the explanation, the callouts and what the
 *    step changes, sliding in the direction playback moves;
 *  - the HUD: the step's numbers as chips across the top, flashing when they change;
 *  - the legend: only the packet kinds that are on screen right now, each with its glyph;
 *  - notes pinned to blocks, kept clear of each other and following the camera.
 *  All of it comes from the simulation data of the page and the shared clock in the store. */
import type { SimEvent } from '../../render/simLayer';
import { stackTags, statusMotion } from '../../render/simTagPaint';
import { useEffect, useMemo, useRef, useState } from 'react';
import { boundsOf } from '../../core/model';
import { SIM_FLOW_STYLE, type SimCallout, type SimChange, type SimStep, type SimTone } from '../../core/simulation';
import { t } from '../../i18n';
import * as A from '../../state/actions';
import { simFit, simFrame, simToggleGuide } from '../../state/sim';
import { currentPage, useEditor } from '../../state/store';
import { Icon } from '../Icon';
import { useFloatDrag } from '../useFloatDrag';
import { useWide } from './useWide';
import { useAvoid } from './useAvoid';

const NO_REF = { current: null };
const TONE_MARK: Record<SimTone, string> = { neutral: '', good: '✓', warn: '!', bad: '✕', info: 'i' };
const CALLOUT_ICON: Record<SimCallout['kind'], string> = { insight: 'spark', warning: 'alert', tip: 'info' };
const CALLOUT_LABEL: Record<SimCallout['kind'], string> = { insight: 'Insight', warning: 'Watch out', tip: 'Tip' };

/** What the overlay shows changes with the step and with the kinds of packets on screen — not
 *  with every tick of the clock, so it re-renders a few times per step instead of 60 times a second. */
const overlayKey = () => {
  const f = simFrame();
  return f?.step ? `${f.index}|${f.step.id}|${[...new Set(f.flows.map((x) => x.kind))].join(',')}|${startingIds(f).join(',')}` : '';
};
/** Blocks that are starting up right now: each gets a "Starting…" tag over it (v1.31). */
const startingIds = (f: NonNullable<ReturnType<typeof simFrame>>) => [...f.nodes].filter(([, o]) => o.state === 'starting').map(([id]) => id);

export function SimOverlay() {
  const key = useEditor(overlayKey);
  const guideHidden = useEditor((s) => !!s.sim.guideHidden);
  const recording = useEditor((s) => !!s.sim.recording);
  const page = useEditor(currentPage);
  const present = useEditor((s) => s.present);
  const frame = useMemo(() => simFrame(), [key, page]); // eslint-disable-line react-hooks/exhaustive-deps
  const steps = page.simulation?.steps ?? [];
  const index = frame?.index ?? -1;
  const prev = useRef(index);
  const dir = index >= prev.current ? 'fwd' : 'back';
  useEffect(() => { prev.current = index; }, [index]);

  // v1.33: the numbers and the "open the guide" button keep out from under a panel moved to the top
  const tl = useRef<HTMLDivElement>(null), opener = useRef<HTMLButtonElement>(null);
  const wide = useWide();
  useAvoid(wide ? tl : NO_REF, 12, { cap: false });
  useAvoid(wide ? opener : NO_REF, 60, { cap: false });
  // while recording, the caption painted into the video takes the guide's place
  if (!frame?.step || recording) return null;
  const step = frame.step;
  const kinds = [...new Set(frame.flows.map((f) => f.kind))];
  return <div className={'sim-overlay' + (present ? ' in-present' : '')}>
    {/* v1.32.1: the numbers and, under them, what the moving dots mean — one corner, one look
        (the legend used to float on its own above the panel, at a height that changed with it) */}
    <div className="sim-tl" ref={tl}>
      <SimHud step={step} />
      {kinds.length > 0 && <ul className="sim-legend" aria-label={t('Packets on screen')}>
        {kinds.map((k) => <li key={k}><span className="sim-dot" style={{ background: SIM_FLOW_STYLE[k].color }} aria-hidden="true">{SIM_FLOW_STYLE[k].glyph}</span>{t(SIM_FLOW_STYLE[k].label)}</li>)}
      </ul>}
      {frame.flows.length > 0 && <SimLog />}
    </div>
    <SimNotes step={step} starting={startingIds(frame)} />
    <SimTags />
    {guideHidden
      ? <button type="button" className="btn sm sim-guide-open" ref={opener} onClick={simToggleGuide}><Icon name="book" size={14} /> {t('Step {n} of {total}', { n: index + 1, total: steps.length })}</button>
      : <SimGuide key={step.id} step={step} index={index} total={steps.length} dir={dir} page={page} />}
    {/* one short announcement per step, not per frame */}
    <div className="sr-only" aria-live="polite">{t('Step {n} of {total}', { n: index + 1, total: steps.length })}: {step.title}</div>
  </div>;
}

/** v1.34 — the words that ride with the traffic: the call's name over its leading packet (or the person
 *  walking it over), the answer travelling back, and a status chip popping up where a call lands.
 *  Moved every frame straight in the DOM (no React render per frame); a small pool keyed by tag. */
function SimTags() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const els = new Map<string, HTMLDivElement>();
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const r = A.env.renderer, host = box.current; if (!r || !host) return;
      const tags = r.simTagsOnScreen();
      const seen = new Set<string>();
      // make sure every tag has its element and words first, so its size is known for stacking
      for (const g of tags) {
        seen.add(g.key);
        let el = els.get(g.key);
        if (!el) { el = document.createElement('div'); host.appendChild(el); els.set(g.key, el); }
        const cls = `sim-tag ${g.kind} tone-${g.tone}`;
        if (el.className !== cls) el.className = cls;
        if (el.textContent !== g.text) el.textContent = g.text;
        el.style.setProperty('--tag-c', g.color);
      }
      // the same placement as the exported video (render/simTagPaint)
      for (const p of stackTags(tags, (g) => { const el = els.get(g.key)!; return { w: el.offsetWidth, h: el.offsetHeight }; }, (g) => g.kind === 'status' ? statusMotion(g.age).lift : 0)) {
        const g = p.tag, el = els.get(g.key)!;
        const m = g.kind === 'status' ? statusMotion(g.age) : null;
        el.style.opacity = m ? String(m.opacity) : '1';
        el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, -100%)` + (m && m.scale !== 1 ? ` scale(${m.scale})` : '');
      }
      for (const [k, el] of els) if (!seen.has(k)) { el.remove(); els.delete(k); }
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); for (const el of els.values()) el.remove(); };
  }, []);
  return <div className="sim-tags" ref={box} aria-hidden="true" />;
}

/** v1.34 — the last few calls as a ticker under the numbers (who called whom, what, how it went),
 *  with per-call counts. Refreshed four times a second from the renderer, not every frame. */
function SimLog() {
  const [events, setEvents] = useState<SimEvent[]>([]);
  const [open, setOpen] = useState(true);
  const [counts, setCounts] = useState({ ok: 0, fail: 0 });
  useEffect(() => {
    const counted = new Set<string>();
    let ok = 0, fail = 0;
    // a call is in the renderer's list only for the moment it lands, so the log keeps its own short
    // history; a jump back on the clock (a seek, a step change, a replay) starts it afresh
    let lastAt = -1, lastStep = '';
    const id = window.setInterval(() => {
      const st = useEditor.getState().sim, step = simFrame()?.step?.id ?? '';
      const restart = st.at < lastAt || step !== lastStep;
      lastAt = st.at; lastStep = step;
      const list = A.env.renderer?.simEvents ?? [];
      if (restart) { counted.clear(); ok = 0; fail = 0; }
      let changed = restart;
      for (const e of list) if (!counted.has(e.key)) { counted.add(e.key); if (e.tone === 'ok') ok++; else if (e.tone === 'fail') fail++; changed = true; }
      if (changed) setCounts((c) => c.ok === ok && c.fail === fail ? c : { ok, fail });
      setEvents((old) => {
        const base = restart ? [] : old;
        const fresh = list.filter((e) => !base.some((o) => o.key === e.key));
        return fresh.length || base !== old ? [...fresh, ...base].slice(0, 6) : old;
      });
    }, 200);
    return () => window.clearInterval(id);
  }, []);
  if (!events.length) return null;
  const { ok, fail } = counts;
  return <div className="sim-log">
    <button type="button" className="sim-log-h" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
      <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
      <span className="grow">{t('Calls')}</span>
      {ok > 0 && <span className="sim-log-n tone-ok">{ok} ✓</span>}
      {fail > 0 && <span className="sim-log-n tone-fail">{fail} ✕</span>}
    </button>
    {open && <ol className="sim-log-l" aria-label={t('Recent calls')}>
      {events.map((e) => <li key={e.key} className={'tone-' + e.tone}>
        <span className="sim-log-who" title={`${e.from} → ${e.to}`}>{e.from} → {e.to}</span>
        <span className="sim-log-what">{e.text}</span>
        <span className="sim-log-st">{e.status}</span>
      </li>)}
    </ol>}
  </div>;
}

function SimGuide({ step, index, total, dir, page }: { step: SimStep; index: number; total: number; dir: 'fwd' | 'back'; page: ReturnType<typeof currentPage> }) {
  const name = (id: string): string => {
    const n = page.nodes.find((x) => x.id === id);
    if (n) return n.text.title || t('Unnamed');
    const e = page.edges.find((x) => x.id === id);
    if (!e) return t('Unnamed');
    if (e.label) return e.label;
    const end = (nid: string) => page.nodes.find((x) => x.id === nid)?.text.title || '?';
    return `${end(e.source.nodeId)} → ${end(e.target.nodeId)}`;
  };
  // v1.32.1: the guide can be moved off what it hides; it stays where it was put from step to step
  const wide = useWide();
  const drag = useFloatDrag('simGuide', wide);
  // v1.33: below a panel moved over its corner, and never down over a panel under it; a guide the
  // user moved stays where they put it (its height is still kept above the panels)
  useAvoid(wide ? drag.ref : NO_REF, 60, { fixed: () => !!drag.ref.current?.style.translate });
  return <aside className={'sim-guide ' + dir + (drag.dragging ? ' dragging' : '')} aria-label={t('Step guide')} ref={drag.ref as React.RefObject<HTMLElement>} style={drag.style}>
    <div className="sim-guide-h" {...(wide ? drag.header : {})}>
      {wide && <button type="button" className="ib xs sim-grip" {...drag.handle}
        title={t('Drag to move the guide · arrow keys move it · double-click or Home puts it back')}
        aria-label={t('Move the step guide')}><Icon name="grip" size={14} /></button>}
      <span className="sim-guide-n">{t('Step {n} of {total}', { n: index + 1, total })}</span>
      {step.tag && <span className={'tagchip tone-' + step.tag.tone}>{TONE_MARK[step.tag.tone] && <b aria-hidden="true">{TONE_MARK[step.tag.tone]} </b>}{step.tag.text}</span>}
      <span className="grow" />
      <button type="button" className="ib xs" title={t('Frame this step again')} aria-label={t('Frame this step again')} onClick={simFit}><Icon name="fit" size={14} /></button>
      <button type="button" className="ib xs" title={t('Hide the guide')} aria-label={t('Hide the guide')} onClick={simToggleGuide}><Icon name="close" size={14} /></button>
    </div>
    <h3 className="sim-guide-t">{step.title}</h3>
    {step.explanation && <p className="sim-guide-p">{step.explanation}</p>}
    {step.callouts?.map((c) => <div key={c.id} className={'sim-callout co-' + c.kind}>
      <Icon name={CALLOUT_ICON[c.kind]} size={15} />
      <div><b>{t(CALLOUT_LABEL[c.kind])}</b><p>{c.text}</p></div>
    </div>)}
    {step.changes?.length ? <details className="sim-guide-ch" open={(step.changes?.length ?? 0) <= 4}>
      <summary>{t('What changes')} <span className="chip-n">{step.changes.length}</span></summary>
      <ul>{step.changes.map((c) => <li key={c.id}>{describe(c, name)}</li>)}</ul>
    </details> : null}
  </aside>;
}

/** Prefixed keys ('state:hot', 'line:cut', 'prop:fill') exist only in the Vietnamese dictionary;
 *  English shows the plain word instead of the key. */
const word = (key: string) => { const v = t(key); return v === key ? key.slice(key.indexOf(':') + 1).replace(/([A-Z])/g, ' $1').toLowerCase() : v; };
const STATE_EN: Record<string, string> = { normal: 'normal', hot: 'overloaded', down: 'down', starting: 'starting' };
const LINE_EN: Record<string, string> = { normal: 'normal', dashed: 'dashed', off: 'hidden', heartbeat: 'heartbeat', cut: 'broken', error: 'error' };

/** A change in words, for the guide's list. */
function describe(c: SimChange, name: (id: string) => string) {
  const who = name(c.targetId);
  switch (c.prop) {
    case 'state': return t('{who} is now {state}', { who, state: t('state:' + String(c.value)) === 'state:' + String(c.value) ? STATE_EN[String(c.value)] ?? String(c.value) : t('state:' + String(c.value)) });
    case 'meter': return c.value === null ? t('{who}: load hidden', { who }) : t('{who}: load {n}%', { who, n: String(c.value) });
    case 'hidden': return c.value ? t('{who} leaves', { who }) : t('{who} appears', { who });
    case 'line': return t('{who}: line {line}', { who, line: t('line:' + String(c.value)) === 'line:' + String(c.value) ? LINE_EN[String(c.value)] ?? String(c.value) : t('line:' + String(c.value)) });
    case 'label': case 'edgeLabel': return t('{who} is labelled “{text}”', { who, text: String(c.value) });
    case 'count': return t('{who}: {n} people', { who, n: String(c.value) });
    default: return `${who} · ${word('prop:' + c.prop)} → ${String(c.value)}`;
  }
}

/** The step's numbers. A value that changed flashes once; the tone is also written as a mark, so
 *  it reads without colour. */
function SimHud({ step }: { step: SimStep }) {
  const last = useRef(new Map<string, string>());
  const metrics = step.metrics ?? [];
  const changed = new Set(metrics.filter((m) => last.current.has(m.label) && last.current.get(m.label) !== m.value).map((m) => m.label));
  useEffect(() => { last.current = new Map(metrics.map((m) => [m.label, m.value])); });
  if (!metrics.length) return null;
  return <ul className="sim-hud" aria-label={t('Measurements')}>
    {metrics.map((m) => <li key={m.label + ':' + m.value} className={'tone-' + (m.tone ?? 'neutral') + (changed.has(m.label) ? ' flash' : '')}>
      <span className="sim-hud-l">{m.label}</span>
      <b className="sim-hud-v">{TONE_MARK[m.tone ?? 'neutral'] && <span aria-hidden="true">{TONE_MARK[m.tone ?? 'neutral']} </span>}{m.value}</b>
    </li>)}
  </ul>;
}

/** Notes pinned to blocks: placed above their block every frame, pushed down when they would
 *  overlap one another, and never over the guide card. */
function SimNotes({ step, starting }: { step: SimStep; starting: string[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [, force] = useState(0);
  const notes: (NonNullable<SimStep['annotations']>[number] & { live?: boolean })[] = [
    ...(step.annotations ?? []).filter((a) => a.anchorId),
    ...starting.map((id) => ({ id: 'starting:' + id, anchorId: id, text: t('Starting') + '…', tone: 'warn' as SimTone, live: true })),
  ];
  useEffect(() => {
    if (!notes.length) return;
    let raf = 0;
    const place = () => {
      raf = requestAnimationFrame(place);
      const r = A.env.renderer, el = box.current; if (!r || !el) return;
      const page = currentPage(useEditor.getState());
      const host = r.host.getBoundingClientRect();
      type Box = { x: number; y: number; w: number; h: number };
      const placed: Box[] = [];
      // what the canvas already shows over the blocks — load and DOWN badges, name pills — is kept
      // clear too, so a note never sits on top of its own block's "92%" (v1.31)
      const taken: Box[] = [];
      // (free text and the words drawn on a block's face are not in the way: a note may sit over them)
      for (const b of r.host.querySelectorAll<HTMLElement>('.labels .badge, .labels .lbl.pill')) {
        const box = b.getBoundingClientRect();
        if (!box.width || !box.height || box.width * box.height > 40000) continue;
        taken.push({ x: box.left - host.left, y: box.top - host.top, w: box.width, h: box.height });
      }
      const hits = (x: number, y: number, w: number, h: number) => [...placed, ...taken].find((o) => x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + h > o.y);
      const f = simFrame();
      for (const child of [...el.children] as HTMLElement[]) {
        const n = page.nodes.find((x) => x.id === child.dataset.anchor);
        // hidden as the step shows it: a block a step brings in can carry a note too
        if (!n || (f?.nodes.get(n.id)?.hidden ?? n.hidden)) { child.style.visibility = 'hidden'; continue; }
        const b = boundsOf(n);
        const top = r.mode === '3d' ? r.topHeight(n.id) : 0;
        // the block on screen: its eight corners, top and foot
        let L = Infinity, R = -Infinity, T = Infinity, B = -Infinity;
        for (const [px, py] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
          for (const z of top ? [0, top] : [0]) { const q = r.planeToScreen(px, py, z); L = Math.min(L, q.x); R = Math.max(R, q.x); T = Math.min(T, q.y); B = Math.max(B, q.y); }
        }
        const w = child.offsetWidth, h = child.offsetHeight, cx = (L + R) / 2, cy = (T + B) / 2;
        const fit = (x: number, y: number) => ({ x: Math.max(6, Math.min(host.width - w - 6, x)), y: Math.max(6, Math.min(host.height - h - 6, y)) });
        // above the block first; over its own badge if that is in the way; then beside it; then under it
        const options = [fit(cx - w / 2, T - h - 10)];
        for (let k = 0, c = options[0], hit = hits(c.x, c.y, w, h); hit && k < 2; k++, hit = hits(c.x, c.y, w, h)) {
          c = fit(c.x, hit.y - h - 4);
          if (T - c.y > 120) break; // climbing away from the block
          options.push(c);
        }
        options.push(fit(R + 10, cy - h / 2), fit(L - w - 10, cy - h / 2), fit(cx - w / 2, B + 10));
        const { x, y } = options.find((o) => !hits(o.x, o.y, w, h)) ?? options[0];
        placed.push({ x, y, w, h });
        child.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        child.style.visibility = 'visible';
      }
    };
    place();
    force((n) => n + 1);
    return () => cancelAnimationFrame(raf);
  }, [step.id, notes.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!notes.length) return null;
  return <div className="sim-notes" ref={box} aria-hidden="false">
    {notes.map((a) => <div key={a.id} data-anchor={a.anchorId} className={'sim-note tone-' + (a.tone ?? 'neutral') + (a.live ? ' starting' : '')} style={{ visibility: 'hidden' }}>
      {a.live && <span className="sim-note-spin" aria-hidden="true" />}{a.text}</div>)}
  </div>;
}
