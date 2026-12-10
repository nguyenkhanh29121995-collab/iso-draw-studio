/**
 * Shared types and constants of the scene renderer (see ../SceneRenderer.ts). No three.js state
 * lives here: only the shapes of the render state and the per-node / per-connector scene entries.
 */
import * as THREE from 'three';
import type { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { DiagramDocument, DiagramPage, Id, Rect, Vec2 } from '../../core/types';

export interface RenderState {
  /** anime art style (cel shading, ink outlines); default true */
  anime?: boolean;
  doc: DiagramDocument;
  liveData?: boolean;
  page: DiagramPage;
  selection: Set<Id>;
  hover?: Id;
  /** the hovered table row: only its relationships light up */
  hoverCol?: string;
  mode: '2d' | '3d';
  flow: boolean;
  tagFilter?: string;
  dropTarget?: Id;
  highlight?: Set<Id>;
  editingId?: Id;
  showGrid: boolean;
  dark: boolean;
  /** database diagrams compared with an older schema: tables and rows to colour (added / changed / renamed) */
  dbMarks?: DbMarks;
}
export type DbMarkKind = 'add' | 'change' | 'rename';
export interface DbMarks { tables: Map<Id, DbMarkKind>; cols: Map<Id, Map<string, DbMarkKind>> }

export const ALERT_RED = new THREE.Color('#e5372b');
export interface NodeEntry { tableMatrix?: string; tableSize?: Vec2; tableBounds?: Rect; sig: string; group: THREE.Group; top: number; baseX: number; baseY: number; baseZ: number; baseRotY: number; fx?: string; fxSpeed: number; fxPhase: number; fxInner?: THREE.Group; fxMats?: { m: THREE.Material; color: THREE.Color; emissive?: THREE.Color; ei: number }[]; label?: CSS2DObject; badge?: CSS2DObject; labelMode?: 'below' | 'above' | 'fixed' | 'header' | 'table' }
export interface EdgeEntry { sig: string; group: THREE.Group; pts: THREE.Vector3[]; cum: number[]; len: number; packets: THREE.Object3D[]; pm?: THREE.MeshBasicMaterial; flow: boolean; speed: number; direction: 1 | -1; label?: CSS2DObject }

export const ISO_EL = Math.atan(1 / Math.SQRT2), TOP_EL = Math.PI / 2 - 0.0012;
/** Above this many blocks on a page the renderer switches to its lighter mode (see applyLoad). */
export const HEAVY_PAGE_NODES = 200;
/** An idle canvas still redraws this often, as a backstop for changes nobody announced. Pictures
 *  announce themselves when they load (onTextureReady); before 1.32 this was every 250 ms. */
export const IDLE_REFRESH_MS = 2000;

export const FLAT_EDGE_HEIGHT = 12;
export const UP = new THREE.Vector3(0, 1, 0);
export const Z_AXIS = new THREE.Vector3(0, 0, 1);

export const CAMERA_VIEWS = {
  isometric: { label: 'Isometric', az: Math.PI / 4, el: ISO_EL },
  front: { label: 'Front', az: 0, el: Math.PI / 18 },
  right: { label: 'Right', az: Math.PI / 2, el: Math.PI / 18 },
  back: { label: 'Back', az: Math.PI, el: Math.PI / 18 },
  left: { label: 'Left', az: -Math.PI / 2, el: Math.PI / 18 },
  top: { label: 'Top', az: 0, el: TOP_EL }
} as const;

export type CameraView = keyof typeof CAMERA_VIEWS;

export type Inset = { left: number; top: number; right: number; bottom: number };
export const NO_INSET: Inset = { left: 0, top: 0, right: 0, bottom: 0 };
