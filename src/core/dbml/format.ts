/**
 * "Format code" for DBML: two-space indentation by block depth, columns of a table lined up (name,
 * type, settings), trailing spaces and runs of blank lines removed. Comments, strings ('''multi-line'''
 * included) and everything inside them are kept exactly. Code that does not parse is left as it is.
 */
import { parseDbml, tokenize } from './parse';

/** offsets inside multi-line strings / block comments: lines starting there are not touched */
function protectedLines(src: string): Set<number> {
  const keep = new Set<number>();
  const lineAt = (i: number) => { let n = 0; for (let j = 0; j < i; j++) if (src[j] === '\n') n++; return n; };
  const mark = (s: number, e: number) => { const a = lineAt(s), b = lineAt(e); for (let l = a + 1; l <= b; l++) keep.add(l); };
  for (const t of tokenize(src, [])) if ((t.k === 'str' || t.k === 'expr') && src.slice(t.s, t.e).includes('\n')) mark(t.s, t.e - 1);
  for (const m of src.matchAll(/\/\*[\s\S]*?\*\//g)) if (m[0].includes('\n')) mark(m.index!, m.index! + m[0].length - 1);
  return keep;
}

/** braces on a line, outside strings / comments: how the depth changes */
function braces(line: string): { opens: number; closes: number; leadingClose: boolean } {
  const bare = line.replace(/'''[\s\S]*?'''|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g, '""').replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
  let opens = 0, closes = 0;
  for (const c of bare) { if (c === '{') opens++; else if (c === '}') closes++; }
  return { opens, closes, leadingClose: /^\s*}/.test(bare) };
}

const NAME = String.raw`(?:"(?:[^"\\]|\\.)*"|[^\s\[\]{}"'~/]+)`;
const TYPE = String.raw`(?:"(?:[^"\\]|\\.)*"|[^\s\[\]{}'"(/]+(?:\([^)]*\))?(?:\[\])*)`;
const COLUMN = new RegExp(`^(${NAME})\\s+(${TYPE})(?:\\s+(\\[.*))?$`);
const NOT_COLUMN = /^(indexes|checks|records|note)\b/i;

export function formatDbml(src: string): string {
  if (parseDbml(src).errors.length) return src;
  const keep = protectedLines(src);
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let depth = 0;
  const top: boolean[] = []; // the line starts at the top level
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    top.push(depth === 0);
    if (keep.has(i)) { out.push(raw.replace(/[ \t]+$/, '')); continue; }
    const [code, comment] = splitComment(raw.trim());
    const text = (squeeze(code) + (comment ? (code ? ' ' : '') + comment : '')).trim();
    const b = braces(text);
    const level = Math.max(0, depth - (b.leadingClose ? 1 : 0));
    out.push(text ? '  '.repeat(level) + text : '');
    depth = Math.max(0, depth + b.opens - b.closes);
  }
  // line up the columns of each table: runs of column lines directly inside a Table / TablePartial
  depth = 0;
  const stack: string[] = [];
  let run: number[] = [];
  const flush = () => {
    if (run.length > 1) {
      const parts = run.map((i) => { const ind = /^\s*/.exec(out[i])![0]; const t = out[i].trim(); const [code, comment] = splitComment(t); const m = COLUMN.exec(code.trim())!; return { i, ind, name: m[1], type: m[2], rest: (m[3] ?? '').trim(), comment }; });
      const nw = Math.max(...parts.map((p) => [...p.name].length)), tw = Math.max(...parts.map((p) => [...p.type].length));
      const anyRest = parts.some((p) => p.rest);
      for (const p of parts) {
        let line = p.ind + p.name.padEnd(nw + (p.name.length - [...p.name].length)) + ' ' + (p.rest || (anyRest && p.comment) ? p.type.padEnd(tw + (p.type.length - [...p.type].length)) : p.type);
        if (p.rest) line += ' ' + p.rest;
        if (p.comment) line = line.replace(/\s+$/, '') + ' ' + p.comment;
        out[p.i] = line.replace(/\s+$/, '');
      }
    }
    run = [];
  };
  for (let i = 0; i < out.length; i++) {
    const t = out[i].trim();
    const inTable = stack.length === 1 && (stack[0] === 'table' || stack[0] === 'tablepartial');
    const [code] = splitComment(t);
    if (inTable && !keep.has(i) && code && !NOT_COLUMN.test(code) && !code.startsWith('~') && !/[{}]/.test(code.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/g, '')) && COLUMN.test(code.trim())) run.push(i);
    else flush();
    if (keep.has(i)) continue;
    const b = braces(t);
    for (let k = 0; k < b.closes && stack.length; k++) stack.pop();
    if (b.opens > b.closes) for (let k = 0; k < b.opens - b.closes; k++) stack.push(k === 0 ? (/^([\p{L}_]+)/u.exec(t)?.[1] ?? '').toLowerCase() : '');
  }
  flush();
  // blank lines: at most one in a row, none right after "{" or before "}", one between top-level blocks
  const tidy: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const l = out[i];
    if (!l.trim() && !keep.has(i)) {
      const prev = tidy[tidy.length - 1];
      const next = out.slice(i + 1).find((x) => x.trim());
      if (prev === undefined || !prev.trim() || /\{\s*$/.test(prev) || (next !== undefined && /^\s*}/.test(next))) continue;
    }
    const prev = tidy[tidy.length - 1];
    const startsBlock = top[i] && !keep.has(i) && /\{\s*(\/\/.*)?$/.test(l) && !/^\s*\/\//.test(l);
    const afterBlock = top[i] && !keep.has(i) && l.trim() && prev !== undefined && /^}\s*(\/\/.*)?$/.test(prev);
    if ((startsBlock || afterBlock) && prev !== undefined && prev.trim() && !/^\s*\/\//.test(prev)) tidy.push('');
    tidy.push(keep.has(i) ? l : l.replace(/[ \t]+$/, ''));
  }
  while (tidy.length && !tidy[tidy.length - 1].trim()) tidy.pop();
  const result = tidy.join('\n') + '\n';
  // never change what the code means
  return sameMeaning(src, result) ? result : src;
}

/** runs of spaces outside strings and expressions become one space */
function squeeze(code: string): string {
  let out = '', q: string | null = null;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (q) { out += c; if (c === '\\') { out += code[++i] ?? ''; } else if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; out += c; continue; }
    if ((c === ' ' || c === '\t') && (out.endsWith(' ') || !out)) continue;
    out += c === '\t' ? ' ' : c;
  }
  return out;
}

/** "code // comment" → [code, "// comment"] (a // inside a string is not a comment) */
function splitComment(line: string): [string, string] {
  let q: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; continue; }
    if (c === '/' && line[i + 1] === '/') return [line.slice(0, i).replace(/\s+$/, ''), line.slice(i)];
  }
  return [line, ''];
}

function sameMeaning(a: string, b: string) {
  const strip = (s: string) => JSON.stringify(parseDbml(s), (k, v) => (k === 'range' || k.endsWith('Range') || k.endsWith('Ranges') || k === 'bodyOpen' || k === 'bodyClose' || k === 's' || k === 'e' || k === 'line' || k === 'col' || k === 'start' || k === 'end' || k === 'raw' || k === 'typeRaw' || k === 'inline' ? undefined : v));
  return strip(a) === strip(b);
}

/** Ctrl+/ : comment or uncomment the lines of a selection. */
export function toggleComment(src: string, from: number, to: number): { text: string; from: number; to: number } {
  const ls = src.lastIndexOf('\n', from - 1) + 1;
  let le = src.indexOf('\n', Math.max(from, to - (to > from && src[to - 1] === '\n' ? 1 : 0)));
  if (le < 0) le = src.length;
  const lines = src.slice(ls, le).split('\n');
  const filled = lines.filter((l) => l.trim());
  const commented = filled.length > 0 && filled.every((l) => /^\s*\/\//.test(l));
  const indent = Math.min(...filled.map((l) => /^\s*/.exec(l)![0].length), Infinity);
  const next = lines.map((l) => {
    if (!l.trim()) return l;
    if (commented) return l.replace(/^(\s*)\/\/ ?/, '$1');
    const k = Number.isFinite(indent) ? indent : 0;
    return l.slice(0, k) + '// ' + l.slice(k);
  }).join('\n');
  const delta = next.length - (le - ls);
  return { text: src.slice(0, ls) + next + src.slice(le), from: from === to ? Math.max(ls, from + (commented ? -Math.min(3, from - ls) : 3)) : ls, to: from === to ? Math.max(ls, from + (commented ? -Math.min(3, from - ls) : 3)) : le + delta };
}
