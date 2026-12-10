#!/usr/bin/env node
/**
 * Iso Draw Studio — MCP server for Claude Desktop (v1.38).
 *
 * Claude Desktop starts this program (stdio). Every tool call is forwarded to your Iso Draw Studio server
 * (POST /api/mcp/call) with your personal MCP token, and the server does the work with YOUR rights: the
 * change goes into the live diagram as your own edit, so anyone looking at it — you in the browser —
 * sees it happen, and the AI activity panel shows each call as it starts and ends.
 *
 * Settings (environment, in claude_desktop_config.json):
 *   ISODRAW_URL    the address of your Iso Draw Studio, e.g. https://draw.example.com   (default http://localhost:8787)
 *   ISODRAW_TOKEN  a personal MCP token: Iso Draw Studio → Account → Claude Desktop (MCP) → New token
 */
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';

const BASE = (process.env.ISODRAW_URL || 'http://localhost:8787').replace(/\/+$/, '');
const TOKEN = process.env.ISODRAW_TOKEN || '';
const CLIENT = process.env.ISODRAW_CLIENT_NAME || 'Claude Desktop';
const log = (...a) => console.error('[isodraw-mcp]', ...a); // stdout carries the protocol

/* ------------------------------------------------------------------ the Iso Draw Studio API */

async function api(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  let data = null;
  try { data = await r.json(); } catch { /* not JSON */ }
  if (!r.ok) { const e = new Error(data?.error || `Iso Draw Studio answered ${r.status}`); e.status = r.status; e.code = data?.code; throw e; }
  return data;
}

let session = null, opening = null;
async function ensureSession() {
  if (session) return session;
  opening ??= api('/api/mcp/session', { client: CLIENT }).then((s) => { session = s; log('session', s.id); return s; }).finally(() => { opening = null; });
  return opening;
}
// connection status for the activity panel: a ping while Claude Desktop keeps this program running
const pinger = setInterval(() => { if (session) api(`/api/mcp/session/${session.id}/ping`).catch((e) => { if (e.status === 409) session = null; }); }, 20_000);
pinger.unref();
let ended = false;
async function end() {
  if (ended) return; ended = true;
  clearInterval(pinger);
  if (session) await Promise.race([api(`/api/mcp/session/${session.id}/end`).catch(() => undefined), new Promise((r) => setTimeout(r, 1500))]);
  process.exit(0);
}
process.on('SIGINT', end); process.on('SIGTERM', end); process.stdin.on('close', end);

/** one tool call: what the server answers, or an error Claude can read and act on */
async function run(tool, args) {
  if (!TOKEN) return fail('ISODRAW_TOKEN is not set. Make a personal token in Iso Draw Studio (Account → Claude Desktop (MCP)) and put it in claude_desktop_config.json.');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const s = await ensureSession();
      const r = await api('/api/mcp/call', { sessionId: s.id, tool, args });
      return { content: [{ type: 'text', text: JSON.stringify(r.result) }], structuredContent: r.result };
    } catch (e) {
      if (e.status === 409 && attempt === 0) { session = null; continue; } // the session ended: open a new one once
      const hint = e.code === 'stopped' ? ' Stop here and ask the person how to go on.'
        : e.code === 'declined' ? ' The person said no: do not try the same change again without asking.'
        : e.code === 'conflict' ? ' Someone is working on it: wait a little and retry, or leave it out.'
        : e.code === 'bad_token' ? ' The token is wrong or revoked: the person must make a new one.'
        : e.cause?.code === 'ECONNREFUSED' || e.message === 'fetch failed' ? ` Iso Draw Studio is not reachable at ${BASE}.` : '';
      return fail(e.message + hint);
    }
  }
}
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });

/* ------------------------------------------------------------------ tools */

const projectId = z.string().describe('Project id (list_projects shows them)');
const pageId = z.string().optional().describe('Page id or name; the first page when left out');
const hex = z.string().regex(/^#[0-9a-fA-F]{3,8}$/).describe('Hex colour, e.g. #4f8bd6');

const blockSpec = z.object({
  ref: z.string().optional().describe('Your own name for it, echoed back with its id'),
  type: z.string().optional().describe('Shape type (default: rounded). list_shape_types shows them'),
  title: z.string().optional(), subtitle: z.string().optional(),
  x: z.number().optional().describe('Centre x'), y: z.number().optional().describe('Centre y'),
  width: z.number().optional(), height: z.number().optional(),
  fill: hex.optional(), stroke: hex.optional(), icon: z.string().optional(),
  parent: z.string().optional().describe('Id (or ref in this call) of a container to put it in'),
  tags: z.array(z.string()).optional(), data: z.record(z.string(), z.string()).optional(), status: z.enum(['ok', 'down']).optional()
});
const blockUpdate = z.object({
  id: z.string(), title: z.string().optional(), subtitle: z.string().nullable().optional(), type: z.string().optional(),
  fill: hex.optional(), stroke: hex.optional(), width: z.number().optional(), height: z.number().optional(),
  status: z.enum(['ok', 'down']).optional(), meter: z.number().min(0).max(100).nullable().optional(), icon: z.string().optional(),
  link: z.string().nullable().optional().describe('Opens another page when clicked (a sub-process / drill-down): the page id or name; or an http(s) address; null removes it'),
  effect: z.enum(['none', 'float', 'pulse', 'spin', 'sway', 'bounce', 'alert']).optional().describe('A looping effect on the block (alert flashes when its meter is high or it is down)'),
  animation: z.object({ preset: z.enum(['pulse', 'bounce']).optional(), duration: z.number().optional(), delay: z.number().optional(), easing: z.enum(['linear', 'easeInOut']).optional(), loop: z.boolean().optional() })
    .nullable().optional().describe('A one-off entrance animation; null removes it'),
  tags: z.array(z.string()).optional(), data: z.record(z.string(), z.string()).optional()
});
const moveSpec = z.object({ id: z.string(), x: z.number().optional(), y: z.number().optional(), dx: z.number().optional(), dy: z.number().optional() });
const connectorSpec = z.object({
  source: z.string().describe('Block id (or a ref of a block made in the same edit_diagram call)'), target: z.string().describe('Block id (or a ref of a block made in the same edit_diagram call)'), label: z.string().optional(),
  dashed: z.boolean().optional(), color: hex.optional(), router: z.enum(['orthogonal', 'straight', 'curved']).optional(),
  sourcePort: z.string().optional().describe('n, e, s, w (or n-25, e-75…)'), targetPort: z.string().optional()
});
const connectorUpdate = z.object({ id: z.string(), label: z.string().nullable().optional(), dashed: z.boolean().optional(), color: hex.optional(), flow: z.boolean().optional(),
  flowIcon: z.string().max(80).nullable().optional().describe('icon name (as list_shape_types / block icons) that runs along the connector instead of the dot; null: back to the dot'),
  flowColor: hex.nullable().optional().describe('colour of the moving icon / dot; null: the connector colour') });

function createServer() {
  const server = new McpServer({ name: 'isodraw-mcp-server', version: '1.39.0' }, {
    instructions: 'Iso Draw Studio is an isometric diagram editor. Read before you write: list_projects, then get_project / get_page '
      + '(a new project: create_project — never drive the person\'s browser for it) '
      + '(get_page answers a table: columns once, then one row per block; large pages come in parts — follow `next`). '
      + 'Prefer edit_diagram: blocks (each with a `ref`), connectors between refs or ids, updates, moves, deletions and a layout in ONE call — '
      + 'one round trip, one step the person can undo. '
      + 'Coordinates are canvas pixels; x, y are the CENTRE of a block. Blocks are ~120×80; leave ~80 px between them, or leave x/y out and ask for layout. '
      + 'Every change appears live on the person\'s screen and in their AI activity panel, where they can undo it, stop you or approve deletions (more than 5 at once). '
      + 'If a call says the session was stopped or the person declined, stop and ask them. Shape types: list_shape_types. '
      + 'The person WATCHES you work and cannot see your reasoning, so narrate, in their language: before the first change call share_plan '
      + 'with your plan (`steps`, one short line each) and what you are thinking (`thought`); at each new step call share_plan with `step` and `thought`; '
      + 'give every call a `why` (one sentence); when finished call share_plan with done: true and a one-line summary. '
      + 'A page grown too big (more than ~25 blocks): extract_subprocess moves a group of blocks to its own linked page. auto_layout handles loops back. '
      + 'Motion: set_simulation (a step-by-step story with packets along connectors), set_timeline (keyframes), update_blocks effect / animation.'
  });
  // v1.39.3: every call can carry `why` — Claude's own words for the person watching, shown next to its cursor
  const why = z.string().max(300).optional().describe('One short sentence for the person watching, in their language: what this call does and why. Shown live next to your cursor and in their activity panel.');
  const reg = (name, title, description, input, ro, destructive) => server.registerTool(name, {
    title, description, inputSchema: z.object({ ...input, why }),
    annotations: { readOnlyHint: !!ro, destructiveHint: !!destructive, idempotentHint: !!ro, openWorldHint: false }
  }, async (args) => run(name, args));

  reg('list_projects', 'List projects', 'Projects you can open (id, name, your role).', {}, true);
  reg('get_project', 'Read a project', 'The pages of a project with how many blocks and connectors each has.', { projectId }, true);
  reg('get_page', 'Read a page', 'The blocks of a page as a table (columns: id, type, title, centre x, y, width, height, parent, subtitle) and its connectors (id, source, target, label). 300 blocks at a time: `next` gives the offset of the rest.', {
    projectId, pageId, offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(1000).optional()
  }, true);
  reg('find_blocks', 'Find blocks', 'Blocks whose title, subtitle, type, tags or data contain the text (whole project, or one page).', { projectId, query: z.string().min(1), pageId }, true);
  reg('list_shape_types', 'List shape types', 'Shape types you can use for blocks (e.g. server, database, webapp, queue, user, cloud…), optionally filtered.', { query: z.string().optional() }, true);
  reg('share_plan', 'Tell the person your plan', 'Shows the person watching, live in Iso Draw Studio, what you are thinking, your plan and the step you are on. Changes nothing. Call it before your first change (with `steps`), at each new step (with `step`), and at the end (with done: true).', {
    projectId: projectId.optional(),
    thought: z.string().min(1).max(500).describe('What you are thinking or about to do, 1–2 sentences, in the person\'s language'),
    steps: z.array(z.string().min(1).max(160)).max(15).optional().describe('Your plan, one short line per step (sets a new plan)'),
    step: z.number().int().min(1).optional().describe('The step (1-based) you are on now'),
    done: z.boolean().optional().describe('true when the work is finished')
  }, true);
  reg('get_activity', 'My recent actions', 'Your recent actions in this session and their status (to check what was done, undone or refused).', { limit: z.number().int().min(1).max(100).optional() }, true);

  reg('edit_diagram', 'Edit the diagram', 'Several changes to one page in ONE step (one undo for the person): deleteConnectors, deleteBlocks, then new blocks (give each a `ref`), updates and moves, new connectors (source / target may be refs of blocks made in this call), updateConnectors, and finally an automatic layout. All or nothing. Deleting more than 5 items waits for the person to approve.', {
    projectId, pageId,
    blocks: z.array(blockSpec).max(200).optional(),
    connectors: z.array(connectorSpec).max(200).optional(),
    updates: z.array(blockUpdate.extend({ id: z.string().describe('Block id or ref') })).max(200).optional(),
    moves: z.array(moveSpec).max(200).optional(),
    updateConnectors: z.array(connectorUpdate).max(200).optional(),
    deleteBlocks: z.array(z.string()).max(200).optional(),
    deleteConnectors: z.array(z.string()).max(200).optional(),
    layout: z.union([z.enum(['LR', 'TB']), z.object({ direction: z.enum(['LR', 'TB']).optional(), ids: z.array(z.string()).optional() })]).optional()
      .describe('LR (left → right) or TB (top → bottom), for the whole page or the given ids / refs')
  }, false, true);
  reg('create_project', 'Create a project', 'Creates a new project you own, with one empty page (name it with pageName), and answers its projectId and pageId. It appears at once in the person\'s project list and activity panel; nothing opens on their screen.', {
    name: z.string().min(1).max(120), pageName: z.string().min(1).max(120).optional().describe('Name of its first page (default "Page 1")')
  });
  reg('add_page', 'Add a page', 'Adds an empty page to the project.', { projectId, name: z.string().min(1).max(120) });
  reg('rename_page', 'Rename a page', 'Renames a page of the project.', { projectId, pageId: z.string().describe('Page id or current name'), name: z.string().min(1).max(120) });
  reg('delete_page', 'Delete a page', 'Deletes a page (not the last one). A page with blocks waits for the person to approve it. Undo puts it back.', { projectId, pageId: z.string().describe('Page id or name') }, false, true);
  reg('duplicate_page', 'Copy a page', 'Copies a page with all its blocks and connectors (fresh ids), placed right after it.', { projectId, pageId: z.string().describe('Page id or name'), name: z.string().min(1).max(120).optional() });
  reg('get_simulation', 'Read the simulation and timeline', 'A page\'s step-by-step simulation and keyframe timeline as stored (null when it has none). Read it before changing them.', { projectId, pageId: z.string().optional() }, true);
  reg('set_simulation', 'Write the simulation', 'REPLACES the page\'s step-by-step simulation (the Simulate panel; null removes it). One undo step. Shape: '
    + '{ name?, autoAdvance (default true), loop?, appear?: rise|pop|fade|draw|none, focusColor?: "#rrggbb", steps: [ { title, durationMs (400–120000, default 4000), '
    + 'tag?: { text, tone: neutral|good|warn|bad|info }, explanation? (the guide text), callouts?: [{ kind: insight|warning|tip, text }], '
    + 'focusIds?: [block or connector ids lit by the spotlight], '
    + 'changes?: [{ targetId (block or connector id), prop, value, atMs? }] — block props: state (normal|hot|down|starting), meter (0–100), effect (none|float|pulse|spin|sway|bounce|alert), '
    + 'fill ("#hex"), label, sublabel, hidden (true/false, with fx?: rise|pop|fade|draw|none), count, detail, opacity (0–1); connector props: line (normal|dashed|off|heartbeat|cut|error), edgeLabel, edgeColor, edgeWidth. '
    + 'Changes add up: a step keeps what earlier steps did. '
    + 'flows?: [{ route: [connector ids in walking order], kind: request|response|heartbeat|slow|write|invalidate|message|error|push|empty, intervalMs, speed (1 = normal), '
    + 'back?, onArrival?: none|success|fail|reply|enqueue, label? ("GET /loan"), carrier?: packet|actor|doc|mail, arrivalText?, replyLabel? }], '
    + 'metrics?: [{ label, value, tone? }], annotations?: [{ anchorId?, text, tone? }] } ] }. Ids are filled in for you; every id you give must be on the page (get_page).', {
    projectId, pageId: z.string().optional(), simulation: z.union([z.record(z.string(), z.unknown()), z.null()]).describe('The whole simulation, or null to remove it')
  });
  reg('set_timeline', 'Write the timeline', 'REPLACES the page\'s keyframe timeline (null removes it). One undo step. Shape: { duration (ms), loop?, tracks: [ '
    + '{ id, kind: shape|connector|spotlight, target (block / connector id), easing?: linear|easeIn|easeOut|easeInOut, keys: [{ at (ms), value }] } '
    + '— value: opacity 0–1 for connector / spotlight, 0–4 for a block (0 hidden, 1 shown, above 1 grown); '
    + 'or { id, kind: camera, keys: [{ at, value: { x, y, zoom, az, el } }] } ] }.', {
    projectId, pageId: z.string().optional(), timeline: z.union([z.record(z.string(), z.unknown()), z.null()]).describe('The whole timeline, or null to remove it')
  });
  reg('rename_project', 'Rename the project', 'Renames the project (its name in the person\'s project list).', { projectId, name: z.string().min(1).max(120) });
  reg('extract_subprocess', 'Turn blocks into a sub-process', 'Moves the given blocks (with their children and the connectors among them) to a NEW page placed after this one, '
    + 'and puts ONE "subprocess" block where they were, linked to that page (click opens it, hover previews it). Connectors from outside now end at that block. '
    + 'Use it when a page grows too big: keep the overview readable, the detail one click away. Lay out the new page afterwards if needed.', {
    projectId, pageId: z.string().describe('Page id or name'), ids: z.array(z.string()).min(2).max(200).describe('Block ids to move'),
    name: z.string().min(1).max(120).describe('Name of the new page'), title: z.string().max(200).optional().describe('Title of the sub-process block (default: the page name)'),
    subtitle: z.string().max(200).optional()
  });
  reg('add_blocks', 'Add blocks', 'Adds blocks to a page in one step. Give each a `ref` to find its new id in the answer. Without x/y they are placed to the right of what is there.', {
    projectId, pageId,
    blocks: z.array(blockSpec).min(1).max(200)
  });
  reg('update_blocks', 'Update blocks', 'Changes the text, type, colours, size, status, load meter, tags or data of blocks.', {
    projectId, pageId,
    updates: z.array(blockUpdate).min(1).max(200)
  });
  reg('move_blocks', 'Move blocks', 'Moves blocks: to a centre (x, y) or by an offset (dx, dy).', {
    projectId, pageId,
    moves: z.array(moveSpec).min(1).max(200)
  });
  reg('delete_blocks', 'Delete blocks', 'Deletes blocks, what is inside them and their connectors. More than 5 at once waits for the person to approve.', {
    projectId, pageId, ids: z.array(z.string()).min(1).max(200)
  }, false, true);
  reg('add_connectors', 'Connect blocks', 'Adds connectors (arrows) between blocks of one page.', {
    projectId, pageId,
    connectors: z.array(connectorSpec).min(1).max(200)
  });
  reg('update_connectors', 'Update connectors', 'Changes the label, colour, dashes or flow animation of connectors (flowIcon: an icon carried along instead of the dot; flowColor: its colour).', {
    projectId, pageId,
    updates: z.array(connectorUpdate).min(1).max(200)
  });
  reg('delete_connectors', 'Delete connectors', 'Deletes connectors. More than 5 at once waits for the person to approve.', { projectId, pageId, ids: z.array(z.string()).min(1).max(200) }, false, true);
  reg('auto_layout', 'Lay out', 'Arranges blocks in layers by their connectors (LR: left → right, TB: top → bottom). All top-level blocks of the page, or the given ids.', {
    projectId, pageId, direction: z.enum(['LR', 'TB']).optional(), ids: z.array(z.string()).optional()
  });
  return server;
}

const transport = new StdioServerTransport();
await createServer().connect(transport);
log(`ready — ${BASE}${TOKEN ? '' : ' (ISODRAW_TOKEN missing)'}`);
