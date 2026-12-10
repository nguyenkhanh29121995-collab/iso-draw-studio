/** v1.38 — Claude Desktop (MCP).
 *
 *  For the MCP server (Authorization: Bearer imcp_…, a personal token):
 *    POST /api/mcp/session            {client}                 → session
 *    POST /api/mcp/session/:id/ping                            → session (connection status)
 *    POST /api/mcp/session/:id/end
 *    POST /api/mcp/call               {sessionId, tool, args}  → {actionId, seq, result} | 422 {error, code}
 *  For the person (browser session):
 *    GET/POST /api/mcp/tokens, DELETE /api/mcp/tokens/:id     personal tokens
 *    GET  /api/mcp/status                                      sessions, connection, where Claude is
 *    GET  /api/mcp/activity?project&session&after&before&limit actions in order (catch-up after a reconnect: after=seq)
 *    GET  /api/mcp/actions/:id                                 one action with its (masked) input and output
 *    POST /api/mcp/actions/:id/{undo|redo|retry|confirm}       confirm: {ok}
 *    POST /api/mcp/sessions/:id/{stop|rollback}                stop: {stop}; rollback: {projectId} */
import { HttpError, type Ctx, type Router } from '../http.js';
import type { User } from '../store/types.js';
import { ToolError, type McpService } from '../mcp/service.js';

export interface McpRouteDeps {
  r: Router; mcp: McpService;
  json: <T>(c: Ctx) => Promise<T>;
  need: (c: Ctx) => Promise<User>;
  /** the user behind the request's MCP token (set by the dispatcher) */
  mcpUser: (c: Ctx) => Promise<User>;
  rateLimit: (key: string, max: number, windowSec: number) => Promise<void>;
  enabled: (userId: string) => Promise<boolean>;
}

/** a tool error is the AI's to read and fix: 422 with a code, never a 500 */
const toolErrors = async <T>(f: () => Promise<T>): Promise<T> => {
  try { return await f(); } catch (e) {
    if (e instanceof ToolError) throw new HttpError(e.code === 'not_found' ? 404 : e.code === 'forbidden' || e.code === 'disabled' ? 403 : e.code === 'session' ? 409 : 422, e.message, { code: e.code });
    throw e;
  }
};

export function registerMcp(d: McpRouteDeps) {
  const { r, mcp } = d;
  const person = async (c: Ctx) => { const u = await d.need(c); if (c.mcpTokenId) throw new HttpError(403, 'Use the Iso Draw Studio page for this'); return u; };

  /* ---------------------------------------------------------------- tokens */
  r.get('/api/mcp/tokens', async (c) => {
    const u = await person(c);
    return { tokens: (await d.mcp.listTokens(u.id)).map(({ tokenHash: _h, ...t }) => t), enabled: await d.enabled(u.id) };
  });
  r.post('/api/mcp/tokens', async (c) => {
    const u = await person(c);
    if (!(await d.enabled(u.id))) throw new HttpError(403, 'Claude Desktop (MCP) is turned off by the administrator');
    await d.rateLimit('mcptok:' + u.id, 10, 3600);
    const b = await d.json<{ name?: string }>(c);
    const { token, row } = await mcp.createToken(u.id, typeof b.name === 'string' ? b.name : 'Claude Desktop');
    // shown once: only its hash is kept
    return { token, id: row.id, name: row.name, prefix: row.prefix, createdAt: row.createdAt };
  });
  r.delete('/api/mcp/tokens/:id', async (c) => {
    const u = await person(c);
    if (!(await d.mcp.revokeToken(u.id, c.params.id))) throw new HttpError(404, 'No such token');
    return { ok: true };
  });

  /* ---------------------------------------------------------------- the MCP server */
  r.post('/api/mcp/session', async (c) => {
    const u = await d.mcpUser(c);
    const b = await d.json<{ client?: string }>(c);
    return toolErrors(() => mcp.startSession(u, c.mcpTokenId ?? null, typeof b.client === 'string' ? b.client : 'Claude Desktop'));
  });
  r.post('/api/mcp/session/:id/ping', async (c) => { const u = await d.mcpUser(c); return toolErrors(() => mcp.touch(u.id, c.params.id)); });
  r.post('/api/mcp/session/:id/end', async (c) => { const u = await d.mcpUser(c); return toolErrors(() => mcp.endSession(u.id, c.params.id)); });
  r.post('/api/mcp/call', async (c) => {
    const u = await d.mcpUser(c);
    await d.rateLimit('mcpcall:' + u.id, 1200, 60);
    const b = await d.json<{ sessionId?: string; tool?: string; args?: unknown }>(c);
    if (typeof b.sessionId !== 'string' || typeof b.tool !== 'string') throw new HttpError(400, 'sessionId and tool are required');
    return toolErrors(() => mcp.call(u, b.sessionId!, b.tool!, b.args));
  });

  /* ---------------------------------------------------------------- the person watching */
  r.get('/api/mcp/status', async (c) => { const u = await person(c); return { ...(await mcp.sessions(u.id)), enabled: await d.enabled(u.id) }; });
  r.get('/api/mcp/activity', async (c) => {
    const u = await person(c);
    const n = (k: string) => { const v = c.query.get(k); return v === null || v === '' ? undefined : Number(v); };
    return { actions: await mcp.activity(u.id, { projectId: c.query.get('project') ?? undefined, sessionId: c.query.get('session') ?? undefined, afterSeq: n('after'), beforeSeq: n('before'), limit: n('limit') }) };
  });
  r.get('/api/mcp/actions/:id', async (c) => { const u = await person(c); return toolErrors(() => mcp.detail(u.id, c.params.id)); });
  r.post('/api/mcp/actions/:id/undo', async (c) => { const u = await person(c); return toolErrors(() => mcp.revert(u, c.params.id, 'before')); });
  r.post('/api/mcp/actions/:id/redo', async (c) => { const u = await person(c); return toolErrors(() => mcp.revert(u, c.params.id, 'after')); });
  r.post('/api/mcp/actions/:id/retry', async (c) => { const u = await person(c); return toolErrors(() => mcp.rerun(u, c.params.id)); });
  r.post('/api/mcp/actions/:id/confirm', async (c) => {
    const u = await person(c);
    const b = await d.json<{ ok?: boolean }>(c);
    return toolErrors(() => mcp.confirm(u.id, c.params.id, b.ok === true));
  });
  r.post('/api/mcp/sessions/:id/stop', async (c) => {
    const u = await person(c);
    const b = await d.json<{ stop?: boolean }>(c);
    return toolErrors(() => mcp.setStop(u.id, c.params.id, b.stop !== false));
  });
  r.post('/api/mcp/sessions/:id/rollback', async (c) => {
    const u = await person(c);
    const b = await d.json<{ projectId?: string }>(c);
    if (typeof b.projectId !== 'string') throw new HttpError(400, 'projectId is required');
    return toolErrors(() => mcp.rollback(u, c.params.id, b.projectId!));
  });
}
