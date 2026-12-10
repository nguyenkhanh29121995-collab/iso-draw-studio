/** A page drawn by hand (or imported before 1.16) → DBML: its table blocks, the connectors between
 *  them and the containers that hold them. Used to export DBML / SQL from any page, and to turn
 *  such a page into a database page (the blocks get their DBML keys, so they keep their place). */
import { isColumnPort, COLUMN_PORT } from '../tableLayout';
import type { DiagramEdge, DiagramNode, DiagramPage } from '../types';
import { quoteName, refLine, tableBlock, type RefSpec } from './print';

const split = (title: string): { schema?: string; name: string } => {
  const m = /^\s*([^.\s]+)\.(.+?)\s*$/.exec(title);
  const clean = (s: string) => s.trim() || 'table';
  return m ? { schema: m[1], name: clean(m[2]) } : { name: clean(title) };
};

export function dbmlFromPage(page: DiagramPage): { dbml: string; page: DiagramPage } {
  const tables = page.nodes.filter((n) => n.kind === 'table');
  const names = new Map<string, { schema?: string; name: string }>();
  const taken = new Set<string>();
  for (const t of tables) {
    const nm = split(t.text.title || 'table');
    let name = nm.name, i = 2;
    while (taken.has(`${nm.schema ?? 'public'}.${name}`)) name = `${nm.name}_${i++}`;
    taken.add(`${nm.schema ?? 'public'}.${name}`);
    names.set(t.id, { schema: nm.schema, name });
  }
  const out: string[] = [];
  for (const t of tables) {
    const nm = names.get(t.id)!;
    out.push(tableBlock({ schema: nm.schema, name: nm.name, headerColor: t.style.stroke && t.style.stroke !== '#2b2a27' ? t.style.stroke : undefined, note: t.tooltip,
      columns: (t.columns ?? []).map((c) => ({ ...c })) }));
  }
  const byId = new Map(tables.map((t) => [t.id, t]));
  const refs: RefSpec[] = [];
  const done = new Set<string>();
  const colOf = (n: DiagramNode, port: string | undefined, fallback: () => string | undefined) =>
    isColumnPort(port) && (n.columns ?? []).some((c) => c.name === port!.slice(COLUMN_PORT.length)) ? port!.slice(COLUMN_PORT.length) : fallback();
  const pkOf = (n: DiagramNode) => (n.columns ?? []).find((c) => c.pk)?.name ?? n.columns?.[0]?.name;
  const opOf = (e: DiagramEdge): RefSpec['op'] => {
    const many = (h: string) => h === 'many' || h === 'zeroMany' || h === 'oneMany';
    const a = many(e.style.arrowStart), b = many(e.style.arrowEnd);
    return a && b ? '<>' : b ? '<' : a ? '>' : e.style.arrowEnd === 'one' || e.style.arrowEnd === 'oneOne' || e.style.arrowEnd === 'zeroOne' ? (e.style.arrowStart === 'none' ? '>' : '-') : '>';
  };
  for (const e of page.edges) {
    const a = byId.get(e.source.nodeId), b = byId.get(e.target.nodeId);
    if (!a || !b) continue;
    const target = names.get(b.id)!;
    const ca = colOf(a, e.source.portId, () => (a.columns ?? []).find((c) => c.fk === b.text.title)?.name ?? (a.columns ?? []).find((c) => !c.pk)?.name ?? a.columns?.[0]?.name);
    const cb = colOf(b, e.target.portId, () => pkOf(b));
    if (!ca || !cb) continue;
    refs.push({ from: { ...names.get(a.id)!, table: names.get(a.id)!.name, columns: [ca] }, to: { ...target, table: target.name, columns: [cb] }, op: opOf(e),
      leftOptional: e.style.arrowStart.startsWith('zero'), rightOptional: e.style.arrowEnd.startsWith('zero') });
    done.add(`${a.id}.${ca}`);
  }
  // foreign keys marked on columns but never drawn
  for (const t of tables) for (const c of t.columns ?? []) {
    if (!c.fk || done.has(`${t.id}.${c.name}`)) continue;
    const other = tables.find((x) => x.text.title === c.fk); if (!other) continue;
    const pk = pkOf(other); if (!pk) continue;
    refs.push({ from: { ...names.get(t.id)!, table: names.get(t.id)!.name, columns: [c.name] }, to: { ...names.get(other.id)!, table: names.get(other.id)!.name, columns: [pk] }, op: '>' });
  }
  for (const r of refs) out.push(refLine(r));
  // containers holding tables → TableGroups
  for (const g of page.nodes.filter((n) => (n.kind === 'container' || n.kind === 'swimlane') && tables.some((t) => t.parentId === n.id))) {
    const members = tables.filter((t) => t.parentId === g.id).map((t) => { const nm = names.get(t.id)!; return (nm.schema ? quoteName(nm.schema) + '.' : '') + quoteName(nm.name); });
    out.push(`TableGroup ${quoteName(g.text.title || 'group')} {\n${members.map((m) => '  ' + m).join('\n')}\n}`);
  }
  const keyed: DiagramPage = {
    ...page,
    nodes: page.nodes.map((n) => {
      const nm = names.get(n.id);
      if (nm) return { ...n, dbml: `table:${nm.schema ?? 'public'}.${nm.name}` };
      if ((n.kind === 'container' || n.kind === 'swimlane') && tables.some((t) => t.parentId === n.id)) return { ...n, dbml: 'group:' + (n.text.title || 'group') };
      return n;
    }),
    // hand-drawn connectors between tables become the relationships' own
    edges: page.edges.filter((e) => !(byId.has(e.source.nodeId) && byId.has(e.target.nodeId)))
  };
  return { dbml: out.join('\n\n') + '\n', page: keyed };
}
