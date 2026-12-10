/** What the MCP tools do, apart from the MCP plumbing (index.ts), so it can be tested on its own. */
import { AiSpecError, aiShapeCatalog, pageFromAiSpec, parseAiSpec } from '../../src/core/io/ai-spec';
import type { Bridge } from './bridge';
import type { Cloud } from './cloud';

export interface Deps { bridge?: Pick<Bridge, 'draw' | 'activeTab' | 'problem'>; cloud?: Cloud }
export type Target = 'auto' | 'editor' | 'server';
export interface DrawArgs { diagram: unknown; target?: Target; project_id?: string; new_project_name?: string }

const SHAPE_LIST_MAX = 200;

export function listShapes(query?: string) {
  const all = aiShapeCatalog(query);
  const shown = all.slice(0, SHAPE_LIST_MAX);
  const head = all.length > shown.length
    ? `${all.length} shapes match; the first ${shown.length} are listed — pass a narrower query (e.g. "database", "queue", "kubernetes", "flowchart").`
    : `${all.length} shapes${query ? ` match "${query}"` : ''}.`;
  return `${head}\nUse the "type" value as a node's "shape".\n` + shown.map((s) => `${s.type}\t${s.name}\t(${s.group})`).join('\n');
}

export async function listProjects(d: Deps) {
  if (!d.cloud) throw new Error('No Iso Draw Studio server is configured: set ISODRAW_URL and ISODRAW_TOKEN (a personal diagram token from Account → AI assistants).');
  const ps = await d.cloud.projects();
  if (!ps.length) return 'No projects yet — draw_diagram with new_project_name creates one.';
  return ps.map((p) => `${p.id}\t${p.name}\t${p.pages} page(s)\t${p.role}`).join('\n');
}

/** Draw the spec: into the open editor tab when one is connected (or asked for), else into a cloud
 *  project. The spec is checked here first, so a model gets the same precise error either way. */
export async function drawDiagram(d: Deps, a: DrawArgs): Promise<string> {
  let spec;
  try { spec = parseAiSpec(a.diagram); } catch (e) {
    if (e instanceof AiSpecError) throw new Error(`The diagram is not valid: ${e.message}`);
    throw e;
  }
  const target: Target = a.target ?? 'auto';
  const tab = d.bridge?.activeTab;
  const useEditor = target === 'editor' || (target === 'auto' && !!tab && !a.project_id && !a.new_project_name);
  if (useEditor) {
    if (!d.bridge) throw new Error('The editor bridge is off in this MCP server (ISODRAW_BRIDGE=off).');
    if (!tab) throw new Error(`No Iso Draw Studio tab is connected${d.bridge.problem ? ` (${d.bridge.problem})` : ''}. In the editor open Settings → AI assistants and switch on "Let AI assistants draw in this tab"${d.cloud ? ', or draw into a cloud project instead (target "server")' : ''}.`);
    const r = await d.bridge.draw(spec);
    return [`Drew "${r.page.name}" as a new page in the open project "${r.project}".`, ...warn(r.warnings)].join('\n');
  }
  if (!d.cloud) {
    throw new Error('Nowhere to draw: no editor tab is connected and no server is configured. Either switch on "Let AI assistants draw in this tab" in the editor (Settings → AI assistants), or set ISODRAW_URL and ISODRAW_TOKEN for this MCP server.');
  }
  const { page, warnings } = pageFromAiSpec(spec);
  const r = a.project_id
    ? await d.cloud.addPage(a.project_id, page)
    : await d.cloud.newProject(a.new_project_name?.trim() || spec.title || 'AI diagram', page);
  return [`Drew "${page.name}" (${page.nodes.length} blocks, ${page.edges.length} connectors) in the project "${r.name}". Open it: ${d.cloud.link(r.project)}`, ...warn(warnings)].join('\n');
}

const warn = (w: string[]) => (w.length ? ['Adjusted:', ...w.map((x) => '- ' + x)] : []);
