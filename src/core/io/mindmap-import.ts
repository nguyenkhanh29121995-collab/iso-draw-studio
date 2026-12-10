/** Markdown → mind map, in the spirit of markmap: headings and (nested) list items
 *  become a left-to-right tree; every top-level branch gets its own colour, and
 *  curved, colour-matched connectors join parent and child. `[text](url)` items
 *  keep their link (Alt/⌥+click on the canvas, a click in Present/HTML). */
import { createEdge, createNode, createPage } from '../model';
import type { DiagramPage } from '../types';

interface Topic { text: string; link?: string; children: Topic[]; depth: number }

const BRANCH = ['#e8833a', '#3d8fd6', '#43a374', '#c2569b', '#8a63d2', '#d9a521', '#2aa3a3', '#d65f5f'];
const tint = (hex: string, k: number) => {
  const n = parseInt(hex.slice(1), 16), c = (v: number) => Math.round(v + (255 - v) * k);
  return '#' + [c(n >> 16), c((n >> 8) & 255), c(n & 255)].map((v) => v.toString(16).padStart(2, '0')).join('');
};

/** Looks like a Markdown outline (headings or bullet lists) rather than another text format. */
export const isMarkdownOutline = (src: string) => {
  const lines = src.split('\n').filter((l) => l.trim());
  const md = lines.filter((l) => /^\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s)/.test(l)).length;
  return lines.length > 0 && md >= Math.max(2, lines.length * .6);
};

export function parseOutline(src: string, fallbackTitle = 'Mind map'): Topic {
  const root: Topic = { text: '', children: [], depth: 0 };
  const stack: { level: number; topic: Topic }[] = [{ level: 0, topic: root }];
  let headingLevel = 0;
  const clean = (raw: string) => {
    const m = /^\[([^\]]+)\]\(([^)\s]+)\)\s*$/.exec(raw.trim());
    const text = (m ? m[1] : raw).replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
    return { text, link: m && /^(https?:\/\/|mailto:|#page:)/i.test(m[2]) ? m[2] : undefined };
  };
  for (const line of src.replace(/\r/g, '').split('\n')) {
    if (!line.trim() || /^\s*(```|---\s*$)/.test(line)) continue;
    let level: number, body: string;
    const h = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    const li = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (h) { level = h[1].length; headingLevel = level; body = h[2]; }
    else if (li) { level = headingLevel + 1 + Math.floor(li[1].replace(/\t/g, '  ').length / 2); body = li[2]; }
    else continue; // paragraphs are not part of the outline
    const { text, link } = clean(body);
    if (!text) continue;
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
    const parent = stack[stack.length - 1].topic;
    const t: Topic = { text, link, children: [], depth: parent.depth + 1 };
    parent.children.push(t);
    stack.push({ level, topic: t });
  }
  // a single top heading is the centre; otherwise the centre is the document title
  if (root.children.length === 1) { const only = root.children[0]; const fix = (t: Topic, d: number) => { t.depth = d; t.children.forEach((c) => fix(c, d + 1)); }; fix(only, 0); return only; }
  root.text = fallbackTitle;
  return root;
}

export function fromMarkdownMindmap(src: string, title = 'Mind map'): DiagramPage {
  const tree = parseOutline(src, title);
  if (!tree.children.length && !tree.text) throw new Error('No headings or list items found.');
  const page = createPage(tree.text || title);
  const L = page.layers[0].id;
  const GAP_X = 70, ROW = 54;
  const widthOf = (t: Topic) => Math.max(90, Math.min(280, t.text.length * 7.4 + 34));
  // leaf-count layout: each subtree gets as many rows as it has leaves; parents sit at the middle of their children
  const leaves = (t: Topic): number => (t.children.length ? t.children.reduce((a, c) => a + leaves(c), 0) : 1);
  const colX: number[] = [];
  const measure = (t: Topic) => { colX[t.depth] = Math.max(colX[t.depth] ?? 0, widthOf(t)); t.children.forEach(measure); };
  measure(tree);
  const xAt = (d: number) => { let x = 0; for (let i = 0; i < d; i++) x += colX[i] + GAP_X; return x; };
  const place = (t: Topic, top: number, color: string | undefined, parentId?: string) => {
    const rows = leaves(t), cy = top + (rows * ROW) / 2;
    const isRoot = t.depth === 0, w = widthOf(t), h = isRoot ? 56 : 38;
    // createNode takes a centre point; the transform override places the exact top-left corner and size
    const n = createNode(isRoot ? 'terminator' : 'rounded', 0, 0, L, { text: { title: t.text }, transform: { x: xAt(t.depth), y: cy - h / 2, width: isRoot ? Math.max(w, 140) : w, height: h, depth: isRoot ? 24 : 12 } });
    const c = color ?? '#2b2a27';
    n.style = { ...n.style, fill: isRoot ? '#2b2a27' : tint(c, t.depth === 1 ? .72 : .86), stroke: isRoot ? '#2b2a27' : c, strokeWidth: t.depth === 1 ? 2 : 1.5, radius: h / 2 };
    n.textStyle = { ...n.textStyle, color: isRoot ? '#ffffff' : '#2b2a27', fontSize: isRoot ? 16 : t.depth === 1 ? 14 : 13, bold: t.depth <= 1, position: 'inside', align: 'center' };
    if (t.link) n.link = t.link;
    page.nodes.push(n);
    if (parentId) page.edges.push(createEdge(parentId, n.id, L, { router: 'curved', source: { nodeId: parentId, portId: '@e:0.5' }, target: { nodeId: n.id, portId: '@w:0.5' }, style: { color: c, width: t.depth === 1 ? 3 : 2, arrowEnd: 'none' } }));
    let y = top;
    t.children.forEach((ch, i) => { place(ch, y, color ?? BRANCH[i % BRANCH.length], n.id); y += leaves(ch) * ROW; });
  };
  place(tree, 0, undefined);
  return page;
}
