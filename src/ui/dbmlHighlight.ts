/**
 * Syntax colours for the DBML editor, one line at a time. The scanner's state at the start of each
 * line (inside a block comment or a ''' string, the [ ] depth) is kept, so after an edit only the
 * lines from the change on are coloured again, and only the lines on screen are ever turned into
 * HTML: a 400 KB schema types as fast as a small one.
 */

const KW = /^(table|ref|enum|tablegroup|tablepartial|note|project|indexes|records|checks|as|diagramview|dep|metadata)$/i;
const SETTING = /^(pk|primary|key|not|null|unique|increment|default|note|ref|headercolor|color|delete|update|cascade|restrict|set|no|action|inactive|name|type|btree|hash|asc|desc|example|database_type|check|dep|tables|tablegroups|notes|schemas|partition|clustering|sort|static|polymorphic)$/i;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** where a line starts: plain code, inside a block comment, or inside a ''' string; the [ ] depth */
export interface LineState { mode: 0 | 1 | 2; depth: number }
const CODE: LineState = { mode: 0, depth: 0 };

/** One line's HTML and the state the next line starts in. */
export function highlightLine(line: string, start: LineState): { html: string; end: LineState } {
  let out = '', i = 0, depth = start.depth, lineWords = 0, lineFirst = '';
  const span = (cls: string, text: string) => { if (text) out += `<span class="dh-${cls}">${esc(text)}</span>`; };
  // the rest of a block comment or ''' string from the line before
  if (start.mode) {
    const close = line.indexOf(start.mode === 1 ? '*/' : "'''");
    if (close < 0) { span(start.mode === 1 ? 'c' : 's', line); return { html: out, end: { mode: start.mode, depth } }; }
    i = close + (start.mode === 1 ? 2 : 3);
    span(start.mode === 1 ? 'c' : 's', line.slice(0, i));
  }
  while (i < line.length) {
    const c = line[i], rest = line.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\/\/.*/.exec(rest))) { span('c', m[0]); break; }
    if (rest.startsWith('/*')) {
      const close = rest.indexOf('*/', 2);
      if (close < 0) { span('c', rest); return { html: out, end: { mode: 1, depth } }; }
      span('c', rest.slice(0, close + 2)); i += close + 2; continue;
    }
    if (rest.startsWith("'''")) {
      const close = rest.indexOf("'''", 3);
      if (close < 0) { span('s', rest); return { html: out, end: { mode: 2, depth } }; }
      span('s', rest.slice(0, close + 3)); i += close + 3; lineWords++; continue;
    }
    if ((m = /^'(?:[^'\\]|\\.)*'?/.exec(rest))) { span('s', m[0]); i += m[0].length; lineWords++; continue; }
    if ((m = /^"(?:[^"\\]|\\.)*"?/.exec(rest))) { span(lineWords === 1 && depth === 0 && !KW.test(lineFirst) ? 't' : 'q', m[0]); i += m[0].length; lineWords++; continue; }
    if ((m = /^`[^`]*`?/.exec(rest))) { span('x', m[0]); i += m[0].length; continue; }
    if ((m = /^#[0-9a-fA-F]{3,8}\b/.exec(rest))) { span('n', m[0]); i += m[0].length; continue; }
    if ((m = /^-?\d+(\.\d+)?/.exec(rest)) && !/[\p{L}_]/u.test(line[i - 1] ?? '')) { span('n', m[0]); i += m[0].length; continue; }
    if ((m = /^[\p{L}_$][\p{L}\p{N}_$]*/u.exec(rest))) {
      const w = m[0];
      if (depth > 0 && SETTING.test(w)) span('k2', w);
      else if (depth === 0 && lineWords === 0 && KW.test(w)) span('k', w);
      else if (depth === 0 && lineWords === 1 && !KW.test(lineFirst) && /^\s+$/.test(line.slice(i - 1, i))) span('t', w);
      else out += esc(w);
      if (lineWords === 0) lineFirst = w;
      if (depth === 0) lineWords++;
      i += w.length; continue;
    }
    if (c === '[') depth++;
    if (c === ']') depth = Math.max(0, depth - 1);
    if ((m = /^(->|<-|<>|[<>]|-(?=\s))/.exec(rest)) && depth === 0) { span('o', m[0]); i += m[0].length; continue; }
    if (c === '{' || c === '}' || c === '[' || c === ']') { span('p', c); i++; continue; }
    out += esc(c); i++;
  }
  return { html: out, end: { mode: 0, depth } };
}

/** The whole text as coloured HTML (exports and tests; the editor uses DbmlHighlighter). */
export function highlightDbml(src: string): string {
  let state = CODE;
  return src.split('\n').map((line) => { const r = highlightLine(line, state); state = r.end; return r.html; }).join('\n') + '\n';
}

/** Incremental colouring: `update` with the new text, then ask for the lines on screen. */
export class DbmlHighlighter {
  private text = '';
  /** offset where each line starts */
  private starts: number[] = [0];
  /** state at the start of line i, known for i < states.length */
  private states: LineState[] = [CODE];
  /** HTML of line i, when made */
  private html: (string | undefined)[] = [];

  update(text: string) {
    if (text === this.text) return;
    const old = this.text;
    let i = 0;
    const n = Math.min(old.length, text.length);
    while (i < n && old.charCodeAt(i) === text.charCodeAt(i)) i++;
    // the line the first difference is on: lines before it, and the state it starts in, are unchanged
    let lo = 0, hi = this.starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.starts[mid] <= i) lo = mid; else hi = mid - 1; }
    this.text = text;
    const starts = [0];
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
    this.starts = starts;
    this.states.length = Math.min(this.states.length, lo + 1);
    this.html.length = Math.min(this.html.length, lo);
  }
  get lineCount() { return this.starts.length; }
  private line(i: number) { return this.text.slice(this.starts[i], i + 1 < this.starts.length ? this.starts[i + 1] - 1 : this.text.length); }
  /** HTML of lines [from, to) */
  lines(from: number, to: number): string[] {
    to = Math.min(to, this.starts.length);
    from = Math.max(0, Math.min(from, to));
    // states up to `from`: scanned (no HTML kept for lines off screen)
    for (let k = this.states.length - 1; k < from; k++) this.states[k + 1] = highlightLine(this.line(k), this.states[k]).end;
    const out: string[] = [];
    for (let k = from; k < to; k++) {
      let h = this.html[k];
      if (h === undefined || this.states.length <= k + 1) {
        const r = highlightLine(this.line(k), this.states[k]);
        h = r.html; this.html[k] = h; this.states[k + 1] = r.end;
      }
      out.push(h);
    }
    return out;
  }
}
