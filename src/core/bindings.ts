import { applyTokens, type Token } from './components';
import { parsePerimeterPort } from './routing';
import { columnPortOffset } from './tableLayout';
import type { DiagramDocument, DiagramEdge, DiagramNode, DiagramPage } from './types';

export const NODE_TARGETS = {
  title: 'Title', subtitle: 'Subtitle', tooltip: 'Tooltip', fill: 'Fill colour',
  status: 'Health status', meter: 'Load meter (%)'
} as const;
export const EDGE_TARGETS = { label: 'Label', tooltip: 'Tooltip', flowSpeed: 'Flow speed (×)' } as const;
export type BindingTarget = keyof typeof NODE_TARGETS | keyof typeof EDGE_TARGETS | `property.${string}`;
export interface DataBinding { path: string; fallback?: string; warnAbove?: number }
export type DataBindings = Partial<Record<BindingTarget, DataBinding>>;

type Scalar = string | number | boolean;

export function readBinding(source: unknown, path: string): Scalar | undefined {
  let value = source;
  for (const key of path.trim().split('.')) {
    if (!key || value === null || typeof value !== 'object' || !Object.hasOwn(value, key)) return;
    value = (value as Record<string, unknown>)[key];
  }
  if (typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
}

function coerce(target: BindingTarget, value: Scalar | undefined): Scalar | undefined {
  if (value === undefined) return;
  if (target === 'fill') return /^#[\da-f]{6}$/i.test(String(value)) ? value : undefined;
  if (target === 'status') return value === 'ok' || value === 'down' ? value : undefined;
  if (target === 'meter' || target === 'flowSpeed') {
    if (typeof value === 'boolean' || String(value).trim() === '') return;
    const number = Number(value);
    if (target === 'meter' ? number >= 0 && number <= 100 : number >= .2 && number <= 3) return number;
    return;
  }
  return String(value);
}

export function bindingValue(source: unknown, target: BindingTarget, binding?: DataBinding) {
  if (!binding || typeof binding.path !== 'string' || !binding.path.trim()) return { value: undefined };
  const raw = readBinding(source, binding.path);
  const value = coerce(target, raw);
  if (value !== undefined) {
    const numeric = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
    const limit = binding.warnAbove;
    return { value, warning: typeof limit === 'number' && Number.isFinite(limit) && numeric > limit ? `Above configured limit (${limit})` : undefined };
  }
  return {
    value: coerce(target, typeof binding.fallback === 'string' ? binding.fallback : undefined),
    warning: raw === undefined ? 'Missing or non-scalar value' : 'Invalid value for this target'
  };
}

export function resolveBoundNode(node: DiagramNode, source: unknown): DiagramNode {
  if (!node.bindings) return node;
  const get = (key: keyof typeof NODE_TARGETS) => bindingValue(source, key, node.bindings?.[key]).value;
  const title = get('title'), subtitle = get('subtitle'), tooltip = get('tooltip');
  const properties = Object.entries(node.bindings).flatMap(([key, binding]) => {
    if (!key.startsWith('property.')) return [];
    const value = bindingValue(source, key as BindingTarget, binding).value;
    return value === undefined ? [] : [[key.slice('property.'.length), String(value)]];
  });
  const fill = get('fill'), status = get('status'), meter = get('meter');
  return {
    ...node,
    data: properties.length ? { ...node.data, ...Object.fromEntries(properties) } : node.data,
    text: { title: typeof title === 'string' ? title : node.text.title, subtitle: typeof subtitle === 'string' ? subtitle : node.text.subtitle },
    tooltip: typeof tooltip === 'string' ? tooltip : node.tooltip,
    style: typeof fill === 'string' ? { ...node.style, fill, fillEnabled: true } : node.style,
    status: status === 'ok' || status === 'down' ? status : node.status,
    meter: typeof meter === 'number' ? meter : node.meter
  };
}

export function resolveBoundEdge(edge: DiagramEdge, source: unknown): DiagramEdge {
  if (!edge.bindings) return edge;
  const get = (key: keyof typeof EDGE_TARGETS) => bindingValue(source, key, edge.bindings?.[key]).value;
  const label = get('label'), tooltip = get('tooltip'), speed = get('flowSpeed');
  return {
    ...edge, label: typeof label === 'string' ? label : edge.label,
    tooltip: typeof tooltip === 'string' ? tooltip : edge.tooltip,
    style: typeof speed === 'number' ? { ...edge.style, flow: true, flowSpeed: speed } : edge.style
  };
}

export function resolveBoundPage(page: DiagramPage, source: unknown, tokens?: Token[]): DiagramPage {
  const styles = new Map(tokens?.map((token) => [token.id, token]));
  const nodes = page.nodes.some((node) => node.bindings || node.tokenLinks) ? page.nodes.map((node) => resolveBoundNode(applyTokens(node, styles), source)) : page.nodes;
  const edges = page.edges.some((edge) => edge.bindings) ? page.edges.map((edge) => resolveBoundEdge(edge, source)) : page.edges;
  return nodes === page.nodes && edges === page.edges ? page : { ...page, nodes, edges };
}

/** Model problems on one page: broken references (errors) and incomplete flows / timelines
 *  (warnings). `text` is an English template, `params` fill its {placeholders}. */
export interface PageProblem { id: string; level: 'error' | 'warning'; rule: 'integrity' | 'binding' | 'decision-branches' | 'timeline'; text: string; params?: Record<string, string> }
export const fillProblem = (text: string, params?: Record<string, string>) => text.replace(/\{(\w+)\}/g, (m, k: string) => params?.[k] ?? m);

export function pageProblems(page: DiagramPage, doc: DiagramDocument): PageProblem[] {
  const issues: PageProblem[] = [];
  const nodes = new Map(page.nodes.map((node) => [node.id, node]));
  const layers = new Set(page.layers.map((layer) => layer.id));
  const ids = new Set<string>();
  const pages = new Set(doc.pages.map((candidate) => candidate.id));
  for (const item of [...page.nodes, ...page.edges]) {
    const add = (text: string) => issues.push({ id: item.id, level: 'error', rule: 'integrity', text });
    if (ids.has(item.id)) add('Duplicate ID');
    ids.add(item.id);
    if (!layers.has(item.layerId)) add('Missing layer');
    for (const [key, binding] of Object.entries(item.bindings ?? {})) {
      const result = bindingValue(doc.dataSnapshot, key as BindingTarget, binding);
      if (binding && result.warning) issues.push({ id: item.id, level: 'warning', rule: 'binding', text: '{target} ← {path}: {warning}', params: { target: key, path: binding.path, warning: result.warning } });
    }
    if ('source' in item) {
      for (const endpoint of [item.source, item.target]) {
        const node = nodes.get(endpoint.nodeId);
        if (!node && !endpoint.point) add('Missing connector endpoint');
        else if (node && endpoint.portId && !node.ports.some((port) => port.id === endpoint.portId) && !parsePerimeterPort(endpoint.portId) && columnPortOffset(node, endpoint.portId) === undefined) add('Missing connector port');
      }
    } else {
      if (item.parentId && !nodes.has(item.parentId)) add('Missing parent');
      if (item.link?.startsWith('#page:')) {
        const target = item.link.slice(6);
        if (!doc.pages.some((p) => p.id === target || p.name === target)) add('Page link points to a missing page');
      }
      for (const action of item.actions) {
        const { target } = action;
        if (action.type === 'gotoPage' && (!target || !pages.has(target))) add('Choose a valid page for the navigation action');
        if (action.type === 'toggleLayer' && (!target || !layers.has(target))) add('Choose a valid layer for the toggle action');
        if ((action.type === 'focus' || action.type === 'highlight' || action.type === 'pulse') && target && target !== 'tag:*' && !nodes.has(target)) add('Action points to a missing shape');
      }
    }
  }
  for (const node of page.nodes) {
    if (node.type === 'decision' && page.edges.filter((edge) => edge.source.nodeId === node.id).length < 2)
      issues.push({ id: node.id, level: 'warning', rule: 'decision-branches', text: 'Decision needs at least two outgoing branches.' });
  }
  for (const track of page.timeline?.tracks ?? []) {
    const targetId = 'target' in track ? track.target : page.id;
    const add = (id: string, text: string) => issues.push({ id, level: 'warning', rule: 'timeline', text });
    if (track.kind !== 'camera' && !ids.has(track.target)) add(track.target, 'Timeline track points to a missing item.');
    if (!track.keys.length) add(targetId, 'Timeline track has no keyframes.');
    else if (track.keys.some((key) => key.at < 0 || key.at > page.timeline!.duration)) add(targetId, 'Timeline keyframe lies outside the duration.');
  }
  return issues;
}

/** The same problems as plain English messages (older callers and tests). */
export function pageIssues(page: DiagramPage, doc: DiagramDocument) {
  return pageProblems(page, doc).map((p) => ({ id: p.id, message: fillProblem(p.text, p.params) }));
}
