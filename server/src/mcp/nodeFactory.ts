/** Blocks and connectors built on the server (MCP actions), exactly as the editor builds them: this mirrors
 *  createNode / createEdge in src/core/model.ts, with the shape defaults generated from the client's catalogue
 *  (shapeDefaults.ts). tests/core/mcp-node-factory.test.ts compares both for every shape type. */
import { randomUUID } from 'node:crypto';
import { SHAPE_DEFAULTS } from '../shapeDefaults.js';

export type J = Record<string, unknown>;

export const DEFAULT_STYLE = {
  fillEnabled: true, fill: '#ffffff', fillOpacity: 1, gradient: false, gradientTo: '#ece6fa',
  strokeEnabled: true, stroke: '#2b2a27', strokeWidth: 1.5, strokeDash: 'solid',
  opacity: 1, radius: 8, shadow: true, shadowBlur: 12, glow: false, glowColor: '#5fae3f'
};
export const DEFAULT_TEXT = { fontSize: 13, bold: false, italic: false, color: '#2b2a27', align: 'center', position: 'inside', pill: false };
export const DEFAULT_EDGE_STYLE = { color: '#2b2a27', width: 2, dash: 'solid', arrowStart: 'none', arrowEnd: 'arrow', flow: true, flowSpeed: 1, opacity: 1 };

export const uid = (prefix: string) => prefix + randomUUID();
export const DEFAULT_PORTS = () => (['n', 'e', 's', 'w'] as const).flatMap((side) => [
  { id: `${side}-25`, side, offset: .25 }, { id: side, side, offset: .5 }, { id: `${side}-75`, side, offset: .75 }
]);

/** the shape catalogue's type for a name an AI may use ("Database", "postgres"…): exact type, then name, else null */
export function resolveType(type: string): string | null {
  if (SHAPE_DEFAULTS[type]) return type;
  const t = type.trim().toLowerCase();
  if (SHAPE_DEFAULTS[t]) return t;
  for (const [k, d] of Object.entries(SHAPE_DEFAULTS)) if (d.name.toLowerCase() === t) return k;
  return null;
}

export interface NodeInit { id?: string; kind?: string; parentId?: string; transform?: J; style?: J; textStyle?: J; text?: { title?: string; subtitle?: string };
  icon?: string; data?: Record<string, string>; tags?: string[]; link?: string; tooltip?: string; status?: 'ok' | 'down'; meter?: number | null; columns?: J[] }

/** `x, y`: the CENTRE of the new block (as createNode) */
export function createNode(type: string, x: number, y: number, layerId: string, init: NodeInit = {}): J {
  const key = resolveType(type) ?? 'rounded';
  const d = SHAPE_DEFAULTS[key];
  const w = (init.transform?.width as number | undefined) ?? d.w, h = (init.transform?.height as number | undefined) ?? d.h;
  const kind = init.kind ?? d.kind;
  const node: J = {
    id: init.id ?? uid('n-'), type: key, kind, parentId: init.parentId, layerId,
    transform: { x: x - w / 2, y: y - h / 2, z: 0, width: w, height: h, depth: d.depth, rotation: 0, ...init.transform },
    style: { ...DEFAULT_STYLE, fill: d.fill, stroke: d.stroke ?? DEFAULT_STYLE.stroke, radius: d.geom === 'box' ? 2 : DEFAULT_STYLE.radius, ...d.style, ...init.style },
    textStyle: { ...DEFAULT_TEXT, position: d.labelPos, pill: !!d.pill, ...(d.kind === 'text' ? { fontSize: 20, bold: true } : {}),
      ...(d.kind === 'container' || d.kind === 'swimlane' ? { bold: true, align: 'left' } : {}), ...d.textStyle, ...init.textStyle },
    text: { title: init.text?.title ?? d.name, subtitle: init.text?.subtitle },
    icon: init.icon ?? d.icon,
    ports: DEFAULT_PORTS(), data: init.data ?? {}, tags: init.tags ?? [], link: init.link, tooltip: init.tooltip, actions: [],
    locked: false, hidden: false, status: init.status ?? 'ok', meter: init.meter ?? null,
    columns: init.columns ?? (d.kind === 'table' ? (d.columns ? d.columns.map((c) => ({ ...c })) : [{ name: 'id', type: 'uuid', pk: true }, { name: 'name', type: 'text' }]) : undefined),
    lanes: d.kind === 'swimlane' ? [{ id: uid('ln-'), title: 'Lane 1', size: 150 }, { id: uid('ln-'), title: 'Lane 2', size: 150 }] : undefined,
    count: d.geom === 'crowd' ? 24 : undefined
  };
  // the document is JSON: an undefined field is simply absent
  for (const k of Object.keys(node)) if (node[k] === undefined) delete node[k];
  return node;
}

export interface EdgeInit { id?: string; sourcePort?: string; targetPort?: string; router?: string; label?: string; style?: J; tooltip?: string; data?: Record<string, string>; tags?: string[] }
export function createEdge(source: string, target: string, layerId: string, init: EdgeInit = {}): J {
  const edge: J = {
    id: init.id ?? uid('e-'), layerId,
    source: init.sourcePort ? { nodeId: source, portId: init.sourcePort } : { nodeId: source },
    target: init.targetPort ? { nodeId: target, portId: init.targetPort } : { nodeId: target },
    router: init.router ?? 'orthogonal', waypoints: [], style: { ...DEFAULT_EDGE_STYLE, ...init.style },
    label: init.label, tooltip: init.tooltip, data: init.data ?? {}, tags: init.tags ?? []
  };
  for (const k of Object.keys(edge)) if (edge[k] === undefined) delete edge[k];
  return edge;
}

export function createPage(name: string): J {
  const layerId = uid('l-');
  return { id: uid('p-'), name, layers: [{ id: layerId, name: 'Background', visible: true, locked: false }], activeLayerId: layerId, nodes: [], edges: [],
    viewport: { x: 0, y: 0, zoom: 1 }, background: { color: '', grid: true, gridSize: 10 } };
}
