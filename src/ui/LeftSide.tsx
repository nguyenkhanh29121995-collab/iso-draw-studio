import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SideDock } from './DockMenu';
import { orgAssetData, useOrg, type OrgLibraryData } from '../state/org';
import { EmptyState } from './EmptyState';
import { useAnyTemplate, useServerConfig, useShapeFilter } from '../state/config';
import { t } from '../i18n';
import { prettyKeys } from '../core/shortcuts';
import { SHAPE_GROUPS, SHAPES, type ShapeDef } from '../core/shapes';
import * as A from '../state/actions';
import { registry } from '../state/commands';
import { currentPage, useEditor, type LeftTab, type Tool } from '../state/store';
import { LayersPanel } from './LayersPanel';
import { Loading } from './Loading';
// v1.36: downloaded when the Comments tab is opened
const CommentsPanel = lazy(() => import('./Comments').then((m) => ({ default: m.CommentsPanel })));
import { Section } from './controls';
import { Icon, ShapeThumb } from './Icon';

const TOOLS: [Tool, string, string, string][] = [
  ['select', 'cursor', 'Select', 'tool:select'], ['rect', 'square', 'Rectangle (drag to size)', 'tool:rect'], ['diamond', 'diamond', 'Diamond', 'tool:diamond'],
  ['text', 'text', 'Text', 'tool:text'], ['connect', 'connector', 'Connector', 'tool:connect'], ['freehand', 'brush', 'Freehand (draw on canvas)', ''], ['container', 'frame', 'Frame / container', 'tool:container'], ['image', 'image', 'Image', ''], ['comment', 'comment', 'Comment (click a shape or the canvas)', 'tool:comment']
];

/** Which library shape each drawing tool creates (mirrors the canvas controller). */
const TOOL_SHAPE: Partial<Record<Tool, string>> = { rect: 'rounded', diamond: 'diamond', ellipse: 'ellipse', text: 'text', container: 'container' };

export function ToolRail() {
  const feat = useServerConfig((s) => s.features);
  const anyTemplate = useAnyTemplate(useOrg((s) => s.assets.filter((a) => a.kind === 'template').length));
  const allowed = useShapeFilter();
  const tool = useEditor((s) => s.tool), set = useEditor((s) => s.set), leftOpen = useEditor((s) => s.leftOpen), mode = useEditor((s) => s.mode), rightOpen = useEditor((s) => s.rightOpen);
  const leftTab = useEditor((s) => s.leftTab);
  // v1.28 (C5): one button per left-panel tab; a second click closes the panel
  const toggleLeft = (tab: LeftTab) => set(leftOpen && leftTab === tab ? { leftOpen: false } : { leftOpen: true, leftTab: tab });
  const readOnly = useEditor((s) => s.readOnly);
  const k = (id: string) => { const x = id && registry.keysFor(id); return x ? ` (${prettyKeys(x)})` : ''; };
  return (
    <nav className="rail" aria-label={t('Tools')}>
      {TOOLS.filter(([tool]) => !TOOL_SHAPE[tool] || allowed(TOOL_SHAPE[tool]!)).map(([tl, icon, label, id]) => <button key={tl} type="button" disabled={readOnly && tl !== 'select'} className={'rb' + (tool === tl ? ' on' : '')} title={t(label) + k(id)} aria-label={t(label)} aria-pressed={tool === tl} onClick={() => set({ tool: tl })}><Icon name={icon} size={20} /></button>)}
      <span className="rail-sep" aria-hidden="true" />
      {feat.mode3d && <button type="button" className={'rb toggle' + (mode === '3d' ? ' on' : '')} title={t('Toggle 3D') + k('toggle3d')} aria-label={t('Toggle 3D')} aria-pressed={mode === '3d'} onClick={A.toggleMode}><Icon name="cube" size={20} /></button>}
      <button type="button" className={'rb toggle lib-toggle' + (leftOpen && leftTab === 'shapes' ? ' on' : '')} title={t('Shape library')} aria-label={t('Shape library')} aria-pressed={leftOpen && leftTab === 'shapes'} onClick={() => toggleLeft('shapes')}><Icon name="grid" size={20} /></button>
      <button type="button" className={'rb toggle layers-toggle' + (leftOpen && leftTab === 'layers' ? ' on' : '')} title={t('Layers') + k('layers')} aria-label={t('Layers')} aria-pressed={leftOpen && leftTab === 'layers'} onClick={() => toggleLeft('layers')}><Icon name="layers" size={20} /></button>
      <button type="button" className={'rb toggle inspector-toggle' + (rightOpen ? ' on' : '')} title={t('Inspector')} aria-label={t('Toggle inspector')} aria-controls="format-panel" aria-expanded={rightOpen} onClick={() => set({ rightOpen: !rightOpen })}><Icon name="sliders" size={20} /></button>
      <span className="grow" />
      {anyTemplate && <button type="button" className="rb rb-aux" title={t('Templates')} aria-label={t('Templates')} disabled={readOnly} onClick={() => set({ dialog: 'templates' })}><Icon name="file" size={20} /></button>}
      {feat.userGuide && <button type="button" className="rb rb-aux" title={t('User guide')} aria-label={t('User guide')} onClick={() => set({ dialog: 'guide' })}><Icon name="book" size={20} /></button>}
      <button type="button" className="rb rb-aux rb-keys" title={t('Keyboard shortcuts') + k('help')} aria-label={t('Keyboard shortcuts')} onClick={() => set({ dialog: 'shortcuts' })}><Icon name="help" size={20} /></button>
      <button type="button" className="rb rb-aux" title={t('Settings')} aria-label={t('Settings')} onClick={() => set({ dialog: 'settings' })}><Icon name="settings" size={20} /></button>
    </nav>
  );
}

/** v1.28 (C5): the left panel holds the shape library, the page's layers and its comments as tabs,
 *  so the Format panel on the right gets the whole height. */
export function LeftPanel() {
  const feat = useServerConfig((s) => s.features);
  const tab = useEditor((s) => s.leftTab), set = useEditor((s) => s.set);
  const unresolved = useEditor((s) => (currentPage(s).comments ?? []).filter((c) => !c.resolved).length);
  const cur: LeftTab = tab === 'comments' && !feat.comments ? 'layers' : tab;
  const pick = (leftTab: LeftTab) => set({ leftTab });
  return (
    <aside className={'lib lib-tab-' + cur} aria-label={t('Left panel')}>
      <div className="panel-h lib-head">
        <div className="tabs sm lib-tabs" role="tablist" aria-label={t('Left panel')}>
          <button type="button" role="tab" aria-selected={cur === 'shapes'} className={cur === 'shapes' ? 'on' : ''} onClick={() => pick('shapes')}>{t('Shapes')}</button>
          <button type="button" role="tab" aria-selected={cur === 'layers'} className={cur === 'layers' ? 'on' : ''} onClick={() => pick('layers')}>{t('Layers')}</button>
          {feat.comments && <button type="button" role="tab" aria-selected={cur === 'comments'} className={cur === 'comments' ? 'on' : ''} onClick={() => pick('comments')}>{t('Comments')}{unresolved > 0 && <span className="badge-n">{unresolved}</span>}</button>}
        </div>
        <SideDock panel="left" />
        <button type="button" className="ib" aria-label={t(cur === 'shapes' ? 'Close shapes' : 'Close panel')} onClick={() => set({ leftOpen: false })}><Icon name="close" size={16} /></button>
      </div>
      {cur === 'shapes' ? <ShapeLibrary /> : cur === 'layers' ? <LayersPanel /> : <Suspense fallback={<Loading rows={3} />}><CommentsPanel /></Suspense>}
    </aside>
  );
}

function ShapeLibrary() {
  const feat = useServerConfig((s) => s.features);
  const q = useEditor((s) => s.libraryQuery), cat = useEditor((s) => s.libraryCategory), set = useEditor((s) => s.set), libs = useEditor((s) => s.doc.libraries);
  // read-only (view-only share, maintenance): the whole library shows as it is but nothing can be picked
  const readOnly = useEditor((s) => s.readOnly && !s.present);
  const sections = useEditor((s) => s.librarySections);
  const scrollTop = useEditor((s) => s.libraryScrollTop);
  const scroll = useRef<HTMLDivElement>(null);
  const applied = useRef(0);
  useLayoutEffect(() => {
    // v1.39: reading scrollTop lays out the whole page at once; at start-up (nothing to restore) that cost
    // ~130 ms in the middle of the first render. Only touch it when there is a position to put back.
    const el = scroll.current;
    if (!el || (scrollTop <= 1 && applied.current <= 1)) return;
    applied.current = scrollTop;
    if (Math.abs(el.scrollTop - scrollTop) > 1) el.scrollTop = scrollTop;
  }, [scrollTop]); // also restore when returning to a page while Shapes remains open
  const setSection = (key: string, open: boolean) => set({ librarySections: { ...useEditor.getState().librarySections, [key]: open } });
  // shapes an admin turned off (Admin → Shapes) are not offered at all
  const allowed = useShapeFilter();
  const available = useMemo(() => SHAPES.filter((d) => allowed(d.type)), [allowed]);
  const groups = useMemo(() => {
    const qq = q.trim().toLowerCase();
    const list = available.filter((d) => (cat === 'all' || d.category.includes(cat)) && (!qq || (d.name + ' ' + t(d.name) + ' ' + d.type + ' ' + d.group + ' ' + t(d.group)).toLowerCase().includes(qq)));
    return SHAPE_GROUPS.map((g) => [g, list.filter((d) => d.group === g)] as const).filter(([, l]) => l.length);
  }, [q, cat, available]);
  const orgLibs = useOrg((s) => s.assets).filter((a) => a.kind === 'library');
  const libInput = useRef<HTMLInputElement>(null);
  const svgInput = useRef<HTMLInputElement>(null);
  return (
    <section className="lib-shapes" aria-label={t('Shapes')}>
      <fieldset className="frz" disabled={readOnly}>
      <label className="search"><Icon name="search" size={16} /><input placeholder={t('Search {n} shapes…', { n: available.length })} value={q} onChange={(e) => set({ libraryQuery: e.target.value })} aria-label={t('Search shapes')} /></label>
      <div className="chips">
        {(['all', 'flowchart', 'architecture', 'general'] as const).map((c) => <button key={c} type="button" className={cat === c ? 'on' : ''} onClick={() => set({ libraryCategory: c })}>{c === 'all' ? t('All') : t(c[0].toUpperCase() + c.slice(1))}</button>)}
      </div>
      <div className="lib-scroll" ref={scroll} onScroll={(e) => { const top = e.currentTarget.scrollTop; if (Math.abs(top - useEditor.getState().libraryScrollTop) > 1) set({ libraryScrollTop: top }); }}>
        {groups.map(([g, list], i) => (
          <Section key={g} title={`${t(g)} (${list.length})`} open={sections[`group:${g}`] ?? (!!q || i < 4)} onOpenChange={(open) => setSection(`group:${g}`, open)}>
            <div className="items">{list.map((d) => <ShapeItem key={d.type} d={d} />)}</div>
          </Section>
        ))}
        {!available.length ? <EmptyState art="search" title={t('No shapes available')}>{t('The administrator has turned the shape library off for your account. Shapes already in your diagrams still work.')}</EmptyState>
          : !groups.length && <EmptyState art="search" title={`${t('No shapes match')} “${q}”`}>{t('Try a shorter word, or search in English (e.g. “server”, “database”).')}</EmptyState>}
        {orgLibs.map((a) => <OrgLibrarySection key={a.id} id={a.id} name={a.name} count={a.items}
          open={sections[`org:${a.id}`] ?? false} onOpenChange={(open) => setSection(`org:${a.id}`, open)} />)}
        {libs.map((lib) => (
          (lib.id === 'scratchpad' && !feat.scratchpad) ? null : <Section key={lib.id} title={lib.id === 'scratchpad' ? t('Scratchpad') : lib.id === 'custom' ? t('My shapes') : lib.name} open={sections[`library:${lib.id}`] ?? true} onOpenChange={(open) => setSection(`library:${lib.id}`, open)} right={<>
            {lib.id === 'scratchpad' && <button type="button" className="ib" title={t('Add selection to scratchpad')} aria-label={t('Add selection to scratchpad')} onClick={A.addToScratchpad}><Icon name="plus" size={16} /></button>}
            {lib.items.length > 0 && <button type="button" className="ib" title={t('Export library (Shift+click: draw.io format)')} aria-label={t('Export library {name}', { name: lib.name })} onClick={(e) => A.exportLibrary(lib.id, e.shiftKey ? 'drawio' : 'json')}><Icon name="download" size={15} /></button>}
            {lib.id !== 'scratchpad' && <button type="button" className="ib" title={t('Remove library')} aria-label={t('Remove library {name}', { name: lib.name })} onClick={() => A.removeLibrary(lib.id)}><Icon name="close" size={15} /></button>}
          </>}>
            {lib.items.length ? <div className="items">{lib.items.map((it) => (
              <div key={it.id} className="item scratch">
                <button type="button" className="item-b" onClick={() => A.insertLibraryItem(lib.id, it.id)} title={t('Insert')}>
                  {it.thumb ? <img src={it.thumb} alt="" width={44} height={40} /> : <ShapeThumb geom="box" fill="#ece6fa" />}<span>{it.name}</span>
                </button>
                <button type="button" className="x" aria-label={t('Remove {name}', { name: it.name })} onClick={() => A.removeLibraryItem(lib.id, it.id)}>×</button>
              </div>
            ))}</div> : <p className="muted pad">{t('Select shapes and press + to save them here for reuse.')}</p>}
          </Section>
        ))}
        {feat.scratchpad && !libs.some((l) => l.id === 'scratchpad') && <Section title={t('Scratchpad')} open={sections['library:scratchpad'] ?? true} onOpenChange={(open) => setSection('library:scratchpad', open)} right={<button type="button" className="ib" title={t('Add selection to scratchpad')} aria-label={t('Add selection to scratchpad')} onClick={A.addToScratchpad}><Icon name="plus" size={16} /></button>}><p className="muted pad">{t('Select shapes and press + to save them here for reuse.')}</p></Section>}
        {feat.customShapes && <div className="acts pad"><button type="button" className="btn sm" onClick={() => libInput.current?.click()}><Icon name="upload" size={14} /> {t('Import library…')}</button>
          <button type="button" className="btn sm" title={t('SVG/PNG files become shapes in “My shapes”')} onClick={() => svgInput.current?.click()}><Icon name="image" size={14} /> {t('Add SVG shapes…')}</button>
          <input ref={libInput} type="file" hidden accept=".json,.xml,.drawiolib,.mxlibrary" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) await A.importLibrary(f).catch((err) => useEditor.getState().notify(err.message)); }} />
          <input ref={svgInput} type="file" hidden multiple accept=".svg,image/svg+xml,image/png,image/jpeg,image/webp,image/gif" onChange={async (e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; if (fs.length) await A.importShapeFiles(fs).catch((err) => useEditor.getState().notify(err.message)); }} /></div>}
      </div>
      </fieldset>
    </section>
  );
}

/** A shape library the organisation published: items load when the section is first opened. */
function OrgLibrarySection({ id, name, count, open, onOpenChange }: { id: string; name: string; count: number; open: boolean; onOpenChange(open: boolean): void }) {
  const [items, setItems] = useState<OrgLibraryData['items'] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open || items) return;
    orgAssetData<OrgLibraryData>(id).then((d) => setItems(d.items)).catch((e: Error) => setErr(e.message));
  }, [open, id, items]);
  return <Section title={`${name} (${count})`} open={open} onOpenChange={onOpenChange} right={<span className="tagchip org-chip" title={t('Published by your organisation')}>{t('Org')}</span>}>
    {err ? <p className="err small pad">{err}</p> : !items ? <p className="muted small pad">{t('Loading…')}</p> : <div className="items">{items.map((it) => (
      <div key={it.id} className="item scratch">
        <button type="button" className="item-b" onClick={() => void A.insertOrgLibraryItem(id, it.id).catch((e: Error) => useEditor.getState().notify(e.message))} title={t('Insert')}>
          {it.thumb ? <img src={it.thumb} alt="" width={44} height={40} /> : <ShapeThumb geom="box" fill="#ece6fa" />}<span>{it.name}</span>
        </button>
      </div>
    ))}</div>}
  </Section>;
}

function ShapeItem({ d }: { d: ShapeDef }) {
  const drag = useRef<{ x: number; y: number; ghost?: HTMLElement; id: number } | null>(null);
  // the drag ghost lives on <body>: make sure it can never be left behind (re-render, lost capture,
  // release outside); a shape previewed on the canvas is taken away again unless it was dropped
  const endDrag = () => { drag.current?.ghost?.remove(); drag.current = null; A.cancelNewShape(); };
  useEffect(() => {
    const up = () => { if (drag.current?.ghost) setTimeout(endDrag, 0); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && drag.current?.ghost) { e.preventDefault(); e.stopPropagation(); endDrag(); } };
    addEventListener('pointerup', up, true); addEventListener('blur', endDrag); addEventListener('keydown', key, true);
    return () => { removeEventListener('pointerup', up, true); removeEventListener('blur', endDrag); removeEventListener('keydown', key, true); endDrag(); };
  }, []);
  return (
    <button type="button" className="item" title={t('{name} — click to add, drag onto the canvas', { name: t(d.name) })}
      onPointerDown={(e) => { if (e.button) return; drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId }; }}
      onPointerMove={(e) => {
        const g = drag.current; if (!g || g.id !== e.pointerId) return;
        if (!g.ghost) {
          if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < 8) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          // off the canvas: the library thumbnail follows the pointer
          g.ghost = document.createElement('div'); g.ghost.className = 'ghost shape-ghost';
          const thumb = e.currentTarget.querySelector('svg, img')?.cloneNode(true);
          if (thumb) g.ghost.appendChild(thumb);
          g.ghost.appendChild(document.createElement('span')).textContent = t(d.name);
          document.body.appendChild(g.ghost);
        }
        g.ghost.style.transform = `translate(${e.clientX + 10}px, ${e.clientY + 10}px)`;
        // over the canvas: the real shape is drawn where it will land
        const onCanvas = A.dragNewShape(d.type, e.clientX, e.clientY, e.altKey);
        g.ghost.classList.toggle('on-canvas', onCanvas);
      }}
      onPointerUp={(e) => {
        const g = drag.current; drag.current = null; if (!g) return;
        if (!g.ghost) { A.addShape(d.type); return; }
        g.ghost.remove();
        if (A.overCanvas(e.clientX, e.clientY)) { A.dragNewShape(d.type, e.clientX, e.clientY, e.altKey); A.dropNewShape(); }
        else A.cancelNewShape();
      }}
      onPointerCancel={endDrag}
      onLostPointerCapture={() => { if (drag.current?.ghost) setTimeout(endDrag, 0); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); A.addShape(d.type); } }}>
      <ShapeThumb geom={d.geom} fill={d.fill} stroke={d.stroke} icon={d.icon} poly={d.poly} />
      <span>{t(d.name)}</span>
    </button>
  );
}
