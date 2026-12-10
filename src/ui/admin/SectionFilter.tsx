/** v1.34 — a search box for every admin section that has no list search of its own (Features, Limits,
 *  Security, Appearance, Maintenance, Integrations, Backup, Overview…). It hides the settings, cards and
 *  rows whose words do not match, and a whole group when nothing in it does — accents ignored, so
 *  "bao mat" finds "Bảo mật". Works on what the section shows, so a setting added later is found
 *  without being listed anywhere. */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { t } from '../../i18n';

export const foldText = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
/** every word of the query appears somewhere in the text */
export const matchesQuery = (text: string, q: string) => { const h = foldText(text); return foldText(q).split(/\s+/).filter(Boolean).every((w) => h.includes(w)); };

const ITEMS = '.ag-kid, .afield, .prow, .hcard, .acard, .stat, .kv > div, tbody tr, .shp-ov-row, .asub-body > .acts';
const GROUPS = '.ag, .acard-group, details';
const HIDE = 'data-sf-hide';

/** Hide what does not match inside `root`; returns how many items are still shown. */
export function applyFilter(root: HTMLElement, q: string): number {
  for (const el of root.querySelectorAll(`[${HIDE}]`)) el.removeAttribute(HIDE);
  if (!q.trim()) return -1;
  let shown = 0;
  const items = [...root.querySelectorAll<HTMLElement>(ITEMS)].filter((el) => !el.parentElement?.closest(ITEMS));
  const groupOf = (el: HTMLElement) => el.parentElement?.closest<HTMLElement>(GROUPS) ?? null;
  const headHit = new Map<HTMLElement, boolean>();
  const headMatches = (g: HTMLElement) => {
    if (!headHit.has(g)) { const h = g.querySelector<HTMLElement>(':scope > header, :scope > summary, :scope > h4, :scope > h5'); headHit.set(g, !!h && matchesQuery(h.textContent ?? '', q)); }
    return headHit.get(g)!;
  };
  for (const el of items) {
    let g = groupOf(el), viaHead = false;
    while (g && root.contains(g)) { if (headMatches(g)) { viaHead = true; break; } g = groupOf(g); }
    if (viaHead || matchesQuery(el.textContent ?? '', q)) shown++;
    else el.setAttribute(HIDE, '');
  }
  // a group with nothing left to show goes too (unless its own title matched)
  for (const g of [...root.querySelectorAll<HTMLElement>(GROUPS)].reverse()) {
    // a group found by its title counts as one result when it holds no settings of its own to count
    if (headMatches(g)) { if (!g.querySelector(ITEMS) && !g.parentElement?.closest(GROUPS)) shown++; continue; }
    const kids = [...g.querySelectorAll<HTMLElement>(ITEMS)];
    if (kids.length && kids.every((k) => !!k.closest(`[${HIDE}]`))) g.setAttribute(HIDE, '');
    else if (!kids.length && !matchesQuery(g.textContent ?? '', q)) g.setAttribute(HIDE, '');
  }
  return shown;
}

export function SectionFilter({ root, value, onChange, placeholder }: { root: RefObject<HTMLElement | null>; value: string; onChange: (q: string) => void; placeholder?: string }) {
  const [count, setCount] = useState(-1);
  const busy = useRef(false);
  useEffect(() => {
    const el = root.current; if (!el) return;
    const run = () => { if (busy.current) return; busy.current = true; try { setCount(applyFilter(el, value)); } finally { busy.current = false; } };
    run();
    if (!value.trim() || typeof MutationObserver === 'undefined') return;
    // content that arrives later (a lazy section, a list that loads) is filtered as it comes
    let raf = 0;
    const mo = new MutationObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(run); });
    mo.observe(el, { childList: true, subtree: true });
    return () => { mo.disconnect(); cancelAnimationFrame(raf); };
  }, [root, value]);
  useEffect(() => () => { const el = root.current; if (el) applyFilter(el, ''); }, [root]);
  return <div className="sec-filter">
    <input type="search" className="admin-search inline" value={value} placeholder={placeholder ?? t('Search this section…')} aria-label={t('Search this section')}
      onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); } }} />
    {value.trim() && <span className="muted small" role="status">{count > 0 ? t('{n} match(es)', { n: count }) : t('No matches.')}</span>}
  </div>;
}
