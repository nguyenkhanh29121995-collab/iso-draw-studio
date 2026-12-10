import { useEscapeLayer } from './escape';
import { Select } from './Select';
import { feature, shapeAllowed, useShapeFilter } from '../state/config';
import { t } from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isNodeOnLockedLayer } from '../core/layerLock';
import { isNodeLocked, selectionRoot } from '../core/model';
import { clearGuides, duplicateLayer, moveLayer, moveOutlineNode, outlineDestination, removeLayer, setActiveLayer, updateLayer, setEdgeStyle, setStyle, setTextStyle, moveToLayer, rotateNodes, setPageProps, updateEdges, updateNodes } from '../core/ops';
import { prettyKeys } from '../core/shortcuts';
import { SHAPES, SHAPE_GROUPS, SHAPE_MAP, shapeDef } from '../core/shapes';
import type { DiagramEdge, DiagramNode, Id, Side, Vec2 } from '../core/types';
import * as A from '../state/actions';
import { registry, runCommand } from '../state/commands';
import { currentPage, useEditor } from '../state/store';
import { canLockPages, openPageEditors } from '../state/cloud';
import { PALETTE } from './controls';
import { Icon } from './Icon';
import { ARRANGE_INFO, runArrange } from './DbArrange';

export interface CtxTarget { x: number; y: number; nodeId?: Id; edgeId?: Id; point: Vec2; pageId?: Id; outline?: boolean; layerId?: Id; quick?: boolean; link?: { from: Id; port?: string; edge?: Id }; fromMore?: boolean }

/** One menu entry. `sub` opens a cascading submenu; `swatches` renders a colour row. */
interface Item {
  label?: string; icon?: string; kbd?: string; run?: () => void; sub?: Item[] | (() => Item[]);
  content?: ReactNode;
  danger?: boolean; disabled?: boolean; checked?: boolean; sep?: boolean; header?: string;
  swatches?: { colors: string[]; value?: string; pick: (c: string) => void };
  grid?: { label: string; run: () => void }[];
  /** v1.28: a compact row of icon buttons (cut / copy / paste / duplicate / delete) */
  row?: Item[];
}

const st = () => useEditor.getState();
const k = (id: string) => { const x = registry.keysFor(id); return x ? prettyKeys(x) : undefined; };
/** a registered command; the label is an English key and is translated here (v1.28: it used not to be) */
const cmd = (label: string, id: string, extra: Partial<Item> = {}): Item => ({ label: t(label), kbd: k(id), run: () => runCommand(id), ...extra });
const cap = (x: string) => t(x[0].toUpperCase() + x.slice(1));
const SEP: Item = { sep: true };
const QUICK = ['rounded', 'rect', 'ellipse', 'diamond', 'terminator', 'process', 'server', 'database', 'gateway', 'microservice', 'queue', 'user', 'cloud', 'note', 'text', 'container'];
const SHAPE_SWAP = ['rect', 'rounded', 'ellipse', 'diamond', 'hexagon', 'parallelogram', 'terminator', 'process', 'document', 'cylinder', 'server', 'database', 'queue', 'cloud', 'gateway', 'microservice'];
const EDGE_COLORS = ['#2b2a27', '#3d6fd6', '#0ea59a', '#7a5cc7', '#e0873f', '#d8442f', '#4f9a3a', '#8a8475'];

/* ------------------------------------------------------------------ menu models */

function lockedLayerItems(): Item[] {
  return [{ header: t('Layer locked · unlock in Layers') }, cmd('Copy', 'copy'), cmd('Zoom to selection', 'zoomSelection')];
}

function outlineItems(n: DiagramNode): Item[] {
  const p = currentPage(st()), blocked = isNodeLocked(p, n);
  const siblings = p.nodes.filter((x) => x.layerId === n.layerId && x.parentId === n.parentId).reverse();
  const i = siblings.findIndex((x) => x.id === n.id);
  const move = (drop: Parameters<typeof moveOutlineNode>[2]) => st().run(moveOutlineNode(p.id, n.id, drop));
  const parents = p.nodes.filter((x) => x.id !== n.parentId && outlineDestination(p, n.id, { kind: 'inside', id: x.id }));
  return [
    { label: t('Move up in Layers'), disabled: blocked || i < 1, run: () => move({ kind: 'before', id: siblings[i - 1].id }) },
    { label: t('Move down in Layers'), disabled: blocked || i >= siblings.length - 1, run: () => move({ kind: 'after', id: siblings[i + 1].id }) },
    { label: t('Move into'), disabled: !parents.length, sub: parents.map((x) => ({ label: x.text.title || x.type, run: () => move({ kind: 'inside', id: x.id }) })) },
    { label: t('Move out of parent'), disabled: blocked || !n.parentId, run: () => { if (n.parentId) move({ kind: 'before', id: n.parentId }); } },
    { label: t(n.hidden ? 'Show object' : 'Hide object'), disabled: blocked, run: () => st().run(updateNodes(p.id, [n.id], (x) => { x.hidden = !x.hidden; }, 'Visibility')) }
  ];
}

function layerItems(id: Id): Item[] {
  const p = currentPage(st());
  const index = p.layers.findIndex((layer) => layer.id === id), layer = p.layers[index];
  if (!layer) return [];
  const selectLayer = () => st().select(p.nodes.filter((n) => n.layerId === id).map((n) => n.id));
  if (st().readOnly) return [{ header: layer.name }, { label: t('Select layer objects'), run: selectLayer }];
  const update = (patch: Partial<typeof layer>) => st().run(updateLayer(p.id, id, patch));
  return [
    { header: layer.name },
    { label: t('Set active layer'), disabled: p.activeLayerId === id, run: () => st().run(setActiveLayer(p.id, id)) },
    { label: t('Select layer objects'), run: selectLayer },
    { label: t('Rename layer…'), run: () => { const name = window.prompt(t('Layer name'), layer.name)?.trim(); if (name) update({ name }); } },
    { label: t(layer.visible ? 'Hide layer' : 'Show layer'), run: () => update({ visible: !layer.visible }) },
    { label: t(layer.locked ? 'Unlock layer' : 'Lock layer'), run: () => update({ locked: !layer.locked }) },
    { label: t('Move layer up'), disabled: index === p.layers.length - 1, run: () => st().run(moveLayer(p.id, id, 1)) },
    { label: t('Move layer down'), disabled: index === 0, run: () => st().run(moveLayer(p.id, id, -1)) },
    { label: t('Duplicate layer'), run: () => st().run(duplicateLayer(p.id, id)) },
    { label: t('Delete layer'), danger: true, disabled: p.layers.length < 2 || layer.locked, run: () => st().run(removeLayer(p.id, id)) }
  ];
}

function nodeItems(ns: DiagramNode[], point: Vec2): Item[] {
  const pid = st().pageId, p = currentPage(st()), ids = ns.map((n) => n.id), n = ns[0], multi = ns.length > 1;
  const leaf = ns.filter((x) => x.kind !== 'group');
  const leafIds = leaf.map((x) => x.id);
  const isGroup = ns.some((x) => x.kind === 'group');
  const locked = ns.every((x) => x.locked);
  const def = shapeDef(n.type);
  const style = (patch: Parameters<typeof setStyle>[2]) => st().run(setStyle(pid, ids, patch));
  const kindName = n.kind === 'group' ? t('Group') : def.name;
  // v1.28 (C7): ~10 rows instead of 46 controls — the size fields live in Inspector → Arrange, the
  // rarer commands moved into "Link & sub-diagram ›" and "More ›"
  return [
    { header: multi ? t('{n} shapes', { n: ns.length }) : n.text.title && n.text.title !== def.name ? `${kindName} · ${n.text.title}` : kindName },
    { row: [
      { ...cmd('Cut', 'cut', { icon: 'cut' }), disabled: locked },
      cmd('Copy', 'copy', { icon: 'copy' }),
      ...(st().clipboard ? [{ label: t('Paste here'), icon: 'paste', kbd: k('paste'), run: () => A.paste(point) }] : []),
      cmd('Duplicate', 'duplicate', { icon: 'duplicate' }),
      cmd('Delete', 'delete', { icon: 'trash', danger: true, disabled: locked }),
    ] },
    SEP,
    cmd('Edit text', 'editLabel', { icon: 'text', disabled: multi }),
    cmd('Add comment', 'addComment', { icon: 'comment', disabled: multi, run: () => A.startComment(point, n.id) }),
    SEP,
    { swatches: { colors: PALETTE, value: n.style.fill, pick: (c) => st().run(setStyle(pid, ids, { fill: c, fillEnabled: true })) } },
    {
      label: t('Format'), icon: 'brush', sub: () => [
        cmd('Edit style…', 'editStyle'),
        { header: t('Line') },
        ...(['solid', 'dashed', 'dotted'] as const).map((d): Item => ({ label: cap(d), checked: n.style.strokeDash === d, run: () => style({ strokeDash: d }) })),
        { label: t('No border'), checked: !n.style.strokeEnabled, run: () => style({ strokeEnabled: !n.style.strokeEnabled }) },
        { swatches: { colors: ['#2b2a27', '#3d6fd6', '#0ea59a', '#7a5cc7', '#e0873f', '#d8442f', '#4f9a3a', '#8a8475'], value: n.style.stroke, pick: (c) => style({ stroke: c, strokeEnabled: true }) } },
        SEP,
        { label: t('Shadow'), checked: n.style.shadow, run: () => style({ shadow: !n.style.shadow }) },
        { label: t('Glow'), checked: n.style.glow, run: () => style({ glow: !n.style.glow }) },
        { label: t('Gradient'), checked: n.style.gradient, run: () => style({ gradient: !n.style.gradient }) },
        { label: t('Rounded corners'), checked: n.style.radius > 0, run: () => style({ radius: n.style.radius > 0 ? 0 : 10 }) },
        SEP,
        {
          label: t('Label position'), sub: (['inside', 'top', 'below', 'under', 'above', 'hidden'] as const).map((pos): Item => ({ label: cap(pos), checked: n.textStyle.position === pos, run: () => st().run(setTextStyle(pid, ids, { position: pos })) }))
        },
        { label: t('Pill label'), checked: n.textStyle.pill, run: () => st().run(setTextStyle(pid, ids, { pill: !n.textStyle.pill })) },
        { label: t('Bold'), checked: n.textStyle.bold, run: () => st().run(setTextStyle(pid, ids, { bold: !n.textStyle.bold })) },
        SEP,
        { header: t('Status') },
        { label: t('● Healthy'), checked: (n.status ?? 'ok') === 'ok', run: () => st().run(updateNodes(pid, leafIds, (x) => { x.status = 'ok'; }, 'Status')) },
        { label: t('▲ Down'), checked: n.status === 'down', run: () => st().run(updateNodes(pid, leafIds, (x) => { x.status = 'down'; }, 'Status')) },
        { label: t('Load meter'), checked: n.meter != null, run: () => st().run(updateNodes(pid, leafIds, (x) => { x.meter = n.meter != null ? null : 50; }, 'Load meter')) },
        SEP,
        cmd('Copy style', 'copyStyle'),
        cmd('Paste style', 'pasteStyle', { disabled: !st().styleClip })
      ]
    },
    {
      label: t('Arrange'), icon: 'layout', sub: () => [
        ...(!multi && !locked && !st().readOnly ? [{ label: t('Size & rotation…'), run: () => st().set({ inspectorTab: 'arrange', rightOpen: true, mobileSheet: 'inspector' }) } as Item, SEP] : []),
        cmd('Bring to front', 'toFront'), cmd('Bring forward', 'forward'), cmd('Send backward', 'backward'), cmd('Send to back', 'toBack'),
        SEP,
        cmd('Raise (3D)', 'raise'), cmd('Lower (3D)', 'lower'),
        { label: t('Rotate 90°'), run: () => st().run(rotateNodes(pid, ids, 90)) },
        ...(multi ? [
          SEP,
          { label: t('Align'), sub: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']].map(([m, l]): Item => ({ label: t(l), run: () => A.align(m as Parameters<typeof A.align>[0]) })) },
          { label: t('Distribute horizontally'), disabled: ns.length < 3, run: () => A.distribute('h') },
          { label: t('Distribute vertically'), disabled: ns.length < 3, run: () => A.distribute('v') },
          { label: t('Match size (to first)'), sub: [{ label: t('Width'), run: () => A.matchSize('w') }, { label: t('Height'), run: () => A.matchSize('h') }, { label: t('Both'), run: () => A.matchSize('both') }] }
        ] as Item[] : []),
        SEP,
        cmd('Wrap in container', 'wrapContainer'),
        { label: t('Auto layout (selection)'), disabled: !multi, sub: layoutItems() }
      ]
    },
    ...(multi ? [cmd('Group', 'group', { icon: 'groupIcon' })] : []),
    ...(isGroup ? [cmd('Ungroup', 'ungroup', { icon: 'ungroupIcon' })] : []),
    ...(ns.some((x) => x.kind === 'container' || x.kind === 'swimlane' || x.kind === 'table') ? [cmd(ns.every((x) => x.collapsed) ? 'Expand' : 'Collapse', 'collapse', { icon: ns.every((x) => x.collapsed) ? 'plus' : 'minus' })] : []),
    // a table of a database page: show only it and the tables related to it
    ...(!multi && n.dbml?.startsWith('table:') && p.dbml !== undefined ? [{ label: t('Related tables'), icon: 'target', sub: [1, 2, 3].map((d): Item => ({ label: t('{n} step(s) away', { n: d }), run: () => void import('../state/dbml').then((D) => D.focusDbTable(p.id, n.id, d)) })).concat(p.dbmlView ? [SEP, { label: t('All tables'), run: () => void import('../state/dbml').then((D) => D.setDbView(p.id, undefined)) }] : []) } as Item] : []),
    cmd(locked ? 'Unlock' : 'Lock', 'lock', { icon: locked ? 'unlock' : 'lock' }),
    {
      label: t('Change shape'), icon: 'square', disabled: !leaf.length || leaf.some((x) => x.kind !== 'shape'),
      grid: SHAPE_SWAP.filter((t) => SHAPE_MAP[t] && shapeAllowed(t)).map((t) => ({ label: SHAPE_MAP[t].name, run: () => st().run(updateNodes(pid, leafIds, (x) => { x.type = t; x.transform = { ...x.transform, depth: SHAPE_MAP[t].depth }; }, 'Change shape')) }))
    },
    {
      label: t('Link & sub-diagram'), icon: 'link', sub: () => [
        { label: t('Edit link & tooltip…'), disabled: multi, run: () => st().set({ inspectorTab: 'data', rightOpen: true, mobileSheet: 'inspector' }) },
        ...(!multi && n.link ? [{ label: t('Open link'), kbd: 'Alt/⌥+click', run: () => A.followLink(n.link) } as Item] : []),
        ...(!multi && !n.link ? [{ label: t('Link to a new sub-diagram page'), run: () => A.linkToNewPage(n.id) } as Item] : []),
        { label: t('Make sub-diagram (move to its own page)'), run: () => A.makeSubDiagramFromSelection() },
        ...(n.link ? [{ label: t(n.link.startsWith('#page:') ? 'Go to linked page' : 'Open link ↗'), run: () => openLink(n.link!) }] : []),
      ]
    },
    {
      label: t('More'), icon: 'more', sub: () => [
        cmd('Edit data…', 'editData', { icon: 'tag', disabled: multi }),
        {
          label: t('Select'), icon: 'cursor', sub: [
            { label: t('Children'), disabled: !ns.some((x) => p.nodes.some((c) => c.parentId === x.id)), run: A.selectChildren },
            cmd('Same type', 'selectSimilar'),
            { label: t('Same fill colour'), run: A.selectSameFill },
            SEP,
            { label: t('Its connectors'), run: () => A.selectConnected('edges') },
            { label: t('Neighbours'), run: () => A.selectConnected('neighbours') },
            { label: t('Everything downstream'), run: () => A.selectConnected('downstream') }
          ]
        },
        {
          label: t('Connect'), icon: 'connector', disabled: multi || n.kind !== 'shape', sub: ([['e', 'Clone → right', 'cloneE'], ['s', 'Clone ↓ below', 'cloneS'], ['w', 'Clone ← left', 'cloneW'], ['n', 'Clone ↑ above', 'cloneN']] as [Side, string, string][]).map(([d, l, id]): Item => ({ label: t(l), kbd: k(id), run: () => A.cloneAndConnect(n.id, d) }))
        },
        {
          label: t('Move to layer'), icon: 'layers', disabled: p.layers.length < 2,
          sub: p.layers.map((l): Item => ({ label: l.name, checked: n.layerId === l.id, run: () => st().run(moveToLayer(pid, ids, l.id)) }))
        },
        {
          label: t('Export selection'), icon: 'download', sub: [
            cmd('Copy as PNG (clipboard)', 'copyImage'),
            { label: t('SVG (2D)'), run: () => A.exportSelection('svg') },
            { label: t('PNG (3D view)'), run: () => A.exportSelection('png3d') },
            ...(feature('scratchpad') ? [{ label: t('Add to scratchpad'), run: A.addToScratchpad }] : [])
          ]
        },
        SEP,
        cmd('Zoom to selection', 'zoomSelection', { icon: 'target' }),
      ]
    },
  ];
}

function edgeItems(es: DiagramEdge[], point: Vec2): Item[] {
  const pid = st().pageId, e = es[0], ids = es.map((x) => x.id), s = e.style;
  const sty = (patch: Parameters<typeof setEdgeStyle>[2]) => st().run(setEdgeStyle(pid, ids, patch));
  const heads = [['none', 'None'], ['arrow', 'Arrow'], ['triangle', 'Open triangle'], ['diamond', 'Diamond'], ['circle', 'Circle'], ['one', 'ER: one'], ['many', 'ER: many'], ['zeroOne', 'ER: zero or one'], ['zeroMany', 'ER: zero or many']] as const;
  const p = currentPage(st());
  const name = (id: Id) => p.nodes.find((n) => n.id === id)?.text.title || t('shape');
  return [
    { header: es.length > 1 ? t('{n} connectors', { n: es.length }) : `${name(e.source.nodeId)} → ${name(e.target.nodeId)}` },
    cmd('Edit label', 'editLabel', { icon: 'text', disabled: es.length > 1 }),
    SEP,
    { swatches: { colors: EDGE_COLORS, value: s.color, pick: (c) => sty({ color: c }) } },
    { label: t('Router'), icon: 'connector', sub: (['orthogonal', 'straight', 'curved', 'manual'] as const).map((r): Item => ({ label: cap(r), checked: e.router === r, run: () => st().run(updateEdges(pid, ids, (x) => { x.router = r; if (r !== 'manual' && r !== 'curved') x.waypoints = []; }, 'Router')) })) },
    { label: t('Line & arrows'), icon: 'brush', sub: () => [
      ...(['solid', 'dashed', 'dotted'] as const).map((d): Item => ({ label: cap(d), checked: s.dash === d, run: () => sty({ dash: d }) })),
      SEP, ...[1, 1.5, 2, 3, 4].map((w): Item => ({ label: `${w} px`, checked: s.width === w, run: () => sty({ width: w }) })),
      SEP,
      { label: t('Start arrow'), sub: heads.map(([h, l]): Item => ({ label: t(l), checked: s.arrowStart === h, run: () => sty({ arrowStart: h }) })) },
      { label: t('End arrow'), sub: heads.map(([h, l]): Item => ({ label: t(l), checked: s.arrowEnd === h, run: () => sty({ arrowEnd: h }) })) },
    ] },
    { label: t('Flow animation'), icon: 'play', checked: s.flow, run: () => sty({ flow: !s.flow }) },
    { label: t('Waypoints'), icon: 'target', sub: [
      { label: t('Add waypoint here'), disabled: es.length > 1 || e.router === 'curved', run: () => A.addWaypointAt(e.id, point) },
      cmd('Reset waypoints', 'resetWaypoints', { disabled: !es.some((x) => x.waypoints.length) }),
    ] },
    { label: t('Reverse direction'), icon: 'replay', run: A.reverse },
    { label: t('Select'), icon: 'cursor', sub: [{ label: t('Source shape'), run: () => st().select(es.map((x) => x.source.nodeId)) }, { label: t('Target shape'), run: () => st().select(es.map((x) => x.target.nodeId)) }, { label: t('Both ends'), run: () => st().select(es.flatMap((x) => [x.source.nodeId, x.target.nodeId])) }] },
    { label: t('More'), icon: 'more', sub: () => [
      cmd('Edit style…', 'editStyle', { icon: 'brush' }),
      cmd('Edit data…', 'editData', { icon: 'tag', disabled: es.length > 1 }),
      cmd('Copy style', 'copyStyle'), cmd('Paste style', 'pasteStyle', { disabled: !st().styleClip }),
    ] },
    SEP,
    cmd('Delete', 'delete', { icon: 'trash', danger: true })
  ];
}

function layoutItems(): Item[] {
  return (['hierarchical', 'tree', 'radial', 'circle', 'grid', 'organic'] as const).map((kd): Item => ({ label: cap(kd), run: () => void A.autoLayout(kd, kd === 'tree' ? 'TB' : 'LR') }));
}

function canvasItems(point: Vec2, pageId?: Id): Item[] {
  const s = st(), p = s.doc.pages.find((page) => page.id === pageId) ?? currentPage(s), set = s.set;
  const index = s.doc.pages.indexOf(p);
  const activate = () => { if (st().pageId !== p.id) st().setPage(p.id); };
  const at = () => pageId ? A.viewCenter() : point;
  const add = (t: string) => () => { activate(); const n = A.addShape(t, at()); if (n && (t === 'text' || t === 'note')) set({ editingId: n.id }); };
  return [
    ...(pageId ? [
      { label: t('Rename…'), run: () => { const name = window.prompt(t('Page name'), p.name); if (name?.trim()) A.renameCurrentPage(name.trim(), p.id); } },
      { label: t('Duplicate page'), run: () => A.duplicatePage(p.id) },
      { label: t('Move left'), disabled: index === 0, run: () => A.movePageBy(-1, p.id) },
      { label: t('Move right'), disabled: index === s.doc.pages.length - 1, run: () => A.movePageBy(1, p.id) },
      { label: t('Delete page'), icon: 'trash', danger: true, disabled: s.doc.pages.length < 2, run: () => A.deletePage(p.id) },
      // v1.24: owners and managers of a cloud project choose who may edit this page
      ...(feature('pageLocks') && canLockPages() ? [{ label: t('Who can edit this page…'), icon: 'lock', run: () => openPageEditors(p.id) }] : []),
      SEP
    ] : []),
    ...(s.clipboard ? [{ label: t('Paste here'), icon: 'copy', kbd: k('paste'), run: () => { activate(); A.paste(at()); } }] : []),
    { header: t('Add shape here') },
    { grid: QUICK.filter((t) => SHAPE_MAP[t] && shapeAllowed(t)).map((t) => ({ label: SHAPE_MAP[t].name, run: add(t) })) },
    { label: t('Insert'), icon: 'plus', sub: [...([['Text', 'text'], ['Note', 'note'], ['Container', 'container'], ['Swimlane', 'swimlane'], ['Table (ERD)', 'table']] as const).filter(([, ty]) => shapeAllowed(ty)).map(([label, ty]) => ({ label: t(label), run: add(ty) })), { label: t('Image…'), run: () => { activate(); set({ tool: 'image' }); } }, SEP, { label: t('From Mermaid / CSV / SQL…'), run: () => set({ dialog: 'import' }) }, { label: t('Template page…'), run: () => set({ dialog: 'templates' }) }] },
    SEP,
    { label: `${t('Undo')}${s.undoLabel ? ' ' + t(s.undoLabel) : ''}`, kbd: k('undo'), disabled: !s.canUndo, run: s.undo },
    { label: `${t('Redo')}${s.redoLabel ? ' ' + t(s.redoLabel) : ''}`, kbd: k('redo'), disabled: !s.canRedo, run: s.redo },
    { label: t('Add comment here'), icon: 'comment', kbd: k('addComment'), run: () => { activate(); A.startComment(at()); } },
    SEP,
    { label: t('Select'), icon: 'cursor', sub: [cmd('All', 'selectAll'), cmd('Shapes', 'selectNodes'), cmd('Connectors', 'selectEdges')].map((item) => ({ ...item, run: () => { activate(); item.run?.(); } })) },
    ...(p.dbml !== undefined ? [{ label: t('Arrange tables'), icon: 'layout', sub: ARRANGE_INFO.map((a) => ({ label: t(a.name), checked: (p.dbArrange ?? 'lr') === a.kind, run: () => { activate(); runArrange(a.kind); } })) }] : []),
    { label: t('Auto layout'), icon: 'layout', sub: layoutItems().map((item) => ({ ...item, run: () => { activate(); item.run?.(); } })) },
    {
      label: t('View'), icon: 'eye', sub: [
        { label: t('3D isometric'), checked: s.mode === '3d', kbd: k('toggle3d'), run: () => set({ mode: '3d' }) },
        { label: t('2D top view'), checked: s.mode === '2d', run: () => set({ mode: '2d' }) },
        { label: t('Reset view angle'), disabled: s.mode === '2d', run: () => A.env.renderer?.resetAngle() },
        cmd('Orbit left', 'rotateLeft'), cmd('Orbit right', 'rotateRight'),
        SEP,
        cmd('Zoom to fit', 'fit'), { label: t('Zoom 100%'), run: () => A.env.renderer?.setZoom(1) },
        SEP,
        { label: t('Grid'), checked: s.settings.grid, kbd: k('grid'), run: () => s.setSettings({ grid: !s.settings.grid }) },
        { label: t('Snap to grid'), checked: s.settings.snap, run: () => s.setSettings({ snap: !s.settings.snap }) },
        { label: t('Smart guides'), checked: s.settings.guides, run: () => s.setSettings({ guides: !s.settings.guides }) },
        { label: t('Flow animation'), checked: s.settings.flow, kbd: k('flow'), run: () => s.setSettings({ flow: !s.settings.flow }) },
        { label: t('Minimap'), checked: s.settings.minimap, run: () => s.setSettings({ minimap: !s.settings.minimap }) },
        { label: t('FPS meter'), checked: s.settings.fpsMeter, kbd: k('fpsMeter'), run: () => runCommand('fpsMeter') },
        ...(feature('comments') ? [{ label: t('Comments'), checked: s.settings.showComments, run: () => s.setSettings({ showComments: !s.settings.showComments }) }] : []),
        SEP,
        { label: t('Rulers (2D)'), checked: s.settings.rulers, kbd: k('rulers'), run: () => runCommand('rulers') },
        { label: `${t('Clear guides')} (${p.guides?.length ?? 0})`, disabled: !p.guides?.length, run: () => s.run(clearGuides(p.id)) }
      ]
    },
    {
      label: t('Page'), icon: 'file', sub: [
        { label: t('New blank page'), run: () => A.newPage() }, { label: t('New from template…'), run: () => set({ dialog: 'templates' }) }, { label: t('Duplicate page'), run: () => A.duplicatePage(p.id) },
        p.locked === true
          ? { label: t('Unlock page'), icon: 'unlock', kbd: k('lock'), run: () => { activate(); A.togglePageLock(); } }
          : { label: t('Lock entire page'), icon: 'lock', kbd: k('lock'), run: () => { activate(); A.togglePageLock(); } },
        { header: t('Background') },
        { swatches: { colors: ['#f4f1e9', '#ffffff', '#f6f3fd', '#eef8f1', '#eaf1fb', '#1c1b18'], value: p.background.color, pick: (c) => s.run(setPageProps(p.id, { background: { ...p.background, color: c === '#f4f1e9' ? '' : c } })) } }
      ]
    },
    SEP,
    cmd('Find…', 'find', { icon: 'search' }),
    cmd('Export…', 'exportPng', { icon: 'download' }),
    { label: t('Present'), icon: 'play', kbd: k('present'), run: () => { activate(); runCommand('present'); } }
  ];
}

function openLink(link: string) {
  if (link.startsWith('#page:')) { const name = link.slice(6); const pg = st().doc.pages.find((p) => p.name === name || p.id === name); if (pg) st().setPage(pg.id); else st().notify(t('Page “{name}” not found', { name })); }
  else if (/^https?:\/\//.test(link)) window.open(link, '_blank', 'noopener,noreferrer');
}

/* ------------------------------------------------------------------ rendering */

export function ContextMenu({ target, onClose }: { target: CtxTarget; onClose: () => void }) {
  // resolve the click to what draw.io would select (outermost group unless already inside it)
  // decide what the menu acts on (draw.io: the outermost group unless already selected); selection is
  // applied in an effect, never during render
  const [{ items, select }] = useState<{ items: Item[]; select: Id[] | null }>(() => {
    const s = st(), p = currentPage(s);
    if (target.layerId) return { select: null, items: layerItems(target.layerId) };
    if (target.pageId) return { select: null, items: canvasItems(target.point, target.pageId) };
    if (target.link) return { select: null, items: [] };
    if (target.quick) return { select: null, items: [{ header: t('Add shape here') }, { grid: QUICK.filter((t) => SHAPE_MAP[t] && shapeAllowed(t)).map((t) => ({ label: SHAPE_MAP[t].name, run: () => { const n = A.addShape(t, target.point); if (n && (t === 'text' || t === 'note')) st().set({ editingId: n.id }); } })) }] };
    if (target.nodeId) {
      const id = target.outline || s.selection.has(target.nodeId) ? target.nodeId : selectionRoot(p, target.nodeId);
      const ids = !target.outline && s.selection.has(id) ? [...s.selection] : [id];
      const ns = ids.map((x) => p.nodes.find((n) => n.id === x)).filter((n): n is DiagramNode => !!n);
      if (ns.length) {
        const items = s.readOnly ? [{ header: ns[0].text.title }, cmd('Copy', 'copy'), cmd('Zoom to selection', 'zoomSelection')]
          : ns.some((n) => isNodeOnLockedLayer(p, n)) ? lockedLayerItems() : nodeItems(ns, target.point);
        if (target.outline && !s.readOnly && !isNodeOnLockedLayer(p, ns[0])) items.splice(1, 0, { label: t('Layers'), icon: 'layers', sub: outlineItems(ns[0]) });
        return { items, select: target.outline || !s.selection.has(id) ? [id] : null };
      }
    }
    if (target.edgeId) {
      const ids = s.selection.has(target.edgeId) ? [...s.selection] : [target.edgeId];
      const es = ids.map((x) => p.edges.find((e) => e.id === x)).filter((e): e is DiagramEdge => !!e);
      if (es.length) return { items: es.some((e) => p.layers.find((l) => l.id === e.layerId)?.locked) ? lockedLayerItems() : edgeItems(es, target.point), select: s.selection.has(target.edgeId) ? null : [target.edgeId] };
    }
    return { items: canvasItems(target.point), select: s.selection.size ? [] : null };
  });
  useEffect(() => { if (select) st().select(select); }, [select]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const el = e.target as HTMLElement;
      // the button that opened the menu toggles it itself (closing here would just reopen it on click)
      if (el.closest?.('.ctx, .paper-select-menu, [data-menu-toggle]') || (e.button === 0 && target.pageId && el.closest<HTMLElement>('[data-page-tab]')?.dataset.pageTab === target.pageId)) return;
      onClose();
    };
    const t = setTimeout(() => addEventListener('pointerdown', away, true), 0);
    const onScroll = (event: Event) => { if (!(event.target as HTMLElement)?.closest?.('.ctx, .paper-select-menu')) onClose(); };
    const space = (e: KeyboardEvent) => { if (target.pageId && e.key === ' ' && e.defaultPrevented) onClose(); };
    addEventListener('keydown', space);
    addEventListener('wheel', onScroll, { passive: true }); addEventListener('resize', onScroll); addEventListener('blur', onScroll);
    return () => { clearTimeout(t); removeEventListener('keydown', space); removeEventListener('pointerdown', away, true); removeEventListener('wheel', onScroll); removeEventListener('resize', onScroll); removeEventListener('blur', onScroll); };
  }, [onClose, target.pageId]);
  // portal: the stage is its own stacking context (isolation), menus must float above side panels
  if (target.link) return createPortal(<ConnectPicker target={target} onClose={onClose} />, document.body);
  return createPortal(<Menu items={items} x={target.x} y={target.y} onClose={onClose} label={target.pageId ? t('Page actions for {name}', { name: st().doc.pages.find((page) => page.id === target.pageId)?.name ?? t('page') }) : undefined} preferAbove={!!target.pageId} root />, document.body);
}

function Menu({ items, x, y, onClose, root, parentRect, onBack, label, preferAbove, onEnterBranch, onLeaveBranch }: { onEnterBranch?: () => void; onLeaveBranch?: () => void; label?: string; preferAbove?: boolean; items: Item[]; x: number; y: number; onClose: () => void; root?: boolean; parentRect?: DOMRect; onBack?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });
  const [open, setOpen] = useState<{ i: number; rect: DOMRect } | null>(null);
  const hoverT = useRef<number>(0);
  const closeT = useRef<number>(0);
  const cancelClose = () => { clearTimeout(closeT.current); onEnterBranch?.(); };
  const queueClose = () => {
    clearTimeout(closeT.current);
    closeT.current = window.setTimeout(() => setOpen(null), 220);
  };
  const leaveTrigger = () => { clearTimeout(hoverT.current); queueClose(); };
  useEffect(() => () => {
    clearTimeout(hoverT.current);
    clearTimeout(closeT.current);
  }, []);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = x, top = preferAbove ? y - h - 4 : y;
    if (parentRect) { left = parentRect.right - 4; top = parentRect.top - 6; if (left + w > innerWidth - 4) left = Math.max(4, parentRect.left - w + 4); }
    left = Math.max(4, Math.min(innerWidth - w - 4, left)); top = Math.max(4, Math.min(innerHeight - h - 4, top));
    setPos({ left, top, ready: true });
    (root || onBack) && el.querySelector<HTMLButtonElement>('button.mi:not(:disabled)')?.focus({ preventScroll: true });
  }, [x, y, parentRect, root, onBack, preferAbove]);
  const subOf = (it: Item) => (typeof it.sub === 'function' ? it.sub() : it.sub) ?? [];
  const openSub = (i: number, el: HTMLElement) => {
    cancelClose();
    setOpen({ i, rect: el.getBoundingClientRect() });
  };
  const act = (it: Item) => { if (it.disabled) return; onClose(); it.run?.(); };
  // the deepest open menu owns the keyboard, even when focus is still on the button that opened it
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    if (open) return;
    const h = (e: KeyboardEvent) => { if ((e.target as HTMLElement)?.closest?.('input, textarea, .paper-select')) return; if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) keyRef.current(e); };
    addEventListener('keydown', h, true);
    return () => removeEventListener('keydown', h, true);
  }, [open]);
  useEscapeLayer(!open, () => { clearTimeout(hoverT.current); clearTimeout(closeT.current); if (onBack) onBack(); else { onClose(); (document.activeElement as HTMLElement | null)?.blur(); } }, 40);
  const onKey = (e: KeyboardEvent) => {
    const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>(':scope > .qrow button:not(:disabled), :scope > button.mi:not(:disabled), :scope > .grid button, :scope > .swr button') ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus(); }
    else if (e.key === 'ArrowRight') { const b = document.activeElement as HTMLElement; const idx = Number(b?.dataset.idx); if (!isNaN(idx) && items[idx]?.sub) { e.preventDefault(); e.stopPropagation(); openSub(idx, b); } }
    else if (e.key === 'ArrowLeft' && onBack) { e.preventDefault(); e.stopPropagation(); onBack(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (onBack) onBack(); else onClose(); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); e.stopPropagation(); (e.key === 'Home' ? btns[0] : btns[btns.length - 1])?.focus(); }
  };
  keyRef.current = onKey;
  let body: ReactNode[] = items.map((it, i) => {
    if (it.content) return <div className="ctx-fields" key={i}>{it.content}</div>;
    if (it.sep) return <hr key={i} />;
    if (it.header) return <div key={i} className="mh">{it.header}</div>;
    if (it.row) return <div key={i} className="qrow" role="group" aria-label={t('Edit')}>{it.row.map((q, j) => <button key={j} type="button" role="menuitem" className={'qb' + (q.danger ? ' danger' : '')} disabled={q.disabled}
      aria-label={q.label} title={q.kbd ? `${q.label} (${q.kbd})` : q.label} onClick={() => act(q)}><Icon name={q.icon ?? 'square'} size={16} /></button>)}</div>;
    if (it.swatches) { const sw = it.swatches; return <div key={i} className="swr" role="group" aria-label={t('Colours')}>{sw.colors.map((c) => <button key={c} type="button" className={c.toLowerCase() === sw.value?.toLowerCase() ? 'on' : ''} style={{ background: c }} aria-label={t('Colour {c}', { c })} onClick={() => { onClose(); sw.pick(c); }} />)}</div>; }
    if (it.grid) {
      const g = it.grid;
      const grid = <div key={i + 'g'} className="grid">{g.map((q) => <button key={q.label} type="button" disabled={it.disabled} onClick={() => { onClose(); q.run(); }}>{q.label}</button>)}</div>;
      if (!it.label) return grid;
      return (<div key={i} className="sub-wrap" onMouseLeave={leaveTrigger} onMouseEnter={(e) => { cancelClose(); clearTimeout(hoverT.current); const el = e.currentTarget.firstElementChild as HTMLElement; hoverT.current = window.setTimeout(() => openSub(i, el), 120); }}>
        <button type="button" className={'mi has-sub' + (open?.i === i ? ' open' : '')} data-idx={i} disabled={it.disabled} onClick={(e) => openSub(i, e.currentTarget)}>{it.icon ? <Icon name={it.icon} size={15} /> : <span className="ic-sp" />}<span className="lb">{it.label}</span><Icon name="chevronRight" size={14} /></button>
      </div>);
    }
    const hasSub = !!it.sub;
    return (
      <button key={i} type="button" role="menuitem" data-idx={i} className={'mi' + (it.danger ? ' danger' : '') + (hasSub ? ' has-sub' : '') + (open?.i === i ? ' open' : '')} disabled={it.disabled}
        aria-haspopup={hasSub ? 'menu' : undefined} aria-expanded={hasSub ? open?.i === i : undefined} aria-checked={it.checked}
        onMouseLeave={hasSub ? leaveTrigger : undefined}
        onMouseEnter={(e) => { cancelClose(); clearTimeout(hoverT.current); const el = e.currentTarget; hoverT.current = window.setTimeout(() => (hasSub ? openSub(i, el) : setOpen(null)), hasSub ? 120 : 200); }}
        onClick={(e) => (hasSub ? openSub(i, e.currentTarget) : act(it))}>
        {it.checked != null ? <span className={'ck' + (it.checked ? ' on' : '')}>{it.checked ? '✓' : ''}</span> : it.icon ? <Icon name={it.icon} size={15} /> : <span className="ic-sp" />}
        <span className="lb">{it.label}</span>
        {it.kbd && <kbd>{it.kbd}</kbd>}
        {hasSub && <Icon name="chevronRight" size={14} />}
      </button>
    );
  });
  if (!items.length) body = [<div key="e" className="mh">{t('Nothing here')}</div>];
  const sub = open ? items[open.i] : null;
  const subItems: Item[] | null = sub ? (sub.grid ? [{ grid: sub.grid }] : subOf(sub)) : null;
  return (
    <>
      <div ref={ref} className={'ctx menu' + (root ? ' root' : ' sub')} role="menu" aria-label={label} onMouseEnter={onEnterBranch} onMouseLeave={onLeaveBranch} style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }} onContextMenu={(e) => e.preventDefault()}>{body}</div>
      {sub && subItems && open && <Menu items={subItems} x={0} y={0} parentRect={open.rect} onClose={onClose} onEnterBranch={cancelClose} onLeaveBranch={() => { queueClose(); onLeaveBranch?.(); }} onBack={() => { const b = ref.current?.querySelector<HTMLElement>(`[data-idx="${open.i}"]`); setOpen(null); b?.focus(); }} />}
    </>
  );
}

function ConnectPicker({ target, onClose }: { target: CtxTarget; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const { from, port, edge } = target.link!;
  const source = currentPage(st()).nodes.find((n) => n.id === from);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const allowed = useShapeFilter();
  const shapes = SHAPES.filter((d) => {
    const name = `${d.name} ${d.type} ${d.group}`.toLowerCase();
    return allowed(d.type) && (!group || d.group === group) && terms.every((term) => name.includes(term));
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.left = Math.max(4, Math.min(target.x, innerWidth - el.offsetWidth - 4)) + 'px';
    el.style.top = Math.max(4, Math.min(target.y, innerHeight - el.offsetHeight - 4)) + 'px';
  }, [target.x, target.y]);
  useEffect(() => { if (results.current) results.current.scrollTop = 0; }, [query, group]);
  useEscapeLayer(true, onClose, 40);
  const pick = (type: string, copy = false) => {
    A.addConnectedShape(type, target.point, from, port, copy, edge);
    onClose();
  };
  return <div ref={ref} className="ctx menu connect-picker" role="dialog" aria-label={t('Add connected shape')}
    onContextMenu={(e) => e.preventDefault()}
    onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
    <div className="connect-head">
      <strong>{t('Add connected shape')}</strong>
      <button type="button" className="ib xs" aria-label={t('Close shape picker')} onClick={onClose}><Icon name="close" size={15} /></button>
    </div>
    <div className="connect-filters">
      <input className="connect-search" autoFocus aria-label={t('Search connected shapes')} placeholder={t('Search shapes…')} value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && shapes.length === 1) { e.preventDefault(); pick(shapes[0].type); } }} />
      <Select aria-label={t('Shape category')} value={group} onChange={(e) => setGroup(e.target.value)}>
        <option value="">{t('All categories')}</option>
        {SHAPE_GROUPS.filter((name) => SHAPES.some((d) => d.group === name && allowed(d.type))).map((name) => <option key={name}>{name}</option>)}
      </Select>
    </div>
    {edge && <p className="muted small connect-hint">{t('Pick a shape to attach to the end of the connector. Esc keeps it loose.')}</p>}
    {source && allowed(source.type) && <button type="button" className="mi" onClick={() => pick(source.type, true)}><Icon name="copy" size={15} />{t('Duplicate source block')}</button>}
    <div className="connect-results" ref={results}>
      {SHAPE_GROUPS.map((name) => {
        const entries = shapes.filter((d) => d.group === name);
        if (!entries.length) return null;
        return <section key={name} aria-label={name}>
          <div className="mh">{name}</div>
          <div className="grid">{entries.map((d) => (
            <button type="button" key={d.type} title={d.name} onClick={() => pick(d.type)}>
              {d.icon && <Icon name={d.icon} size={15} />}<span>{d.name}</span>
            </button>
          ))}</div>
        </section>;
      })}
      {!shapes.length && <p className="muted pad">{t('No matching shapes.')}</p>}
    </div>
  </div>;
}
