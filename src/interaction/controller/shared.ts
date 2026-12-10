/** Interaction controller: the callbacks it needs, its gesture states, and small shared helpers. */
import type { Id, Rect, Vec2 } from '../../core/types';
import { currentPage, useEditor, type Tool } from '../../state/store';

export interface ControllerCallbacks {
  contextMenu(clientX: number, clientY: number, target: { nodeId?: Id; edgeId?: Id; point: Vec2 }): void;
  pickImage(at: Vec2): void;
  /** `column`: the table row that was double-clicked (undefined: the title) */
  editLabel(id: Id, column?: string): void;
  closeCanvasMenus?(): void;
  quickAdd(clientX: number, clientY: number, at: Vec2, link?: { from: Id; port?: string; edge?: Id }): void;
}

export type State =
  | { k: 'idle' }
  | { k: 'panning'; last: Vec2 }
  | { k: 'modifier-click'; id: Id; selected: boolean; link?: string; start: Vec2; moved: boolean }
  | { k: 'pinch'; d0: number; z0: number; mid: Vec2 }
  | { k: 'marquee'; sx: number; sy: number; ex: number; ey: number; add: boolean; base: Set<Id> }
  | { k: 'dragging'; ids: Id[]; lead: Id; start: Vec2; applied: Vec2; moved: boolean; hit: Id; elev: number; modifier?: { selected: boolean; link?: string } }
  | { k: 'resizing'; id: Id; ax: number; ay: number; r0: Rect; aspect: number; angle: number; elev: number; start: Vec2 }
  | { k: 'rotating'; id: Id; c: Vec2; elev: number; offset: number }
  | { k: 'icon'; id: Id; mode: 'move' | 'size'; elev: number; start: Vec2; c: Vec2; ox: number; oy: number; s0: number; d0: number; angle: number; moved: boolean }
  | { k: 'connecting'; from: Id; port?: string; moved: boolean; sx: number; sy: number; choose?: boolean }
  | { k: 'reconnecting'; edge: Id; end: 'source' | 'target'; moved: boolean }
  | { k: 'waypoint'; edge: Id; index: number; moved: boolean; start: Vec2; elev: number; sx: number; sy: number }
  | { k: 'creating'; tool: Tool; a: Vec2; b: Vec2 }
  | { k: 'freehand'; points: Vec2[] };

export interface Handle { key: string; cls: string; x: number; y: number; z: number; rot?: number; data: Record<string, string | number> }

export const turn = (x: number, y: number, angle: number): Vec2 => ({
  x: x * Math.cos(angle) - y * Math.sin(angle),
  y: x * Math.sin(angle) + y * Math.cos(angle)
});
export const SHAPE_FOR_TOOL: Partial<Record<Tool, string>> = { rect: 'rounded', diamond: 'diamond', ellipse: 'ellipse', text: 'text', container: 'container' };
export const st = () => useEditor.getState();
export const page = () => currentPage(st());

export function isTyping(e: KeyboardEvent) { const t = e.target as HTMLElement | null; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.tagName === 'SELECT'); }
