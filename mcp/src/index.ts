#!/usr/bin/env node
/**
 * Iso Draw Studio MCP server (v1.36). An AI assistant decides which blocks a diagram needs and how
 * they connect; this server hands that to Iso Draw Studio, whose own 2D/3D renderer draws it.
 *
 * Two ways to reach the editor (both can be on; see README.md):
 *   - editor bridge: an editor tab on this computer connects to ws://127.0.0.1:ISODRAW_BRIDGE_PORT and
 *     gets the drawing as a new page in the project it has open (no server or token needed);
 *   - server: ISODRAW_URL + ISODRAW_TOKEN (a personal diagram token) — the page goes into a cloud
 *     project through the normal API, live for everyone who has it open.
 *
 * stdout carries the MCP protocol: everything else is logged to stderr.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import * as z from 'zod';
import { AI_BRIDGE_PORT } from '../../src/core/io/ai-bridge-protocol';
import { Bridge } from './bridge';
import { Cloud } from './cloud';
import { drawDiagram, listProjects, listShapes, type Deps } from './tools';

const VERSION = '1.36.0';
const log = (m: string) => process.stderr.write(`[isodraw-mcp] ${m}\n`);
const env = process.env;

const deps: Deps = {};
let bridge: Bridge | undefined;
if (env.ISODRAW_URL && env.ISODRAW_TOKEN) deps.cloud = new Cloud({ url: env.ISODRAW_URL, token: env.ISODRAW_TOKEN });
else if (env.ISODRAW_URL || env.ISODRAW_TOKEN) log('server path off: set both ISODRAW_URL and ISODRAW_TOKEN');
if ((env.ISODRAW_BRIDGE ?? 'on') !== 'off') {
  const port = Number(env.ISODRAW_BRIDGE_PORT) || AI_BRIDGE_PORT;
  const origins = [env.ISODRAW_URL, ...(env.ISODRAW_BRIDGE_ORIGINS ?? '').split(',')].map((s) => s?.trim()).filter((s): s is string => !!s);
  deps.bridge = bridge = new Bridge({ port, origins, log });
}

const ok = (text: string) => ({ content: [{ type: 'text' as const, text }] });
const fail = (e: unknown) => ({ content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }], isError: true });

const node = z.object({
  id: z.string().describe('Your own short id for the block, used by edges and groups (e.g. "api", "db1")'),
  label: z.string().describe('The block\'s title, in the user\'s language (Vietnamese if they wrote Vietnamese)'),
  subtitle: z.string().optional().describe('A second, smaller line (version, tech, count…)'),
  shape: z.string().optional().describe('A shape type from list_shapes (e.g. "server", "database", "queue", "api", "user", "process", "decision"). Default: "process".'),
  group: z.string().optional().describe('Id of the group (from "groups") this block sits in'),
  color: z.string().optional().describe('Fill colour as #rgb or #rrggbb; leave out to use the shape\'s own'),
  note: z.string().optional().describe('A longer explanation shown when hovering the block'),
});
const group = z.object({
  id: z.string(), label: z.string().describe('The group\'s title (e.g. "Backend", "VPC", "Bước 1")'),
  parent: z.string().optional().describe('Id of an enclosing group, for nested groups'),
  color: z.string().optional(),
});
const edge = z.object({
  from: z.string().describe('Id of the block the connector starts at'),
  to: z.string().describe('Id of the block it ends at'),
  label: z.string().optional().describe('Short text on the connector (protocol, action, condition…)'),
  style: z.enum(['solid', 'dashed', 'dotted']).optional().describe('dashed / dotted for async, optional or background flows'),
  arrow: z.enum(['end', 'start', 'both', 'none']).optional().describe('Arrow heads; default "end" (pointing at "to")'),
});
const diagram = z.object({
  title: z.string().optional().describe('Name of the new page'),
  layout: z.enum(['hierarchical', 'tree', 'radial', 'circle', 'grid', 'organic']).optional().describe('Default "hierarchical" (layers following the connectors) — right for architectures and flows'),
  direction: z.enum(['LR', 'TB']).optional().describe('For hierarchical/tree: left→right (default) or top→bottom'),
  groups: z.array(group).optional().describe('Containers drawn around blocks (tiers, networks, teams, phases)'),
  nodes: z.array(node).min(1).describe('The blocks — at most 300; 5–30 reads best'),
  edges: z.array(edge).optional().describe('The connectors between blocks'),
});

const server = new McpServer({ name: 'iso-draw-studio', version: VERSION }, {
  instructions: 'Draws diagrams in Iso Draw Studio (an isometric 2D/3D diagram editor). To draw from a description '
    + '(often in Vietnamese): decide the blocks and how they connect, call list_shapes with a few keywords to pick fitting '
    + 'shape types, then call draw_diagram once with the whole diagram. Write labels in the user\'s language. Use groups for '
    + 'tiers or boundaries, edge labels for what flows, dashed edges for async paths. The editor lays the page out itself — '
    + 'do not send coordinates.',
});

server.registerTool('list_shapes', {
  title: 'List shapes',
  description: 'The shape types Iso Draw Studio can draw (servers, databases, queues, clouds, people, flowchart symbols, AI agents…). Pass a query to narrow it.',
  inputSchema: { query: z.string().optional().describe('Words to look for in the type, name or group, e.g. "database", "kubernetes", "flowchart", "AI"') },
  annotations: { readOnlyHint: true },
}, async ({ query }) => { try { return ok(listShapes(query)); } catch (e) { return fail(e); } });

server.registerTool('draw_diagram', {
  title: 'Draw a diagram',
  description: 'Draw a diagram in Iso Draw Studio as a new page. You give the blocks, groups and connectors; the editor lays them out and renders them in 2D/3D. '
    + 'By default it goes into the editor tab the person has open on this computer; with project_id it is added to that cloud project, with new_project_name a new cloud project is made.',
  inputSchema: {
    diagram,
    target: z.enum(['auto', 'editor', 'server']).optional().describe('"auto" (default): the open editor tab if one is connected, otherwise the server'),
    project_id: z.string().optional().describe('Add the page to this cloud project (ids from list_projects)'),
    new_project_name: z.string().optional().describe('Make a new cloud project with this name for the drawing'),
  },
  annotations: { destructiveHint: false, idempotentHint: false },
}, async (args) => { try { return ok(await drawDiagram(deps, args)); } catch (e) { return fail(e); } });

server.registerTool('list_projects', {
  title: 'List projects',
  description: 'The person\'s Iso Draw Studio cloud projects (id, name, pages, their role) — needs the server path (ISODRAW_URL + ISODRAW_TOKEN).',
  inputSchema: {},
  annotations: { readOnlyHint: true },
}, async () => { try { return ok(await listProjects(deps)); } catch (e) { return fail(e); } });

await bridge?.start();
if (deps.cloud) deps.cloud.me().then((m) => log(`server path on as ${m.user.name}`), (e) => log(`server path: ${e instanceof Error ? e.message : e}`));
await server.connect(new StdioServerTransport());
log(`ready (v${VERSION})`);
const stop = () => { bridge?.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
process.stdin.on('close', stop);
