/** Minimal, dependency-free XML reader/writer (enough for draw.io files; works in browser, worker and Node). */
export interface XNode { tag: string; attrs: Record<string, string>; children: XNode[]; text: string; parent?: XNode }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') { const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return isFinite(cp) ? String.fromCodePoint(cp) : m; }
    return ENT[e] ?? m;
  });
}
export const escAttr = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;');
export const escText = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function parseXml(src: string): XNode {
  const root: XNode = { tag: '#root', attrs: {}, children: [], text: '' };
  let cur = root, i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { cur.text += decodeEntities(src.slice(i)); break; }
    if (lt > i) cur.text += decodeEntities(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt); i = e < 0 ? n : e + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt); cur.text += src.slice(lt + 9, e < 0 ? n : e); i = e < 0 ? n : e + 3; continue; }
    if (src[lt + 1] === '?' || src[lt + 1] === '!') { const e = src.indexOf('>', lt); i = e < 0 ? n : e + 1; continue; }
    if (src[lt + 1] === '/') {
      const e = src.indexOf('>', lt), tag = src.slice(lt + 2, e).trim();
      if (cur.tag !== tag) throw new Error(`XML: unexpected </${tag}> (expected </${cur.tag}>)`);
      cur = cur.parent!; i = e + 1; continue;
    }
    // element start
    let j = lt + 1;
    while (j < n && !/[\s/>]/.test(src[j])) j++;
    const el: XNode = { tag: src.slice(lt + 1, j), attrs: {}, children: [], text: '', parent: cur };
    const re = /\s*([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')|\s*(\/?)>/y;
    re.lastIndex = j;
    let selfClose = false, closed = false;
    for (;;) {
      const m = re.exec(src);
      if (!m) { // tolerate attributes without values / whitespace
        const k = src.indexOf('>', re.lastIndex); if (k < 0) throw new Error('XML: unterminated tag'); selfClose = src[k - 1] === '/'; re.lastIndex = k + 1; closed = true; break;
      }
      if (m[1]) el.attrs[m[1]] = decodeEntities(m[3] ?? m[4] ?? '');
      else { selfClose = m[5] === '/'; closed = true; break; }
    }
    if (!closed) throw new Error('XML: unterminated tag');
    i = re.lastIndex;
    cur.children.push(el);
    if (!selfClose) cur = el;
  }
  if (cur !== root) throw new Error(`XML: unclosed <${cur.tag}>`);
  return root;
}

export function findAll(n: XNode, tag: string, out: XNode[] = []): XNode[] {
  for (const c of n.children) { if (c.tag === tag) out.push(c); findAll(c, tag, out); }
  return out;
}
export const first = (n: XNode, tag: string) => findAll(n, tag)[0];
