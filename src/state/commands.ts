import { consumeEscape, isEscape, releaseField } from '../ui/escape';
/** Command ids → handlers. Menus, context menu, toolbar and keyboard all dispatch through here. */
import { ShortcutRegistry, comboFromEvent } from '../core/shortcuts';
import * as A from './actions';
import { currentPage, useEditor, type Tool } from './store';
import { feature } from './config';
import { accessBlocked } from './cloud';
import { t } from '../i18n';

const st = () => useEditor.getState();

export const registry = new ShortcutRegistry();
for (const [id, keys] of Object.entries(st().settings.shortcuts)) registry.setBinding(id, keys);

export const COMMANDS: Record<string, () => void> = {
  undo: () => st().undo(),
  redo: () => st().redo(),
  copy: A.copySelection,
  cut: A.cutSelection,
  paste: () => { if (st().clipboard) A.paste(); else navigator.clipboard?.readText?.().then((t) => A.pasteText(t)).catch(() => st().notify('Clipboard access denied — use Ctrl+V on the canvas')); },
  duplicate: A.duplicateSelection,
  delete: A.deleteSelection,
  selectAll: () => A.selectAll('all'),
  selectNodes: () => A.selectAll('nodes'),
  selectEdges: () => A.selectAll('edges'),
  editLabel: () => { const id = [...st().selection][0]; if (id) st().set({ editingId: id, editingColumn: undefined }); },
  copyStyle: A.copyStyle,
  pasteStyle: A.pasteStyle,
  find: () => st().set({ dialog: 'find' }),
  palette: () => st().set({ dialog: st().dialog === 'palette' ? null : 'palette' }),
  tour: () => st().set({ dialog: 'tour' }),
  admin: () => st().set({ dialog: 'admin' }),
  stressTest: () => A.addStressTestPage(1000),
  ai: () => st().set({ dialog: 'ai' }),
  settings: () => st().set({ dialog: 'settings' }),
  projects: () => st().set({ dialog: 'projects' }),
  editStyle: () => { if (st().selection.size) st().set({ dialog: 'editStyle' }); },
  editData: () => { if (st().selection.size) st().set({ dialog: 'editData' }); },
  history: () => st().set({ dialog: 'history' }),
  copyImage: () => void A.copySelectionAsImage(),
  selectSimilar: A.selectSameType,
  cloneE: () => A.cloneConnectSelected('e'),
  cloneW: () => A.cloneConnectSelected('w'),
  cloneS: () => A.cloneConnectSelected('s'),
  cloneN: () => A.cloneConnectSelected('n'),
  wrapContainer: A.wrapInContainer,
  collapse: A.toggleCollapse,
  replace: () => st().set({ dialog: 'find' }),
  addComment: () => A.startComment(),
  rulers: () => { st().setSettings({ rulers: !st().settings.rulers }); if (st().mode === '3d' && st().settings.rulers) st().notify('Rulers show in 2D view — press 3'); },
  group: A.group,
  ungroup: A.ungroup,
  lock: A.toggleLock,
  toFront: () => A.zorder('front'),
  toBack: () => A.zorder('back'),
  forward: () => A.zorder('forward'),
  backward: () => A.zorder('backward'),
  layout: () => void A.autoLayout('hierarchical', 'LR'),
  resetWaypoints: A.resetWaypoints,
  raise: () => A.elevate(20),
  lower: () => A.elevate(-20),
  toggle3d: A.toggleMode,
  rotateLeft: () => A.env.renderer?.orbit(-1),
  rotateRight: () => A.env.renderer?.orbit(1),
  fit: A.fit,
  zoomSelection: A.zoomSelection,
  zoomIn: () => A.env.renderer?.setZoom(A.env.renderer.view.zoom * 1.25),
  zoomOut: () => A.env.renderer?.setZoom(A.env.renderer.view.zoom / 1.25),
  grid: () => st().setSettings({ grid: !st().settings.grid }),
  flow: () => st().setSettings({ flow: !st().settings.flow }),
  fpsMeter: () => st().setSettings({ fpsMeter: !st().settings.fpsMeter }),
  // v1.28: Layers lives in the left panel; the timeline and tour stops moved off the canvas into menus
  layers: () => { const s = st(); s.set(s.leftOpen && s.leftTab === 'layers' ? { leftOpen: false } : { leftOpen: true, leftTab: 'layers', mobileSheet: null }); },
  // v1.32.2: the timeline and the simulation panel can be open together (the timeline then sits above the panel)
  timeline: () => { const open = !st().timelineOpen; st().set(open && phone() && st().simOpen ? { timelineOpen: true, simOpen: false } : { timelineOpen: open }); },
  simulation: () => { const open = !st().simOpen; st().set(open && phone() && st().timelineOpen ? { simOpen: true, timelineOpen: false } : { simOpen: open }); },
  /** v1.32.1: start the preview where the panel stands, or go back to editing; opens the panel first */
  simPreview: () => { void import('./sim').then((S) => {
    const s = st(), page = currentPage(s);
    if (!page.simulation?.steps.length) { s.set({ simOpen: true, ...(phone() ? { timelineOpen: false } : {}) }); s.notify(t('This page has no simulation yet')); return; }
    if (s.sim.on && s.sim.pageId === page.id) { S.simStop(); return; }
    s.set({ simOpen: true, ...(phone() ? { timelineOpen: false } : {}) });
    S.simStart();
  }); },
  addTourStop: () => A.addTourStop(),
  present: () => st().set({ present: !st().present, selection: new Set() }),
  save: () => window.dispatchEvent(new Event('isodraw:save')),
  exportPng: () => st().set({ dialog: 'export' }),
  open: () => st().set({ dialog: 'import' }),
  prevPage: () => A.gotoPage(-1),
  nextPage: () => A.gotoPage(1),
  help: () => st().set({ dialog: 'shortcuts' }),
  /** database page: show / hide its DBML; a page with tables becomes one; otherwise a new one */
  dbml: () => { void import('./dbml').then((D) => {
    const s = st(), p = currentPage(s);
    if (p.dbml !== undefined) s.set({ dbmlOpen: !s.dbmlOpen });
    else if (D.pageHasTables(p)) D.convertToDbPage(p.id);
    else D.newDbPage();
  }); },
  escape: () => {
    const s = st();
    if (window.dispatchEvent(new CustomEvent('isodraw:cancel-gesture', { cancelable: true })) === false) return;
    if (s.dialog) return s.set({ dialog: null });
    if (s.present) return s.set({ present: false });
    if (s.editingId) return s.set({ editingId: undefined, editingColumn: undefined });
    if (s.tool !== 'select') return s.set({ tool: 'select' });
    s.select([]);
  }
};
for (const t of ['select', 'rect', 'diamond', 'text', 'connect', 'container', 'comment'] as Tool[]) COMMANDS['tool:' + t] = () => st().set({ tool: t });

/** Commands that belong to a feature the administrator can switch off: shortcuts, the command
 *  palette and menus must not reopen what the admin panel turned off. */
const GATES: Partial<Record<string, Parameters<typeof feature>[0]>> = {
  palette: 'commandPalette', tour: 'tour', addTourStop: 'tour', timeline: 'timeline', simulation: 'simulation', simPreview: 'simulation', ai: 'diagramGeneration', present: 'present', toggle3d: 'mode3d',
  rotateLeft: 'mode3d', rotateRight: 'mode3d', layout: 'autoLayout', exportPng: 'exportImages', open: 'importFiles',
  editData: 'dataBindings', addComment: 'comments', 'tool:comment': 'comments', rulers: 'rulers',
};
export const commandAllowed = (id: string) => { const k = GATES[id]; return !k || feature(k); };

/** v1.33: a phone has room for one sheet under the canvas: there the timeline and the simulation
 *  panel take turns (on wider screens both can be open, the timeline above the panel) */
const phone = () => typeof matchMedia !== 'undefined' && matchMedia('(max-width: 760px)').matches;

export function runCommand(id: string) {
  if (accessBlocked()) return;
  if (!commandAllowed(id)) { st().notify(t('This feature is turned off by the administrator')); return; }
  COMMANDS[id]?.();
}

const PRESENT_OK = new Set(['escape', 'present', 'prevPage', 'nextPage', 'flow', 'fit', 'zoomIn', 'zoomOut', 'toggle3d', 'rotateLeft', 'rotateRight', 'fpsMeter', 'help']);

export function handleBrowserSave(e: KeyboardEvent) {
  if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 's') return;
  e.preventDefault();
  if (e.repeat || st().readOnly || st().present || (e.target instanceof Element && e.target.closest('.kbd-in'))) return;
  window.dispatchEvent(new Event('isodraw:dbml-flush'));
  runCommand('save');
}

export function handleKey(e: KeyboardEvent) {
  // a focused widget already used this key — a dropdown moving through its options or closing with
  // Escape, say: it must not also nudge the selected shapes or close the dialog around it
  if (e.defaultPrevented || accessBlocked() || st().roomLocked) return;
  // Save belongs to the application even when a sidebar input or the DBML editor has focus.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
    handleBrowserSave(e);
    return;
  }
  if (e.key === 'Escape' && !isEscape(e)) return;
  if (isEscape(e)) { if (e.repeat) { consumeEscape(e); return; } if (!releaseField(e)) { consumeEscape(e); runCommand('escape'); } return; }
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  const s = st();
  // nudge with arrows
  if (e.key.startsWith('Arrow') && !e.altKey && !(e.ctrlKey || e.metaKey) && s.selection.size && !s.present) {
    const step = e.shiftKey ? 50 : s.settings.snap ? 10 : 1;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key as 'ArrowLeft'];
    if (d) { e.preventDefault(); import('../core/ops').then(({ moveNodes }) => s.run(moveNodes(s.pageId, [...s.selection].filter((id) => currentPage(s).nodes.some((n) => n.id === id)), d[0], d[1]))); }
    return;
  }
  if (s.present && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); A.gotoPage(e.key === 'ArrowRight' ? 1 : -1); return; }
  const id = registry.resolve(comboFromEvent(e));
  if (!id) return;
  if (s.present && !PRESENT_OK.has(id)) return;
  if ((id === 'delete' || id === 'editLabel') && !s.selection.size) return;
  if (id === 'paste' && !s.clipboard) return; // let the native paste event deliver system clipboard text
  e.preventDefault();
  // A held toggle key must not flicker the diagnostics overlay.
  if (id === 'fpsMeter' && e.repeat) return;
  runCommand(id);
}
