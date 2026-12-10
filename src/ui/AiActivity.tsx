/** v1.38 — Claude Desktop (MCP), watched live.
 *
 *  AiChip: the top-bar button (connection dot, a pulse while Claude works).
 *  AiPanel: connection, session, the current action, approvals, the timeline of actions (newest first), each
 *    with its masked input / output and the controls (undo / redo, retry, replay), stop / resume and rollback.
 *  AiCanvasLayer: Claude's cursor and the blocks it is working on, a light pulse when they change, and
 *    "Follow AI" (the view goes to where Claude works). All of it from the events of the presence socket.
 *  McpSetup: personal tokens and the Claude Desktop configuration.
 *
 *  Only what MCP reports is shown; Claude's own reasoning does not travel through MCP. */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t, useLang } from '../i18n';
import { Icon } from './Icon';
import { useEscapeLayer } from './escape';
import { useEditor } from '../state/store';
import { useCloud, serverText, openCloudProject } from '../state/cloud';
import { useServerConfig } from '../state/config';
import * as A from '../state/actions';
import {
  aiConfirm, aiRedo, aiRetry, aiRollback, aiStop, aiUndo, catchUpAi, createMcpToken, listMcpTokens, loadAiDetail, onAiEvent, revokeMcpToken,
  setAiEffects, setAiFollow, setAiOpen, useAi, type AiAction, type AiPlan, type McpToken
} from '../state/aiActivity';

const ACTIVE = (a: AiAction) => a.status === 'running' || a.status === 'awaiting';
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dur = (ms: number) => (ms < 1000 ? `${Math.max(0, Math.round(ms))} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);
const STATUS_ICON: Record<string, string> = { running: 'clock', awaiting: 'alert', ok: 'check', warning: 'alert', error: 'close', cancelled: 'pause', declined: 'pause' };
const STATUS_LABEL = (s: string) => t({ running: 'Running', awaiting: 'Waiting for you', ok: 'Done', warning: 'Warning', error: 'Failed', cancelled: 'Stopped', declined: 'Declined' }[s] ?? s);
/** the action's line, in the person's language: the server's English summary, numbers and quoted names kept */
function summaryText(a: AiAction) {
  // one edit_diagram call: "Edit: add 6 block(s), connect 5 pair(s), lay out" — each part on its own
  if (a.summary.startsWith('Edit: ')) return t('Edit: {parts}', { parts: a.summary.slice(6).split(', ').map(serverText).join(', ') });
  const q = /“([^”]*)”/.exec(a.summary)?.[1];
  const key = a.summary.replace(/“[^”]*”/, '“{name}”');
  const tr = q !== undefined ? t(key, { name: q }) : serverText(a.summary);
  return tr === key ? a.summary : tr;
}

/* ------------------------------------------------------------------ the top-bar chip */

export function AiChip() {
  const on = useServerConfig((s) => s.features.mcp) !== false;
  const signedIn = useCloud((s) => s.status === 'signedIn');
  const open = useAi((s) => s.open);
  const sessions = useAi((s) => s.sessions);
  const working = useAi((s) => s.order.slice(-20).some((id) => ACTIVE(s.actions[id])));
  const waiting = useAi((s) => s.order.slice(-50).some((id) => s.actions[id]?.status === 'awaiting'));
  useEffect(() => { if (signedIn && on) void catchUpAi(); }, [signedIn, on]);
  if (!on || !signedIn) return null;
  const connected = Object.values(sessions).some((x) => x.connected && !x.endedAt);
  const label = connected ? t('Claude Desktop is connected') : t('AI activity (Claude Desktop)');
  return <>
    <button type="button" className={`ai-chip${connected ? ' on' : ''}${working ? ' busy' : ''}${waiting ? ' ask' : ''}`} aria-pressed={open} aria-label={label} title={label}
      onClick={() => setAiOpen(!open)}>
      <Icon name="spark" size={16} /><span className="ai-dot" aria-hidden="true" /><span className="hide-sm">{t('AI')}</span>
    </button>
    {open && createPortal(<AiPanel />, document.body)}
  </>;
}

/* ------------------------------------------------------------------ the panel */

function AiPanel() {
  const projectId = useEditor((s) => s.doc.id);
  const { sessions, actions, order, follow, effects, error, busy, plans } = useAi();
  const [scope, setScope] = useState<'project' | 'all'>('project');
  const [setup, setSetup] = useState(false);
  const [shown, setShown] = useState(80);
  useEscapeLayer(!setup, () => setAiOpen(false));
  // a ticking clock while something runs (elapsed time)
  const running = order.slice(-30).some((id) => ACTIVE(actions[id]));
  const [, tick] = useState(0);
  useEffect(() => { if (!running) return; const h = setInterval(() => tick((n) => n + 1), 250); return () => clearInterval(h); }, [running]);

  const list = useMemo(() => {
    // (a project Claude creates is always shown: it is about to be worked on, wherever the person is)
    const ids = scope === 'project' ? order.filter((id) => actions[id].projectId === projectId || actions[id].projectId === null || actions[id].tool === 'create_project') : order;
    return ids.slice().reverse();
  }, [order, actions, scope, projectId]);
  const sessionList = Object.values(sessions).sort((a, b) => b.startedAt - a.startedAt);
  const live = sessionList.find((s) => !s.endedAt && s.connected) ?? sessionList.find((s) => !s.endedAt) ?? sessionList[0];
  const current = list.map((id) => actions[id]).find(ACTIVE);
  const asks = list.map((id) => actions[id]).filter((a) => a.status === 'awaiting');
  const snapshot = live?.snapshots[projectId];
  const status = !live ? 'none' : live.endedAt ? 'ended' : live.connected ? 'connected' : 'idle';

  return <section className="ai-panel" role="dialog" aria-label={t('AI activity')}>
    <header className="ai-head">
      <Icon name="spark" size={16} />
      <b>{t('AI activity')}</b>
      <span className={`ai-status ${status}`}>{status === 'connected' ? t('Connected') : status === 'idle' ? t('Not connected') : status === 'ended' ? t('Session ended') : t('Not set up')}</span>
      <button type="button" className="ib" aria-label={t('Close')} title={t('Close')} onClick={() => setAiOpen(false)}><Icon name="close" size={15} /></button>
    </header>

    {live ? <div className="ai-session">
      <div className="ai-sess-line"><span className="muted">{t('Session')}</span> <b>{live.client}</b> <span className="muted">· {t('since {time}', { time: clock(live.startedAt) })}</span></div>
      <div className="acts tight">
        {!live.endedAt && (live.stopRequested
          ? <button type="button" className="btn sm primary" disabled={!!busy[live.id]} onClick={() => void aiStop(live.id, false)}><Icon name="play" size={14} /> {t('Resume')}</button>
          : <button type="button" className="btn sm danger" disabled={!!busy[live.id]} onClick={() => void aiStop(live.id, true)}><Icon name="pause" size={14} /> {t('Stop')}</button>)}
        {snapshot && <button type="button" className="btn sm" disabled={!!busy[live.id + ':rb']} title={t('Put this project back as it was before this session changed it (a version is saved first)')}
          onClick={() => { if (confirm(t('Undo everything this session changed in this project? A version of the current state is saved first.'))) void aiRollback(live.id, projectId); }}>
          <Icon name="undo" size={14} /> {t('Roll back session')}</button>}
      </div>
      {live.stopRequested && <p className="ai-note warn">{t('Stopped: Claude is told to ask you before going on.')}</p>}
    </div> : <div className="ai-empty">
      <p>{t('Connect Claude Desktop to watch it work on your diagrams here, step by step.')}</p>
    </div>}

    <div className="ai-toggles">
      <label><input type="checkbox" checked={follow} onChange={(e) => setAiFollow(e.target.checked)} /> {t('Follow AI')}</label>
      <label><input type="checkbox" checked={effects} onChange={(e) => setAiEffects(e.target.checked)} /> {t('Visual effects')}</label>
      <select value={scope} onChange={(e) => setScope(e.target.value as 'project' | 'all')} aria-label={t('Show')}>
        <option value="project">{t('This project')}</option><option value="all">{t('All projects')}</option>
      </select>
    </div>

    {asks.map((a) => <div className="ai-ask" key={a.id} role="alert">
      <b>{t('Claude asks')}</b> <span>{summaryText(a)}</span>
      <div className="acts tight">
        <button type="button" className="btn sm danger" disabled={!!busy[a.id]} onClick={() => void aiConfirm(a.id, true)}>{t('Allow')}</button>
        <button type="button" className="btn sm" disabled={!!busy[a.id]} onClick={() => void aiConfirm(a.id, false)}>{t('Decline')}</button>
        <button type="button" className="btn sm" onClick={() => A.selectIds(a.targets)}>{t('Show')}</button>
      </div>
    </div>)}

    {current && current.status === 'running' && <div className="ai-current" aria-live="polite">
      <span className="ai-spin" aria-hidden="true" />
      <span className="ai-cur-text">{summaryText(current)}</span>
      <span className="muted ai-cur-time">{dur(Date.now() - current.startedAt)}</span>
    </div>}

    {live && plans[live.id] && <AiPlanCard plan={plans[live.id]} working={!!current} here={plans[live.id].projectId === projectId || plans[live.id].projectId === null} />}

    {error && <p className="ai-note err" role="alert">{serverText(error)}</p>}

    <ol className="ai-list" aria-label={t('Action timeline')}>
      {list.slice(0, shown).map((id) => <AiRow key={id} a={actions[id]} here={actions[id].projectId === projectId} />)}
      {!list.length && <li className="ai-none muted">{t('No actions yet.')}</li>}
    </ol>
    {list.length > shown && <button type="button" className="btn sm ai-more" onClick={() => setShown((n) => n + 100)}>{t('Show older actions')}</button>}

    <footer className="ai-foot">
      <span className="muted small">{t('Shows the plan and thoughts Claude shares and every tool call it makes. Its internal reasoning does not go through MCP.')}</span>
      <button type="button" className="btn sm" onClick={() => setSetup(true)}><Icon name="key" size={14} /> {t('Connect Claude Desktop…')}</button>
    </footer>
    {setup && <McpSetup onClose={() => setSetup(false)} />}
  </section>;
}

/** v1.39.3: what Claude shares about its work (share_plan): the thought, the plan as a checklist, the progress */
function AiPlanCard({ plan, working, here }: { plan: AiPlan; working: boolean; here: boolean }) {
  const total = plan.steps.length, at = plan.step ?? 0;
  return <div className={`ai-plan${plan.done ? ' done' : ''}`} aria-live="polite">
    <div className="ai-plan-head">
      <Icon name={plan.done ? 'check' : 'spark'} size={14} />
      <b>{plan.done ? t('Finished') : working ? t('Claude is working') : t('Claude is thinking')}</b>
      {total > 0 && <span className="muted">{t('Step {n} of {total}', { n: Math.max(1, at), total })}</span>}
      <span className="muted ai-plan-time">{clock(plan.at)}</span>
    </div>
    {!here && plan.projectId && <OpenProject id={plan.projectId} label={t('Claude is working in another project')} />}
    <p className="ai-thought">{plan.thought}</p>
    {total > 0 && <>
      <div className="ai-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={plan.done ? total : Math.max(0, at - 1)}>
        <i style={{ width: `${((plan.done ? total : Math.max(0, at - 1)) / total) * 100}%` }} />
      </div>
      <ol className="ai-plan-steps">
        {plan.steps.map((s, i) => {
          const n = i + 1, state = plan.done || n < at ? 'past' : n === at ? 'now' : 'next';
          return <li key={i} className={state}>
            <span className="ai-step-ic" aria-hidden="true">{state === 'past' ? <Icon name="check" size={12} /> : state === 'now' ? <span className="ai-spin" /> : n}</span>
            <span>{s}</span>
          </li>;
        })}
      </ol>
    </>}
  </div>;
}

/** v1.39.3: Claude's latest thought and step on the canvas, while the panel is closed (click: open the panel) */
export function AiHud() {
  const projectId = useEditor((s) => s.doc.id);
  const open = useAi((s) => s.open);
  const plans = useAi((s) => s.plans);
  const sessions = useAi((s) => s.sessions);
  const [, tick] = useState(0);
  useEffect(() => { const h = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(h); }, []);
  const plan = Object.values(plans)
    .filter((p) => !sessions[p.sessionId]?.endedAt
      && Date.now() - p.at < (p.done ? 20_000 : 10 * 60_000))
    .sort((a, b) => b.at - a.at)[0];
  if (open || !plan) return null;
  const total = plan.steps.length, at = plan.step ?? 0;
  const here = plan.projectId === projectId || plan.projectId === null;
  // (v1.39.3: Claude's work anywhere shows here, also in another project, with a way to open it)
  return <div role="button" tabIndex={0} className={`ai-hud${plan.done ? ' done' : ''}`} onClick={() => setAiOpen(true)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setAiOpen(true); } }} title={t('AI activity')}>
    <span className="ai-hud-head"><Icon name={plan.done ? 'check' : 'spark'} size={13} />
      <b>{plan.name}</b>
      {total > 0 && <span>{plan.done ? t('Finished') : t('Step {n} of {total}', { n: Math.max(1, at), total })}</span>}
    </span>
    {total > 0 && !plan.done && at > 0 && <span className="ai-hud-step">{plan.steps[at - 1]}</span>}
    <span className="ai-hud-thought">{plan.thought}</span>
    {total > 0 && <span className="ai-progress"><i style={{ width: `${((plan.done ? total : Math.max(0, at - 1)) / total) * 100}%` }} /></span>}
    {!here && plan.projectId && <OpenProject id={plan.projectId} label={t('Claude is working in another project')} />}
  </div>;
}

/** v1.39.3: open the project Claude works in (made or changed elsewhere), without leaving unsaved work */
function OpenProject({ id, label }: { id: string; label: string }) {
  const [busy, setBusy] = useState(false);
  return <span className="ai-open-proj" onClick={(e) => e.stopPropagation()}>
    <span className="muted">{label}</span>
    <button type="button" className="btn sm" disabled={busy} onClick={() => { setBusy(true); void openCloudProject(id).catch((e: Error) => useEditor.getState().notify(serverText(e.message))).finally(() => setBusy(false)); }}>
      <Icon name="folder" size={13} /> {t('Open project')}</button>
  </span>;
}

const AiRow = memo(function AiRow({ a, here }: { a: AiAction; here: boolean }) {
  useLang(); // memo: a language switch must still reach the row
  const [open, setOpen] = useState(false);
  const detail = useAi((s) => s.details[a.id]);
  const busy = useAi((s) => !!s.busy[a.id]);
  useEffect(() => { if (open) void loadAiDetail(a.id); }, [open, a.id, a.status, a.undone]);
  const d = detail && detail !== 'loading' && !('failed' in detail) ? detail : null;
  const time = a.finishedAt ? dur(a.finishedAt - a.startedAt) : dur(Date.now() - a.startedAt);
  const canRetry = a.kind !== 'control' && (a.status === 'error' || a.status === 'warning' || a.status === 'cancelled' || a.status === 'declined');
  const canReplay = a.kind !== 'control' && a.status === 'ok';
  return <li className={`ai-row s-${a.status}${a.undone ? ' undone' : ''}`}>
    <button type="button" className="ai-row-main" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className={`ai-ic s-${a.status}`} title={STATUS_LABEL(a.status)}><Icon name={a.kind === 'note' ? 'spark' : STATUS_ICON[a.status] ?? 'info'} size={13} /></span>
      <span className="ai-sum">{summaryText(a)}{a.undone && <em className="ai-tag">{t('undone')}</em>}{a.retryOf && <em className="ai-tag">{t('again')}</em>}</span>
      <span className="ai-meta muted">{clock(a.startedAt)} · {time}</span>
    </button>
    {a.why && <div className="ai-why">{a.kind === 'note' ? '💭 ' : ''}{a.why}</div>}
    {a.tool === 'create_project' && a.status === 'ok' && a.projectId && !here && <div className="ai-why"><OpenProject id={a.projectId} label={t('New project')} /></div>}
    {a.error && <div className="ai-err">{serverText(a.error)}</div>}
    {open && <div className="ai-detail">
      <dl>
        <dt>{t('Tool')}</dt><dd><code>{a.tool}</code> <span className="muted">({a.kind})</span></dd>
        <dt>{t('Status')}</dt><dd>{STATUS_LABEL(a.status)}</dd>
        <dt>{t('Action')}</dt><dd><code>#{a.seq}</code> <code className="muted">{a.id}</code></dd>
        {a.targets.length > 0 && <><dt>{t('Objects')}</dt><dd>{a.targets.length} {here && <button type="button" className="linkish" onClick={() => A.selectIds(a.targets)}>{t('Select on the canvas')}</button>}</dd></>}
      </dl>
      {detail === 'loading' && <p className="muted small">{t('Loading…')}</p>}
      {detail && detail !== 'loading' && 'failed' in detail && <p className="ai-note err">{serverText(detail.failed)}</p>}
      {d && <>
        <div className="ai-io"><b>{t('Input')}</b><pre>{JSON.stringify(d.input, null, 1)}</pre></div>
        {d.output !== null && <div className="ai-io"><b>{t('Output')}</b><pre>{JSON.stringify(d.output, null, 1)}</pre></div>}
      </>}
      <div className="acts tight">
        {a.undoable && !a.undone && <button type="button" className="btn sm" disabled={busy} onClick={() => void aiUndo(a.id)}><Icon name="undo" size={14} /> {t('Undo')}</button>}
        {a.undoable && a.undone && <button type="button" className="btn sm" disabled={busy} onClick={() => void aiRedo(a.id)}><Icon name="redo" size={14} /> {t('Redo')}</button>}
        {canRetry && <button type="button" className="btn sm" disabled={busy} onClick={() => void aiRetry(a.id)}><Icon name="replay" size={14} /> {t('Retry')}</button>}
        {canReplay && <button type="button" className="btn sm" disabled={busy} title={t('Run the same call again, as a new action')} onClick={() => void aiRetry(a.id)}><Icon name="replay" size={14} /> {t('Replay')}</button>}
      </div>
    </div>}
  </li>;
});

/* ------------------------------------------------------------------ personal tokens */

function McpSetup({ onClose }: { onClose: () => void }) {
  const [tokens, setTokens] = useState<McpToken[] | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [name, setName] = useState('Claude Desktop');
  const [err, setErr] = useState<string | null>(null);
  useEscapeLayer(true, onClose);
  const load = () => listMcpTokens().then((r) => setTokens(r.tokens)).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);
  const origin = location.origin;
  const config = JSON.stringify({ mcpServers: { isodraw: { command: 'node', args: ['/PATH/TO/iso-draw-studio/mcp/index.mjs'], env: { ISODRAW_URL: origin, ISODRAW_TOKEN: made ?? 'imcp_…' } } } }, null, 2);
  return <div className="ai-setup" role="dialog" aria-label={t('Connect Claude Desktop')}>
    <header className="ai-head"><Icon name="key" size={16} /><b>{t('Connect Claude Desktop')}</b>
      <button type="button" className="ib" aria-label={t('Close')} onClick={onClose}><Icon name="close" size={15} /></button></header>
    <ol className="ai-steps">
      <li>{t('Make a personal token. It acts with your rights: the projects and pages you can change.')}</li>
      <li>{t('Add the server to Claude Desktop: Settings → Developer → Edit config (claude_desktop_config.json), then restart Claude Desktop.')}</li>
      <li>{t('Open the AI activity panel here and ask Claude to work on a diagram.')}</li>
    </ol>
    <div className="ai-newtok">
      <input value={name} onChange={(e) => setName(e.target.value)} aria-label={t('Token name')} maxLength={80} />
      <button type="button" className="btn sm primary" onClick={() => void createMcpToken(name).then((r) => { setMade(r.token); void load(); }).catch((e: Error) => setErr(e.message))}>{t('New token')}</button>
    </div>
    {made && <p className="ai-note ok">{t('Copy it now — it is shown only once.')} <code className="ai-token">{made}</code>
      <button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(made)}><Icon name="copy" size={13} /> {t('Copy')}</button></p>}
    <div className="ai-io"><b>claude_desktop_config.json</b><pre>{config}</pre>
      <button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(config)}><Icon name="copy" size={13} /> {t('Copy')}</button></div>
    {err && <p className="ai-note err">{serverText(err)}</p>}
    <h4>{t('Your tokens')}</h4>
    {!tokens ? <p className="muted small">{t('Loading…')}</p> : !tokens.length ? <p className="muted small">{t('No tokens yet.')}</p>
      : <ul className="ai-tokens">{tokens.map((k) => <li key={k.id} className={k.revokedAt ? 'revoked' : ''}>
        <b>{k.name}</b> <code>{k.prefix}…</code>
        <span className="muted small">{k.revokedAt ? t('revoked') : k.lastUsedAt ? t('used {time}', { time: new Date(k.lastUsedAt).toLocaleString() }) : t('never used')}</span>
        {!k.revokedAt && <button type="button" className="btn sm danger" onClick={() => void revokeMcpToken(k.id).then(load)}>{t('Revoke')}</button>}
      </li>)}</ul>}
  </div>;
}

/* ------------------------------------------------------------------ on the canvas */

/** Claude's cursor, the blocks it works on, a light pulse when they change, and Follow AI */
export function AiCanvasLayer() {
  const projectId = useEditor((s) => s.doc.id);
  const pageId = useEditor((s) => s.pageId);
  const effects = useAi((s) => s.effects);
  const cursors = useAi((s) => s.cursors);
  const actions = useAi((s) => s.actions);
  const order = useAi((s) => s.order);
  const root = useRef<HTMLDivElement>(null);
  const plans = useAi((s) => s.plans);
  // v1.39.3: the cursor stays while Claude works through a plan (not only 15 s after its last change)
  const planning = (sid: string) => { const p = plans[sid]; return !!p && !p.done && Date.now() - p.at < 5 * 60_000; };
  const mine = Object.values(cursors).filter((c) => c.projectId === projectId && (Date.now() - c.at < 15_000 || planning(c.sessionId)));
  const busy = order.slice(-10).map((id) => actions[id]).filter((a) => a && ACTIVE(a) && a.projectId === projectId);

  // pulse what changed; follow Claude
  useEffect(() => onAiEvent((e) => {
    // v1.39.3: a project Claude makes is announced at once (it does not open by itself)
    if (e.t === 'action' && e.action.tool === 'create_project' && e.action.status === 'ok')
      useEditor.getState().notify(t('Claude created the project “{name}” — open it from the AI panel or Project ▸ Recent', { name: /“([^”]*)”/.exec(e.action.summary)?.[1] ?? '' }));
    const renderer = A.env.renderer;
    if (!renderer) return;
    const st = useAi.getState();
    if (e.t === 'action' && e.action.projectId === projectId && st.effects && e.action.status === 'ok' && e.action.kind !== 'read') {
      const ids = e.action.targets.slice(0, 40);
      // the blocks arrive over Yjs just before the event; build happens on the next frame
      setTimeout(() => { for (const id of ids) renderer.playShapeAnimation(id, { preset: 'pulse', delay: 0, duration: 520, easing: 'easeInOut', loop: false }); }, 60);
    }
    // v1.39.3: Follow AI never takes the camera from the person — not mid 2D ⇄ 3D tilt, not right after they
    // panned, zoomed or orbited, not while they drag or edit something
    if (e.t === 'cursor' && e.projectId === projectId && st.follow && !renderer.cameraBusy && !useEditor.getState().editingId) {
      const ed = useEditor.getState();
      // (v1.39.3: following Claude to another page keeps the person's 2D / 3D — a page remembers its own mode,
      // and following used to flip the canvas between 2D and 3D under them)
      if (e.pageId && e.pageId !== ed.pageId && ed.doc.pages.some((p) => p.id === e.pageId)) {
        const mode = ed.mode;
        ed.setPage(e.pageId);
        if (useEditor.getState().mode !== mode) useEditor.getState().set({ mode });
      }
      const p = renderer.planeToScreen(e.x, e.y), r = renderer.canvasRect();
      const mx = r.width * .15, my = r.height * .15;
      if (p.x < mx || p.y < my || p.x > r.width - mx || p.y > r.height - my) renderer.view.goal = { x: e.x, y: e.y };
    }
  }), [projectId]);

  // place the cursor and the rings every frame
  useEffect(() => {
    const renderer = A.env.renderer;
    if (!renderer || !effects) return;
    const draw = () => {
      const el = root.current; if (!el) return;
      const page = useEditor.getState().doc.pages.find((p) => p.id === useEditor.getState().pageId);
      for (const c of el.querySelectorAll<HTMLElement>('.ai-cursor')) {
        const x = Number(c.dataset.x), y = Number(c.dataset.y);
        if (c.dataset.page !== useEditor.getState().pageId) { c.hidden = true; continue; }
        const p = renderer.planeToScreen(x, y); c.hidden = false; c.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }
      for (const m of el.querySelectorAll<HTMLElement>('.ai-target')) {
        const n = page?.nodes.find((x) => x.id === m.dataset.id);
        if (!n) { m.hidden = true; continue; }
        const p = renderer.planeToScreen(n.transform.x + n.transform.width / 2, n.transform.y + n.transform.height / 2);
        m.hidden = false; m.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }
    };
    draw();
    return renderer.onFrame(draw);
  }, [effects, mine.length, busy.length, pageId, plans]);

  if (!effects || (!mine.length && !busy.length)) return null;
  const targets = new Set<string>([...busy.flatMap((a) => a.targets), ...mine.flatMap((c) => c.targets)].slice(0, 60));
  return <div className="ai-layer" ref={root} aria-hidden="true">
    {mine.map((c) => {
      const doing = busy.find((a) => a.sessionId === c.sessionId);
      // its words: why it makes the call running now, else its latest thought (share_plan)
      const p = plans[c.sessionId], fresh = p && Date.now() - p.at < 5 * 60_000 ? p : undefined;
      const words = doing?.why || fresh?.thought;
      const step = fresh && fresh.steps.length && fresh.step && !fresh.done ? t('Step {n} of {total}', { n: fresh.step, total: fresh.steps.length }) : '';
      return <span key={c.sessionId} className={`ai-cursor${doing ? ' busy' : ''}`} data-x={c.x} data-y={c.y} data-page={c.pageId} hidden>
        <Icon name="cursor" size={16} /><span className="ai-cursor-label">{c.name}{step ? ' · ' + step : ''}{doing ? ' · ' + summaryText(doing) : ''}</span>
        {words && <span className="ai-cursor-bubble">{words}</span>}
      </span>;
    })}
    {[...targets].map((id) => <span key={id} className="ai-target" data-id={id} hidden />)}
  </div>;
}
