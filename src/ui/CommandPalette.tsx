/** Ctrl+K command palette: run commands, jump to shapes/pages, insert from the library. */
import { shapeAllowed, useServerConfig } from '../state/config';
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import { prettyKeys } from '../core/shortcuts';
import { SHAPES } from '../core/shapes';
import * as A from '../state/actions';
import { COMMANDS, registry } from '../state/commands';
import { currentPage, useEditor } from '../state/store';
import { Icon } from './Icon';

const st = () => useEditor.getState();
const close = () => st().set({ dialog: null });

interface Item { key: string; kind: 'command' | 'page' | 'node' | 'shape'; label: string; hint?: string; icon?: string; run(): void }

function score(label: string, q: string): number {
  const l = label.toLowerCase();
  if (l === q) return 100;
  if (l.startsWith(q)) return 80 - l.length * .1;
  const at = l.indexOf(q);
  if (at >= 0) return 50 - at * .5 - l.length * .1;
  // all query words somewhere?
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => l.includes(w))) return 30;
  return -1;
}

export function CommandPalette() {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const s = useEditor();
  const shapeRules = useServerConfig((c) => c.shapes);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const seen = new Set<string>();
    for (const sc of registry.list) {
      if (seen.has(sc.id) || !COMMANDS[sc.id] || sc.id === 'palette') continue;
      seen.add(sc.id);
      out.push({ key: 'c:' + sc.id, kind: 'command', label: t(sc.label), hint: sc.keys ? prettyKeys(sc.keys) : t(sc.group), run: COMMANDS[sc.id] });
    }
    for (const p of s.doc.pages) out.push({
      key: 'p:' + p.id, kind: 'page', label: p.name, hint: t('Go to page'), icon: 'doc',
      run: () => st().set({ pageId: p.id, selection: new Set() })
    });
    for (const n of currentPage(s).nodes) {
      const title = n.text.title?.trim();
      if (!title) continue;
      out.push({
        key: 'n:' + n.id, kind: 'node', label: title, hint: t('Select shape'), icon: 'target',
        run: () => { st().set({ selection: new Set([n.id]) }); A.zoomSelection(); }
      });
    }
    for (const def of SHAPES) if (shapeAllowed(def.type)) out.push({
      key: 's:' + def.type, kind: 'shape', label: def.name, hint: t('Insert') + ' · ' + t(def.group), icon: def.icon,
      run: () => { const n = A.addShape(def.type); if (n) st().set({ selection: new Set([n.id]) }); }
    });
    return out;
  }, [s.doc, s.pageId, shapeRules]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) {
      // empty query: commands first, then pages
      return items.filter((i) => i.kind === 'command' || i.kind === 'page').slice(0, 14);
    }
    const kindBoost = { command: 8, node: 6, page: 5, shape: 0 } as const;
    return items
      .map((i) => ({ i, v: Math.max(score(i.label, query), score(i.label + ' ' + (i.hint ?? ''), query) - 5) }))
      .filter((x) => x.v >= 0)
      .sort((a, b) => (b.v + kindBoost[b.i.kind]) - (a.v + kindBoost[a.i.kind]))
      .slice(0, 14)
      .map((x) => x.i);
  }, [items, q]);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => { setSel(0); }, [q]);
  useEffect(() => {
    listRef.current?.querySelector('.cp-row.on')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);

  const pick = (item: Item | undefined) => { if (!item) return; close(); item.run(); };

  return (
    <div className="scrim cp-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="cp" role="dialog" aria-label={t('Command palette')}>
        <div className="cp-top">
          <Icon name="search" size={16} />
          <input
            ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false}
            placeholder={t('Type a command, shape, page or element name…')}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((v) => Math.min(v + 1, shown.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((v) => Math.max(v - 1, 0)); }
              else if (e.key === 'Enter') { e.preventDefault(); pick(shown[sel]); }
              else if (e.key === 'Escape') { e.preventDefault(); close(); }
            }}
          />
          <span className="muted small">esc</span>
        </div>
        <div className="cp-list" ref={listRef}>
          {shown.length === 0 && <div className="cp-empty muted">{t('Nothing matches')} “{q}”.</div>}
          {shown.map((item, idx) => (
            <button
              key={item.key} type="button"
              className={'cp-row' + (idx === sel ? ' on' : '')}
              onPointerEnter={() => setSel(idx)}
              onClick={() => pick(item)}
            >
              {item.icon ? <Icon name={item.icon} size={15} /> : <span className="cp-dot" />}
              <span className="cp-label">{item.label}</span>
              <span className="cp-hint muted">{item.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
