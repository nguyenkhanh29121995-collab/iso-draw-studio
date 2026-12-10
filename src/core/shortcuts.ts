/**
 * Central shortcut registry — the only place key bindings are defined.
 * The help dialog, context menus and tooltips all read from here; users can override bindings
 * (persisted in settings) via `setBinding`.
 */
export interface Shortcut { id: string; keys: string; label: string; group: 'Edit' | 'Arrange' | 'View' | 'Tools' | 'File' | 'Navigate' }

export const DEFAULT_SHORTCUTS: Shortcut[] = [
  { id: 'undo', keys: 'Mod+Z', label: 'Undo', group: 'Edit' },
  { id: 'redo', keys: 'Mod+Shift+Z', label: 'Redo', group: 'Edit' },
  { id: 'redo', keys: 'Mod+Y', label: 'Redo', group: 'Edit' },
  { id: 'copy', keys: 'Mod+C', label: 'Copy', group: 'Edit' },
  { id: 'cut', keys: 'Mod+X', label: 'Cut', group: 'Edit' },
  { id: 'paste', keys: 'Mod+V', label: 'Paste', group: 'Edit' },
  { id: 'duplicate', keys: 'Mod+D', label: 'Duplicate', group: 'Edit' },
  { id: 'selectAll', keys: 'Mod+A', label: 'Select all', group: 'Edit' },
  { id: 'selectNodes', keys: 'Mod+Shift+I', label: 'Select shapes', group: 'Edit' },
  { id: 'selectEdges', keys: 'Mod+Shift+E', label: 'Select connectors', group: 'Edit' },
  { id: 'delete', keys: 'Delete', label: 'Delete', group: 'Edit' },
  { id: 'delete', keys: 'Backspace', label: 'Delete', group: 'Edit' },
  { id: 'editLabel', keys: 'F2', label: 'Edit label', group: 'Edit' },
  { id: 'editLabel', keys: 'Enter', label: 'Edit label', group: 'Edit' },
  { id: 'copyStyle', keys: 'Mod+Shift+C', label: 'Copy style', group: 'Edit' },
  { id: 'pasteStyle', keys: 'Mod+Shift+V', label: 'Paste style', group: 'Edit' },
  { id: 'find', keys: 'Mod+F', label: 'Find', group: 'Edit' },
  { id: 'editStyle', keys: 'Mod+Alt+E', label: 'Edit style (JSON)', group: 'Edit' },
  { id: 'editData', keys: 'Mod+M', label: 'Edit data', group: 'Edit' },
  { id: 'history', keys: 'Mod+Alt+H', label: 'History panel', group: 'Edit' },
  { id: 'copyImage', keys: 'Mod+Alt+C', label: 'Copy as image', group: 'Edit' },
  { id: 'selectSimilar', keys: 'Mod+Alt+A', label: 'Select same type', group: 'Edit' },
  { id: 'group', keys: 'Mod+G', label: 'Group', group: 'Arrange' },
  { id: 'ungroup', keys: 'Mod+Shift+G', label: 'Ungroup', group: 'Arrange' },
  { id: 'lock', keys: 'Mod+L', label: 'Lock / unlock', group: 'Arrange' },
  { id: 'toFront', keys: 'Mod+Shift+F', label: 'Bring to front', group: 'Arrange' },
  { id: 'toBack', keys: 'Mod+Shift+B', label: 'Send to back', group: 'Arrange' },
  { id: 'forward', keys: 'Mod+]', label: 'Bring forward', group: 'Arrange' },
  { id: 'backward', keys: 'Mod+[', label: 'Send backward', group: 'Arrange' },
  { id: 'layout', keys: 'Mod+Shift+L', label: 'Auto layout', group: 'Arrange' },
  { id: 'resetWaypoints', keys: 'Alt+Shift+R', label: 'Reset waypoints', group: 'Arrange' },
  { id: 'cloneE', keys: 'Alt+Shift+ArrowRight', label: 'Clone & connect right', group: 'Arrange' },
  { id: 'cloneW', keys: 'Alt+Shift+ArrowLeft', label: 'Clone & connect left', group: 'Arrange' },
  { id: 'cloneS', keys: 'Alt+Shift+ArrowDown', label: 'Clone & connect down', group: 'Arrange' },
  { id: 'cloneN', keys: 'Alt+Shift+ArrowUp', label: 'Clone & connect up', group: 'Arrange' },
  { id: 'collapse', keys: 'Alt+Shift+C', label: 'Collapse / expand container', group: 'Arrange' },
  { id: 'replace', keys: 'Mod+H', label: 'Find & replace', group: 'Edit' },
  { id: 'wrapContainer', keys: 'Mod+Alt+G', label: 'Wrap in container', group: 'Arrange' },
  { id: 'raise', keys: 'PageUp', label: 'Raise (3D elevation)', group: 'Arrange' },
  { id: 'lower', keys: 'PageDown', label: 'Lower (3D elevation)', group: 'Arrange' },
  { id: 'tool:select', keys: 'V', label: 'Select tool', group: 'Tools' },
  { id: 'tool:rect', keys: 'R', label: 'Rectangle tool', group: 'Tools' },
  { id: 'tool:diamond', keys: 'D', label: 'Diamond tool', group: 'Tools' },
  { id: 'tool:text', keys: 'T', label: 'Text tool', group: 'Tools' },
  { id: 'tool:connect', keys: 'C', label: 'Connector tool', group: 'Tools' },
  { id: 'tool:comment', keys: 'K', label: 'Comment tool', group: 'Tools' },
  { id: 'tool:container', keys: 'F', label: 'Frame / container tool', group: 'Tools' },
  { id: 'addComment', keys: 'Mod+Alt+M', label: 'Add comment', group: 'Edit' },
  { id: 'rulers', keys: 'Alt+R', label: 'Rulers (2D)', group: 'View' },
  { id: 'fpsMeter', keys: 'Alt+Shift+F', label: 'Toggle FPS meter', group: 'View' },
  { id: 'layers', keys: 'Alt+L', label: 'Show / hide Layers', group: 'View' },
  { id: 'timeline', keys: 'Alt+T', label: 'Show / hide the timeline', group: 'View' },
  { id: 'simulation', keys: 'Alt+S', label: 'Show / hide the simulation', group: 'View' },
  { id: 'simPreview', keys: 'Alt+Shift+S', label: 'Start / stop the simulation preview', group: 'View' },
  { id: 'addTourStop', keys: '', label: 'Add a tour stop', group: 'View' },
  { id: 'toggle3d', keys: '3', label: 'Toggle 2D / 3D', group: 'View' },
  { id: 'rotateLeft', keys: 'Q', label: 'Orbit view left', group: 'View' },
  { id: 'rotateRight', keys: 'E', label: 'Orbit view right', group: 'View' },
  { id: 'palette', keys: 'Mod+K', label: 'Command palette', group: 'View' },
  { id: 'tour', keys: '', label: 'Tour / fly-through', group: 'View' },
  { id: 'ai', keys: '', label: 'Generate diagram with AI', group: 'File' },
  { id: 'settings', keys: '', label: 'Settings', group: 'View' },
  { id: 'stressTest', keys: '', label: 'Performance test page (1,000 shapes)', group: 'View' },
  { id: 'projects', keys: '', label: 'All projects…', group: 'File' },
  { id: 'fit', keys: 'Shift+1', label: 'Zoom to fit', group: 'View' },
  { id: 'zoomSelection', keys: 'Shift+2', label: 'Zoom to selection', group: 'View' },
  { id: 'zoomIn', keys: 'Mod+=', label: 'Zoom in', group: 'View' },
  { id: 'zoomOut', keys: 'Mod+-', label: 'Zoom out', group: 'View' },
  { id: 'grid', keys: 'Mod+Shift+H', label: 'Toggle grid', group: 'View' },
  { id: 'flow', keys: 'P', label: 'Play / pause flow animation', group: 'View' },
  { id: 'present', keys: 'Mod+Enter', label: 'Present', group: 'View' },
  { id: 'save', keys: 'Mod+S', label: 'Save now', group: 'File' },
  { id: 'exportPng', keys: 'Mod+E', label: 'Export…', group: 'File' },
  { id: 'open', keys: 'Mod+O', label: 'Open / import…', group: 'File' },
  { id: 'dbml', keys: 'Mod+Shift+D', label: 'Database diagram (DBML)', group: 'File' },
  { id: 'prevPage', keys: 'Alt+ArrowLeft', label: 'Previous page', group: 'Navigate' },
  { id: 'nextPage', keys: 'Alt+ArrowRight', label: 'Next page', group: 'Navigate' },
  { id: 'help', keys: '?', label: 'Keyboard shortcuts', group: 'Navigate' },
  { id: 'escape', keys: 'Escape', label: 'Cancel / deselect', group: 'Navigate' }
];

export class ShortcutRegistry {
  private map = new Map<string, string>();
  constructor(public list: Shortcut[] = DEFAULT_SHORTCUTS.map((s) => ({ ...s }))) { this.rebuild(); }
  private rebuild() { this.map.clear(); for (const s of this.list) if (s.keys) this.map.set(normalizeCombo(s.keys), s.id); }
  resolve(combo: string) { return this.map.get(normalizeCombo(combo)); }
  keysFor(id: string) { return this.list.find((s) => s.id === id)?.keys; }
  /** Rebinds the first binding of `id`; returns the id of another command that already used the combo (it loses it). */
  setBinding(id: string, keys: string): string | undefined {
    const combo = normalizeCombo(keys), prev = this.map.get(combo);
    let clash: string | undefined;
    if (prev && prev !== id) { clash = prev; for (const x of this.list) if (x.id === prev && normalizeCombo(x.keys) === combo) x.keys = ''; }
    const s = this.list.find((x) => x.id === id); if (s) s.keys = keys;
    this.rebuild(); return clash;
  }
  reset() { this.list = DEFAULT_SHORTCUTS.map((s) => ({ ...s })); this.rebuild(); }
  overrides() { return Object.fromEntries(this.list.filter((s, i) => s.keys !== DEFAULT_SHORTCUTS[i]?.keys).map((s) => [s.id, s.keys])); }
}

export function normalizeCombo(c: string) {
  const parts = c.split('+').map((p) => p.trim()).filter(Boolean);
  const key = parts.pop() ?? '';
  const mods = ['Mod', 'Alt', 'Shift'].filter((m) => parts.includes(m));
  return [...mods, key.length === 1 ? key.toUpperCase() : key].join('+');
}

export interface KeyLike { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; code?: string }
export function comboFromEvent(e: KeyLike): string {
  let k = e.key;
  if (k === ' ') k = 'Space';
  // digits with Shift report symbols on most layouts — use the physical key for Shift+1 / Shift+2
  if (e.shiftKey && e.code && /^Digit\d$/.test(e.code)) k = e.code.slice(5);
  const printable = k.length === 1;
  // Alt on macOS changes e.key (e.g. Alt+G → ©): fall back to the physical key
  if (e.altKey && e.code && /^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
  const shift = e.shiftKey && (!printable || /[a-z0-9]/i.test(k));
  return [e.ctrlKey || e.metaKey ? 'Mod' : '', e.altKey ? 'Alt' : '', shift ? 'Shift' : '', printable ? k.toUpperCase() : k].filter(Boolean).join('+');
}

export const prettyKeys = (k: string, mac = false) => k.replace('Mod', mac ? '⌘' : 'Ctrl').replace('ArrowLeft', '←').replace('ArrowRight', '→');
