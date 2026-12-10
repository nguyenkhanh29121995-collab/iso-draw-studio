/** Sub-diagrams: a large diagram can fold part of itself into its own page,
 *  leaving one block that stands for it and links to it ("#page:<id>").
 *  Connectors that crossed the boundary now attach to that block, so the
 *  overview keeps its meaning while the detail lives one click away. */
import { command, editDoc, type Command } from './history';
import { boundsOf, createNode, createPage, descendantsOf, unionRect } from './model';
import type { DiagramPage, Id } from './types';

export const pageLink = (pageId: Id) => '#page:' + pageId;
export const linkedPageId = (link: string | undefined, pages: { id: Id; name: string }[]): Id | undefined => {
  if (!link?.startsWith('#page:')) return undefined;
  const key = link.slice(6);
  return pages.find((p) => p.id === key)?.id ?? pages.find((p) => p.name === key)?.id;
};

export interface SubDiagramResult { page: DiagramPage; parent: DiagramPage; blockId: Id }

/** Pure: split `ids` (plus their descendants) out of `parent` into a new page. */
export function extractSubDiagram(parent: DiagramPage, ids: Id[], name: string): SubDiagramResult | null {
  const take = new Set<Id>();
  for (const id of ids) {
    const n = parent.nodes.find((x) => x.id === id); if (!n) continue;
    take.add(n.id); for (const d of descendantsOf(parent, n.id)) take.add(d.id);
  }
  const moved = parent.nodes.filter((n) => take.has(n.id));
  if (!moved.length) return null;
  const box = unionRect(moved.filter((n) => n.kind !== 'group').map(boundsOf)) ?? { x: 0, y: 0, width: 200, height: 120 };

  const page = createPage(name);
  const layer = page.layers[0].id;
  // the detail page: same shapes, re-anchored near the origin, on its own layer; parents outside the selection are dropped
  page.nodes = moved.map((n) => ({
    ...n, layerId: layer, parentId: n.parentId && take.has(n.parentId) ? n.parentId : undefined,
    transform: { ...n.transform, x: n.transform.x - box.x, y: n.transform.y - box.y },
  }));
  page.edges = parent.edges.filter((e) => take.has(e.source.nodeId) && take.has(e.target.nodeId)).map((e) => ({
    ...e, layerId: layer, waypoints: e.waypoints.map((w) => ({ x: w.x - box.x, y: w.y - box.y })),
  }));

  // the overview: one stacked block where the selection was
  const w = Math.max(160, Math.min(260, box.width)), h = Math.max(90, Math.min(140, box.height));
  // createNode takes a centre point; transform overrides set the exact top-left and size
  const block = createNode('subprocess', 0, 0, parent.activeLayerId ?? parent.layers[0].id, {
    text: { title: name, subtitle: `${moved.filter((n) => n.kind !== 'group').length} shapes · open ↗` },
    transform: { x: box.x + box.width / 2 - w / 2, y: box.y + box.height / 2 - h / 2, width: w, height: h },
  });
  block.icon = 'layers';
  block.link = pageLink(page.id);
  block.tooltip = 'Sub-diagram — Alt/⌥+click to open';
  block.style = { ...block.style, multiple: true, fill: '#dff7f2', stroke: '#0f8f86' };

  const crossing = (a: boolean, b: boolean) => a !== b;
  const edges = parent.edges
    .filter((e) => !(take.has(e.source.nodeId) && take.has(e.target.nodeId)))
    .map((e) => {
      const s = take.has(e.source.nodeId), t = take.has(e.target.nodeId);
      if (!crossing(s, t)) return e;
      return {
        ...e, waypoints: [],
        source: s ? { nodeId: block.id } : e.source,
        target: t ? { nodeId: block.id } : e.target,
      };
    });
  const parentNext: DiagramPage = { ...parent, nodes: [...parent.nodes.filter((n) => !take.has(n.id)), block], edges };
  return { page, parent: parentNext, blockId: block.id };
}

/** Undoable: fold the selection into a new page placed right after the current one. */
export const makeSubDiagram = (pageId: Id, ids: Id[], name: string): { cmd: Command; result: () => SubDiagramResult | null } => {
  let last: SubDiagramResult | null = null;
  return {
    result: () => last,
    cmd: command('Make sub-diagram', (doc) => editDoc(doc, (d) => {
      const i = d.pages.findIndex((p) => p.id === pageId); if (i < 0) return false;
      const r = extractSubDiagram(d.pages[i], ids, name); if (!r) return false;
      last = r;
      d.pages[i] = r.parent;
      d.pages.splice(i + 1, 0, r.page);
    })),
  };
};
