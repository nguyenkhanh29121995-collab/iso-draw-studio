/** Mermaid `sequenceDiagram` → diagram page: participants (or actors) with lifelines,
 *  messages as connectors attached along the lifelines (they move with them),
 *  notes, and loop/alt/opt/par/critical/break frames. */
import { createEdge, createNode, createPage } from '../model';
import type { ArrowHead, DiagramNode, DiagramPage } from '../types';

const COL = 230, ROW = 58, HEAD = 56, TOP = 0, LIFE_TOP = HEAD + 14;

interface Msg { kind: 'msg'; from: string; to: string; text: string; dashed: boolean; head: ArrowHead; row: number }
interface Note { kind: 'note'; where: 'left' | 'right' | 'over'; who: string[]; text: string; row: number }
interface Block { kind: 'block'; type: string; label: string; start: number; end: number; who: Set<string>; elses: { row: number; label: string }[] }

export const isMermaidSequence = (src: string) => /^\s*sequenceDiagram\b/m.test(src.replace(/%%.*$/gm, ''));

export function fromMermaidSequence(src: string): DiagramPage {
  const lines = src.replace(/%%.*$/gm, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!/^sequenceDiagram\b/.test(lines.shift() ?? '')) throw new Error('Expected a Mermaid diagram starting with "sequenceDiagram".');
  const parts: { id: string; label: string; actor: boolean }[] = [];
  const part = (id: string, label?: string, actor = false) => {
    let p = parts.find((x) => x.id === id);
    if (!p) { p = { id, label: label ?? id, actor }; parts.push(p); }
    else { if (label) p.label = label; if (actor) p.actor = true; }
    return p;
  };
  const items: (Msg | Note)[] = [];
  const blocks: Block[] = [], open: Block[] = [];
  let row = 0;
  for (const line of lines) {
    let m: RegExpExecArray | null;
    if ((m = /^(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i.exec(line))) { part(m[2].trim(), m[3]?.trim(), m[1].toLowerCase() === 'actor'); continue; }
    if ((m = /^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/i.exec(line))) {
      const b: Block = { kind: 'block', type: m[1].toLowerCase(), label: m[2].trim(), start: row, end: row, who: new Set(), elses: [] };
      open.push(b); blocks.push(b); row += 1; continue;
    }
    if ((m = /^(else|and|option)\b\s*(.*)$/i.exec(line))) { const b = open[open.length - 1]; if (b) { b.elses.push({ row, label: m[2].trim() }); row += 1; } continue; }
    if (/^end$/i.test(line)) { const b = open.pop(); if (b) { b.end = row; row += 1; } continue; }
    if ((m = /^note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(line))) {
      const who = m[2].split(',').map((x) => x.trim()).filter(Boolean); who.forEach((w) => part(w));
      items.push({ kind: 'note', where: m[1].toLowerCase().startsWith('left') ? 'left' : m[1].toLowerCase().startsWith('right') ? 'right' : 'over', who, text: m[3].trim(), row });
      for (const b of open) who.forEach((w) => b.who.add(w));
      row += 1; continue;
    }
    if ((m = /^([^-<>+:]+?)\s*(<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)\s*([^:]+?)\s*:\s*(.*)$/.exec(line))) {
      const [, a, arrow, , b, text] = m;
      part(a.trim()); part(b.trim());
      const dashed = arrow.startsWith('--') || arrow.startsWith('<<--');
      const head: ArrowHead = /x$/.test(arrow) ? 'circle' : />>$/.test(arrow) ? 'arrow' : 'triangle';
      const self = a.trim() === b.trim();
      items.push({ kind: 'msg', from: a.trim(), to: b.trim(), text: text.trim(), dashed, head, row });
      for (const bl of open) { bl.who.add(a.trim()); bl.who.add(b.trim()); }
      row += self ? 2 : 1; continue;
    }
    // activate/deactivate/autonumber/title and anything unknown: skipped
  }
  while (open.length) { const b = open.pop()!; b.end = row; row += 1; }
  if (!parts.length) throw new Error('No participants or messages found in this sequence diagram.');

  const page = createPage('Sequence');
  const L = page.layers[0].id;
  /** createNode works from a centre point; here every position is a top-left corner */
  const at = (type: string, x: number, y: number, title: string, size: { width?: number; height?: number } = {}) =>
    createNode(type, 0, 0, L, { text: { title }, transform: { x, y, ...size } });
  const rowY = (r: number) => LIFE_TOP + 30 + r * ROW;
  const lifeH = rowY(row) - LIFE_TOP + 30;
  const colX = new Map(parts.map((p, i) => [p.id, i * COL]));
  const lifeline = new Map<string, DiagramNode>();
  // frames first, so they sit behind everything
  for (const b of blocks) {
    const xs = [...(b.who.size ? b.who : new Set(parts.map((p) => p.id)))].map((w) => colX.get(w) ?? 0);
    const x0 = Math.min(...xs) - 90, x1 = Math.max(...xs) + 90 + (b.who.size === 1 ? 60 : 0);
    const type = b.type === 'alt' || b.type === 'par' ? 'seqAlt' : b.type === 'opt' ? 'seqOpt' : 'seqLoop';
    const f = at(type, x0, rowY(b.start) - ROW / 2 - 4, `${b.type}${b.label ? ' [' + b.label + ']' : ''}`, { width: x1 - x0 + 60, height: (b.end - b.start) * ROW + ROW / 2 + 8 });
    page.nodes.push(f);
    for (const e of b.elses) {
      const sep = at('text', x0 + 8, rowY(e.row) - ROW / 2, `[${e.label || 'else'}]`, { width: 200, height: 22 });
      sep.textStyle = { ...sep.textStyle, fontSize: 11, align: 'left', color: '#7a5cc7', italic: true };
      page.nodes.push(sep);
    }
  }
  for (const p of parts) {
    const x = colX.get(p.id)!;
    const head = at(p.actor ? 'seqActor' : 'seqParticipant', p.actor ? x - 30 : x - 65, p.actor ? TOP - 10 : TOP, p.label);
    const life = at('seqLifeline', x - 8, LIFE_TOP, '', { height: lifeH });
    page.nodes.push(head, life);
    lifeline.set(p.id, life);
    // a closing header at the bottom, like Mermaid
    const foot = at(p.actor ? 'seqActor' : 'seqParticipant', p.actor ? x - 30 : x - 65, LIFE_TOP + lifeH + 10, p.label);
    page.nodes.push(foot);
  }
  const port = (side: 'e' | 'w', y: number) => `@${side}:${Math.max(0, Math.min(1, (y - LIFE_TOP) / lifeH)).toFixed(4)}`;
  for (const it of items) {
    if (it.kind === 'msg') {
      const a = lifeline.get(it.from)!, b = lifeline.get(it.to)!, y = rowY(it.row);
      const style = { dash: it.dashed ? 'dashed' as const : 'solid' as const, arrowEnd: it.head, arrowStart: 'none' as const };
      if (a === b) {
        page.edges.push(createEdge(a.id, a.id, L, { source: { nodeId: a.id, portId: port('e', y) }, target: { nodeId: a.id, portId: port('e', y + ROW) }, router: 'orthogonal', label: it.text, style }));
      } else {
        const right = colX.get(it.to)! > colX.get(it.from)!;
        page.edges.push(createEdge(a.id, b.id, L, { source: { nodeId: a.id, portId: port(right ? 'e' : 'w', y) }, target: { nodeId: b.id, portId: port(right ? 'w' : 'e', y) }, router: 'straight', label: it.text, style }));
      }
    } else {
      const xs = it.who.map((w) => colX.get(w) ?? 0), y = rowY(it.row) - 22;
      const w = it.where === 'over' ? Math.max(160, Math.max(...xs) - Math.min(...xs) + 140) : 160;
      const x = it.where === 'over' ? Math.min(...xs) - w / 2 + (Math.max(...xs) - Math.min(...xs)) / 2 : it.where === 'left' ? xs[0] - 20 - w : xs[0] + 20;
      const n = at('seqNote', x, y, it.text, { width: w, height: 44 });
      page.nodes.push(n);
    }
  }
  return page;
}
