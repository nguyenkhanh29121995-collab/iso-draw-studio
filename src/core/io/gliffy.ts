import { createEdge, createNode, createPage } from '../model';
import type { DiagramPage, Endpoint, Vec2 } from '../types';

type ObjectItem = {
  id: number; x: number; y: number; width: number; height: number; rotation?: number; uid?: string;
  graphic?: { type: string; Shape?: { fillColor?: string; strokeColor?: string; strokeWidth?: number; opacity?: number }; Text?: { html?: string }; Line?: {
    strokeColor?: string; strokeWidth?: number; dashStyle?: string; startArrow?: number; endArrow?: number; controlPath?: number[][];
  } }; children?: ObjectItem[];
  constraints?: { startConstraint?: { StartPositionConstraint?: { nodeId: number; px: number; py: number } }; endConstraint?: { EndPositionConstraint?: { nodeId: number; px: number; py: number } } };
};

const plain = (html: string) => {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  for (const breakLine of parsed.querySelectorAll('br')) breakLine.replaceWith('\n');
  for (const paragraph of parsed.querySelectorAll('p')) paragraph.append('\n');
  return (parsed.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
};
const color = (value: string | undefined, fallback: string) => value && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
const finite = (value: number | undefined, fallback: number) => Number.isFinite(value) ? value! : fallback;

/** Basic editable Gliffy JSON import: shapes, labels, constrained/free connector ends. */
export function fromGliffy(source: string, name = 'Gliffy diagram'): DiagramPage {
  let input: { contentType?: string; metadata?: { title?: string }; stage?: { objects?: ObjectItem[]; background?: string } };
  try { input = JSON.parse(source); } catch { throw new Error('Invalid Gliffy JSON.'); }
  if (input.contentType !== 'application/gliffy+json' || !Array.isArray(input.stage?.objects)) throw new Error('Unsupported Gliffy diagram.');
  const page = createPage(input.metadata?.title || name);
  page.background.color = color(input.stage.background, '#ffffff');
  const nodes = new Map<number, ReturnType<typeof createNode>>();
  const lines: ObjectItem[] = [];
  const visit = (object: ObjectItem, offset: Vec2 = { x: 0, y: 0 }) => {
    const x = offset.x + finite(object.x, 0), y = offset.y + finite(object.y, 0);
    const w = Math.max(8, finite(object.width, 100)), h = Math.max(8, finite(object.height, 60));
    const graphic = object.graphic;
    if (!graphic) return;
    if (graphic.type === 'Line') { lines.push({ ...object, x, y }); return; }
    const childText = object.children?.filter((item) => item.graphic?.type === 'Text').map((item) => plain(item.graphic?.Text?.html ?? '')).filter(Boolean).join('\n');
    const label = graphic.type === 'Text' ? plain(graphic.Text?.html ?? '') : childText || '';
    const uid = (object.uid ?? graphic.Shape?.fillColor ?? '').toLowerCase();
    const type = graphic.type === 'Text' ? 'text' : /ellipse|circle/.test(uid) ? 'ellipse' : /diamond|decision/.test(uid) ? 'diamond' : /cylinder|database/.test(uid) ? 'cylinder' : 'rect';
    const shape = graphic.Shape;
    const node = createNode(type, x + w / 2, y + h / 2, page.activeLayerId, {
      transform: { width: w, height: h, rotation: finite(object.rotation, 0) }, text: { title: label },
      style: { fill: color(shape?.fillColor, '#ffffff'), stroke: color(shape?.strokeColor, '#333333'), strokeWidth: finite(shape?.strokeWidth, 2), opacity: finite(shape?.opacity, 1) },
      data: { gliffyId: String(object.id) }
    });
    page.nodes.push(node); nodes.set(object.id, node);
    // Text children label their owning shape; remaining child shapes are editable.
    for (const child of object.children ?? []) if (child.graphic?.type !== 'Text') visit(child, { x, y });
  };
  for (const object of input.stage.objects) visit(object);
  for (const line of lines) {
    const path = line.graphic?.Line?.controlPath?.filter((pair) => pair.length >= 2 && pair.every(Number.isFinite))
      .map(([x, y]) => ({ x: line.x + x, y: line.y + y })) ?? [];
    if (path.length < 2) continue;
    const constraint = (which: 'start' | 'end') => which === 'start'
      ? line.constraints?.startConstraint?.StartPositionConstraint
      : line.constraints?.endConstraint?.EndPositionConstraint;
    const endpoint = (which: 'start' | 'end', point: Vec2): Endpoint => {
      const con = constraint(which), node = con && nodes.get(con.nodeId);
      if (!node) return { nodeId: '', point };
      const px = finite(con!.px, .5), py = finite(con!.py, .5);
      const side = px <= .05 ? 'w' : px >= .95 ? 'e' : py <= .05 ? 'n' : py >= .95 ? 's' : undefined;
      const ports = node.ports.filter((port) => port.side === side);
      const closest = ports.sort((a, b) => Math.abs(a.offset - (side === 'n' || side === 's' ? px : py)) - Math.abs(b.offset - (side === 'n' || side === 's' ? px : py)))[0];
      return { nodeId: node.id, ...(closest ? { portId: closest.id } : {}) };
    };
    const source = endpoint('start', path[0]), target = endpoint('end', path[path.length - 1]);
    const style = line.graphic?.Line;
    page.edges.push(createEdge(source.nodeId, target.nodeId, page.activeLayerId, {
      source, target, router: 'manual', waypoints: path.slice(1, -1),
      style: { color: color(style?.strokeColor, '#333333'), width: finite(style?.strokeWidth, 2), arrowStart: style?.startArrow ? 'arrow' : 'none', arrowEnd: style?.endArrow ? 'arrow' : 'none', dash: style?.dashStyle ? 'dashed' : 'solid' },
      data: { gliffyId: String(line.id) }
    }));
  }
  return page;
}
