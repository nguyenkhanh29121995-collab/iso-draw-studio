import { tableRowsHeight, tableCapacity } from '../core/tableLayout';
import { SideDock } from './DockMenu';
import { Select } from './Select';
import { PHONE_LAYOUT } from './layout';
import { useAnyTemplate, useServerConfig, useShapeFilter } from '../state/config';
import { useOrg } from '../state/org';
import { t as tr } from '../i18n';
import { Components } from './Components';
import { FONTS } from '../core/fonts';
import { Loading } from './Loading';
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { typing, type Command } from '../core/history';
import { isPageFullyLocked } from '../core/layerLock';
import { boundsOf, isNodeLocked, pageBounds, uid, unionRect } from '../core/model';
import { moveNodes, moveToLayer as import_moveToLayer, resizeNode, setEdgeStyle, setPageProps as import_setPage, setStyle, setTextStyle, setTransform, updateEdges, updateNodes } from '../core/ops';
import { ICONS, iconsReady, iconsVersion, onIconsChange } from '../core/icons';
import { SHAPES, shapeDef } from '../core/shapes';
import type { ActionType, DiagramEdge, DiagramNode, DiagramPage, Id, NodeStyle, ShapeAnimation, TextStyle } from '../core/types';
import * as A from '../state/actions';
import { currentPage, history, useEditor, type InspectorTab } from '../state/store';
import { ColorRow, IconButton, LiveText, NumberField, Seg, Section, Slider, Swatches } from './controls';
import { Icon } from './Icon';
import { PopMenu } from './PopMenu';
import { ColorThemePicker } from './ColorThemes';
import { PAPER_LABEL, paperTiles, type PaperSetting, type PaperSize } from '../core/paper';
// v1.36: the Data and Issues tabs are downloaded when opened
const BindingsEditor = lazy(() => import('./DataBindings').then((m) => ({ default: m.BindingsEditor })));
const DataSource = lazy(() => import('./DataBindings').then((m) => ({ default: m.DataSource })));
const LiveDataSource = lazy(() => import('./DataBindings').then((m) => ({ default: m.LiveDataSource })));
const IssuesPanel = lazy(() => import('./IssuesPanel').then((m) => ({ default: m.IssuesPanel })));
const TabWait = () => <Loading inline />;

const st = () => useEditor.getState();
/** Continuous edits (sliders, colour pickers) become ONE history entry. */
function live(label: string, cmd: Command) { if (!history.inTransaction) st().begin(label); st().preview(cmd); }
function liveEnd() { if (history.inTransaction) st().commit(); }

export function RightPanel() {
  const open = useEditor((s) => s.rightOpen), sheet = useEditor((s) => s.mobileSheet), set = useEditor((s) => s.set);
  if (!open) return null;
  // v1.28 (C5): Layers and Comments moved to the left panel — the Format panel has the whole height
  return (
    <aside className={'side' + (sheet === 'inspector' ? ' sheet-inspector' : '')} aria-label={tr('Format panel')} id="format-panel">
      <div className="panel-h"><b>{tr('Format')}</b><span className="grow" /><SideDock panel="right" /><button type="button" className="ib" aria-label={tr('Close inspector')} onClick={() => {
        set({ rightOpen: false, mobileSheet: null });
        document.querySelector<HTMLElement>(matchMedia(PHONE_LAYOUT).matches ? '.mobile-format' : '.inspector-toggle')?.focus();
      }}><Icon name="close" size={16} /></button></div>
      <Inspector />
    </aside>
  );
}

function Inspector() {
  const feat = useServerConfig((s) => s.features);
  const doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId), selection = useEditor((s) => s.selection);
  const tab = useEditor((s) => s.inspectorTab), set = useEditor((s) => s.set);
  // view-only share or maintenance: every field shows its value but none can be changed
  const readOnly = useEditor((s) => s.readOnly);
  const page = currentPage({ doc, pageId });
  const nodes = useMemo(() => page.nodes.filter((n) => selection.has(n.id)), [page, selection]);
  const edges = useMemo(() => page.edges.filter((e) => selection.has(e.id)), [page, selection]);
  const locked = isPageFullyLocked(page) || nodes.some((n) => isNodeLocked(page, n)) || edges.some((edge) => page.layers.find((layer) => layer.id === edge.layerId)?.locked);
  const styleNodes = nodes.filter((n) => n.kind !== 'text' && n.kind !== 'group');
  const labelNodes = nodes.filter((n) => n.kind !== 'group');
  const tabs: [InspectorTab, string][] = [];
  if (nodes.length) {
    if (styleNodes.length) tabs.push(['style', 'Style']);
    if (labelNodes.length) tabs.push(['text', 'Text']);
    const details = nodes.length === 1 ? detailTab(nodes[0]) : undefined;
    if (details) tabs.push(['details', details]);
    tabs.push(['arrange', 'Arrange'], ['data', 'Data']);
    if (nodes.length === 1 && nodes[0].kind !== 'group') tabs.push(['actions', 'Actions'], ['animate', 'Animate']);
  } else if (edges.length) tabs.push(['style', 'Style'], ['text', 'Text'], ['data', 'Data']);
  else tabs.push(['style', 'Page'], ['data', 'Data']);
  if (!edges.length && (!nodes.length || nodes.length === 1)) tabs.push(['components', tr('Components')]);
  // v1.28 (C3): Issues checks the whole page, so it belongs to the page inspector; it stays while a
  // shape picked from the issue list is selected, so the list can be worked through
  if ((!nodes.length && !edges.length) || tab === 'issues') tabs.push(['issues', tr('Issues')]);
  // admin-configured inspector tabs (details follows the Style tab's switch)
  const tabGate: Partial<Record<InspectorTab, boolean>> = {
    style: feat.styleTab, text: feat.textTab, details: feat.styleTab, arrange: feat.arrangeTab,
    data: feat.dataTab, actions: feat.actionsTab, animate: feat.animateTab,
    components: feat.componentsTab, issues: feat.issuesTab,
  };
  const visibleTabs = tabs.filter(([id]) => tabGate[id] !== false);
  if (!visibleTabs.length) visibleTabs.push(tabs[0]);
  const cur = visibleTabs.some((t) => t[0] === tab) ? tab : visibleTabs[0][0];
  const strip = useRef<HTMLDivElement>(null);
  // v1.28 (C3): tabs that do not fit go into a "⋯" menu (priority order); the current tab always
  // stays visible. Hidden tabs stay in the DOM (absolutely placed) so their widths can be measured.
  const [overflow, setOverflow] = useState<InspectorTab[]>([]);
  const [tabMenu, setTabMenu] = useState<HTMLElement | null>(null);
  const tabSig = visibleTabs.map(([k]) => k).join('|');
  useLayoutEffect(() => {
    const list = strip.current; if (!list) return;
    const fit = () => {
      const btns = [...list.querySelectorAll<HTMLElement>(':scope > [role="tab"]')];
      const ids = btns.map((b) => b.dataset.tab as InspectorTab), widths = btns.map((b) => b.offsetWidth);
      const cs = getComputedStyle(list), gap = parseFloat(cs.columnGap) || 2;
      const avail = list.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const total = widths.reduce((a, w) => a + w + gap, -gap);
      let next: InspectorTab[] = [];
      if (total > avail + 0.5) {
        let budget = avail - 40 - gap; // the "⋯" button
        const at = ids.indexOf(cur), keep = new Set<number>();
        if (at >= 0) { keep.add(at); budget -= widths[at] + gap; }
        for (let i = 0; i < ids.length; i++) { if (i === at) continue; if (widths[i] + gap > budget) break; keep.add(i); budget -= widths[i] + gap; }
        next = ids.filter((_, i) => !keep.has(i));
      }
      setOverflow((old) => old.join() === next.join() ? old : next);
    };
    // v1.39: no measuring right here — that laid the page out in the middle of the first render. A new
    // ResizeObserver reports once after layout and before paint, so the tabs still never show unfitted.
    const ro = new ResizeObserver(fit); ro.observe(list);
    void document.fonts?.ready.then(fit);
    return () => ro.disconnect();
  }, [tabSig, cur]);
  return (
    <div className="insp">
      {nodes.length > 0 && (() => {
        // the shape's own lock (like the padlock in Layers); a locked layer or page is unlocked from there
        const own = nodes.every((n) => n.locked), layerLocked = !own && locked;
        return (
          <div className={'inspector-selection' + (own ? ' is-locked' : '')}>
            <Icon name={nodes.length === 1 ? nodes[0].icon ?? 'square' : 'layers'} size={19} />
            <div><strong>{nodes.length === 1 ? nodes[0].text.title || shapeDef(nodes[0].type).name : `${nodes.length} ${tr('shapes')}`}</strong><small>{nodes.length === 1 ? shapeDef(nodes[0].type).name : tr('Multiple selection')}{own ? ' · ' + tr('Locked') : ''}</small></div>
            <button type="button" className={'ib sel-lock' + (own ? ' on' : '')} disabled={layerLocked || readOnly} aria-pressed={own}
              title={layerLocked ? tr('The layer or page is locked — unlock it in Layers') : own ? tr('Unlock (Ctrl/⌘+L)') : tr('Lock: stop moving and editing (Ctrl/⌘+L)')}
              onClick={A.toggleLock}><Icon name={own ? 'lock' : 'unlock'} size={16} /></button>
          </div>
        );
      })()}
      <div className="tabs inspector-tabs" ref={strip} role="tablist" aria-label={tr('Inspector')}>
        {visibleTabs.map(([k, l]) => { const off = overflow.includes(k); return <button key={k} type="button" role="tab" data-tab={k} aria-selected={cur === k} aria-hidden={off || undefined} tabIndex={off ? -1 : undefined}
          className={(cur === k ? 'on' : '') + (off ? ' off' : '')} onClick={() => set({ inspectorTab: k })}>{tr(l)}</button>; })}
        {overflow.length > 0 && <button type="button" className="it-more" data-menu-toggle="" aria-haspopup="menu" aria-expanded={!!tabMenu}
          title={tr('More tabs')} aria-label={tr('More tabs')} onClick={(e) => setTabMenu(tabMenu ? null : e.currentTarget)}><Icon name="more" size={16} /><span className="it-count">{overflow.length}</span></button>}
      </div>
      {tabMenu && <PopMenu anchor={tabMenu} label={tr('More tabs')} onClose={() => setTabMenu(null)}
        items={visibleTabs.filter(([k]) => overflow.includes(k)).map(([k, l]) => ({ label: tr(l), radio: true, checked: cur === k, run: () => set({ inspectorTab: k }) }))} />}
      <div className="insp-b"><fieldset className="frz" disabled={readOnly}>
        {cur === 'issues' ? <Suspense fallback={<TabWait />}><IssuesPanel /></Suspense> : locked ? <div className="card lock-notice"><Icon name="lock" size={16} /><span>{isPageFullyLocked(page) ? tr('Page locked. Unlock it here or unlock a layer in Layers.') : tr('This shape is locked. Unlock it with the padlock above (or its layer in Layers) to edit it.')}</span>{isPageFullyLocked(page) && <button type="button" className="btn" onClick={() => st().run(import_setPage(page.id, { locked: false }))}>{tr('Unlock entire page')}</button>}</div> : <>
        {cur === 'components' && <Components key={nodes[0]?.id ?? doc.id} node={nodes[0]} />}
        {!nodes.length && !edges.length && (cur === 'data' ? (feat.dataBindings ? <Suspense fallback={<TabWait />}><DataSource key={doc.id} />{feat.liveData && <LiveDataSource key={doc.id + "live"} />}</Suspense> : <p className="muted small">{tr('Data bindings are disabled by the administrator.')}</p>) : cur === 'style' && <PagePanel />)}
        {styleNodes.length > 0 && cur === 'style' && <NodeStyleTab nodes={styleNodes} />}
        {labelNodes.length > 0 && cur === 'text' && <NodeTextTab nodes={labelNodes} />}
        {nodes.length === 1 && cur === 'details' && <ShapeDetails node={nodes[0]} />}
        {nodes.length > 0 && cur === 'arrange' && <ArrangeTab nodes={nodes} />}
        {nodes.length > 0 && cur === 'data' && <DataTab item={nodes[0]} kind="node" count={nodes.length} />}
        {nodes.length === 1 && cur === 'actions' && <ActionsEditor node={nodes[0]} />}
        {nodes.length === 1 && cur === 'animate' && <AnimationTab key={nodes[0].id} node={nodes[0]} />}
        {!nodes.length && edges.length > 0 && cur === 'style' && <EdgeStyleTab edges={edges} />}
        {!nodes.length && edges.length > 0 && cur === 'text' && <EdgeTextTab edge={edges[0]} />}
        {!nodes.length && edges.length > 0 && cur === 'data' && <DataTab item={edges[0]} kind="edge" count={edges.length} />}
        </>}
      </fieldset></div>
    </div>
  );
}

/* ---------------------------------------------------------------- page */

function PagePanel() {
  const feat = useServerConfig((s) => s.features);
  const anyTemplate = useAnyTemplate(useOrg((s) => s.assets.filter((a) => a.kind === 'template').length));
  const doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId), settings = useEditor((s) => s.settings);
  const page = currentPage({ doc, pageId });
  const run = useEditor((s) => s.run);
  return (
    <>
      <div className="card"><b>{page.name}</b><div className="muted">{page.nodes.filter((n) => n.kind !== 'group').length} {tr('shapes')} · {page.edges.length} {tr('connectors')} · {page.layers.length} {tr('layers')}</div></div>
      <div className="acts"><button type="button" className="btn" onClick={() => run(import_setPage(page.id, { locked: true }))}><Icon name="lock" size={14} /> {tr('Lock entire page')}</button></div>
      <Section title={tr('Page')}>
        <label className="field"><span>{tr('Name')}</span><input defaultValue={page.name} key={page.id + page.name} onBlur={(e) => A.renameCurrentPage(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} /></label>
        <div className="field"><span>{tr('Background')}</span><Swatches value={page.background.color} colors={['', '#ffffff', '#f6f3fd', '#eef8f1', '#eaf1fb', '#1c1b18']} onPick={(c) => run(import_setPage(page.id, { background: { ...page.background, color: c } }))} /></div>
        </Section>
      <Section title={tr('Paper size')}><PaperPanel page={page} /></Section>
      <Section title={tr('Colour theme')}>
        <ColorThemePicker pageId={page.id} />
        <p className="muted small">{tr('Recolours every shape and connector by role (compute, data, network…). Undo restores the previous colours.')}</p>
      </Section>
      <Section title={tr('Canvas')}>
        <label className="chk"><input type="checkbox" checked={settings.grid} onChange={(e) => st().setSettings({ grid: e.target.checked })} /><span>{tr('Show grid')}</span></label>
        <label className="chk"><input type="checkbox" checked={settings.snap} onChange={(e) => st().setSettings({ snap: e.target.checked })} /><span>{tr('Snap to grid (10 px)')}</span></label>
        <label className="chk"><input type="checkbox" checked={settings.guides} onChange={(e) => st().setSettings({ guides: e.target.checked })} /><span>{tr('Alignment guides & snap to shapes')}</span></label>
        <label className="chk"><input type="checkbox" checked={settings.flow} onChange={(e) => st().setSettings({ flow: e.target.checked })} /><span>{tr('Animate connector flow')}</span></label>
        {feat.rulers && <label className="chk"><input type="checkbox" checked={settings.rulers} onChange={(e) => st().setSettings({ rulers: e.target.checked })} /><span>{tr('Show rulers (2D)')}</span></label>}
        <p className="muted">{tr('Grid is a visual aid; snap works while dragging or drawing. Alignment guides appear when dragging near another shape. Connector flow applies to connections with “Animated packets” enabled; timeline preview controls the timing of tracked connections.')}</p>
        {feat.connectorFlow && page.edges.length > 0 && <div className="acts"><span className="muted">{page.edges.filter((edge) => edge.style.flow).length}/{page.edges.length} {tr('connectors enabled')}</span><button type="button" className="btn" disabled={page.edges.every((edge) => edge.style.flow)} onClick={() => run(setEdgeStyle(page.id, page.edges.map((edge) => edge.id), { flow: true }))}>{tr('Animate all connectors')}</button></div>}
      </Section>
      <Section title={tr('Quick actions')}>
        <div className="acts">
          <button type="button" className="btn" onClick={() => A.newPage()}>{tr('+ Blank page')}</button>
          {anyTemplate && <button type="button" className="btn" onClick={() => st().set({ dialog: 'templates' })}>{tr('From template')}</button>}
          {feat.importFiles && <button type="button" className="btn" onClick={() => st().set({ dialog: 'import' })}>{tr('Import Mermaid / CSV / SQL')}</button>}
          {feat.autoLayout && <button type="button" className="btn" onClick={() => void A.autoLayout()}>{tr('Auto layout')}</button>}
        </div>
      </Section>
      <Section title={tr('Tips')} defaultOpen={false}>
      <ul className="tips muted">
        <li>{tr('Drag shapes from the library, or pick a tool and drag on the canvas to size it.')}</li>
        <li>{tr('Hover a shape: drag a blue arrow to connect, click it to clone &amp; connect.')}</li>
        <li>{tr('Drag a connector’s body to bend it; drag its white ends to reconnect.')}</li>
      </ul>
      </Section>
    </>
  );
}

/** Icon size and position (also draggable on the canvas: the dashed square moves it, the corner
 *  dot resizes it). Offsets are in the block's own frame, so they turn with the block. */
function IconAdjust({ n, pid, ids }: { n: DiagramNode; pid: Id; ids: Id[] }) {
  const pct = Math.round((n.iconScale ?? 1) * 100);
  const moved = !!(n.iconOffsetX || n.iconOffsetY || (n.iconScale && n.iconScale !== 1));
  return <div className="icon-adjust">
    <label className="field"><span>{tr('Icon size')}</span>
      <span className="slider-row"><input type="range" min={30} max={400} step={5} value={pct} aria-label={tr('Icon size')}
        onChange={(e) => { const v = e.target.valueAsNumber / 100; live('Resize icon', updateNodes(pid, ids, (x) => { x.iconScale = v === 1 ? undefined : v; }, 'Resize icon')); }}
        onPointerUp={liveEnd} onKeyUp={liveEnd} onBlur={liveEnd} /><output>{pct}%</output></span></label>
    <div className="grid2">
      <NumberField label={tr('Icon X')} value={n.iconOffsetX ?? 0} suffix="px" onChange={(v) => st().run(updateNodes(pid, ids, (x) => { x.iconOffsetX = Math.round(v) || undefined; }, 'Move icon'))} />
      <NumberField label={tr('Icon Y')} value={n.iconOffsetY ?? 0} suffix="px" onChange={(v) => st().run(updateNodes(pid, ids, (x) => { x.iconOffsetY = Math.round(v) || undefined; }, 'Move icon'))} />
    </div>
    <div className="acts"><button type="button" className="btn sm" disabled={!moved}
      onClick={() => st().run(updateNodes(pid, ids, (x) => { x.iconOffsetX = undefined; x.iconOffsetY = undefined; x.iconScale = undefined; }, 'Reset icon'))}>{tr('Reset icon position & size')}</button></div>
    <p className="muted small">{tr('On the canvas: drag the dashed square to move the icon, drag its corner dot to resize it.')}</p>
  </div>;
}

/* ---------------------------------------------------------------- node style */

function NodeStyleTab({ nodes }: { nodes: DiagramNode[] }) {
  const n = nodes[0];
  const pid = st().pageId, ids = nodes.map((x) => x.id), s = n.style;
  const upd = (patch: Partial<NodeStyle>, liveMode = false) => (liveMode ? live('Change style', setStyle(pid, ids, patch)) : st().run(setStyle(pid, ids, patch)));
  const shape = nodes.length === 1;
  const is3D = useEditor((s) => s.mode === '3d');
  const supportsFill = nodes.every((x) => x.kind !== 'image');
  const supportsStroke = nodes.every((x) => shapeDef(x.type).geom !== 'sphere');
  const supportsCorner = nodes.every((x) => ['box', 'card', 'container', 'swimlane', 'table', 'server'].includes(shapeDef(x.type).geom));
  const supportsShadow = nodes.every((x) => !['container', 'swimlane'].includes(x.kind));
  const supportsDepth = nodes.every((x) => shapeDef(x.type).geom !== 'crowd');
  const supportsIcon = n.kind === 'shape' && !['crowd', 'actor'].includes(shapeDef(n.type).geom);
  return (
    <>
      {nodes.length > 1 && <div className="ih"><span className="chip">{tr('{n} selected', { n: nodes.length })}</span></div>}
      <Section title={tr('Block options')}>
        <div className="opt-grid">
          {([['rounded', 'Rounded'], ['shadow', 'Shadow'], ['glass', 'Glass'], ['sketch', 'Sketch'], ['multiple', 'Multiple']] as const).map(([k, l]) => {
            const on = k === 'rounded' ? s.rounded ?? (s.radius > 0 || ['card', 'pill'].includes(shapeDef(n.type).geom)) : !!s[k];
            return <label key={k} className="chk"><input type="checkbox" checked={on} onChange={(e) => upd(k === 'rounded' ? { rounded: e.target.checked, radius: e.target.checked ? Math.max(s.radius, 12) : 0 } : { [k]: e.target.checked } as Partial<NodeStyle>)} /><span>{tr(l)}</span></label>;
          })}
        </div>
        <div className="row2"><span className="lbl">{tr('Opacity')}</span><Slider label="Opacity" value={s.opacity * 100} min={10} max={100} step={1} onChange={(v) => upd({ opacity: v / 100 }, true)} onCommit={liveEnd} /><NumberField value={Math.round(s.opacity * 100)} onChange={(v) => upd({ opacity: Math.max(.1, Math.min(1, v / 100)) })} min={10} max={100} suffix="%" width={86} /></div>
      </Section>
      {supportsFill && <Section title={tr('Fill & colour')}>
        <ColorRow label="Fill" enabled={s.fillEnabled} onToggle={(v) => upd({ fillEnabled: v })} color={s.fill} onColor={(c) => upd({ fill: c })} percent={s.fillOpacity * 100} onPercent={(p) => upd({ fillOpacity: p / 100 })} />
        <Swatches value={s.fill} onPick={(c) => upd({ fill: c, fillEnabled: true })} />
        <label className="chk"><input type="checkbox" checked={s.gradient} onChange={(e) => upd({ gradient: e.target.checked })} /><span>{tr('Gradient (SVG export)')}</span></label>
        {s.gradient && <ColorRow label="To" color={s.gradientTo} onColor={(c) => upd({ gradientTo: c })} />}
      </Section>}
      {supportsFill && <Section title={tr('Colour theme')} defaultOpen={false}><ColorThemePicker pageId={pid} ids={ids} /></Section>}
      {supportsStroke && <Section title={tr('Stroke & line')}>
        <ColorRow label="Stroke" enabled={s.strokeEnabled} onToggle={(v) => upd({ strokeEnabled: v })} color={s.stroke} onColor={(c) => upd({ stroke: c })} extra={<NumberField value={s.strokeWidth} onChange={(v) => upd({ strokeWidth: v })} min={0} max={12} step={.5} suffix="px" width={78} />} />
        <div className="row2"><span className="lbl">{tr('Line')}</span><Seg small value={s.strokeDash} onChange={(v) => upd({ strokeDash: v })} options={[['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']]} /></div>
      </Section>}
      {supportsCorner && <Section title={tr('Corners')} defaultOpen={false}><div className="row2"><span className="lbl">{tr('Corner')}</span><Icon name="square" size={16} /><NumberField value={s.radius} onChange={(v) => upd({ radius: v })} min={0} max={200} suffix="px" width={110} /></div></Section>}
      {is3D && <Section title={tr('3D effects')}>
        {supportsShadow && <div className="row2"><label className="chk"><input type="checkbox" checked={s.shadow} onChange={(e) => upd({ shadow: e.target.checked })} /><span>{tr('Shadow')}</span></label></div>}
        {supportsDepth && <div className="row2"><span className="lbl">{tr('Depth')}</span><NumberField value={n.transform.depth} onChange={(v) => st().run(updateNodes(pid, ids, (x) => { x.transform = { ...x.transform, depth: v }; }, 'Depth'))} min={0} max={400} suffix="px" width={86} /></div>}
        {nodes.every((item) => ['box', 'card', 'ellipse', 'diamond', 'poly', 'cloud'].includes(shapeDef(item.type).geom)) && <NumberField label="Bevel" value={s.bevel ?? 0} min={0} max={24} suffix="px" onChange={(bevel) => upd({ bevel })} />}
        <div className="row2"><span className="lbl">{tr('Lift')}</span><Slider label="Elevation" value={n.transform.z} min={0} max={300} step={5} onChange={(v) => live('Elevation', updateNodes(pid, ids, (x) => { x.transform = { ...x.transform, z: v }; }))} onCommit={liveEnd} /><NumberField value={n.transform.z} onChange={(v) => st().run(updateNodes(pid, ids, (x) => { x.transform = { ...x.transform, z: Math.max(0, v) }; }, 'Elevation'))} min={0} suffix="px" width={78} /></div>
        <div className="row2"><label className="chk"><input type="checkbox" checked={s.glow} onChange={(e) => upd({ glow: e.target.checked })} /><span>{tr('Glow')}</span></label>{s.glow && <label className="swatch" style={{ background: s.glowColor }}><input type="color" value={s.glowColor} onChange={(e) => upd({ glowColor: e.target.value })} aria-label={tr('Glow colour')} /></label>}</div>
      </Section>}
      {is3D && nodes.every((x) => x.kind !== 'image') && <Section title={tr('Material')} defaultOpen={false}>
        <label className="field"><span>{tr('Surface')}</span><Select value={s.surface ?? 'matte'} onChange={(e) => upd({ surface: e.target.value as NodeStyle['surface'] })}>
          <option value="matte">{tr('Matte')}</option><option value="satin">{tr('Satin')}</option><option value="metal">{tr('Metal')}</option>
        </Select></label>
        <label className="field"><span>{tr('Lighting')}</span><Select value={s.lightResponse ?? 'lit'} onChange={(e) => upd({ lightResponse: e.target.value as NodeStyle['lightResponse'] })}>
          <option value="lit">{tr('Responsive')}</option><option value="unlit">{tr('Soft emissive')}</option>
        </Select></label>
      </Section>}
      {shape && (n.kind === 'shape') && <Section title={tr('Status & metrics')}>
        <Seg value={n.status ?? 'ok'} onChange={(v) => st().run(updateNodes(pid, ids, (x) => { x.status = v; }, 'Status'))} options={[['ok', '● Healthy'], ['down', '▲ Down']]} />
        <label className="chk"><input type="checkbox" checked={n.meter != null} onChange={(e) => st().run(updateNodes(pid, ids, (x) => { x.meter = e.target.checked ? 50 : null; }, 'Load meter'))} /><span>{tr('Load meter badge')}</span></label>
        {n.meter != null && <div className="row2"><Slider label="Load" value={n.meter} min={0} max={100} step={1} onChange={(v) => live('Load meter', updateNodes(pid, ids, (x) => { x.meter = v; }))} onCommit={liveEnd} /><span className="lbl">{n.meter}%</span></div>}
      </Section>}
      {shape && supportsIcon && <Section title={tr('Icon')} defaultOpen={false}><IconPicker value={n.icon} onPick={(ic) => st().run(updateNodes(pid, ids, (x) => { x.icon = ic; }, 'Icon'))} />
        {n.icon && <IconAdjust n={n} pid={pid} ids={ids} />}</Section>}
      {nodes.every((x) => x.kind === 'shape') && <Section title={tr('Change shape')} defaultOpen={false}><ChangeShape ids={ids} /></Section>}
    </>
  );
}

const PICKER_BATCH = 100;
function IconPicker({ value, onPick }: { value?: string; onPick: (v?: string) => void }) {
  const [query, setQuery] = useState(''), [limit, setLimit] = useState(PICKER_BATCH);
  // v1.39: the solid glyphs download when a picker first opens; the list grows when they arrive
  useSyncExternalStore(onIconsChange, iconsVersion, iconsVersion);
  useEffect(() => { void iconsReady().catch(() => undefined); }, []);
  const matches = Object.keys(ICONS).filter((k) => k.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="shape-picker-list">
    <input aria-label={tr('Search icons')} placeholder={tr('Search icons')} value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PICKER_BATCH); }} />
    <div className="icons"><button type="button" className={!value ? 'on' : ''} onClick={() => onPick(undefined)} aria-label={tr('No icon')}>∅</button>{matches.slice(0, limit).map((k) => <button key={k} type="button" className={value === k ? 'on' : ''} title={k} aria-label={k} onClick={() => onPick(k)}><Icon name={k} size={18} /></button>)}</div>
    {matches.length > limit && <button type="button" className="btn xs" onClick={() => setLimit((n) => n + PICKER_BATCH)}>{tr('Show more')} ({matches.length - limit})</button>}
  </div>;
}
function ChangeShape({ ids }: { ids: string[] }) {
  const pid = st().pageId;
  const allowed = useShapeFilter();
  const [query, setQuery] = useState(''), [limit, setLimit] = useState(PICKER_BATCH);
  const matches = SHAPES.filter((d) => d.kind === 'shape' && allowed(d.type) && (d.name + ' ' + d.group + ' ' + d.type).toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="shape-picker-list">
    <input aria-label={tr('Search shapes')} placeholder={tr('Search shapes')} value={query} onChange={(e) => { setQuery(e.target.value); setLimit(PICKER_BATCH); }} />
    <div className="icons wide">{matches.slice(0, limit).map((d) => <button key={d.type} type="button" title={d.name} onClick={() => st().run(updateNodes(pid, ids, (n) => { n.type = d.type; n.transform = { ...n.transform, depth: d.depth }; if (!n.icon) n.icon = d.icon; }, 'Change shape'))}>{d.name}</button>)}</div>
    {matches.length > limit && <button type="button" className="btn xs" onClick={() => setLimit((n) => n + PICKER_BATCH)}>{tr('Show more')} ({matches.length - limit})</button>}
  </div>;
}
const MODEL_OPTIONS = {
  cylinder: { label: 'Rings', min: 0, max: 8 },
  server: { label: 'Slots', min: 0, max: 12 },
  queue: { label: 'Segments', min: 1, max: 12 }
} as const;

function detailTab(node: DiagramNode) {
  if (node.type === 'custom' || node.type === 'freehand') return 'Points';
  if (node.kind === 'table') return 'Columns';
  if (node.kind === 'swimlane') return 'Lanes';
  if (node.kind === 'container' || node.kind === 'group') return 'Contents';
  if (node.kind === 'image') return 'Image';
  const def = shapeDef(node.type);
  if (def.geom === 'crowd' || def.geom in MODEL_OPTIONS) return 'Model';
  if (def.category.includes('flowchart')) return 'Flow';
}

function ShapeDetails({ node: n }: { node: DiagramNode }) {
  const doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId), mode = useEditor((s) => s.mode);
  const page = currentPage({ doc, pageId });
  const update = (edit: (node: DiagramNode) => void, label: string) => st().run(updateNodes(page.id, [n.id], edit, label));
  if (n.type === 'custom' || n.type === 'freehand') return <Section title={tr('Shape points')}>
    <p className="muted small">{tr('Coordinates are percentages of the shape width and height. Use at least three points for a filled polygon.')}</p>
    <label className="field"><span>{tr('Points (x,y per line; 0–100)')}</span><textarea key={JSON.stringify(n.customPoints)} rows={7} defaultValue={(n.customPoints ?? shapeDef(n.type).poly ?? []).map(([x, y]) => `${Math.round(x * 100)}, ${Math.round(y * 100)}`).join('\n')} onBlur={(event) => {
      const lines = event.target.value.trim().split(/\n+/).map((line) => line.split(/[ ,;]+/).map(Number));
      if (lines.length < (n.type === 'freehand' ? 2 : 3) || lines.length > 512 || lines.some((pair) => pair.length !== 2 || pair.some((v) => !Number.isFinite(v) || v < 0 || v > 100))) {
        st().notify('Use 2–512 valid points between 0 and 100 (at least 3 for a polygon).'); return;
      }
      update((node) => { node.customPoints = lines.map(([x, y]) => [x / 100, y / 100]); }, 'Edit custom shape');
    }} /></label>
    <button type="button" className="btn" onClick={A.addToScratchpad}>{tr('Save reusable shape to Scratchpad')}</button>
  </Section>;
  if (n.kind === 'table') return <><TableEditor n={n} />{n.dbml && <Suspense fallback={null}><DbTableExtras n={n} /></Suspense>}</>;
  if (n.kind === 'swimlane') return <LaneEditor n={n} />;
  if (n.kind === 'container' || n.kind === 'group') {
    const children = page.nodes.filter((child) => child.parentId === n.id);
    return <Section title={tr('Contents')}>
      {children.length ? <div className="acts">{children.map((child) => <button type="button" className="btn sm" key={child.id} onClick={() => st().select([child.id])}>{child.text.title || child.type}</button>)}</div>
        : <p className="muted small">{tr('No objects in this container.')}</p>}
      <button type="button" className="btn" disabled={!children.length} onClick={() => st().select(children.map((child) => child.id))}>{tr('Select all children')}</button>
      {n.kind === 'container' && <button type="button" className="btn" onClick={A.toggleCollapse}>{n.collapsed ? tr('Expand container') : tr('Collapse container')}</button>}
    </Section>;
  }
  if (n.kind === 'image') {
    const asset = n.assetId ? doc.assets[n.assetId] : undefined;
    return <Section title={tr('Image sizing')}>
      {asset && <p className="muted small">{asset.width} × {asset.height} px · {asset.mime}</p>}
      <button type="button" className="btn" disabled={!asset?.width || !asset.height} onClick={() => {
        if (asset) st().run(resizeNode(page.id, n.id, { ...n.transform, height: n.transform.width * asset.height / asset.width }));
      }}>{tr('Restore image proportions')}</button>
      <label className="chk"><input type="checkbox" checked={!!n.aspectLocked} onChange={(e) => update((x) => { x.aspectLocked = e.target.checked; }, 'Constrain proportions')} />{tr('Lock aspect ratio')}</label>
    </Section>;
  }
  const geom = shapeDef(n.type).geom;
  if (geom === 'crowd') return <Section title={tr('Crowd')}>
    <NumberField label="People" value={n.count ?? 24} min={4} max={60} onChange={(v) => update((x) => { x.count = Math.round(v); }, 'People')} />
  </Section>;
  if (geom === 'cylinder' || geom === 'server' || geom === 'queue') {
    const { label, min, max } = MODEL_OPTIONS[geom];
    const fallback = geom === 'cylinder' ? 2 : geom === 'queue' ? 4 : Math.max(2, Math.min(6, Math.round(n.transform.depth / 18)));
    return <Section title={tr(geom === 'cylinder' ? 'Cylinder' : geom === 'server' ? 'Server rack' : 'Queue')}>
      <NumberField label={label} value={n.detailCount ?? fallback} min={min} max={max} onChange={(v) => update((x) => { x.detailCount = Math.round(v); }, 'Model detail')} />
      <button type="button" className="btn" disabled={n.detailCount == null} onClick={() => update((x) => { delete x.detailCount; }, 'Reset model detail')}>{tr('Reset to default')}</button>
      {geom !== 'queue' && mode === '2d' && <p className="muted small">{tr('Visible in 3D.')}</p>}
    </Section>;
  }
  const outgoing = page.edges.filter((edge) => edge.source.nodeId === n.id);
  return <Section title={tr('Outgoing connectors')}>
    {!outgoing.length && <p className="muted small">{tr('No outgoing connectors.')}</p>}
    {outgoing.map((edge) => {
      const target = page.nodes.find((other) => other.id === edge.target.nodeId);
      return <label key={edge.id} className="field"><span>{target?.text.title || 'Connector'}</span>
        <LiveText value={edge.label ?? ''} disabled={page.layers.some((layer) => layer.id === edge.layerId && layer.locked)}
          placeholder={tr('Connector label')} onText={(value) => st().run(typing(updateEdges(page.id, [edge.id], (x) => { x.label = value || undefined; }, 'Connector label'), `edge:${edge.id}:label`))} />
      </label>;
    })}
  </Section>;
}

const DbTableExtras = lazy(() => import('./DbmlExtras').then((m) => ({ default: m.DbTableExtras })));

function TableEditor({ n }: { n: DiagramNode }) {
  const pid = st().pageId, cols = n.columns ?? [];
  const dbPage = useEditor((s) => currentPage(s).dbml !== undefined);
  const setCols = (c: typeof cols) => st().run(updateNodes(pid, [n.id], (x) => { x.columns = c; x.transform = { ...x.transform, height: Math.max(x.transform.height, tableRowsHeight(c.length, tableCapacity(x))) }; }, 'Edit table'));
  const flip = (i: number, key: 'pk' | 'notNull' | 'unique') => setCols(cols.map((x, j) => (j === i ? { ...x, [key]: !x[key] || undefined } : x)));
  const fresh = () => { let k = cols.length + 1; while (cols.some((c) => c.name === `column_${k}`)) k++; return `column_${k}`; };
  return <Section title={tr('Columns')}>
    {cols.map((c, i) => <div className="kv table-col" key={i}>
      <input value={c.name} aria-label={tr('Column name')} onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
      <input value={c.type} aria-label={tr('Column type')} onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, type: e.target.value } : x)))} />
      <button type="button" className={'ib' + (c.pk ? ' on' : '')} title={tr('Primary key')} aria-pressed={!!c.pk} onClick={() => flip(i, 'pk')}>PK</button>
      <button type="button" className={'ib' + (c.notNull ? ' on' : '')} title={tr('Not null')} aria-pressed={!!c.notNull} onClick={() => flip(i, 'notNull')}>NN</button>
      <button type="button" className={'ib' + (c.unique ? ' on' : '')} title={tr('Unique')} aria-pressed={!!c.unique} onClick={() => flip(i, 'unique')}>U</button>
      <button type="button" className="ib" aria-label={tr('Remove column')} onClick={() => setCols(cols.filter((_, j) => j !== i))}>×</button>
    </div>)}
    <div className="table-column-actions"><button type="button" className="btn" onClick={() => setCols([...cols, { name: fresh(), type: 'varchar' }])}>+ {tr('Column')}</button>
    {cols.length > 0 && n.tableRows !== 'none' && <button type="button" className="btn" onClick={A.toggleCollapse}><Icon name={n.collapsed ? 'plus' : 'minus'} size={15} /> {n.collapsed ? tr('Show the columns') : tr('Collapse to the header')}</button>}</div>
    {dbPage
      ? <p className="muted small">{tr('These columns are also in the page\'s DBML code — edits here change it.')}</p>
      : <button type="button" className="btn" onClick={() => void import('../state/dbml').then((D) => D.convertToDbPage())}><Icon name="code" size={15} /> {tr('Edit tables as code (DBML)')}</button>}
  </Section>;
}
function LaneEditor({ n }: { n: DiagramNode }) {
  const pid = st().pageId, lanes = n.lanes ?? [];
  const setLanes = (l: typeof lanes) => st().run(updateNodes(pid, [n.id], (x) => { x.lanes = l; const total = l.reduce((s, q) => s + q.size, 0); x.transform = { ...x.transform, ...(x.lanesVertical ? { width: total } : { height: total }) }; }, 'Edit lanes'));
  return <Section title={tr('Lanes')}>
    <Seg small value={n.lanesVertical ? 'v' : 'h'} onChange={(v) => st().run(updateNodes(pid, [n.id], (x) => { x.lanesVertical = v === 'v'; }, 'Lane direction'))} options={[['h', 'Horizontal'], ['v', 'Vertical']]} />
    {lanes.map((l, i) => <div className="kv" key={l.id}><input value={l.title} aria-label={tr('Lane title')} onChange={(e) => setLanes(lanes.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} /><NumberField value={l.size} onChange={(v) => setLanes(lanes.map((x, j) => (j === i ? { ...x, size: Math.max(40, v) } : x)))} suffix="px" width={90} /><button type="button" className="ib" aria-label={tr('Remove lane')} onClick={() => lanes.length > 1 && setLanes(lanes.filter((_, j) => j !== i))}>×</button></div>)}
    <button type="button" className="btn" onClick={() => setLanes([...lanes, { id: uid('ln-'), title: `Lane ${lanes.length + 1}`, size: 150 }])}>+ {tr('Lane')}</button>
  </Section>;
}

/* ---------------------------------------------------------------- text */

function NodeTextTab({ nodes }: { nodes: DiagramNode[] }) {
  const n = nodes.find((x) => x.kind !== 'group') ?? nodes[0], pid = st().pageId, ids = nodes.map((x) => x.id), t = n.textStyle;
  const upd = (patch: Partial<TextStyle>) => st().run(setTextStyle(pid, ids, patch));
  const sizeId = useId(), angleId = useId();
  return (
    <div className="text-format">
      {nodes.length === 1 && <Section title={tr('Content')}>
        <label className="field"><span>{tr('Title')}</span><LiveText multiline value={n.text.title} onText={(value) => {
          st().run(typing(updateNodes(pid, [n.id], (x) => { x.text = { ...x.text, title: value }; }, 'Edit text'), `node:${n.id}:title`));
        }} /></label>
        <label className="field"><span>{tr('Subtitle')}</span><LiveText value={n.text.subtitle ?? ''} placeholder={tr('e.g. Routing • Auth • Rate Limit')} onText={(value) => {
          st().run(typing(updateNodes(pid, [n.id], (x) => { x.text = { ...x.text, subtitle: value || undefined }; }, 'Edit text'), `node:${n.id}:subtitle`));
        }} /></label>
      </Section>}
      <Section title={tr('Font')}>
      <label className="field"><span>{tr('Font family')}</span>
        <Select value={t.fontFamily ?? 'default'} onChange={(e) => upd({ fontFamily: e.target.value })}>
          {FONTS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Select>
      </label>
      {nodes.every((x) => x.kind === 'text') && <ColorRow label="Background"
        enabled={!!t.background} onToggle={(enabled) => upd({ background: enabled ? '#ffffff' : undefined })}
        color={t.background ?? '#ffffff'} onColor={(background) => upd({ background })} />}
      <div className="text-numbers">
        <div className="field">
          <label htmlFor={sizeId}>{tr('Font size')}</label>
          <NumberField inputId={sizeId} value={t.fontSize} onChange={(v) => upd({ fontSize: v })} min={6} max={96} suffix="px" />
        </div>
        <div className="field">
          <label htmlFor={angleId}>{tr('Text angle')}</label>
          <NumberField inputId={angleId} value={t.rotation ?? 0} onChange={(v) => upd({ rotation: v })} step={15} suffix="°" />
        </div>
      </div>
      <div className="text-format-actions">
        <div className="seg sm" role="group" aria-label={tr('Emphasis')}>
          <button type="button" className={(t.weight === 700 || (t.weight == null && t.bold)) ? 'on' : ''} aria-pressed={t.weight === 700 || (t.weight == null && t.bold)} title={tr('Bold')} aria-label={tr('Bold')} onClick={() => upd({ bold: !(t.weight === 700 || (t.weight == null && t.bold)), weight: undefined })}><b>B</b></button>
          <button type="button" className={t.italic ? 'on' : ''} aria-pressed={t.italic} title={tr('Italic')} aria-label={tr('Italic')} onClick={() => upd({ italic: !t.italic })}><i>I</i></button>
        </div>
        <Seg small value={t.align} onChange={(v) => upd({ align: v })} options={[['left', <Icon key="l" name="alignLeft" size={16} />, 'Left'], ['center', <Icon key="c" name="alignCenter" size={16} />, 'Centre'], ['right', <Icon key="r" name="alignRight" size={16} />, 'Right']]} />
      </div>
      </Section>
      {nodes.length === 1 && <Section title={tr('Link')}><LinkEditor node={nodes[0]} /></Section>}
      <Section title={tr('Text options')}>
        <label className="chk"><input type="checkbox" checked={t.wrap !== false} onChange={(e) => upd({ wrap: e.target.checked })} /><span>{tr('Wrap long lines')}</span></label>
        <label className="chk"><input type="checkbox" checked={!!t.textShadow} onChange={(e) => upd({ textShadow: e.target.checked })} /><span>{tr('Text shadow')}</span></label>
        <NumberField label={tr('Label width (0 = auto)')} value={t.labelWidth ?? 0} min={0} max={2000} suffix="px" onChange={(v) => upd({ labelWidth: v > 0 ? v : undefined })} />
        <div className="field"><span>{tr('Label background')}</span><Swatches value={t.background ?? ''} colors={['', '#ffffff', '#fff7d6', '#e6f3ec', '#eaf1fb', '#f6f3fd', '#2b2a27']} onPick={(c) => upd({ background: c || undefined })} /></div>
        <div className="field"><span>{tr('Label border')}</span><Swatches value={t.border ?? ''} colors={['', '#2b2a27', '#8a8475', '#0f8f86', '#3d6fd6', '#c8402b']} onPick={(c) => upd({ border: c || undefined })} /></div>
        <div className="field"><span>{tr('Spacing')}</span>
          <div className="spacing-grid">
            {(['Top', 'Right', 'Bottom', 'Left'] as const).map((side, k) => {
              const cur = t.spacing ?? [t.padding ?? 0, t.padding ?? 0, t.padding ?? 0, t.padding ?? 0];
              return <NumberField key={side} label={tr(side)} value={cur[k]} min={0} max={96} suffix="px" onChange={(v) => { const next = [...cur] as [number, number, number, number]; next[k] = v; upd({ spacing: next }); }} />;
            })}
          </div>
          {t.spacing && <button type="button" className="link small" onClick={() => upd({ spacing: undefined })}>{tr('Same spacing on every side')}</button>}
        </div>
      </Section>
      <Section title={tr('Typography')} defaultOpen={false}>
        {nodes.every((node) => node.kind !== 'table' && node.textStyle.position === 'inside') && <label className="chk"><input type="checkbox" checked={!!t.autoFit} onChange={(e) => upd({ autoFit: e.target.checked })} /><span>{tr('Auto-fit inside shape')}</span></label>}
        <label className="chk"><input type="checkbox" checked={!!t.underline} onChange={(e) => upd({ underline: e.target.checked })} /><span>{tr('Underline')}</span></label>
        <label className="field"><span>{tr('Font weight')}</span><Select value={t.weight ?? ''} onChange={(e) => upd({ weight: e.target.value ? Number(e.target.value) as TextStyle['weight'] : undefined })}>
          <option value="">{tr('Auto')}</option><option value="400">{tr('Regular')}</option><option value="500">{tr('Medium')}</option><option value="600">{tr('Semibold')}</option><option value="700">{tr('Bold')}</option>
        </Select></label>
        <div className="grid2">
          <NumberField label="Padding" value={t.padding ?? 0} min={0} max={48} suffix="px" onChange={(padding) => upd({ padding })} />
          <NumberField label="Line height" value={t.lineHeight ?? 1.22} min={.8} max={3} step={.1} onChange={(v) => upd({ lineHeight: v })} />
          <NumberField label="Tracking" value={t.letterSpacing ?? 0} min={-2} max={12} step={.25} suffix="px" onChange={(v) => upd({ letterSpacing: v })} />
          <NumberField label="Text opacity" value={(t.opacity ?? 1) * 100} min={0} max={100} suffix="%" onChange={(v) => upd({ opacity: v / 100 })} />
        </div>
      </Section>
      <Section title={tr('Label offset')} defaultOpen={false}>
        <div className="grid2">
          <NumberField label="Offset X" value={t.offsetX ?? 0} suffix="px" onChange={(v) => upd({ offsetX: v })} />
          <NumberField label="Offset Y" value={t.offsetY ?? 0} suffix="px" onChange={(v) => upd({ offsetY: v })} />
        </div>
        <button type="button" className="btn sm" onClick={() => upd({ offsetX: 0, offsetY: 0 })}>{tr('Reset label offset')}</button>
      </Section>
      <Section title={tr('Label')}>
      <ColorRow label="Colour" color={t.color} onColor={(c) => upd({ color: c })} />
      {nodes.every((x) => x.kind !== 'text') && <>
        <div className="field"><span>{tr('Label position')}</span><Seg small value={t.position} onChange={(v) => upd({ position: v })} options={[['inside', 'Inside'], ['top', 'Top'], ['below', 'Below', tr('Below: on the front edge of the top in 3D')], ['under', 'Under', tr('Under the block: on the ground in front of it in 3D')], ['above', 'Above'], ['hidden', 'Hidden']]} /></div>
        <label className="chk"><input type="checkbox" checked={t.pill} onChange={(e) => upd({ pill: e.target.checked })} /><span>{tr('Pill badge (iso style)')}</span></label>
      </>}
      </Section>
    </div>
  );
}

/* ---------------------------------------------------------------- arrange */

function ArrangeTab({ nodes }: { nodes: DiagramNode[] }) {
  const pid = st().pageId, ids = nodes.map((n) => n.id);
  const page = currentPage(st());
  const one = nodes.length === 1 ? nodes[0] : null;
  const b = one ? one.transform : unionRect(nodes.map(boundsOf))!;
  const layers = page.layers;
  return (
    <>
      <Section title={tr('Position & size')}>
        {one && <NodeDimensions id={one.id} />}
        <div className="grid2">
          <NumberField label="X" value={Math.round(b.x)} onChange={(v) => st().run(one ? setTransform(pid, [one.id], { x: v }) : moveNodes(pid, ids, v - b.x, 0))} />
          <NumberField label="Y" value={Math.round(b.y)} onChange={(v) => st().run(one ? setTransform(pid, [one.id], { y: v }) : moveNodes(pid, ids, 0, v - b.y))} />
          {one && one.kind !== 'group' && <NumberField label="Z" value={one.transform.z} min={0} step={10} onChange={(v) => st().run(setTransform(pid, [one.id], { z: Math.max(0, v) }))} />}
        </div>
      </Section>
      {nodes.length > 1 && <Section title={tr('Align & distribute')}>
        <div className="acts tight">
          <IconButton icon="alignLeft" label="Align left" onClick={() => A.align('left')} /><IconButton icon="alignCenter" label="Align centre" onClick={() => A.align('center')} /><IconButton icon="alignRight" label="Align right" onClick={() => A.align('right')} />
          <IconButton icon="alignTop" label="Align top" onClick={() => A.align('top')} /><IconButton icon="alignMiddle" label="Align middle" onClick={() => A.align('middle')} /><IconButton icon="alignBottom" label="Align bottom" onClick={() => A.align('bottom')} />
          <IconButton icon="distH" label="Distribute horizontally (equal spacing)" onClick={() => A.distribute('h')} disabled={nodes.length < 3} /><IconButton icon="distV" label="Distribute vertically (equal spacing)" onClick={() => A.distribute('v')} disabled={nodes.length < 3} />
        </div>
      </Section>}
      {one && one.kind !== 'group' && <Section title={tr('Quick transforms')} defaultOpen={false}>
        <div className="acts tight">
          {[-90, 90].map((degrees) => <button type="button" className="btn sm" key={degrees} onClick={() => st().run(setTransform(pid, [one.id], { rotation: ((one.transform.rotation + degrees) % 360 + 360) % 360 }))}>{degrees < 0 ? 'Rotate left 90°' : 'Rotate right 90°'}</button>)}
          <button type="button" className="btn sm" onClick={() => st().run(setTransform(pid, [one.id], { rotation: 0 }))}>{tr('Reset rotation')}</button>
          <button type="button" className="btn sm" onClick={A.zoomSelection}>{tr('Zoom to selection')}</button>
        </div>
      </Section>}
      <Section title={tr('Constraints')} defaultOpen={false}>
        {([['positionLocked', 'Lock position'], ['sizeLocked', 'Lock size'], ['aspectLocked', 'Keep aspect ratio']] as const).map(([key, label]) => (
          <label className="chk" key={key}><input type="checkbox" checked={nodes.every((n) => !!n[key])}
            onChange={(e) => { const checked = e.target.checked; st().run(updateNodes(pid, ids, (n) => { n[key] = checked; }, label)); }} /><span>{label}</span></label>
        ))}
      </Section>
      <Section title={tr('Order')}>
        <div className="acts tight">
          <button type="button" className="btn" onClick={() => A.zorder('front')}>{tr('To front')}</button><button type="button" className="btn" onClick={() => A.zorder('forward')}>{tr('Forward')}</button>
          <button type="button" className="btn" onClick={() => A.zorder('backward')}>{tr('Backward')}</button><button type="button" className="btn" onClick={() => A.zorder('back')}>{tr('To back')}</button>
        </div>
      </Section>
      <Section title={tr('Group, lock & layer')}>
        <div className="acts tight">
          <button type="button" className="btn" onClick={A.group} disabled={nodes.length < 2}>{tr('Group')}</button>
          <button type="button" className="btn" onClick={A.ungroup} disabled={!nodes.some((n) => n.kind === 'group')}>{tr('Ungroup')}</button>
          <button type="button" className="btn" onClick={A.toggleLock}>{nodes.every((n) => n.locked) ? tr('Unlock') : tr('Lock')}</button>
          <button type="button" className="btn" onClick={A.duplicateSelection}>{tr('Duplicate')}</button>
          <button type="button" className="btn" title={tr('Make sub-diagram: move the selection to its own page')} onClick={() => A.makeSubDiagramFromSelection()}><Icon name="layers" size={14} /> {tr('Make sub-diagram')}</button>
          {nodes.some((n) => n.kind === 'container' || n.kind === 'swimlane') && <button type="button" className="btn" onClick={A.toggleCollapse}>{nodes.every((n) => n.collapsed) ? tr('Expand') : tr('Collapse')}</button>}
        </div>
        <label className="field"><span>{tr('Layer')}</span><Select value={nodes[0].layerId} onChange={(e) => st().run(import_moveToLayer(pid, ids, e.target.value))}>{layers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></label>
      </Section>
      {one && one.kind !== 'text' && one.kind !== 'group' && <Section title={tr('Ports')} defaultOpen={false}>
        <p className="muted">{tr('Add a port, then set its position along the edge.')}</p>
        <div className="acts tight">{(['n', 'e', 's', 'w'] as const).map((side) => <button key={side} type="button" className="btn" onClick={() => st().run(updateNodes(pid, [one.id], (n) => {
          const offsets = n.ports.filter((p) => p.side === side).map((p) => p.offset);
          const offset = [.5, .25, .75, .125, .875].find((value) => offsets.every((used) => Math.abs(used - value) > .04)) ?? .5;
          n.ports = [...n.ports, { id: uid('port-'), side, offset }];
        }, 'Add port'))}>{tr({ n: 'Add top port', e: 'Add right port', s: 'Add bottom port', w: 'Add left port' }[side])}</button>)}</div>
        {one.ports.map((port, index) => {
          const used = page.edges.some((edge) => [edge.source, edge.target].some((endpoint) => endpoint.nodeId === one.id && endpoint.portId === port.id));
          return <div className="row2" key={port.id}>
            <NumberField label={`${{ n: 'Top', e: 'Right', s: 'Bottom', w: 'Left' }[port.side]} port ${index + 1} offset`} min={0} max={100} suffix="%" value={Math.round(port.offset * 100)}
              onChange={(v) => st().run(updateNodes(pid, [one.id], (n) => { n.ports = n.ports.map((p) => p.id === port.id ? { ...p, offset: v / 100 } : p); }, 'Port offset'))} />
            <button type="button" className="btn" disabled={used} title={used ? tr('Reconnect or remove the connector first') : undefined} onClick={() => st().run(updateNodes(pid, [one.id], (n) => { n.ports = n.ports.filter((p) => p.id !== port.id); }, 'Remove port'))}>{tr('Remove')}</button>
          </div>;
        })}
      </Section>}
      {one && page.edges.some((edge) => edge.source.nodeId === one.id || edge.target.nodeId === one.id) && <Section title={tr('Connected lines')} defaultOpen={false}>
        {page.edges.filter((edge) => edge.source.nodeId === one.id || edge.target.nodeId === one.id).map((edge) => {
          const outgoing = edge.source.nodeId === one.id;
          const other = page.nodes.find((n) => n.id === (outgoing ? edge.target.nodeId : edge.source.nodeId));
          const disabled = page.layers.some((layer) => layer.id === edge.layerId && layer.locked);
          return <div className="linked-line" key={edge.id}>
            <button type="button" className="btn sm" onClick={() => { st().select([edge.id]); st().set({ inspectorTab: 'style' }); }}>{outgoing ? '→' : '←'} {other?.text.title || 'Connector'}</button>
            <div className="grid2">
              <label className="field"><span>{tr('Routing')}</span><Select value={edge.router} disabled={disabled} onChange={(e) => {
                const router = e.target.value as DiagramEdge['router'];
                st().run(updateEdges(pid, [edge.id], (x) => { x.router = router; if (router !== 'manual' && router !== 'curved') x.waypoints = []; }, 'Router'));
              }}><option value="orthogonal">{tr('Orthogonal')}</option><option value="straight">{tr('Straight')}</option><option value="curved">{tr('Curved')}</option><option value="manual">{tr('Manual')}</option></Select></label>
              <label className="field"><span>{tr('End arrow')}</span><Select value={edge.style.arrowEnd} disabled={disabled} onChange={(e) => st().run(setEdgeStyle(pid, [edge.id], { arrowEnd: e.target.value as DiagramEdge['style']['arrowEnd'] }))}>
                <option value="none">{tr('None')}</option><option value="arrow">{tr('Arrow')}</option><option value="triangle">{tr('Open')}</option><option value="diamond">{tr('Diamond')}</option><option value="circle">{tr('Circle')}</option>
              </Select></label>
            </div>
          </div>;
        })}
      </Section>}

    </>
  );
}

/* ---------------------------------------------------------------- data */

function DataTab({ item, kind, count }: { item: DiagramNode | DiagramEdge; kind: 'node' | 'edge'; count: number }) {
  const pid = st().pageId;
  const edit = (fn: (x: DiagramNode & DiagramEdge) => void, label = 'Edit data', merge?: string) => {
    const cmd = kind === 'node' ? updateNodes(pid, [item.id], fn as (n: DiagramNode) => void, label) : updateEdges(pid, [item.id], fn as (e: DiagramEdge) => void, label);
    return st().run(merge ? typing(cmd, merge) : cmd);
  };
  const [k, setK] = useState(''), [v, setV] = useState('');
  const entries = Object.entries(item.data);
  const node = kind === 'node' ? (item as DiagramNode) : null;
  return (
    <>
      <Suspense fallback={<TabWait />}>
        {count === 1 && <BindingsEditor key={item.id} item={item} />}
        <DataSource key={st().doc.id} />
        <LiveDataSource key={st().doc.id + "live"} />
      </Suspense>
      {count > 1 && <p className="muted">{tr('Showing the first of {n} selected items.', { n: count })}</p>}
      <Section title={tr('Identity & tags')}>
      <div className="field"><span>{tr('ID')}</span><div className="idrow"><code>{item.id}</code><button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(item.id).then(() => st().notify('ID copied'))}>{tr('Copy')}</button></div></div>
      <label className="field"><span>{tr('Tooltip')}</span><LiveText multiline value={item.tooltip ?? ''} placeholder={tr('Shown on hover and in Present mode')} onText={(value) => (value || undefined) !== item.tooltip && edit((x) => { x.tooltip = value || undefined; }, 'Tooltip', `${item.id}:tooltip`)} /></label>
      <label className="field"><span><Icon name="tag" size={14} /> {tr('Tags (space or comma separated)')}</span><input defaultValue={item.tags.join(', ')} key={item.id + 'tags' + item.tags.join()} onBlur={(e) => edit((x) => { x.tags = e.target.value.split(/[\s,]+/).filter(Boolean).slice(0, 30); }, 'Tags')} /></label>
      {node && <label className="field"><span><Icon name="link" size={14} /> {tr('Link (https://… or #page:Page name)')}</span><input defaultValue={node.link ?? ''} key={item.id + 'lnk'} inputMode="url" onBlur={(e) => { const val = e.target.value.trim(); if (val && !/^(https?:\/\/|#page:)/i.test(val)) { st().notify('Links must start with https:// or #page:'); return; } edit((x) => { x.link = val || undefined; }, 'Link'); }} /></label>}
      </Section>
      <Section title={tr('Properties')}>
        <p className="muted small">{tr('Tip: write ')}<code>%key%</code> {tr("in a label to show a property's value (also")} <code>%page%</code>, <code>%date%</code>, <code>%project%</code>).</p>
        {entries.map(([key, val]) => <div className="kv" key={key}><input defaultValue={key} aria-label={tr('Key')} onBlur={(e) => { const nk = e.target.value.trim(); if (nk && nk !== key) edit((x) => { const d = { ...x.data }; delete d[key]; d[nk] = val; x.data = d; }); }} /><LiveText value={val} ariaLabel={tr('Value')} onText={(value) => value !== val && edit((x) => { x.data = { ...x.data, [key]: value }; })} /><button type="button" className="ib" aria-label={'Remove ' + key} onClick={() => edit((x) => { const d = { ...x.data }; delete d[key]; x.data = d; })}>×</button></div>)}
        <div className="kv"><input placeholder={tr('key')} value={k} onChange={(e) => setK(e.target.value)} aria-label={tr('New key')} /><input placeholder="value" value={v} onChange={(e) => setV(e.target.value)} aria-label={tr('New value')} /><button type="button" className="ib" aria-label={tr('Add property')} onClick={() => { if (!k.trim()) return; edit((x) => { x.data = { ...x.data, [k.trim()]: v }; }); setK(''); setV(''); }}>+</button></div>
      </Section>
    </>
  );
}

const ACTION_LABEL: Record<ActionType, string> = { highlight: 'Highlight shapes', focus: 'Focus camera', openLink: 'Open link', gotoPage: 'Go to page', toggleLayer: 'Show/hide layer', toggleFlow: 'Play/pause flow', pulse: 'Pulse' };
const DEFAULT_ANIMATION: ShapeAnimation = { preset: 'pulse', duration: 600, delay: 0, easing: 'easeInOut', loop: false };

function AnimationTab({ node }: { node: DiagramNode }) {
  const fxOn = useServerConfig((s) => s.features.shapeEffects);
  const spec = { ...DEFAULT_ANIMATION, ...node.animation };
  const update = (patch: Partial<ShapeAnimation>) => {
    A.env.renderer?.stopShapeAnimation(node.id);
    st().run(updateNodes(st().pageId, [node.id], (n) => { n.animation = { ...spec, ...patch }; }, 'Animation settings'));
  };
  // A preview belongs to the shape ID, not the Inspector selection. Changing
  // selection (including selecting an arrow to delete it) must not stop another
  // shape's running preview. Explicit Stop, completion, deletion or page change
  // owns its lifetime in SceneRenderer instead.
  return <Section title={tr('Shape animation')}>
    {fxOn && <>
      <label className="field"><span>{tr('Effect')}</span>
        <Select value={node.style.effect ?? 'none'} onChange={(e) => st().run(updateNodes(st().pageId, [node.id], (n) => { n.style.effect = e.target.value as DiagramNode['style']['effect']; }, 'Canvas effect'))}>
          <option value="none">{tr('None')}</option>
          <option value="float">{tr('Float')}</option>
          <option value="pulse">{tr('Pulse')}</option>
          <option value="bounce">{tr('Bounce')}</option>
          <option value="sway">{tr('Sway')}</option>
          <option value="spin">{tr('Spin')}</option>
          <option value="alert">{tr('Alert (flash when DOWN / over threshold)')}</option>
        </Select></label>
      {node.style.effect === 'alert' && <>
        <NumberField label={tr('Flash when the meter reaches')} value={node.style.alertAbove ?? 80} min={1} max={100} suffix="%"
          onChange={(v) => st().run(updateNodes(st().pageId, [node.id], (n) => { n.style.alertAbove = v; }, 'Alert threshold'))} />
        <p className="muted small">{tr('Set the status or the load meter in Style → Status & metrics (or bind them to live data); the shape flashes red only while it is DOWN or at/over the threshold.')}</p>
      </>}
      {node.style.effect && node.style.effect !== 'none' && (
        <label className="field"><span>{tr('Speed')} ({(node.style.effectSpeed ?? 1).toFixed(2)}×)</span>
          <Slider label={tr('Effect speed')} min={0.25} max={3} step={0.05} value={node.style.effectSpeed ?? 1}
            onChange={(v) => st().run(updateNodes(st().pageId, [node.id], (n) => { n.style.effectSpeed = v; }, 'Effect speed'))} />
        </label>
      )}
      <p className="muted small">{tr('Plays all the time while the shape is on the canvas — in 2D, 3D and Present mode.')}</p>
      <div className="split-line" role="separator" />
    </>}
    <p className="muted small"><b>{tr('On interaction')}</b> — {tr('a one-shot animation for the Pulse action in Actions and the preview below.')}</p>
    <p className="muted small"><b>{tr('On hover')}</b> — {tr('in 3D every block rises a little under the pointer; a container rises with everything on it. A Pulse “on hover” in Actions plays in Present.')}</p>
    <div className="grid2">
      <NumberField label={tr('Duration')} value={spec.duration} min={100} max={10000} step={100} suffix="ms" onChange={(duration) => update({ duration })} />
      <NumberField label={tr('Delay')} value={spec.delay} min={0} max={10000} step={100} suffix="ms" onChange={(delay) => update({ delay })} />
    </div>
    <label className="field"><span>{tr('Easing')}</span><Select value={spec.easing} onChange={(e) => update({ easing: e.target.value as ShapeAnimation['easing'] })}>
      <option value="easeInOut">{tr('Ease in/out')}</option><option value="linear">{tr('Linear')}</option>
    </Select></label>
    <label className="chk"><input type="checkbox" checked={spec.loop} onChange={(e) => update({ loop: e.target.checked })} /><span>{tr('Loop')}</span></label>
    <div className="acts tight">
      <button type="button" className="btn" onClick={() => A.env.renderer?.playShapeAnimation(node.id, spec)}>{tr('Preview animation')}</button>
      <button type="button" className="btn" onClick={() => A.env.renderer?.stopShapeAnimation(node.id)}>{tr('Stop')}</button>
    </div>
  </Section>;
}

function ActionsEditor({ node }: { node: DiagramNode }) {
  const pid = st().pageId, doc = st().doc, page = currentPage(st());
  const setActions = (a: DiagramNode['actions']) => st().run(updateNodes(pid, [node.id], (n) => { n.actions = a; }, 'Interactions'));
  return (
    <Section title={tr('Interactions (Present mode)')} defaultOpen={node.actions.length > 0}>
      {node.actions.map((a, i) => (
        <div className="act-row" key={a.id}>
          <Select value={a.trigger} aria-label={tr('Trigger')} onChange={(e) => setActions(node.actions.map((x, j) => (j === i ? { ...x, trigger: e.target.value as 'click' | 'hover' } : x)))}><option value="click">{tr('On click')}</option><option value="hover">{tr('On hover')}</option></Select>
          <Select value={a.type} aria-label={tr('Action')} onChange={(e) => setActions(node.actions.map((x, j) => (j === i ? { ...x, type: e.target.value as ActionType, target: undefined } : x)))}>{Object.entries(ACTION_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          {a.type === 'gotoPage' && <Select value={a.target ?? ''} aria-label={tr('Page')} onChange={(e) => setActions(node.actions.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))}><option value="">{tr('Choose…')}</option>{doc.pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}
          {a.type === 'toggleLayer' && <Select value={a.target ?? ''} aria-label={tr('Layer')} onChange={(e) => setActions(node.actions.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))}><option value="">{tr('Choose…')}</option>{page.layers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>}
          {(a.type === 'highlight' || a.type === 'focus' || a.type === 'pulse') && <Select value={a.target ?? ''} aria-label={tr('Shape')} onChange={(e) => setActions(node.actions.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))}><option value="">{tr('This shape')}</option><option value="tag:*">{tr('Same tags')}</option>{page.nodes.filter((n) => n.kind !== 'group').map((n) => <option key={n.id} value={n.id}>{n.text.title || n.type}</option>)}</Select>}
          {a.type === 'openLink' && <input defaultValue={a.target ?? node.link ?? ''} placeholder={tr('https://…')} aria-label={tr('URL')} onBlur={(e) => setActions(node.actions.map((x, j) => (j === i ? { ...x, target: /^https?:\/\//.test(e.target.value) ? e.target.value : undefined } : x)))} />}
          <button type="button" className="ib" aria-label={tr('Remove interaction')} onClick={() => setActions(node.actions.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button type="button" className="btn" onClick={() => setActions([...node.actions, { id: uid('a-'), trigger: 'click', type: 'highlight' }])}>+ {tr('Interaction')}</button>
    </Section>
  );
}

/* ---------------------------------------------------------------- edges */

function EdgeStyleTab({ edges }: { edges: DiagramEdge[] }) {
  const e = edges[0], pid = st().pageId, ids = edges.map((x) => x.id), s = e.style;
  const upd = (p: Partial<DiagramEdge['style']>) => st().run(setEdgeStyle(pid, ids, p));
  const setFlowColor = (c?: string) => st().run(updateEdges(pid, ids, (x) => {
    const style = { ...x.style };
    if (c) style.flowColor = c; else delete style.flowColor;
    x.style = style;
  }, 'Packet colour'));
  const heads: [string, string][] = [['none', 'None'], ['arrow', 'Arrow'], ['triangle', 'Open'], ['diamond', 'Diamond'], ['circle', 'Circle'],
    ['one', 'ER: one'], ['oneOne', 'ER: exactly one'], ['zeroOne', 'ER: zero or one'], ['many', 'ER: many'], ['oneMany', 'ER: one or many'], ['zeroMany', 'ER: zero or many']];
  return (
    <>
      <div className="ih"><span className="chip">{tr('Connector')}</span><b>{edges.length > 1 ? `${edges.length} selected` : e.label || 'Connector'}</b></div>
      <Section title={tr('Routing')}>
      <div className="field"><span>{tr('Router')}</span><Seg small value={e.router} onChange={(r) => st().run(updateEdges(pid, ids, (x) => { x.router = r; if (r !== 'manual' && r !== 'curved') x.waypoints = []; }, 'Router'))} options={[['orthogonal', 'Orthogonal'], ['straight', 'Straight'], ['curved', 'Curved'], ['manual', 'Manual']]} /></div>
      </Section>
      <Section title={tr('Stroke & line')}>
      <ColorRow label="Colour" color={s.color} onColor={(c) => upd({ color: c })} extra={<NumberField value={s.width} onChange={(v) => upd({ width: v })} min={.5} max={10} step={.5} suffix="px" width={78} />} />
      <Swatches value={s.color} colors={['#2b2a27', '#3d6fd6', '#0ea59a', '#7a5cc7', '#e0873f', '#d8442f', '#4f9a3a', '#8a8475']} onPick={(c) => upd({ color: c })} />
      <div className="row2"><span className="lbl">{tr('Line')}</span><Seg small value={s.dash} onChange={(v) => upd({ dash: v })} options={[['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted']]} /></div>
      <div className="row2"><span className="lbl">{tr('Opacity')}</span><Slider label="Opacity" value={s.opacity * 100} min={10} max={100} step={1} onChange={(v) => live('Connector opacity', setEdgeStyle(pid, ids, { opacity: v / 100 }))} onCommit={liveEnd} /></div>
      </Section>
      <Section title={tr('Arrows')}>
      <div className="grid2">
        <label className="field"><span>{tr('Start')}</span><Select aria-label={tr('Start arrow')} value={s.arrowStart} onChange={(ev) => upd({ arrowStart: ev.target.value as typeof s.arrowStart })}>{heads.map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</Select></label>
        <label className="field"><span>{tr('End')}</span><Select aria-label={tr('End arrow')} value={s.arrowEnd} onChange={(ev) => upd({ arrowEnd: ev.target.value as typeof s.arrowEnd })}>{heads.map(([k, l]) => <option key={k} value={k}>{tr(l)}</option>)}</Select></label>
      </div>
      </Section>
      <Section title={tr('Flow animation')}>
        <label className="chk"><input type="checkbox" checked={s.flow} onChange={(ev) => upd({ flow: ev.target.checked })} /><span>{tr('Animated packets')}</span></label>
        <div className="row2"><span className="lbl">{tr('Speed')}</span><Slider label="Flow speed" value={s.flowSpeed} min={.2} max={3} step={.1} onChange={(v) => live('Flow speed', setEdgeStyle(pid, ids, { flowSpeed: v }))} onCommit={liveEnd} /><span className="lbl">{s.flowSpeed.toFixed(1)}×</span></div>
        <ColorRow label="Packet colour" enabled={!!s.flowColor} color={s.flowColor ?? s.color}
          onToggle={(on) => setFlowColor(on ? s.flowColor ?? s.color : undefined)} onColor={(c) => setFlowColor(c)} />
        {s.flowColor && <Swatches value={s.flowColor} colors={['#ffffff', '#f2c94c', '#3d6fd6', '#0ea59a', '#7a5cc7', '#e0873f', '#d8442f', '#4f9a3a']} onPick={(c) => setFlowColor(c)} />}
      </Section>
      <Section title={tr('Packet icon')} defaultOpen={!!s.flowIcon}>
        <p className="muted small">{tr('The icon that runs along the connector instead of the dot (∅: the dot).')}</p>
        <IconPicker value={s.flowIcon} onPick={(ic) => st().run(updateEdges(pid, ids, (x) => {
          const style = { ...x.style };
          if (ic) { style.flowIcon = ic; style.flow = true; } else delete style.flowIcon;
          x.style = style;
        }, 'Packet icon'))} />
      </Section>
      <div className="acts">
        <button type="button" className="btn" onClick={A.reverse}>⇄ {tr('Reverse')}</button>
        <button type="button" className="btn" onClick={A.resetWaypoints} disabled={!edges.some((x) => x.waypoints.length)}>{tr('Reset waypoints')}</button>
        <button type="button" className="btn danger" onClick={A.deleteSelection}>{tr('Delete')}</button>
      </div>
    </>
  );
}

function EdgeTextTab({ edge }: { edge: DiagramEdge }) {
  const pid = st().pageId;
  return <label className="field"><span>{tr('Label')}</span><LiveText value={edge.label ?? ''} placeholder={tr('e.g. HTTPS, gRPC, async')} onText={(value) => (value || undefined) !== edge.label && st().run(typing(updateEdges(pid, [edge.id], (x) => { x.label = value || undefined; }, 'Label'), `edge:${edge.id}:label`))} /></label>;
}

/** Shared by the selection context menu and the Arrange inspector. */
export function NodeDimensions({ id }: { id: string }) {
  const n = useEditor((s) => currentPage(s).nodes.find((node) => node.id === id));
  if (!n) return null;
  const t = n.transform;
  const resize = (dimension: 'width' | 'height', value: number) => st().run(resizeNode(st().pageId, id, { ...t, [dimension]: value }));
  const transform = (patch: Partial<typeof t>) => st().run(setTransform(st().pageId, [id], patch));
  return <div className="grid2 dimensions">
    <NumberField label="Width" value={t.width} min={10} onChange={(v) => resize('width', v)} suffix="px" />
    <NumberField label="Length" value={t.height} min={10} onChange={(v) => resize('height', v)} suffix="px" />
    {n.kind !== 'group' && n.kind !== 'text' && shapeDef(n.type).geom !== 'crowd' && <NumberField label="Height" value={t.depth} min={0} onChange={(v) => transform({ depth: v })} suffix="px" />}
    {n.kind !== 'group' && <NumberField label="Rotation" value={t.rotation} onChange={(v) => transform({ rotation: v })} step={15} suffix="°" />}
  </div>;
}

/** Link a shape (text included) to another page — a sub-diagram — or to a web/mail address. */
function LinkEditor({ node }: { node: DiagramNode }) {
  const pages = useEditor((s) => s.doc.pages), pageId = useEditor((s) => s.pageId);
  const link = node.link ?? '';
  const target = link.startsWith('#page:') ? pages.find((p) => p.id === link.slice(6) || p.name === link.slice(6)) : undefined;
  const kind = !link ? 'none' : target ? 'page:' + target.id : link.startsWith('#page:') ? 'missing' : 'url';
  const setLink = (v: string | undefined) => st().run(updateNodes(pageId, [node.id], (x) => { x.link = v || undefined; }));
  return (
    <>
      <label className="field"><span>{tr('Opens')}</span>
        <Select value={kind} onChange={(e) => { const v = e.target.value; if (v === 'none') setLink(undefined); else if (v === 'url') setLink(link && !link.startsWith('#page:') ? link : 'https://'); else if (v === 'new') A.linkToNewPage(node.id); else if (v.startsWith('page:')) setLink('#page:' + v.slice(5)); }}>
          <option value="none">{tr('Nothing')}</option>
          {pages.filter((p) => p.id !== pageId).map((p) => <option key={p.id} value={'page:' + p.id}>{tr('Page')}: {p.name}</option>)}
          {kind === 'missing' && <option value="missing">{tr('A page that no longer exists')}</option>}
          <option value="url">{tr('Web or mail address…')}</option>
          <option value="new">{tr('＋ New sub-diagram page')}</option>
        </Select></label>
      {kind === 'url' && <label className="field"><span>{tr('Address')}</span><input key={node.id + link} defaultValue={link} inputMode="url" placeholder="https://… / mailto:…" onBlur={(e) => { const v = e.target.value.trim(); if (v && !/^(https?:\/\/|mailto:)/i.test(v)) { st().notify(tr('Links must start with https://, http:// or mailto:')); return; } if (v !== link) setLink(v === 'https://' ? undefined : v); }} /></label>}
      {link && <div className="acts tight"><button type="button" className="btn sm" onClick={() => A.followLink(link)}><Icon name="link" size={14} /> {tr('Open link')}</button></div>}
      <p className="muted small">{tr('On the canvas: Alt/⌥+click the shape to follow its link (Ctrl/⌘+click selects it). In Present mode and the HTML viewer a click is enough.')}</p>
    </>
  );
}

/** Print / PDF sheet for this page (the diagram is scaled to fit inside the margins). */
function PaperPanel({ page }: { page: DiagramPage }) {
  const paper: PaperSetting = page.paper ?? { size: 'fit', orientation: 'landscape' };
  const set = (patch: Partial<PaperSetting>) => st().run(import_setPage(page.id, { paper: { ...paper, ...patch } }));
  const tiles = paperTiles(paper, pageBounds(page));
  return (
    <>
      <label className="field"><span>{tr('Sheet')}</span>
        <Select value={paper.size} onChange={(e) => set({ size: e.target.value as PaperSize, ...(e.target.value === 'A4' && !page.paper ? { orientation: 'portrait' as const } : {}) })}>
          {(Object.keys(PAPER_LABEL) as PaperSize[]).map((k) => <option key={k} value={k}>{tr(PAPER_LABEL[k])}</option>)}
        </Select></label>
      {paper.size !== 'fit' && <>
        <div className="field"><span>{tr('Orientation')}</span><Seg value={paper.orientation} onChange={(v) => set({ orientation: v })} options={[['portrait', tr('Portrait')], ['landscape', tr('Landscape')]]} /></div>
        {paper.size === 'custom' && <div className="grid2">
          <NumberField label={tr('Width')} value={paper.widthMm ?? 210} min={20} max={5000} suffix="mm" onChange={(v) => set({ widthMm: v })} />
          <NumberField label={tr('Height')} value={paper.heightMm ?? 297} min={20} max={5000} suffix="mm" onChange={(v) => set({ heightMm: v })} />
        </div>}
        <NumberField label={tr('Margin')} value={paper.marginMm ?? 8} min={0} max={60} suffix="mm" onChange={(v) => set({ marginMm: v })} />
        {tiles && <p className="muted small">{(tiles.cols * tiles.rows === 1 ? tr('The drawing fits on 1 sheet. Sheets are added automatically as it grows; print and PDF use one sheet each, at 100 %.')
          : tr('The drawing spans {n} sheets ({c} × {r}). Print and PDF use one sheet each, at 100 %.').replace('{n}', String(tiles.cols * tiles.rows)).replace('{c}', String(tiles.cols)).replace('{r}', String(tiles.rows)))}</p>}
      </>}
      {paper.size === 'fit' && <p className="muted small">{tr('No sheets on the canvas. PDF pages take the size of the drawing; printing scales it onto A4 landscape.')}</p>}
    </>
  );
}
