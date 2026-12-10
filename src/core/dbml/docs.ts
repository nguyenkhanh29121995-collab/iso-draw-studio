/**
 * Database documentation from DBML (like dbdocs.io): one offline HTML page — project note, a search
 * box, tables (columns, keys, notes, custom properties, indexes, relationships both ways, lineage,
 * sample records), enums, groups and the diagram itself — or the same as Markdown.
 */
import { findTable, refShape, type ColumnAst, type DbmlAst, type TableAst } from './parse';

type Tr = (s: string, vars?: Record<string, string | number>) => string;
const id = (t: TableAst) => 'table-' + (t.schema !== 'public' ? t.schema + '-' : '') + t.name.replace(/[^\p{L}\p{N}_-]/gu, '_');
const title = (t: TableAst) => (t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A note's text with light markdown: # headings, **bold**, *italic*, `code`, - lists, paragraphs. */
export function noteHtml(text: string): string {
  const inline = (s: string) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  const out: string[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`); list = []; };
  for (const block of text.split(/\n{2,}/)) {
    for (const line of block.split('\n')) {
      const h = /^(#{1,4})\s+(.*)$/.exec(line), li = /^\s*[-*]\s+(.*)$/.exec(line);
      if (li) { list.push(li[1]); continue; }
      flush();
      if (h) out.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`);
      else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
    flush();
  }
  return out.join('');
}

interface TableFacts { refsOut: string[]; refsIn: string[]; from: string[]; into: string[] }
function facts(ast: DbmlAst): Map<TableAst, TableFacts> {
  const m = new Map<TableAst, TableFacts>(ast.tables.map((t) => [t, { refsOut: [], refsIn: [], from: [], into: [] }]));
  for (const r of ast.refs) {
    const [a, b] = r.ends.map((e) => findTable(ast, e.table));
    if (!a || !b) continue;
    const sh = refShape(r);
    const [child, ce, parent, pe] = sh.fk === 'left' || sh.fk === 'both' ? [a, r.ends[0], b, r.ends[1]] : [b, r.ends[1], a, r.ends[0]];
    const card = r.op === '<>' ? 'n:n' : r.op === '-' ? '1:1' : 'n:1';
    m.get(child)?.refsOut.push(`${ce.columns.join(', ')} → ${title(parent)}.${pe.columns.join(', ')} (${card})${r.note ? ' — ' + r.note : ''}`);
    m.get(parent)?.refsIn.push(`${title(child)}.${ce.columns.join(', ')} → ${pe.columns.join(', ')} (${card})`);
  }
  for (const d of ast.deps) for (const e of d.edges) {
    if (!e.from.table || !e.to.table) continue;
    const end = (t: TableAst, c?: string) => title(t) + (c ? '.' + c : '');
    m.get(e.to.table)?.from.push(`${end(e.from.table, e.from.column)} → ${e.to.column ?? '*'}${d.note ? ' — ' + d.note : ''}`);
    m.get(e.from.table)?.into.push(`${e.from.column ?? '*'} → ${end(e.to.table, e.to.column)}`);
  }
  return m;
}

const settingsOf = (c: ColumnAst, fk: string | undefined, tr: Tr) => [
  c.pk ? 'PK' : '', fk ? 'FK' : '', c.notNull && !c.pk ? 'NOT NULL' : '', c.unique && !c.pk ? 'UNIQUE' : '', c.increment ? 'INCREMENT' : '',
  c.default !== undefined ? `${tr('default')} ${c.default}` : '', ...c.checks.map((x) => `CHECK ${x}`)
].filter(Boolean);

/** Offline HTML documentation. `svg`: the diagram, embedded as drawn. */
export function docsHtml(ast: DbmlAst, o: { title: string; svg?: string; tr: Tr; lang: string; generated: string }): string {
  const { tr } = o;
  const f = facts(ast);
  const fkCols = new Map<TableAst, Map<string, string>>();
  for (const [t, x] of f) fkCols.set(t, new Map(x.refsOut.map((s) => [s.split(' → ')[0], s.split(' → ')[1]])));
  const grouped = new Map<string, TableAst[]>();
  const inGroup = new Set<TableAst>();
  for (const g of ast.groups) { const ts = g.members.map((m) => findTable(ast, m.table)).filter((t): t is TableAst => !!t); ts.forEach((t) => inGroup.add(t)); grouped.set(g.name, ts); }
  const others = ast.tables.filter((t) => !inGroup.has(t));
  const navTable = (t: TableAst) => `<a href="#${id(t)}" data-q="${esc((title(t) + ' ' + t.columns.map((c) => c.name).join(' ') + ' ' + (t.note ?? '')).toLowerCase())}">${esc(title(t))}</a>`;
  const nav = [
    ...[...grouped].map(([g, ts]) => `<details open><summary>${esc(g)}</summary>${ts.map(navTable).join('')}</details>`),
    others.length ? `<details open><summary>${esc(grouped.size ? tr('Other tables') : tr('Tables'))}</summary>${others.map(navTable).join('')}</details>` : '',
    ast.enums.length ? `<details open><summary>${tr('Enums')}</summary>${ast.enums.map((e) => `<a href="#enum-${esc(e.name)}" data-q="${esc((e.name + ' ' + e.values.map((v) => v.name).join(' ')).toLowerCase())}">${esc(e.name)}</a>`).join('')}</details>` : ''
  ].join('');
  const props = (list: { key: string; value: string }[]) => (list.length ? `<p class="props">${list.map((p) => `<span><b>${esc(p.key)}</b> ${esc(p.value)}</span>`).join('')}</p>` : '');
  const li = (items: string[]) => `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  const tables = ast.tables.map((t) => {
    const x = f.get(t)!;
    const rows = t.columns.map((c) => {
      const fk = fkCols.get(t)?.get(c.name);
      return `<tr><td><code>${esc(c.name)}</code></td><td>${esc(c.type)}</td><td>${settingsOf(c, fk, tr).map((s) => `<span class="tag">${esc(s)}</span>`).join(' ')}${fk ? ` <span class="muted">→ ${esc(fk)}</span>` : ''}</td><td>${c.note ? noteHtml(c.note) : ''}${props(c.props)}</td></tr>`;
    }).join('');
    const idx = t.indexes.length ? `<h4>${tr('Indexes')}</h4>${li(t.indexes.map((ix) => `(${ix.columns.map((c) => c.name ?? '`' + c.expr + '`').join(', ')})${ix.pk ? ' PK' : ''}${ix.unique ? ' UNIQUE' : ''}${ix.name ? ' ' + ix.name : ''}${ix.type ? ' ' + ix.type : ''}`))}` : '';
    const checks = t.checks.length ? `<h4>${tr('Checks')}</h4>${li(t.checks)}` : '';
    const rel = x.refsOut.length || x.refsIn.length ? `<h4>${tr('Relationships')}</h4>${li([...x.refsOut, ...x.refsIn.map((s) => '← ' + s)])}` : '';
    const lin = x.from.length || x.into.length ? `<h4>${tr('Data lineage')}</h4>${li([...x.from.map((s) => tr('built from') + ' ' + s), ...x.into.map((s) => tr('feeds') + ' ' + s)])}` : '';
    const rec = t.records?.rows.length ? `<h4>${tr('Sample data')}</h4><div class="scroll"><table class="rec"><tr>${t.records.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>${t.records.rows.slice(0, 50).map((r) => `<tr>${r.map((v) => `<td>${esc(v.kind === 'null' ? 'null' : v.text)}</td>`).join('')}</tr>`).join('')}</table></div>` : '';
    return `<section class="table" id="${id(t)}" data-q="${esc((title(t) + ' ' + t.columns.map((c) => c.name).join(' ')).toLowerCase())}"><h2${t.headerColor ? ` style="border-color:${esc(t.headerColor)}"` : ''}>${esc(title(t))}${t.alias ? ` <small>as ${esc(t.alias)}</small>` : ''}</h2>${t.note ? `<div class="note">${noteHtml(t.note)}</div>` : ''}${props(t.props)}
<div class="scroll"><table><thead><tr><th>${tr('Column')}</th><th>${tr('Type')}</th><th>${tr('Column settings')}</th><th>${tr('Note')}</th></tr></thead><tbody>${rows}</tbody></table></div>${idx}${checks}${rel}${lin}${rec}</section>`;
  }).join('\n');
  const enums = ast.enums.map((e) => `<section class="table" id="enum-${esc(e.name)}" data-q="${esc((e.name + ' ' + e.values.map((v) => v.name).join(' ')).toLowerCase())}"><h2>${esc(e.name)} <small>enum</small></h2>${li(e.values.map((v) => v.name + (v.note ? ' — ' + v.note : '')))}</section>`).join('\n');
  const groups = ast.groups.filter((g) => g.note).map((g) => `<p><b>${esc(g.name)}</b> — ${esc(g.note!)}</p>`).join('');
  const notes = ast.notes.map((n) => `<div class="sticky"${n.color ? ` style="background:${esc(n.color)}"` : ''}><b>${esc(n.name)}</b>${noteHtml(n.text)}</div>`).join('');
  return `<!DOCTYPE html>
<html lang="${esc(o.lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<style>
:root{--ink:#24221d;--muted:#766f61;--line:#e3ddd0;--bg:#fbf9f4;--panel:#fff;--accent:#0f8f86}
@media (prefers-color-scheme:dark){:root{--ink:#ece6d8;--muted:#a59d8d;--line:#3a3833;--bg:#1d1c1a;--panel:#262522;--accent:#3cc2b4}}
*{box-sizing:border-box}body{margin:0;font:14px/1.55 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg)}
aside{position:fixed;inset:0 auto 0 0;width:260px;overflow:auto;border-right:1px solid var(--line);background:var(--panel);padding:16px}
aside input{width:100%;padding:7px 9px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:inherit;margin:8px 0 12px}
aside a{display:block;padding:3px 8px;border-radius:6px;color:inherit;text-decoration:none}aside a:hover{background:var(--bg)}aside summary{font-weight:700;margin:8px 0 4px;cursor:pointer}
main{margin-left:260px;padding:28px 36px;max-width:1100px}h1{margin:0 0 4px}h2{border-left:5px solid var(--accent);padding-left:10px;margin:0 0 10px}h2 small{color:var(--muted);font-weight:500}h4{margin:16px 0 6px}
section.table{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:18px 20px;margin:18px 0}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.tag{display:inline-block;font:600 11px ui-monospace,Consolas,monospace;padding:1px 6px;border-radius:5px;background:var(--bg);border:1px solid var(--line)}
.muted{color:var(--muted)}code{font-family:ui-monospace,"JetBrains Mono",Consolas,monospace}.props span{display:inline-block;margin:0 6px 4px 0;padding:2px 8px;border-radius:99px;background:var(--bg);border:1px solid var(--line);font-size:12px}
.scroll{overflow:auto}.diagram{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px;overflow:auto}.diagram svg{max-width:100%;height:auto}
.sticky{display:inline-block;vertical-align:top;background:#fff6b8;color:#24221d;border-radius:8px;padding:10px 14px;margin:6px 8px 6px 0;max-width:340px}
.hidden{display:none}@media (max-width:760px){aside{position:static;width:auto;border-right:0}main{margin:0;padding:16px}}
</style></head><body>
<aside><b>${esc(o.title)}</b><input type="search" placeholder="${esc(tr('Search tables and columns'))}" aria-label="${esc(tr('Search tables and columns'))}"><nav>${nav}</nav></aside>
<main>
<h1>${esc(ast.project?.name ?? o.title)}</h1>
<p class="muted">${esc(tr('{t} tables · {r} relationships', { t: ast.tables.length, r: ast.refs.length }))}${ast.project?.databaseType ? ' · ' + esc(ast.project.databaseType) : ''} · ${esc(o.generated)}</p>
${ast.project?.note ? `<div class="note">${noteHtml(ast.project.note)}</div>` : ''}${groups}${notes}
${o.svg ? `<h3>${tr('Diagram')}</h3><div class="diagram">${o.svg}</div>` : ''}
${tables}
${enums}
</main>
<script>
const q=document.querySelector('aside input');q.addEventListener('input',()=>{const v=q.value.trim().toLowerCase();document.querySelectorAll('[data-q]').forEach((el)=>el.classList.toggle('hidden',!!v&&!el.dataset.q.includes(v)));});
</script>
</body></html>
`;
}

/** The same documentation as Markdown (for a README or a wiki). */
export function docsMarkdown(ast: DbmlAst, o: { title: string; tr: Tr }): string {
  const { tr } = o;
  const f = facts(ast);
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const out: string[] = [`# ${ast.project?.name ?? o.title}`, ''];
  if (ast.project?.note) out.push(ast.project.note, '');
  out.push(tr('{t} tables · {r} relationships', { t: ast.tables.length, r: ast.refs.length }), '');
  for (const t of ast.tables) {
    const x = f.get(t)!;
    out.push(`## ${title(t)}`, '');
    if (t.note) out.push(t.note, '');
    if (t.props.length) out.push(t.props.map((p) => `**${p.key}**: ${p.value}`).join(' · '), '');
    out.push(`| ${tr('Column')} | ${tr('Type')} | ${tr('Column settings')} | ${tr('Note')} |`, '|---|---|---|---|');
    const fks = new Map(x.refsOut.map((s) => [s.split(' → ')[0], s.split(' → ')[1]]));
    for (const c of t.columns) out.push(`| \`${cell(c.name)}\` | ${cell(c.type)} | ${cell(settingsOf(c, fks.get(c.name), tr).join(', '))}${fks.get(c.name) ? ' → ' + cell(fks.get(c.name)!) : ''} | ${cell(c.note ?? '')} |`);
    out.push('');
    if (t.indexes.length) out.push(`**${tr('Indexes')}**: ${t.indexes.map((ix) => `(${ix.columns.map((c) => c.name ?? c.expr).join(', ')})${ix.unique ? ' unique' : ''}${ix.pk ? ' pk' : ''}`).join('; ')}`, '');
    if (x.refsOut.length || x.refsIn.length) out.push(`**${tr('Relationships')}**:`, ...x.refsOut.map((s) => `- ${s}`), ...x.refsIn.map((s) => `- ← ${s}`), '');
    if (x.from.length || x.into.length) out.push(`**${tr('Data lineage')}**:`, ...x.from.map((s) => `- ${tr('built from')} ${s}`), ...x.into.map((s) => `- ${tr('feeds')} ${s}`), '');
  }
  if (ast.enums.length) {
    out.push(`## ${tr('Enums')}`, '');
    for (const e of ast.enums) out.push(`- **${e.name}**: ${e.values.map((v) => v.name).join(', ')}`);
    out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}
