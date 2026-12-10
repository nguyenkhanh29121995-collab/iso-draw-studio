/** Editor actions: selection helpers for the context menu, selection images, waypoints, containers. */
import { t } from '../../i18n';
import { command } from '../../core/history';
import { iconsReady } from '../../core/icons';
import { boundsOf, createNode, descendantsOf, isNodeVisible, unionRect } from '../../core/model';
import { addNodes, setCollapsed, updateEdges, updateNodes } from '../../core/ops';
import type { DiagramPage, Id, Side, Vec2 } from '../../core/types';
import { env, notify, page, pid, st } from './base';
import { cloneAndConnect } from './shapes';
import { download, fileBase } from './exporting';

/* ---------------------------------------------------------------- selection helpers (context menu) */

export const selNodes = () => { const p = page(); return [...st().selection].map((id) => p.nodes.find((n) => n.id === id)).filter((n): n is NonNullable<typeof n> => !!n); };
export const selEdges = () => { const p = page(); return [...st().selection].map((id) => p.edges.find((e) => e.id === id)).filter((e): e is NonNullable<typeof e> => !!e); };

/** Select the children of the selected groups / containers. */
export function selectChildren() {
  const p = page(), ids = selNodes().flatMap((n) => p.nodes.filter((c) => c.parentId === n.id).map((c) => c.id));
  if (!ids.length) { notify(t('No children')); return; }
  st().select(ids);
}
/** Select every visible shape of the same type as the selection (draw.io "Select similar"). */
export function selectSameType() {
  const p = page(), types = new Set(selNodes().map((n) => n.type));
  st().select(p.nodes.filter((n) => types.has(n.type) && n.kind !== 'group' && isNodeVisible(p, n)).map((n) => n.id));
  notify(`${st().selection.size} shape(s) selected`);
}
/** Select shapes with the same fill colour. */
export function selectSameFill() {
  const p = page(), fills = new Set(selNodes().map((n) => n.style.fill.toLowerCase()));
  st().select(p.nodes.filter((n) => fills.has(n.style.fill.toLowerCase()) && n.kind !== 'group' && isNodeVisible(p, n)).map((n) => n.id));
}
/** Add the connectors and direct neighbours of the selected shapes. */
export function selectConnected(mode: 'edges' | 'neighbours' | 'downstream' = 'neighbours') {
  const p = page(), ids = new Set(selNodes().map((n) => n.id));
  if (mode === 'edges') { st().select(p.edges.filter((e) => ids.has(e.source.nodeId) || ids.has(e.target.nodeId)).map((e) => e.id)); return; }
  const out = new Set(ids), queue = [...ids];
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of p.edges) {
      const next = e.source.nodeId === id ? e.target.nodeId : mode === 'neighbours' && e.target.nodeId === id ? e.source.nodeId : undefined;
      if (!next || out.has(next)) continue;
      out.add(next); out.add(e.id); if (mode === 'downstream') queue.push(next);
    }
    if (mode === 'neighbours') { for (const e of p.edges) if (e.source.nodeId === id || e.target.nodeId === id) out.add(e.id); }
  }
  st().select([...out]);
}

/** Sub-page containing only the selection (+ descendants) and the connectors between them. */
function selectionPage(): DiagramPage | null {
  const p = page(), roots = selNodes(); if (!roots.length) return null;
  const ids = new Set(roots.flatMap((n) => [n.id, ...descendantsOf(p, n.id).map((d) => d.id)]));
  return { ...p, nodes: p.nodes.filter((n) => ids.has(n.id)), edges: p.edges.filter((e) => ids.has(e.source.nodeId) && ids.has(e.target.nodeId)) };
}
async function svgToPng(svg: string, w: number, h: number, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Cannot rasterise SVG')); img.src = url; });
    const c = document.createElement('canvas'); c.width = Math.ceil(w * scale); c.height = Math.ceil(h * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
/** Copy the selection to the system clipboard as a PNG (falls back to download). */
export async function copySelectionAsImage() {
  const { pageToSvg } = await import('../../core/io/svg');
  await iconsReady();
  const sp = selectionPage(); if (!sp) { notify(t('Select shapes first')); return; }
  const { svg, width, height } = pageToSvg(sp, st().doc, { transparent: false, padding: 16 });
  const blob = await svgToPng(svg, width, height, 2);
  try {
    const CI = (window as unknown as { ClipboardItem?: new (d: Record<string, Blob>) => unknown }).ClipboardItem;
    if (!CI || !navigator.clipboard?.write) throw new Error('no clipboard');
    await navigator.clipboard.write([new CI({ 'image/png': blob }) as ClipboardItem]);
    notify(t('Image copied to clipboard'));
  } catch { download(blob, `${fileBase()}-selection.png`); notify(t('Clipboard unavailable — image downloaded')); }
}
export async function exportSelection(fmt: 'svg' | 'png3d') {
  const { pageToSvg } = await import('../../core/io/svg');
  await iconsReady();
  const sp = selectionPage(); if (!sp) { notify(t('Select shapes first')); return; }
  if (fmt === 'svg') { const { svg } = pageToSvg(sp, st().doc, { transparent: true, flowAnimation: true }); download(svg, `${fileBase()}-selection.svg`, 'image/svg+xml'); return; }
  const r = env.renderer; if (!r) return;
  const b = unionRect(sp.nodes.map(boundsOf));
  void r.exportPng({ scale: 2, transparent: true, fit: true, background: '', bounds: b }).then((res) => download(res.blob, `${fileBase()}-selection.png`));
}

/** Insert a bend point on a connector at a canvas point (context menu "Add waypoint"). */
export function addWaypointAt(edgeId: Id, at: Vec2) {
  const r = env.renderer, e = page().edges.find((x) => x.id === edgeId); if (!e) return;
  const route = r?.routeOf(edgeId) ?? [];
  const ctrl = e.waypoints.length ? e.waypoints : route.slice(1, -1);
  // insert after the nearest control segment
  const pts = [route[0] ?? at, ...ctrl, route[route.length - 1] ?? at];
  let best = 0, bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1]; const t = Math.max(0, Math.min(1, ((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1))); const d = Math.hypot(a.x + t * (b.x - a.x) - at.x, a.y + t * (b.y - a.y) - at.y); if (d < bd) { bd = d; best = i; } }
  const next = [...ctrl]; next.splice(best, 0, { x: Math.round(at.x / 10) * 10, y: Math.round(at.y / 10) * 10 });
  st().run(updateEdges(pid(), [edgeId], (x) => { x.waypoints = next; x.router = 'manual'; }, 'Add waypoint'));
}

/** Clone + connect from the selected shape (Alt+Shift+Arrow, like draw.io). */
export function cloneConnectSelected(dir: Side) {
  const n = selNodes().find((x) => x.kind !== 'group' && x.kind !== 'container' && x.kind !== 'swimlane');
  if (n) cloneAndConnect(n.id, dir);
}

/** Jump to a point in history: negative = undo n steps, positive = redo n steps. */
export function jumpHistory(steps: number) {
  for (let i = 0; i < Math.abs(steps); i++) (steps < 0 ? st().undo : st().redo)();
}

/** Turn selected shapes into a container that wraps them (draw.io "Group into container"). */
export function wrapInContainer() {
  const ns = selNodes(); if (!ns.length) return;
  const b = unionRect(ns.map(boundsOf))!, pad = 30;
  const p = page(), layer = ns[0].layerId;
  const c = createNode('container', b.x + b.width / 2, b.y + b.height / 2 - 10, layer, { transform: { width: b.width + pad * 2, height: b.height + pad * 2 + 20 }, text: { title: 'Container' } });
  c.transform = { ...c.transform, x: b.x - pad, y: b.y - pad - 20 };
  const parentOk = new Set(p.nodes.filter((x) => x.kind !== 'group').map((x) => x.id));
  c.parentId = ns[0].parentId && parentOk.has(ns[0].parentId) && ns.every((x) => x.parentId === ns[0].parentId) ? ns[0].parentId : undefined;
  st().run(command('Wrap in container', (doc) => {
    const withC = addNodes(pid(), [c]).apply(doc);
    return updateNodes(pid(), ns.map((x) => x.id), (x) => { x.parentId = c.id; }).apply(withC);
  }));
  st().select([c.id]);
}

/** Paste only the size of the copied style source onto the selection. */
export function matchSize(dim: 'w' | 'h' | 'both') {
  const ns = selNodes(); if (ns.length < 2) { notify(t('Select 2+ shapes; the first one is the reference')); return; }
  const ref = ns[0].transform;
  st().run(updateNodes(pid(), ns.slice(1).map((n) => n.id), (n) => { n.transform = { ...n.transform, ...(dim !== 'h' ? { width: ref.width } : {}), ...(dim !== 'w' ? { height: ref.height } : {}) }; }, 'Match size'));
}


/** Collapse selected expanded containers, or expand them if all are collapsed. */
export function toggleCollapse() {
  const cs = selNodes().filter((n) => n.kind === 'container' || n.kind === 'swimlane' || n.kind === 'table');
  if (!cs.length) { notify(t('Select a container, swimlane or table')); return; }
  const collapse = cs.some((n) => !n.collapsed);
  st().run(setCollapsed(pid(), cs.map((n) => n.id), collapse));
}
