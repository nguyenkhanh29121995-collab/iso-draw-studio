/** v1.38 — what Claude Desktop (MCP) is doing, live: sessions, the ordered list of actions, where its cursor is,
 *  and what the person can do about it (undo / redo, retry / replay, approve or decline, stop, roll back).
 *
 *  Events arrive on the presence socket that is already open for the project ({type:'ai', events}), batched by
 *  the server; nothing polls. After a reconnect (or when the panel opens) the actions missed since the last
 *  sequence number are fetched once (GET /api/mcp/activity?after=seq). Only what MCP reports is shown — tool,
 *  input / output (secrets masked by the server), timing, result — never Claude's own reasoning. */
import { create } from 'zustand';
import { api } from './cloud';

export type AiStatus = 'running' | 'awaiting' | 'ok' | 'warning' | 'error' | 'cancelled' | 'declined';
export interface AiAction { seq: number; id: string; sessionId: string; projectId: string | null; pageId: string | null; tool: string; kind: string; status: AiStatus;
  error: string | null; targets: string[]; startedAt: number; finishedAt: number | null; undone: boolean; undoable: boolean; retryOf: string | null; summary: string;
  /** v1.39.3: Claude's own words for this call (its `why`; for share_plan, its thought) */
  why?: string | null }
export interface AiSession { id: string; client: string; startedAt: number; lastSeenAt: number; endedAt: number | null; stopRequested: boolean; connected: boolean; snapshots: Record<string, string> }
/** v1.39.3: what Claude told the person (share_plan): its plan, the step it is on, what it thinks now */
export interface AiPlan { sessionId: string; projectId: string | null; name: string; steps: string[]; step: number | null; thought: string; done: boolean; at: number }
export interface AiCursor { sessionId: string; projectId: string; pageId: string; x: number; y: number; targets: string[]; name: string; at: number }
export type AiEvent =
  | { t: 'session'; session: AiSession }
  | { t: 'action'; projectId: string | null; action: AiAction }
  | ({ t: 'cursor' } & Omit<AiCursor, 'at'>)
  | { t: 'plan'; sessionId: string; projectId: string | null; name: string; plan: { steps: string[]; step: number | null; thought: string; done: boolean; at: number } };
export interface AiDetail extends AiAction { input: unknown; output: unknown }

const MAX = 600;
const pref = (k: string, d: boolean) => { try { const v = localStorage.getItem('isodraw.ai.' + k); return v === null ? d : v === '1'; } catch { return d; } };
const savePref = (k: string, v: boolean) => { try { localStorage.setItem('isodraw.ai.' + k, v ? '1' : '0'); } catch { /* private mode */ } };

interface AiState {
  enabled: boolean | null;
  open: boolean;
  /** pan to where Claude works, and the visual effects (cursor, highlight, pulse) */
  follow: boolean; effects: boolean;
  sessions: Record<string, AiSession>;
  /** by id; `order` keeps the sequence */
  actions: Record<string, AiAction>; order: string[];
  cursors: Record<string, AiCursor>;
  /** by session */
  plans: Record<string, AiPlan>;
  lastSeq: number;
  details: Record<string, AiDetail | 'loading' | { failed: string }>;
  busy: Record<string, boolean>;
  error: string | null;
}
export const useAi = create<AiState>(() => ({ enabled: null, open: pref('open', false), follow: pref('follow', true), effects: pref('effects', true),
  sessions: {}, actions: {}, order: [], cursors: {}, plans: {}, lastSeq: 0, details: {}, busy: {}, error: null }));

/** listeners for the canvas: an action finished or a cursor moved (effects, follow) */
type Listener = (e: AiEvent) => void;
const listeners = new Set<Listener>();
export const onAiEvent = (f: Listener) => { listeners.add(f); return () => { listeners.delete(f); }; };

function putActions(list: AiAction[]) {
  if (!list.length) return;
  useAi.setState((s) => {
    const actions = { ...s.actions }; let order = s.order, lastSeq = s.lastSeq, added = false;
    for (const a of list) {
      const prev = actions[a.id];
      // an older copy never replaces a newer one (events and the catch-up can cross)
      if (prev && prev.status !== 'running' && prev.status !== 'awaiting' && (a.status === 'running' || a.status === 'awaiting') && prev.undone === a.undone) continue;
      actions[a.id] = a;
      if (!prev) { added = true; }
      lastSeq = Math.max(lastSeq, a.seq);
    }
    if (added) {
      order = Object.values(actions).sort((x, y) => x.seq - y.seq).map((a) => a.id);
      if (order.length > MAX) { for (const id of order.slice(0, order.length - MAX)) delete actions[id]; order = order.slice(-MAX); }
    }
    // a changed action's cached detail is stale
    const details = { ...s.details }; for (const a of list) delete details[a.id];
    return { actions, order, lastSeq, details };
  });
}

const toPlan = (e: Extract<AiEvent, { t: 'plan' }>): AiPlan => ({ sessionId: e.sessionId, projectId: e.projectId, name: e.name, ...e.plan });

/** events from the presence socket, in order */
export function ingestAi(events: AiEvent[]) {
  const acts: AiAction[] = [];
  for (const e of events) {
    if (e.t === 'session') useAi.setState((s) => ({ sessions: { ...s.sessions, [e.session.id]: e.session } }));
    else if (e.t === 'action') acts.push(e.action);
    else if (e.t === 'cursor') useAi.setState((s) => ({ cursors: { ...s.cursors, [e.sessionId + ':' + e.projectId]: { ...e, at: Date.now() } } }));
    else if (e.t === 'plan') useAi.setState((s) => ({ plans: { ...s.plans, [e.sessionId]: toPlan(e) } }));
  }
  putActions(acts);
  for (const e of events) for (const f of listeners) f(e);
}

let catching: Promise<void> | null = null;
/** status and the actions missed since the last sequence number (after a reconnect, or when the panel opens) */
export function catchUpAi(projectId?: string) {
  catching ??= (async () => {
    try {
      const st = await api<{ sessions: AiSession[]; cursors: (Omit<AiCursor, 'at'> & { t: string })[]; plans?: Extract<AiEvent, { t: 'plan' }>[]; enabled: boolean }>('GET', '/api/mcp/status');
      useAi.setState((s) => ({ enabled: st.enabled, sessions: Object.fromEntries(st.sessions.map((x) => [x.id, x])),
        cursors: { ...s.cursors, ...Object.fromEntries(st.cursors.map((c) => [c.sessionId + ':' + c.projectId, { ...c, at: Date.now() }])) },
        plans: { ...s.plans, ...Object.fromEntries((st.plans ?? []).map((p) => [p.sessionId, toPlan(p)])) } }));
      const after = useAi.getState().lastSeq;
      const q = new URLSearchParams({ limit: '300' });
      if (after) q.set('after', String(after));
      for (let page = 0; page < 5; page++) {
        const r = await api<{ actions: AiAction[] }>('GET', '/api/mcp/activity?' + q.toString());
        putActions(r.actions);
        if (!after || r.actions.length < 300) break;
        q.set('after', String(useAi.getState().lastSeq));
      }
      useAi.setState({ error: null });
    } catch (e) { useAi.setState({ error: (e as Error).message }); }
  })().finally(() => { catching = null; });
  void projectId;
  return catching;
}

export function setAiOpen(open: boolean) { savePref('open', open); useAi.setState({ open }); if (open) void catchUpAi(); }
export function setAiFollow(v: boolean) { savePref('follow', v); useAi.setState({ follow: v }); }
export function setAiEffects(v: boolean) { savePref('effects', v); useAi.setState({ effects: v }); }

export async function loadAiDetail(id: string) {
  const cur = useAi.getState().details[id];
  if (cur && cur !== 'loading' && !('failed' in cur)) return;
  useAi.setState((s) => ({ details: { ...s.details, [id]: 'loading' } }));
  try { const d = await api<AiDetail>('GET', '/api/mcp/actions/' + encodeURIComponent(id)); useAi.setState((s) => ({ details: { ...s.details, [id]: d } })); }
  catch (e) { useAi.setState((s) => ({ details: { ...s.details, [id]: { failed: (e as Error).message } } })); }
}

/** a control from the panel; the result also arrives as events */
async function control<T>(key: string, method: string, path: string, body: unknown = {}): Promise<T | null> {
  useAi.setState((s) => ({ busy: { ...s.busy, [key]: true } }));
  try { return await api<T>(method, path, body); }
  catch (e) { useAi.setState({ error: (e as Error).message }); return null; }
  finally { useAi.setState((s) => { const busy = { ...s.busy }; delete busy[key]; return { busy }; }); }
}
export const aiUndo = (id: string) => control<{ restored: string[]; skipped: string[] }>(id, 'POST', `/api/mcp/actions/${encodeURIComponent(id)}/undo`);
export const aiRedo = (id: string) => control<{ restored: string[]; skipped: string[] }>(id, 'POST', `/api/mcp/actions/${encodeURIComponent(id)}/redo`);
export const aiRetry = (id: string) => control(id, 'POST', `/api/mcp/actions/${encodeURIComponent(id)}/retry`);
export const aiConfirm = (id: string, ok: boolean) => control(id, 'POST', `/api/mcp/actions/${encodeURIComponent(id)}/confirm`, { ok });
export const aiStop = (sessionId: string, stop: boolean) => control(sessionId, 'POST', `/api/mcp/sessions/${encodeURIComponent(sessionId)}/stop`, { stop });
export const aiRollback = (sessionId: string, projectId: string) => control(sessionId + ':rb', 'POST', `/api/mcp/sessions/${encodeURIComponent(sessionId)}/rollback`, { projectId });

/* ---------------------------------------------------------------- personal tokens (Account) */
export interface McpToken { id: string; name: string; prefix: string; createdAt: number; lastUsedAt: number | null; revokedAt: number | null }
export const listMcpTokens = () => api<{ tokens: McpToken[]; enabled: boolean }>('GET', '/api/mcp/tokens');
export const createMcpToken = (name: string) => api<{ token: string; id: string; name: string; prefix: string; createdAt: number }>('POST', '/api/mcp/tokens', { name });
export const revokeMcpToken = (id: string) => api('DELETE', '/api/mcp/tokens/' + encodeURIComponent(id));
