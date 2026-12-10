import { ancestorsOf } from './model';
import type { DiagramDocument, DiagramNode, DiagramPage } from './types';

const RE = /%([A-Za-z_][\w.-]{0,40})%/g;

/**
 * draw.io-style placeholders: `%key%` in a label is replaced by the shape's data property `key`,
 * else by the nearest container/group ancestor that defines it, else by a built-in
 * (%id%, %type%, %page%, %pagenumber%, %pagecount%, %project%, %date%, %time%).
 * Unknown keys are left as written; `%%` is a literal percent sign.
 */
export function resolvePlaceholders(text: string, n: DiagramNode, page: DiagramPage, doc?: DiagramDocument, now = new Date()): string {
  if (!text || text.indexOf('%') < 0) return text;
  const chain = [n, ...ancestorsOf(page, n.id)];
  const idx = doc ? doc.pages.findIndex((p) => p.id === page.id) : -1;
  const builtin: Record<string, string> = {
    id: n.id, type: n.type, page: page.name, pagenumber: String(idx + 1), pagecount: String(doc?.pages.length ?? 1),
    project: doc?.name ?? '', date: now.toLocaleDateString(), time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };
  return text.replace(/%%/g, '\u0000').replace(RE, (m, key: string) => {
    for (const x of chain) if (Object.prototype.hasOwnProperty.call(x.data, key)) return x.data[key];
    const k = key.toLowerCase();
    return Object.prototype.hasOwnProperty.call(builtin, k) ? builtin[k] : m;
  }).replace(/\u0000/g, '%');
}
export const hasPlaceholders = (t?: string) => !!t && /%[A-Za-z_][\w.-]*%/.test(t);
