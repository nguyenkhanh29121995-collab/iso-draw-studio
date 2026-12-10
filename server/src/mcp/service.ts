/** v1.38 — Claude Desktop (MCP) working on diagrams, watched live.
 *
 *  Claude Desktop → MCP server (mcp/, stdio) → POST /api/mcp/call → here: every tool call becomes an ACTION,
 *  stored in order (session id, action id, sequence number) and announced the moment it starts and again when
 *  it ends. A write goes into the project's live Yjs room as the token owner's own edit (collab.mutate): the
 *  people looking at the diagram see the blocks appear at once, as when someone else edits, and only the
 *  change travels — never the whole canvas.
 *
 *  Only what MCP shows is reported: the tool, its input and output (secrets masked), timing and result.
 *  Claude's own reasoning does not go through MCP and is not shown or made up. */
import { randomBytes } from 'node:crypto';
import { newId, sha256 } from '../auth.js';
import type { Collab } from '../collab.js';
import type { McpActionRow, McpActionStatus, McpSessionRow, McpTokenRow, Role, Store, User } from '../store/types.js';
import type { Json } from '../ymodel.js';
import * as X from './executor.js';
import { ToolError } from './executor.js';

export { ToolError };
/** a session counts as connected while its MCP server called or pinged in the last … */
export const CONNECTED_MS = 45_000;
/** a destructive change waits this long for the person to approve it */
export const CONFIRM_MS = 120_000;
/** deleting more blocks / connectors than this asks first */
export const CONFIRM_ABOVE = 5;

export type McpEvent =
  | { t: 'session'; userId: string; session: PublicSession }
  | { t: 'action'; userId: string; projectId: string | null; action: PublicAction }
  | { t: 'cursor'; userId: string; projectId: string; sessionId: string; pageId: string; x: number; y: number; targets: string[]; name: string }
  /** v1.39.3: what Claude tells the person watching (share_plan): its plan, the step it is on, what it thinks now */
  | { t: 'plan'; userId: string; projectId: string | null; sessionId: string; name: string; plan: PublicPlan };
export interface PublicPlan { steps: string[]; step: number | null; thought: string; done: boolean; at: number }
export interface PublicSession { id: string; client: string; startedAt: number; lastSeenAt: number; endedAt: number | null; stopRequested: boolean; connected: boolean; snapshots: Record<string, string> }
/** what the activity panel shows without opening an action (input / output are fetched on demand) */
export interface PublicAction { seq: number; id: string; sessionId: string; projectId: string | null; pageId: string | null; tool: string; kind: string; status: McpActionStatus;
  error: string | null; targets: string[]; startedAt: number; finishedAt: number | null; undone: boolean; undoable: boolean; retryOf: string | null; summary: string;
  /** v1.39.3: Claude's own words for this call (its `why`; for share_plan, its thought) */
  why: string | null }

export interface McpDeps {
  store: Store; collab: Collab; now: () => number;
  emit: (e: McpEvent) => void;
  /** the person's role on a project (null: no access), and the pages locked for them */
  roleOf: (projectId: string, userId: string) => Promise<Role | null>;
  lockedPages: (projectId: string, userId: string, role: Role) => Promise<string[]>;
  /** shape types this person may add (admin switches) */
  shapeAllowed: (userId: string) => Promise<(type: string) => boolean>;
  /** blocks other people have selected or are dragging right now (presence): Claude does not change them */
  busyIds: (projectId: string, userId: string) => Map<string, string>;
  /** a version of the project before Claude first changes it in a session (returns its number) */
  snapshot: (projectId: string, userId: string, label: string) => Promise<string | null>;
  versionData: (projectId: string, versionId: string) => Promise<Json | null>;
  projectName: (projectId: string) => Promise<string | null>;
  listProjects: (userId: string) => Promise<{ id: string; name: string; updatedAt: number; role: string }[]>;
  /** v1.39.3: a new project owned by the person, with one empty page (create_project) */
  createProject: (userId: string, name: string, pageName: string) => Promise<{ projectId: string; pageId: string; name: string }>;
  enabled: () => Promise<boolean>;
}

const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|authori[sz]ation|cookie|private[-_]?key|credential/i;
/** input / output as stored and shown: secrets masked, long text and lists shortened */
export function redact(v: unknown, depth = 0): unknown {
  if (depth > 8) return '…';
  if (typeof v === 'string') return v.length > 2000 ? v.slice(0, 2000) + '… (' + v.length + ' characters)' : v;
  if (Array.isArray(v)) { const a = v.slice(0, 100).map((x) => redact(x, depth + 1)); if (v.length > 100) a.push(`… ${v.length - 100} more`); return a; }
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 200).map(([k, x]) => [k, SECRET_KEY.test(k) ? '••••' : redact(x, depth + 1)]));
  return v;
}

const READS = new Set(['list_projects', 'get_project', 'get_page', 'find_blocks', 'list_shape_types', 'get_activity', 'get_simulation']);
const WRITES = new Set(['edit_diagram', 'add_page', 'rename_page', 'delete_page', 'duplicate_page', 'rename_project', 'extract_subprocess', 'set_simulation', 'set_timeline', 'add_blocks', 'update_blocks', 'move_blocks', 'delete_blocks', 'add_connectors', 'update_connectors', 'delete_connectors', 'auto_layout']);
/** v1.39.3: Claude talking to the person watching: no project is read or changed */
const NOTES = new Set(['share_plan']);
/** v1.39.3: makes a project (not a change inside one) */
const CREATES = new Set(['create_project']);
export const TOOLS = [...READS, ...WRITES, ...NOTES, ...CREATES];
/** a short text Claude wrote for the person: one line, trimmed, at most `max` characters */
const said = (v: unknown, max = 300) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null);
const MUTATING_IDS: Record<string, string[]> = { update_blocks: ['updates'], move_blocks: ['moves'], delete_blocks: ['ids'], edit_diagram: ['updates', 'moves', 'deleteBlocks'], extract_subprocess: ['ids'] };

function summarize(tool: string, input: Record<string, unknown> | null, targets: string[]): string {
  const n = (k: string) => (Array.isArray(input?.[k]) ? (input![k] as unknown[]).length : 0);
  switch (tool) {
    case 'edit_diagram': {
      const parts = [n('blocks') && `add ${n('blocks')} block(s)`, n('connectors') && `connect ${n('connectors')} pair(s)`, (n('updates') + n('moves')) && `change ${n('updates') + n('moves')} block(s)`,
        n('updateConnectors') && `change ${n('updateConnectors')} connector(s)`, (n('deleteBlocks') + n('deleteConnectors')) && `delete ${n('deleteBlocks') + n('deleteConnectors')} item(s)`, input?.layout && 'lay out'].filter(Boolean) as string[];
      return parts.length ? 'Edit: ' + parts.join(', ') : 'Edit the diagram';
    }
    case 'add_blocks': return `Add ${n('blocks')} block(s)`;
    case 'update_blocks': return `Update ${n('updates')} block(s)`;
    case 'move_blocks': return `Move ${n('moves')} block(s)`;
    case 'delete_blocks': return `Delete ${targets.length || n('ids')} block(s)`;
    case 'add_connectors': return `Connect ${n('connectors')} pair(s)`;
    case 'update_connectors': return `Update ${n('updates')} connector(s)`;
    case 'delete_connectors': return `Delete ${n('ids')} connector(s)`;
    case 'auto_layout': return `Lay out ${input?.direction === 'TB' ? 'top → bottom' : 'left → right'}`;
    case 'add_page': return `Add page “${String(input?.name ?? '')}”`;
    case 'rename_page': return `Rename a page to “${String(input?.name ?? '')}”`;
    case 'delete_page': return 'Delete a page';
    case 'set_simulation': return input?.simulation === null ? 'Remove the simulation' : 'Write the simulation';
    case 'set_timeline': return input?.timeline === null ? 'Remove the timeline' : 'Write the timeline';
    case 'get_simulation': return 'Read the simulation';
    case 'duplicate_page': return 'Copy a page';
    case 'rename_project': return `Rename the project to “${String(input?.name ?? '')}”`;
    case 'extract_subprocess': return `Make sub-process “${String(input?.name ?? '')}”`;
    case 'create_project': return `Create project “${String(input?.name ?? '')}”`;
    case 'find_blocks': return `Search “${String(input?.query ?? '')}”`;
    case 'get_page': return 'Read a page';
    case 'get_project': return 'Read the project';
    case 'list_projects': return 'List projects';
    case 'list_shape_types': return 'List shape types';
    case 'get_activity': return 'Read its recent actions';
    case 'share_plan': return input?.done ? 'Finished' : Array.isArray(input?.steps) ? 'Made a plan' : 'Thinking';
    case 'undo': return 'Undo an action';
    case 'redo': return 'Redo an action';
    case 'rollback': return 'Roll the project back';
    default: return tool;
  }
}
export function publicAction(a: McpActionRow): PublicAction {
  return { seq: a.seq, id: a.id, sessionId: a.sessionId, projectId: a.projectId, pageId: a.pageId, tool: a.tool, kind: a.kind, status: a.status, error: a.error,
    targets: a.targets.slice(0, 200), startedAt: a.startedAt, finishedAt: a.finishedAt, undone: a.undone, undoable: a.kind === 'write' && !!a.undo && (a.status === 'ok' || a.status === 'warning'),
    retryOf: a.retryOf, summary: summarize(a.tool, a.input as Record<string, unknown> | null, a.targets),
    why: said((a.input as Record<string, unknown> | null)?.[a.tool === 'share_plan' ? 'thought' : 'why'], 500) };
}

export function createMcpService(d: McpDeps) {
  const publicSession = (s: McpSessionRow): PublicSession => ({ id: s.id, client: s.client, startedAt: s.startedAt, lastSeenAt: s.lastSeenAt, endedAt: s.endedAt,
    stopRequested: s.stopRequested, connected: !s.endedAt && d.now() - s.lastSeenAt < CONNECTED_MS, snapshots: s.snapshots });
  /** each session runs its calls one after another, in the order they came */
  const queues = new Map<string, Promise<unknown>>();
  /** actions waiting for the person's yes / no */
  const waiting = new Map<string, (ok: boolean) => void>();
  /** the session's latest cursor, so a panel opened later sees where Claude is */
  const cursors = new Map<string, Extract<McpEvent, { t: 'cursor' }>>();
  /** v1.39.3: each session's latest plan (share_plan), so a panel opened later sees it */
  const plans = new Map<string, Extract<McpEvent, { t: 'plan' }>>();

  async function tokenUser(raw: string): Promise<{ token: McpTokenRow; user: User } | null> {
    if (!/^imcp_[A-Za-z0-9_-]{30,100}$/.test(raw)) return null;
    const t = await d.store.getMcpTokenByHash(sha256(raw));
    if (!t || t.revokedAt) return null;
    const user = await d.store.getUserById(t.userId);
    if (!user || user.disabled) return null;
    void d.store.touchMcpToken(t.id, d.now()).catch(() => undefined);
    return { token: t, user };
  }

  async function createToken(userId: string, name: string) {
    const raw = 'imcp_' + randomBytes(30).toString('base64url');
    const row: McpTokenRow = { id: newId('mt_'), userId, name: name.trim().slice(0, 80) || 'Claude Desktop', tokenHash: sha256(raw), prefix: raw.slice(0, 12), createdAt: d.now(), lastUsedAt: null, revokedAt: null };
    await d.store.createMcpToken(row);
    return { token: raw, row };
  }

  async function startSession(user: User, tokenId: string | null, client: string) {
    const s: McpSessionRow = { id: newId('ms_'), userId: user.id, tokenId, client: client.slice(0, 80) || 'Claude Desktop', startedAt: d.now(), lastSeenAt: d.now(), endedAt: null, stopRequested: false, snapshots: {} };
    await d.store.createMcpSession(s);
    d.emit({ t: 'session', userId: user.id, session: publicSession(s) });
    return publicSession(s);
  }
  async function sessionFor(userId: string, id: string) {
    const s = await d.store.getMcpSession(id);
    if (!s || s.userId !== userId) throw new ToolError('Unknown session — reconnect the MCP server', 'session');
    return s;
  }
  async function touch(s: McpSessionRow) {
    const was = d.now() - s.lastSeenAt < CONNECTED_MS;
    s.lastSeenAt = d.now();
    await d.store.updateMcpSession(s.id, { lastSeenAt: s.lastSeenAt });
    if (!was) d.emit({ t: 'session', userId: s.userId, session: publicSession(s) });
  }
  async function endSession(userId: string, id: string) {
    const s = await sessionFor(userId, id);
    if (s.endedAt) return publicSession(s);
    s.endedAt = d.now(); await d.store.updateMcpSession(id, { endedAt: s.endedAt });
    for (const [k, c] of cursors) if (c.sessionId === id) cursors.delete(k);
    plans.delete(id);
    d.emit({ t: 'session', userId, session: publicSession(s) });
    return publicSession(s);
  }

  async function record(a: Omit<McpActionRow, 'seq'>): Promise<McpActionRow> {
    const seq = await d.store.addMcpAction(a);
    const row = { ...a, seq };
    d.emit({ t: 'action', userId: a.userId, projectId: a.projectId, action: publicAction(row) });
    return row;
  }
  async function finish(row: McpActionRow, patch: Partial<McpActionRow>) {
    Object.assign(row, patch, { finishedAt: patch.finishedAt ?? d.now() });
    await d.store.updateMcpAction(row.id, { status: row.status, output: row.output, error: row.error, targets: row.targets, undo: row.undo, undone: row.undone, finishedAt: row.finishedAt, projectId: row.projectId, pageId: row.pageId });
    d.emit({ t: 'action', userId: row.userId, projectId: row.projectId, action: publicAction(row) });
  }

  async function projectAccess(projectId: unknown, userId: string, write: boolean) {
    if (typeof projectId !== 'string' || !projectId) throw new ToolError('projectId is required (list_projects shows them)');
    const role = await d.roleOf(projectId, userId);
    if (!role) throw new ToolError(`No project "${projectId}" you can open`, 'not_found');
    if (write && role === 'view') throw new ToolError('You have view-only access to this project (or its room is locked)', 'forbidden');
    return role;
  }

  function cursor(s: McpSessionRow, projectId: string, pageId: string, focus: { x: number; y: number } | undefined, targets: string[]) {
    if (!focus) return;
    const ev: Extract<McpEvent, { t: 'cursor' }> = { t: 'cursor', userId: s.userId, projectId, sessionId: s.id, pageId, x: Math.round(focus.x), y: Math.round(focus.y), targets: targets.slice(0, 50), name: s.client };
    cursors.set(s.id + ':' + projectId, ev);
    d.emit(ev);
  }

  /** wait for the person's yes / no on a destructive change (or a stop, or the time limit) */
  function askConfirm(row: McpActionRow): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(row.id); resolve(false); }, CONFIRM_MS);
      timer.unref?.();
      waiting.set(row.id, (ok) => { clearTimeout(timer); waiting.delete(row.id); resolve(ok); });
    });
  }

  async function runWrite(s: McpSessionRow, row: McpActionRow, tool: string, args: Record<string, unknown>) {
    const projectId = args.projectId as string;
    const role = await projectAccess(projectId, s.userId, true);
    const locked = new Set(await d.lockedPages(projectId, s.userId, role));
    const allow = await d.shapeAllowed(s.userId);
    // other people's blocks in hand: changing them under someone's pointer would fight them
    const idsFields = MUTATING_IDS[tool];
    if (idsFields) {
      const busy = d.busyIds(projectId, s.userId);
      const ids = idsFields.flatMap((f) => (Array.isArray(args[f]) ? (args[f] as unknown[]) : [])).map((x) => (typeof x === 'string' ? x : (x as { id?: string })?.id)).filter(Boolean) as string[];
      const clash = ids.filter((id) => busy.has(id));
      if (clash.length) throw new ToolError(`${busy.get(clash[0])} is editing ${clash.length === 1 ? 'block ' + clash[0] : clash.length + ' of these blocks'} right now — try again in a moment, or leave ${clash.length === 1 ? 'it' : 'them'} out`, 'conflict');
    }
    // destructive: ask first
    const len = (v: unknown) => (Array.isArray(v) ? v.length : 0);
    const count = tool === 'delete_blocks' || tool === 'delete_connectors' ? len(args.ids) : tool === 'edit_diagram' ? len(args.deleteBlocks) + len(args.deleteConnectors) : 0;
    // v1.39.3: a whole page with blocks on it always asks
    let pageBlocks = 0;
    if (tool === 'delete_page') { try { pageBlocks = X.pageOf(await d.collab.read(projectId) as never, args.pageId).nodes.length; } catch { pageBlocks = 1; } }
    if (count > CONFIRM_ABOVE || pageBlocks > 0) {
      row.status = 'awaiting'; row.projectId = projectId;
      await d.store.updateMcpAction(row.id, { status: 'awaiting', projectId });
      d.emit({ t: 'action', userId: row.userId, projectId, action: publicAction(row) });
      const ok = await askConfirm(row);
      const fresh = await d.store.getMcpSession(s.id);
      if (!ok || fresh?.stopRequested) throw new ToolError(fresh?.stopRequested ? 'Stopped by the person watching' : 'The person did not approve this change (or did not answer in time)', 'declined');
      row.status = 'running';
      await d.store.updateMcpAction(row.id, { status: 'running' });
      d.emit({ t: 'action', userId: row.userId, projectId, action: publicAction(row) });
    }
    // a version to go back to, before this session first changes the project
    if (s.snapshots[projectId] === undefined) {
      const v = await d.snapshot(projectId, s.userId, `Before ${s.client} (MCP) — ${new Date(d.now()).toISOString().slice(0, 16).replace('T', ' ')}`);
      if (v !== null) { s.snapshots = { ...s.snapshots, [projectId]: v }; await d.store.updateMcpSession(s.id, { snapshots: s.snapshots }); d.emit({ t: 'session', userId: s.userId, session: publicSession(s) }); }
    }
    let out: X.WriteResult | null = null;
    const { changed } = await d.collab.mutate(projectId, s.userId, (doc) => {
      const D = doc as unknown as Parameters<typeof X.addBlocks>[0];
      const page = tool === 'add_page' || tool === 'rename_project' ? null : X.pageOf(D, args.pageId);
      if (page && locked.has(page.id)) throw new ToolError(`Page "${page.name}" is locked for you`, 'forbidden');
      out = tool === 'edit_diagram' ? X.editDiagram(D, args, allow)
        : tool === 'add_page' ? X.addPage(D, args)
        : tool === 'rename_page' ? X.renamePage(D, args)
        : tool === 'delete_page' ? X.deletePage(D, args)
        : tool === 'duplicate_page' ? X.duplicatePage(D, args)
        : tool === 'rename_project' ? X.renameProject(D, args)
        : tool === 'extract_subprocess' ? X.extractSubprocess(D, args)
        : tool === 'set_simulation' ? X.setSimulation(D, args)
        : tool === 'set_timeline' ? X.setTimeline(D, args)
        : tool === 'add_blocks' ? X.addBlocks(D, args, allow)
        : tool === 'update_blocks' ? X.updateBlocks(D, args, allow)
        : tool === 'move_blocks' ? X.moveBlocks(D, args)
        : tool === 'delete_blocks' ? X.deleteBlocks(D, args)
        : tool === 'add_connectors' ? X.addConnectors(D, args)
        : tool === 'update_connectors' ? X.updateConnectors(D, args)
        : tool === 'delete_connectors' ? X.deleteConnectors(D, args)
        : X.autoLayout(D, args);
      return out.doc as unknown as Json;
    });
    const r = out as X.WriteResult | null;
    if (!r) throw new ToolError('Nothing was changed');
    cursor(s, projectId, r.pageId, r.focus, r.targets);
    return { projectId, pageId: r.pageId, targets: r.targets, result: { ...r.result, ...(changed ? {} : { note: 'nothing changed' }) }, undo: r.change };
  }

  /** share_plan: the plan, the step and the thought, kept for the session and sent to the person watching */
  async function runNote(s: McpSessionRow, args: Record<string, unknown>) {
    const projectId = typeof args.projectId === 'string' && args.projectId ? args.projectId : null;
    if (projectId) await projectAccess(projectId, s.userId, false);
    const thought = said(args.thought, 500);
    if (!thought) throw new ToolError('thought is required: one or two sentences for the person watching');
    const before = plans.get(s.id), prev = before && !before.plan.done ? before.plan : undefined;
    const fresh = Array.isArray(args.steps);
    const steps = fresh ? (args.steps as unknown[]).map((x) => said(x, 160)).filter((x): x is string => !!x).slice(0, 15) : prev?.steps ?? [];
    const n = Number(args.step);
    const step = Number.isInteger(n) && n >= 1 && n <= steps.length ? n : fresh ? (steps.length ? 1 : null) : prev?.step ?? null;
    const done = args.done === true;
    const plan: PublicPlan = { steps, step: done ? steps.length || null : step, thought, done, at: d.now() };
    const ev: Extract<McpEvent, { t: 'plan' }> = { t: 'plan', userId: s.userId, projectId: projectId ?? before?.projectId ?? null, sessionId: s.id, name: s.client, plan };
    plans.set(s.id, ev);
    d.emit(ev);
    return { projectId: ev.projectId ?? undefined, result: { ok: true, shown: done ? 'finished' : plan.step ? `step ${plan.step} of ${steps.length}` : 'thought' } };
  }

  /** create_project: the project appears at once in the person's project list and activity panel */
  async function runCreate(s: McpSessionRow, args: Record<string, unknown>) {
    const name = said(args.name, 120);
    if (!name) throw new ToolError('name is required');
    const r = await d.createProject(s.userId, name, said(args.pageName, 120) ?? 'Page 1');
    return { projectId: r.projectId, pageId: r.pageId, targets: [], result: { projectId: r.projectId, pageId: r.pageId, name: r.name } };
  }

  async function runRead(s: McpSessionRow, tool: string, args: Record<string, unknown>) {
    if (tool === 'list_projects') return { result: { projects: await d.listProjects(s.userId) } };
    if (tool === 'list_shape_types') return { result: X.listShapeTypes(args).result };
    if (tool === 'get_activity') {
      const rows = await d.store.listMcpActions({ sessionId: s.id, limit: Math.min(100, Number(args.limit) || 30) });
      return { result: { actions: rows.map(publicAction) } };
    }
    const projectId = args.projectId as string;
    await projectAccess(projectId, s.userId, false);
    const doc = await d.collab.read(projectId) as unknown as Parameters<typeof X.getPage>[0];
    const r = tool === 'get_project' ? X.getProject(doc, (await d.projectName(projectId)) ?? '')
      : tool === 'get_page' ? X.getPage(doc, args)
      : tool === 'get_simulation' ? X.getSimulation(doc, args)
      : X.findBlocks(doc, args);
    return { projectId, pageId: r.pageId ?? null, targets: r.targets ?? [], result: r.result };
  }

  /** One tool call from Claude Desktop. Throws ToolError for what Claude should read and fix. */
  async function call(user: User, sessionId: string, tool: string, rawArgs: unknown, retryOf: string | null = null): Promise<{ actionId: string; seq: number; result: unknown }> {
    if (!(await d.enabled())) throw new ToolError('Claude Desktop (MCP) is turned off by the administrator', 'disabled');
    const s = await sessionFor(user.id, sessionId);
    if (s.endedAt) throw new ToolError('This MCP session has ended — reconnect', 'session');
    if (!TOOLS.includes(tool)) throw new ToolError(`Unknown tool "${tool}"`);
    const args = (rawArgs && typeof rawArgs === 'object' ? rawArgs : {}) as Record<string, unknown>;
    const prev = queues.get(s.id) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(async () => {
      await touch(s);
      const fresh = await d.store.getMcpSession(s.id); if (fresh) s.snapshots = fresh.snapshots;
      const row = await record({ id: newId('ma_'), sessionId: s.id, userId: user.id, projectId: typeof args.projectId === 'string' ? args.projectId : null, pageId: null, tool,
        kind: WRITES.has(tool) || CREATES.has(tool) ? 'write' : NOTES.has(tool) ? 'note' : 'read', status: 'running', input: redact(args), output: null, error: null, targets: [], undo: null, undone: false, retryOf, startedAt: d.now(), finishedAt: null });
      if (fresh?.stopRequested) {
        await finish(row, { status: 'cancelled', error: 'Stopped by the person watching' });
        throw new ToolError('The person watching stopped this session. Ask them before going on (they can resume it from the AI activity panel).', 'stopped');
      }
      try {
        const r = WRITES.has(tool) ? await runWrite(s, row, tool, args) : NOTES.has(tool) ? await runNote(s, args) : CREATES.has(tool) ? await runCreate(s, args) : await runRead(s, tool, args);
        const rr = r as { projectId?: string; pageId?: string | null; targets?: string[]; result: unknown; undo?: unknown };
        await finish(row, { status: 'ok', output: redact(rr.result), targets: rr.targets ?? [], projectId: rr.projectId ?? row.projectId, pageId: rr.pageId ?? null, undo: rr.undo ?? null });
        return { actionId: row.id, seq: row.seq, result: rr.result };
      } catch (e) {
        const te = e instanceof ToolError ? e : null;
        await finish(row, { status: te?.code === 'conflict' ? 'warning' : te?.code === 'declined' ? 'declined' : te?.code === 'stopped' ? 'cancelled' : 'error', error: (e as Error).message.slice(0, 1000) });
        throw te ?? new ToolError('The server could not do this: ' + (e as Error).message, 'internal');
      }
    });
    queues.set(s.id, run);
    try { return await run; } finally { if (queues.get(s.id) === run) queues.delete(s.id); }
  }

  /* ------------------------------------------------------------------ the person watching */

  async function actionOf(userId: string, id: string) {
    const a = await d.store.getMcpAction(id);
    if (!a || a.userId !== userId) throw new ToolError('No such action', 'not_found');
    return a;
  }
  async function setStop(userId: string, sessionId: string, stop: boolean) {
    const s = await sessionFor(userId, sessionId);
    s.stopRequested = stop; await d.store.updateMcpSession(s.id, { stopRequested: stop });
    // a change waiting for approval is declined by a stop
    if (stop) for (const a of await d.store.listMcpActions({ sessionId, limit: 50 })) if (a.status === 'awaiting') waiting.get(a.id)?.(false);
    d.emit({ t: 'session', userId, session: publicSession(s) });
    return publicSession(s);
  }
  async function confirm(userId: string, actionId: string, ok: boolean) {
    const a = await actionOf(userId, actionId);
    if (a.status !== 'awaiting') throw new ToolError('This action is not waiting for an answer', 'state');
    const resolve = waiting.get(actionId);
    if (!resolve) throw new ToolError('This action is no longer waiting (the MCP server reconnected or the time ran out)', 'state');
    resolve(ok);
    return { ok: true };
  }
  /** undo (to = 'before') or redo ('after') one of Claude's changes, as a change of its own */
  async function revert(user: User, actionId: string, to: 'before' | 'after') {
    const a = await actionOf(user.id, actionId);
    if (a.kind !== 'write' || !a.undo || !a.projectId) throw new ToolError('This action cannot be undone', 'state');
    if (to === 'before' && a.undone) throw new ToolError('Already undone', 'state');
    if (to === 'after' && !a.undone) throw new ToolError('Not undone', 'state');
    await projectAccess(a.projectId, user.id, true);
    const s = await d.store.getMcpSession(a.sessionId);
    const row = await record({ id: newId('ma_'), sessionId: a.sessionId, userId: user.id, projectId: a.projectId, pageId: a.pageId, tool: to === 'before' ? 'undo' : 'redo', kind: 'control',
      status: 'running', input: { actionId }, output: null, error: null, targets: a.targets, undo: null, undone: false, retryOf: null, startedAt: d.now(), finishedAt: null });
    let res = { restored: [] as string[], skipped: [] as string[] };
    await d.collab.mutate(a.projectId, user.id, (doc) => {
      const r = X.applyChange(doc as unknown as Parameters<typeof X.applyChange>[0], a.undo as X.Change, to);
      res = { restored: r.restored, skipped: r.skipped };
      return r.restored.length ? r.doc as unknown as Json : null;
    });
    a.undone = to === 'before' ? res.restored.length > 0 || a.undone : !(res.restored.length > 0) && a.undone;
    await d.store.updateMcpAction(a.id, { undone: a.undone });
    d.emit({ t: 'action', userId: user.id, projectId: a.projectId, action: publicAction(a) });
    await finish(row, { status: res.skipped.length ? 'warning' : 'ok', output: res, targets: res.restored,
      error: res.skipped.length ? `${res.skipped.length} item(s) were changed since and were left as they are` : null });
    if (s) cursor(s, a.projectId, a.pageId ?? '', undefined, res.restored);
    return res;
  }
  /** run a failed action again (retry), or any action again (replay), as a new action of the same session */
  async function rerun(user: User, actionId: string) {
    const a = await actionOf(user.id, actionId);
    if (a.kind === 'control' || a.kind === 'note') throw new ToolError('This action cannot be run again', 'state');
    const s = await sessionFor(user.id, a.sessionId);
    if (s.endedAt) { s.endedAt = null; await d.store.updateMcpSession(s.id, { endedAt: null }); }
    if (JSON.stringify(a.input).includes('••••')) throw new ToolError('This action had masked values and cannot be run again from here', 'state');
    // the new run is recorded as its own action (with its error, if any): the panel shows the outcome there
    try { return { ok: true, result: await call(user, s.id, a.tool, a.input, a.id) }; }
    catch (e) { if (e instanceof ToolError) return { ok: false, error: e.message, code: e.code }; throw e; }
  }
  /** the project as it was before the session first changed it (a version is saved first, so this too can be undone from the version history) */
  async function rollback(user: User, sessionId: string, projectId: string) {
    const s = await sessionFor(user.id, sessionId);
    const v = s.snapshots[projectId];
    if (v === undefined) throw new ToolError('This session did not change that project', 'state');
    await projectAccess(projectId, user.id, true);
    const data = await d.versionData(projectId, v);
    if (!data) throw new ToolError('The saved version is gone (version history retention)', 'not_found');
    await d.snapshot(projectId, user.id, `Before rolling back ${s.client} (MCP)`);
    const row = await record({ id: newId('ma_'), sessionId, userId: user.id, projectId, pageId: null, tool: 'rollback', kind: 'control', status: 'running', input: { version: v }, output: null,
      error: null, targets: [], undo: null, undone: false, retryOf: null, startedAt: d.now(), finishedAt: null });
    const { changed } = await d.collab.mutate(projectId, user.id, (doc) => ({ ...(data as Record<string, Json>), name: (doc as Record<string, Json>).name } as Json));
    // the session's changes are all gone now: they cannot be undone one by one any more
    for (const a of await d.store.listMcpActions({ sessionId, projectId, limit: 1000 })) if (a.kind === 'write' && a.undo && (a.status === 'ok' || a.status === 'warning') && !a.undone) { a.undone = true; await d.store.updateMcpAction(a.id, { undone: true }); d.emit({ t: 'action', userId: user.id, projectId, action: publicAction(a) }); }
    await finish(row, { status: 'ok', output: { version: v, changed } });
    return { version: v, changed };
  }

  async function activity(userId: string, q: { projectId?: string; sessionId?: string; afterSeq?: number; beforeSeq?: number; limit?: number }) {
    const rows = await d.store.listMcpActions({ userId, projectId: q.projectId, sessionId: q.sessionId, afterSeq: q.afterSeq, beforeSeq: q.beforeSeq, limit: Math.min(500, q.limit ?? 200) });
    return rows.map(publicAction);
  }
  async function sessions(userId: string) {
    const list = await d.store.listMcpSessions(userId, 20);
    return { sessions: list.map(publicSession), cursors: [...cursors.values()].filter((c) => c.userId === userId), plans: [...plans.values()].filter((p) => p.userId === userId) };
  }
  async function detail(userId: string, id: string) {
    const a = await actionOf(userId, id);
    return { ...publicAction(a), input: a.input, output: a.output };
  }

  const listTokens = (userId: string) => d.store.listMcpTokens(userId);
  const revokeToken = (userId: string, id: string) => d.store.revokeMcpToken(id, userId, d.now());
  return { tokenUser, createToken, listTokens, revokeToken, startSession, endSession, touch: async (userId: string, id: string) => { const s = await sessionFor(userId, id); await touch(s); return publicSession(s); },
    call, setStop, confirm, revert, rerun, rollback, activity, sessions, detail, publicSession };
}
export type McpService = ReturnType<typeof createMcpService>;
