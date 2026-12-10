import { WheelGesture } from './wheelGesture';
import { projectedTableMatrix, projectedTableBounds, tableInViewport } from './tableLod';
import { labelPanOffset, type LabelPanFrame } from './panFrame';
import { flowDirection, flowDistance } from '../core/flow';
import { visualParents, stackedElevations } from '../core/stacking';
import { cameraLerp, ease, lerp, sample, timelineCompleted, timelineConnectorActive, trackWindow, type Timeline, type TimelineCamera } from '../core/timeline';
import { shownColumns, visibleTableColumns, tableLayout, tableScrollOffset, clampTableOffset, windowTableNode, capTablePage, tableCapacity } from '../core/tableLayout';
import { resolveBoundPage } from '../core/bindings';
import { fontStack } from '../core/fonts';
/**
 * SceneRenderer — the ONLY module that knows about three.js.
 * It projects the document model into a scene (diffing by signature, so unchanged
 * nodes/edges keep their meshes), renders edges with flow animation, keeps DOM labels
 * crisp via CSS2D, and offers screen⇄plane conversion + spatial-index picking.
 */
import { hasPlaceholders, resolvePlaceholders } from '../core/text';
import * as THREE from 'three';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { paintLabels } from './labelPainter';
import { boundsOf, isNodeVisible, foldCollapsed, pageBounds, ancestorsOf, nodeById } from '../core/model';
import { paperTiles } from '../core/paper';
import { lineJumps, nearestSegment, pointAt, polyLength, routeAll, SHARED_ROUTES, type RouteCache } from '../core/routing';
import { SpatialIndex } from '../core/spatial';
import type { DiagramDocument, DiagramEdge, DiagramNode, DiagramPage, Id, Rect, ShapeAnimation, TableColumn, Vec2 } from '../core/types';
import { ER_HEADS } from '../core/types';
import { COLUMN_PORT, isColumnPort } from '../core/tableLayout';
import { placeTitle, projectedBox, projectedFaceMatrix, RectGrid, segmentGrid, titleSearchArea } from './labelLayout';
import { faceLabelLayout } from './faceLabel';
import { shapeDef } from '../core/shapes';
import { gridSpanForView } from './grid';
import { S, SHARED, batchDetails, buildNode, disposeTree, edgesOf, iconTexture, setMaterialKeeper, onTextureReady, setArtStyle, setDetailLite } from './shapes3d';
import { isSolidIcon, onIconsChange } from '../core/icons';
import { StaticBatcher } from './staticBatch';
import type { SimLayer, SimRuntime } from './simLayer';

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

const ALERT_RED = new THREE.Color('#e5372b');
interface NodeEntry { tableMatrix?: string; tableSize?: Vec2; tableBounds?: Rect; sig: string; group: THREE.Group; top: number; baseX: number; baseY: number; baseZ: number; baseRotY: number; fx?: string; fxSpeed: number; fxPhase: number; fxInner?: THREE.Group; fxMats?: { m: THREE.Material; color: THREE.Color; emissive?: THREE.Color; ei: number }[]; label?: CSS2DObject; badge?: CSS2DObject; labelMode?: 'below' | 'above' | 'fixed' | 'header' | 'table' }
interface EdgeEntry { sig: string; group: THREE.Group; pts: THREE.Vector3[]; cum: number[]; len: number; packets: THREE.Object3D[]; pm?: THREE.MeshBasicMaterial; flow: boolean; speed: number; direction: 1 | -1; label?: CSS2DObject }

const ISO_EL = Math.atan(1 / Math.SQRT2), TOP_EL = Math.PI / 2 - 0.0012;
/** Draw order between blocks goes on the groups (three.js sorts see-through objects by their
 *  group's order first); the parts inside keep their own order — the icon decal is drawn after the
 *  face it sits on. Overwriting every part with the block's order hid icons under the opaque
 *  sketch (hachure) face. */
/** Above this many blocks on a page the renderer switches to its lighter mode (see applyLoad). */
export const HEAVY_PAGE_NODES = 200;
/** An idle canvas still redraws this often, as a backstop for changes nobody announced. Pictures
 *  announce themselves when they load (onTextureReady); before 1.32 this was every 250 ms. */
export const IDLE_REFRESH_MS = 2000;
/** v1.37.1: how long the zoom must stay still before a large page lays its titles out again. */
export const ZOOM_SETTLE_MS = 140;

/** v1.37: shrink texts to fit their blocks all at once — each round writes a trial size into every
 *  label, then measures every label (one page layout per round, ~10 in all); one label at a time it
 *  was up to 9 layouts per label, 9,000 on a 1,000-block page. */
function fitLabels(jobs: { el: HTMLElement; lo: number; hi: number; limit: number; inside: boolean }[]) {
  if (!jobs.length) return;
  const overflows = (j: typeof jobs[number]) => j.inside ? j.el.scrollHeight > j.el.clientHeight + 1 : j.el.offsetHeight > j.limit;
  for (const j of jobs) j.el.style.setProperty('--fs', String(j.hi));
  const open = jobs.filter(overflows);
  for (let i = 0; i < 8 && open.length; i++) {
    for (const j of open) j.el.style.setProperty('--fs', String((j.lo + j.hi) / 2));
    for (const j of open) { const middle = (j.lo + j.hi) / 2; if (overflows(j)) j.hi = middle; else j.lo = middle; }
  }
  for (const j of open) j.el.style.setProperty('--fs', String(j.lo));
}

function setNodeOrder(g: THREE.Object3D, order: number) {
  g.traverse((o) => { if ((o as THREE.Group).isGroup === true || o.type === 'Group') o.renderOrder = order; });
}
const FLAT_EDGE_HEIGHT = 12;
const UP = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const SPOTLIGHT_MUTED = new THREE.Color('#b7c0bf');
const SPOTLIGHT_ACTIVE = new THREE.Color('#13e4c5');

export const CAMERA_VIEWS = {
  isometric: { label: 'Isometric', az: Math.PI / 4, el: ISO_EL },
  front: { label: 'Front', az: 0, el: Math.PI / 18 },
  right: { label: 'Right', az: Math.PI / 2, el: Math.PI / 18 },
  back: { label: 'Back', az: Math.PI, el: Math.PI / 18 },
  left: { label: 'Left', az: -Math.PI / 2, el: Math.PI / 18 },
  top: { label: 'Top', az: 0, el: TOP_EL }
} as const;

export type CameraView = keyof typeof CAMERA_VIEWS;

/** One column row of a table: key / link mark, name, then type and NN — like a database designer. */
const KEY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4.2"/><path d="M11 12l9.5-9.5M17 6l3 3M14.5 8.5l2.5 2.5"/></svg>';
const LINK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></svg>';
function tableRow(c: TableColumn): HTMLElement {
  const row = document.createElement('div');
  row.className = 'col' + (c.pk || c.key ? ' pk' : '') + (c.fk ? ' fk' : '');
  row.dataset.col = c.name;
  const a = document.createElement('span'); a.className = 'cn';
  // a document field (address.city, items[].sku): its last part, indented under its parent
  const path = c.name.split('.');
  if (path.length > 1) { row.classList.add('nested'); row.style.setProperty('--depth', String(Math.min(6, path.length - 1))); const tr = document.createElement('i'); tr.className = 'tree'; tr.textContent = '└'; a.appendChild(tr); }
  if (c.pk || c.fk || c.key) { const k = document.createElement('b'); k.className = 'key'; k.innerHTML = c.pk || c.key ? KEY_SVG : LINK_SVG; a.appendChild(k); }
  const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = path[path.length - 1]; a.appendChild(nm);
  if (c.note) { const m = document.createElement('b'); m.className = 'note-mark'; m.textContent = '•'; a.appendChild(m); }
  const b = document.createElement('i'); b.className = 'ct'; b.textContent = c.type;
  if (c.notNull && !c.pk) { const nn = document.createElement('em'); nn.className = 'nn'; nn.textContent = 'NN'; b.appendChild(nn); }
  if (c.unique && !c.pk) { const u = document.createElement('em'); u.className = 'nn'; u.textContent = 'U'; b.appendChild(u); }
  if (c.check) { const k = document.createElement('em'); k.className = 'nn ck'; k.textContent = 'CK'; b.appendChild(k); }
  // NoSQL keys: P partition, C clustering (↑ / ↓), S sort; ST static
  if (c.key) { const k = document.createElement('em'); k.className = 'nn nk'; k.textContent = c.key === 'partition' ? 'P' : c.key === 'sort' ? 'S' : c.keyOrder === 'desc' ? 'C↓' : 'C↑'; b.appendChild(k); }
  if (c.isStatic) { const k = document.createElement('em'); k.className = 'nn'; k.textContent = 'ST'; b.appendChild(k); }
  row.append(a, b);
  return row;
}

/**
 * Lineage connectors (DBML Dep) reached from a table, or from one of its columns, going both ways:
 * upstream through what it is built from, downstream through what is built from it. A table-level
 * step carries the whole table, so from there every lineage of that table continues.
 */
export function lineage(edges: DiagramEdge[], nodeId: Id, port?: string): Set<Id> {
  const deps = edges.filter((e) => e.dbml?.startsWith('dep:'));
  const out = new Set<Id>();
  for (const dir of ['up', 'down'] as const) {
    const seen = new Set<string>();
    const queue: [Id, string | undefined][] = [[nodeId, port]];
    while (queue.length) {
      const [id, p] = queue.shift()!;
      const k = id + '|' + (p ?? '');
      if (seen.has(k)) continue;
      seen.add(k);
      for (const e of deps) {
        const here = dir === 'up' ? e.target : e.source, there = dir === 'up' ? e.source : e.target;
        // a column follows its own row and the table-level steps; a table follows all of its steps
        if (here.nodeId !== id || (p && here.portId && here.portId !== p)) continue;
        out.add(e.id);
        queue.push([there.nodeId, there.portId]);
      }
    }
  }
  return out;
}

type Inset = { left: number; top: number; right: number; bottom: number };
const NO_INSET: Inset = { left: 0, top: 0, right: 0, bottom: 0 };

export class SceneRenderer {
  readonly gl: THREE.WebGLRenderer;
  readonly css: CSS2DRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 4000);
  private sun = new THREE.DirectionalLight('#fff6e6', 2.3);
  private nodesG = new THREE.Group();
  private edgesG = new THREE.Group();
  private overlayG = new THREE.Group();
  private gridMinor?: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  /** paper sheets under the drawing (draw.io page view), rebuilt when the sheet grid changes */
  private paperG = new THREE.Group();
  private paperKey?: { page: Id; nodes: unknown; edges: unknown; paper: unknown; dark: boolean; bg: string };
  private paperSig = '';
  private gridSpan = 0;
  private nodes = new Map<Id, NodeEntry>();
  /** obstacle-avoiding routes survive between syncs; only touched connectors re-route */
  private routeCache: RouteCache = SHARED_ROUTES;
  private edges = new Map<Id, EdgeEntry>();
  private routes = new Map<Id, Vec2[]>();
  private routeRevision = 0;
  get routeVersion() { return this.routeRevision; }
  private nodeIndex = new SpatialIndex<DiagramNode>();
  private edgeIndex = new SpatialIndex<{ id: Id }>();
  private state?: RenderState;
  private inputState?: RenderState;
  private tableOffsets = new Map<Id, number>();
  private tableCopies = new WeakMap<DiagramNode, { offset: number; node: DiagramNode }>();
  private tableViewKey = '';
  private tableView?: { base: DiagramPage; page: DiagramPage; revision: number };
  private tableRevision = 0;
  private scrollDragCleanup?: () => void;
  private scrollDragId?: Id;
  private wheelGesture = new WheelGesture();
  private wheelTable?: Id;
  private wheelRemainder = 0;
  private lastPage?: DiagramPage;
  private lastNodesRef?: DiagramNode[];
  private lastEdgesRef?: DiagramEdge[];
  private raf = 0;
  private frameHooks = new Set<() => void>();
  private ro: ResizeObserver;
  private viewportWidth = 0;
  private viewportHeight = 0;
  private viewportCenterX = 0;
  private windowWidth = 0;
  private flowT = 0;
  private fxT = 0;
  private counts = new Map<HTMLElement, { from: number; to: number; digits: number; start: number }>();
  private lastT = performance.now();
  private selBoxes: THREE.LineSegments[] = [];
  private guideLines: THREE.Line[] = [];
  private previewSvg: SVGSVGElement;
  private previewHalo: SVGPathElement;
  private previewLine: SVGPathElement;
  private previewEnd: SVGCircleElement;
  private previewWorld: THREE.Vector3[] = [];
  private tmp = new THREE.Vector3();
  /** camera state: target in px on the plane */
  view = { x: 0, y: 0, zoom: 1, az: Math.PI / 4, el: ISO_EL, goalAz: Math.PI / 4, goalEl: ISO_EL, goal: null as null | { x: number; y: number; zoom?: number } };
  /** per-frame elevation bumps (present-mode pulse etc.) */
  private timeline?: { spec: Timeline; at: number; playing: boolean };
  private timelineCamera?: typeof this.view;
  private timelineShapes = new Map<Id, NodeEntry>();
  private timelineEdges = new Map<Id, EdgeEntry>();
  private timelineMaterials = new Map<THREE.Material, { color: THREE.Color; emissive?: THREE.Color; intensity?: number }>();
  private timelineLabels = new Set<HTMLElement>();

  get sessionCamera(): TimelineCamera { return this.timelineCamera ?? this.view; }

  /* -------------------------------------------------- step simulation (v1.29) */
  private simRt?: SimRuntime;
  private simPaper = new THREE.Color('#f6f1e7');
  /** v1.36: the simulation layer (and its packet scheduler) is downloaded the first time a simulation
   *  runs — most sessions never play one */
  private simLayer?: SimLayer;
  private simLoading = false;
  private loadSimLayer() {
    if (this.simLayer || this.simLoading) return;
    this.simLoading = true;
    void import('./simLayer').then(({ SimLayer }) => { this.simLayer = new SimLayer(this.simOptions()); this.dirty = true; })
      .finally(() => { this.simLoading = false; });
  }
  private simOptions = (): ConstructorParameters<typeof SimLayer>[0] => ({
    scene: this.scene,
    mode: () => this.mode,
    node: (id) => this.nodes.get(id),
    edge: (id) => this.edges.get(id),
    rect: (id) => {
      const n = this.state?.page.nodes.find((x) => x.id === id);
      return n ? { r: boundsOf(n), angle: n.transform.rotation ?? 0 } : undefined;
    },
    viewDir: (out) => this.camera.getWorldDirection(out),
    paper: () => {
      const bg = this.state?.page.background.color;
      return this.simPaper.set(bg && /^#[0-9a-f]{6}$/i.test(bg) ? bg : this.state?.dark ? '#26241f' : '#f6f1e7');
    },
  });
  /** Draw a running simulation over the diagram, or stop drawing it (undefined). View only:
   *  nothing here touches the page the renderer was given. */
  setSimulation(rt?: SimRuntime) {
    if (!rt && !this.simRt) return;
    // turning the layer on or off redraws once; a new frame while it plays needs no full redraw —
    // the loop keeps drawing while anything on the layer moves
    if (!rt !== !this.simRt) this.dirty = true;
    this.simRt = rt;
    if (rt) this.loadSimLayer();
  }
  /** packets drawn in the last frame (measurements and tests) */
  get simPackets() { return this.simLayer?.lastPacketCount ?? 0; }
  /** v1.34: the words riding over the simulation this frame (call names, answers, status chips), in screen px */
  simTagsOnScreen() { return this.simLayer?.active ? this.simLayer.tags.map((g) => ({ ...g, ...this.planeToScreen(g.x / S, g.z / S, g.y / S) })) : []; }
  /** v1.34: calls that landed or were stopped in the last few seconds, newest first */
  get simEvents() { return this.simLayer?.active ? this.simLayer.events : []; }

  previewTimeline(spec: Timeline, at: number, playing = false) {
    this.timeline = { spec, at, playing };
  }

  clearTimeline() {
    this.timeline = undefined;
    this.dirty = true;
    this.resetTimelineTargets();
    if (this.timelineCamera) Object.assign(this.view, this.timelineCamera);
    this.timelineCamera = undefined;
    this.titleLayoutKey = '';
  }

  private resetTimelineTargets() {
    for (const [material, saved] of this.timelineMaterials) {
      const m = material as THREE.MeshStandardMaterial;
      m.color.copy(saved.color);
      if (saved.emissive) { m.emissive.copy(saved.emissive); m.emissiveIntensity = saved.intensity ?? 1; }
    }
    this.timelineMaterials.clear();
    for (const label of this.timelineLabels) label.style.removeProperty('opacity');
    for (const label of this.timelineLabels) label.style.removeProperty('filter');
    this.timelineLabels.clear();
    for (const entry of this.timelineShapes.values()) {
      entry.group.visible = true;
      entry.group.scale.setScalar(1);
    }
    for (const entry of this.timelineEdges.values()) {
      for (const child of entry.group.children) if (!child.userData.packets) child.visible = true; // the packet-colour holder stays hidden
      for (const packet of entry.packets) {
        packet.visible = entry.flow;
        packet.scale.setScalar(Number(packet.userData.baseScale) || 1);
      }
    }
    this.timelineShapes.clear();
    this.timelineEdges.clear();
  }

  private spotlight(group: THREE.Group, value: number, label?: HTMLElement, active = false) {
    const progress = Math.max(0, Math.min(1, value));
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh || child instanceof THREE.Line)) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        const m = material as THREE.MeshStandardMaterial;
        if (!m.color || SHARED.has(m)) continue;
        if (!this.timelineMaterials.has(m)) this.timelineMaterials.set(m, {
          color: m.color.clone(), emissive: m.emissive?.clone(), intensity: m.emissiveIntensity
        });
        const original = this.timelineMaterials.get(m)!;
        m.color.copy(original.color).lerp(SPOTLIGHT_MUTED, .8 * (1 - progress));
        if (active) m.color.lerp(SPOTLIGHT_ACTIVE, .35);
        if (m.emissive) {
          m.emissive.copy(original.color);
          m.emissiveIntensity = (original.intensity ?? 0) + (active ? .9 : .42 * progress);
        }
      }
    });
    if (label) {
      label.style.opacity = String(.42 + .58 * progress);
      if (active) label.style.filter = 'brightness(1.3) drop-shadow(0 0 6px rgba(14,165,154,.7))';
      this.timelineLabels.add(label);
    }
  }

  private timelinePackets(entry: EdgeEntry, at: number, start: number, active: boolean) {
    for (const packet of entry.packets) {
      packet.visible = active && !!this.state?.flow;
      if (!packet.visible) continue;
      packet.scale.setScalar((Number(packet.userData.baseScale) || 1) * 1.8);
      const distance = flowDistance(entry.len, (at - start) / 1000, entry.speed, Number(packet.userData.o), entry.direction);
      this.ptAt(entry.pts, entry.cum, distance, packet.position);
    }
  }

  private applyTimeline() {
    if (!this.timeline) return;
    const { spec, at, playing } = this.timeline;
    const finished = timelineCompleted(spec, at, playing);
    for (const track of spec.tracks) {
      if (track.kind === 'camera') {
        const sampled = sample(track.keys, at, (a, b, t) => cameraLerp(a, b, ease(t, track.easing)));
        if (!sampled) continue;
        const pose = { ...sampled };
        if (this.mode === '2d') { pose.az = 0; pose.el = TOP_EL; }
        this.timelineCamera ??= { ...this.view };
        Object.assign(this.view, pose, { goal: null, goalAz: pose.az, goalEl: pose.el });
      } else {
        const value = sample(track.keys, at, (a, b, t) => lerp(a, b, ease(t, track.easing)));
        if (value === undefined) continue;
        if (track.kind === 'spotlight') {
          const window = trackWindow(track);
          const active = timelineConnectorActive(track, at, playing);
          const node = this.nodes.get(track.target);
          if (node) this.spotlight(node.group, value, node.label?.element, active);
          else { const edge = this.edges.get(track.target); if (edge) {
            this.timelineEdges.set(track.target, edge);
            this.spotlight(edge.group, value, undefined, active);
            if (!finished) this.timelinePackets(edge, at, window?.start ?? 0, active);
          } }
        } else if (track.kind === 'shape') {
          const entry = this.nodes.get(track.target);
          if (!entry) continue;
          this.timelineShapes.set(track.target, entry);
          entry.group.visible = value > 0;
          entry.group.scale.setScalar(Math.max(.001, value));
        } else {
          const entry = this.edges.get(track.target);
          if (!entry) continue;
          this.timelineEdges.set(track.target, entry);
          const window = trackWindow(track);
          if (!finished) this.timelinePackets(entry, at, window?.start ?? 0, timelineConnectorActive(track, at, playing));
        }
      }
    }
  }

  private animations = new Map<Id, { spec: ShapeAnimation; start: number }>();

  playShapeAnimation(id: Id, spec?: ShapeAnimation) {
    if (!this.nodes.has(id)) return;
    this.animations.set(id, {
      spec: spec ?? { preset: 'pulse', delay: 0, duration: 600, easing: 'easeInOut', loop: false },
      start: performance.now()
    });
  }

  stopAllShapeAnimations() {
    for (const id of this.animations.keys()) this.stopShapeAnimation(id);
  }

  stopShapeAnimation(id: Id) {
    this.animations.delete(id);
    const node = this.nodes.get(id);
    if (!node) return;
    node.group.scale.setScalar(1);
    node.group.position.y = node.baseY;
    node.group.position.z = node.baseZ;
  }

  constructor(readonly host: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.gl.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    // v1.37.1: reading every new shader's compile log waits for the GPU driver to finish compiling it (a stall per
    // material type on first draw); the log only matters while developing
    this.gl.debug.checkShaderErrors = import.meta.env.DEV;
    // v1.37.3: keep one material per compiled shader, so 3D ⇄ 2D switches reuse the shaders of the last visit
    // instead of compiling 5–8 of them again (a 200–300 ms freeze). Bounded by the number of shader variants.
    const props = this.gl.properties;
    setMaterialKeeper((m) => {
      const key = (props.get(m) as { currentProgram?: { cacheKey?: string } }).currentProgram?.cacheKey;
      if (!key) return false;
      const kept = this.shaderKeep.get(key);
      if (kept) return kept === m; // the same material met twice in one block (body and outline) stays kept

      if (this.shaderKeep.size >= 96) return false;
      this.shaderKeep.set(key, m);
      return true;
    });
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.domElement.className = 'gl';
    host.appendChild(this.gl.domElement);
    this.css = new CSS2DRenderer();
    this.css.domElement.className = 'labels';
    host.appendChild(this.css.domElement);

    this.scene.add(new THREE.HemisphereLight('#ffffff', '#cdbfa6', 1.7));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 200 });
    this.sun.shadow.bias = -0.0005; this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.ShadowMaterial({ opacity: 0.14 }));
    // The shadow-catching plane must remain BELOW the grid. ShadowMaterial can
    // still write depth while visually transparent and hide the grid from above.
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.position.y = -0.02; ground.renderOrder = -11;
    this.scene.add(ground, this.paperG, this.nodesG, this.edgesG, this.overlayG);
    if (this.staticBatching) { this.nodeBatch = new StaticBatcher(this.nodesG); this.edgeBatch = new StaticBatcher(this.edgesG); }
    this.makeGrid(false);
    const svg = (tag: string) => document.createElementNS('http://www.w3.org/2000/svg', tag);
    this.previewSvg = svg('svg') as SVGSVGElement;
    this.previewSvg.classList.add('connector-preview');
    this.previewSvg.setAttribute('aria-hidden', 'true');
    this.previewHalo = svg('path') as SVGPathElement;
    this.previewHalo.classList.add('connector-preview-halo');
    this.previewLine = svg('path') as SVGPathElement;
    this.previewLine.classList.add('connector-preview-line');
    this.previewEnd = svg('circle') as SVGCircleElement;
    this.previewEnd.classList.add('connector-preview-end');
    this.previewEnd.setAttribute('r', '5');
    this.previewSvg.append(this.previewHalo, this.previewLine, this.previewEnd);
    this.previewSvg.setAttribute('hidden', '');
    host.appendChild(this.previewSvg);
    for (let i = 0; i < 2; i++) { const g = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineDashedMaterial({ color: '#3d6fd6', dashSize: .3, gapSize: .18 })); g.visible = false; g.frustumCulled = false; this.guideLines.push(g); this.overlayG.add(g); }
    // ResizeObserver runs after layout and before paint. Resize both rendering
    // layers and paint the new viewport here, so neither the stretched WebGL
    // buffer nor stale DOM labels become visible for a frame.
    this.ro = new ResizeObserver(() => {
      this.rectCache = null;
      if (this.host.clientWidth === this.viewportWidth && this.host.clientHeight === this.viewportHeight) return;
      this.resetLabelPan();
      this.resize();
      this.placeCamera();
      this.ensureGridCoverage();
      this.updatePreview();
      this.gl.render(this.scene, this.camera);
      this.cullLabels();
      this.layoutTableLabels();
      this.css.render(this.scene, this.camera);
      this.layoutTitles(true);
      for (const hook of this.frameHooks) hook();
    });
    this.ro.observe(host);
    // Any interaction inside the canvas may change what is drawn: redraw on the next frame.
    for (const type of ['pointermove', 'pointerdown', 'pointerup', 'wheel', 'keydown', 'dragover', 'drop']) host.addEventListener(type, this.invalidateInput, { passive: true, capture: true });
    this.offTexture = onTextureReady(this.invalidate);
    // v1.33: the solid icons load on their own: when they arrive, blocks that show one are built again
    // v1.39: when the solid glyphs arrive, only the blocks that show one are built again. It used to be
    // every block (like a 2D ⇄ 3D switch): on a large page a long stall, and every label mounted again.
    this.offIcons = onIconsChange(() => {
      const st = this.inputState; if (!st) return;
      let any = false;
      for (const n of st.page.nodes) if (isSolidIcon(n.icon)) { const e = this.nodes.get(n.id); if (e) { e.sig = ''; any = true; } }
      // connectors whose packet icon was not loaded yet were drawn with dots
      for (const ed of st.page.edges) if (ed.style.flowIcon) { const e = this.edges.get(ed.id); if (e) { e.sig = ''; any = true; } }
      if (any) { this.iconsStale = true; this.setState(st); }
    });
    this.resize();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  dispose() {
    this.scrollDragCleanup?.();
    cancelAnimationFrame(this.raf); this.ro.disconnect(); this.offTexture(); this.offIcons(); this.nodeBatch?.dispose(); this.edgeBatch?.dispose();
    for (const type of ['pointermove', 'pointerdown', 'pointerup', 'wheel', 'keydown', 'dragover', 'drop']) this.host.removeEventListener(type, this.invalidateInput, true);
    setMaterialKeeper(null);
    for (const e of this.nodes.values()) disposeTree(e.group);
    for (const e of this.edges.values()) disposeTree(e.group);
    for (const m of this.shaderKeep.values()) m.dispose();
    this.shaderKeep.clear();
    this.gl.dispose(); this.gl.domElement.remove(); this.css.domElement.remove(); this.previewSvg.remove();
  }

  onFrame(cb: () => void) { this.frameHooks.add(cb); return () => { this.frameHooks.delete(cb); }; }

  /* ------------------------------------------------------------- state sync */

  private bindingInput?: { page: DiagramPage; source: unknown; tokens: DiagramDocument['tokens']; resolved: DiagramPage };

  /** Big pages (hundreds of blocks): drop the shadow pass and render at a lower pixel ratio. Both
   *  cost GPU time per frame on every pan/zoom and are barely visible at the zoom such pages are
   *  read at. Switches back automatically when the page gets small again. */
  private heavy = false;
  private offTexture: () => void = () => {};
  private offIcons: () => void = () => {};
  /** v1.33: on very large 3D pages, still blocks and connectors are merged per tile (see staticBatch.ts) */
  private nodeBatch?: StaticBatcher;
  private edgeBatch?: StaticBatcher;
  /** off: a test or the FPS meter can compare (localStorage isodraw.staticBatch = '0') */
  readonly staticBatching = (() => { try { return localStorage.getItem('isodraw.staticBatch') !== '0'; } catch { return true; } })();
  get batchStats() { return { nodes: this.nodeBatch?.stats, edges: this.edgeBatch?.stats, active: !!this.nodeBatch?.active }; }
  private iconsStale = false;
  private applyLoad(nodes: number) {
    const heavy = nodes > HEAVY_PAGE_NODES;
    if (heavy === this.heavy) return;
    this.heavy = heavy;
    this.applyShadows(this.mode);
    this.applyPixelRatio();
  }
  /** Pixel ratio = the screen's (at most 2; 1.25 on heavy pages) × an adaptive scale. While something
   *  moves and frames come slower than ~40 a second, the scale steps down (to 0.6 of full at most) so
   *  the GPU has fewer pixels to fill; once the canvas has been still for a moment it goes back to
   *  full sharpness. Still pictures, exports and screenshots are always drawn at full resolution. */
  private resScale = 1;
  /** On by default; off in end-to-end runs (stable screenshots). localStorage `isodraw.adaptiveResolution` = '0' / '1' forces it. */
  readonly adaptiveResolution = (() => { try { const v = localStorage.getItem('isodraw.adaptiveResolution'); return v ? v === '1' : !localStorage.getItem('isodraw.e2e'); } catch { return true; } })();
  private slowFrames = 0;
  private slowTime = 0;
  private fastFrames = 0;
  private lastAnimAt = 0;
  private lastLoopAt = 0;
  get pixelRatio() { return this.gl.getPixelRatio(); }
  /** WebGL draw calls of the last frame drawn (scene, shadows and simulation layer). */
  get drawCalls() { return this.gl.info.render.calls; }
  get resolutionScale() { return this.resScale; }
  private basePixelRatio() { return Math.min(devicePixelRatio || 1, this.heavy ? 1.25 : 2); }
  private applyPixelRatio() {
    const pr = Math.max(1, this.basePixelRatio() * this.resScale);
    if (Math.abs(pr - this.gl.getPixelRatio()) < .01) return;
    this.gl.setPixelRatio(pr);
    this.resize(); this.dirty = true;
  }
  /** One frame of the adaptive loop: `interval` is the time since the previous frame, `moving` whether
   *  something animates. Needs about 1 s of slow frames (and at least 8 of them) before stepping down and 1.5 s of stillness before
   *  coming back, so it does not flicker between sizes. */
  private adaptResolution(now: number, interval: number, moving: boolean) {
    if (!this.adaptiveResolution) return;
    if (moving) {
      this.lastAnimAt = now;
      // a gap over half a second is a pause (background tab, a breakpoint), not a slow frame
      if (interval > 25 && interval < 500) { this.slowFrames++; this.slowTime += interval; this.fastFrames = 0; }
      else if (interval <= 18) { this.fastFrames++; this.slowFrames = Math.max(0, this.slowFrames - 1); this.slowTime = Math.max(0, this.slowTime - interval); }
      if (this.slowFrames >= 8 && this.slowTime >= 1000 && this.basePixelRatio() * this.resScale > 1.001) {
        this.resScale = Math.max(.6, this.resScale * .8, 1 / this.basePixelRatio()); this.slowFrames = 0; this.slowTime = 0; this.applyPixelRatio();
      } else if (this.fastFrames >= 120 && this.resScale < 1) {
        this.resScale = Math.min(1, this.resScale / .8); this.fastFrames = 0; this.applyPixelRatio();
      }
    } else if (this.resScale < 1 && now - this.lastAnimAt > 1500) {
      this.resScale = 1; this.slowFrames = this.fastFrames = this.slowTime = 0; this.applyPixelRatio();
    }
  }
  get lightMode() { return this.heavy; }

  setState(s0: RenderState) {
    this.inputState = s0;
    const key = `${s0.doc.id}:${s0.page.id}`;
    if (key !== this.tableViewKey) { this.scrollDragCleanup?.(); this.tableViewKey = key; this.tableOffsets.clear(); this.tableView = undefined; this.wheelTable = undefined; this.wheelRemainder = 0; this.wheelGesture.reset(); }
    this.applyLoad(s0.page.nodes.length);
    this.dirty = true;
    setArtStyle(s0.anime !== false);
    const lite = s0.page.nodes.length > 300;
    setDetailLite(lite);
    const source = s0.doc.dataSnapshot;
    if (this.bindingInput?.page !== s0.page || this.bindingInput.source !== source || this.bindingInput.tokens !== s0.doc.tokens) {
      this.bindingInput = { page: s0.page, source, tokens: s0.doc.tokens, resolved: capTablePage(foldCollapsed(resolveBoundPage(s0.page, source, s0.doc.tokens))) };
    }
    const base = this.bindingInput.resolved;
    if (this.tableView?.base !== base || this.tableView.revision !== this.tableRevision) {
      const nodes = base.nodes.map(n => {
        const offset = this.tableOffsets.get(n.id);
        if (!offset || n.kind !== 'table') return n;
        const start = clampTableOffset(shownColumns(n).length, offset, tableCapacity(n));
        if (start !== offset) this.tableOffsets.set(n.id, start);
        if (!start) return n;
        const cached = this.tableCopies.get(n);
        if (cached?.offset === start) return cached.node;
        const copy = windowTableNode(n, start);
        this.tableCopies.set(n, { offset: start, node: copy });
        return copy;
      });
      this.tableView = { base, revision: this.tableRevision, page: nodes.some((n,i) => n !== base.nodes[i]) ? { ...base, nodes } : base };
    }
    const s = { ...s0, page: this.tableView.page };
    const prev = this.state;
    this.state = s;
    const modeChanged = !prev || prev.mode !== s.mode;
    if (modeChanged) this.setMode(s.mode, !prev);
    if (!prev || prev.dark !== s.dark) this.makeGrid(s.dark, this.gridSpan || 4000);
    const pageChanged = this.lastPage?.id !== s.page.id;
    // Restore the old preview before any meshes/materials are replaced. The
    // playback clock and other targets survive a same-page deletion/rebuild.
    if (this.timeline) this.resetTimelineTargets();
    if (this.iconsStale || pageChanged || modeChanged || s.page.nodes !== this.lastNodesRef || s.page.edges !== this.lastEdgesRef || prev?.tagFilter !== s.tagFilter || prev?.doc.assets !== s.doc.assets) {
      if (pageChanged) { this.clearTimeline(); this.animations.clear(); this.clearAll(); }
      else {
        const live = new Set(s0.page.nodes.map(node => node.id));
        for (const id of this.animations.keys()) if (!live.has(id)) this.stopShapeAnimation(id);
      }
      const rebuild = modeChanged; this.iconsStale = false;
      this.syncNodes(s, rebuild, !!(s.liveData && prev?.doc.dataSnapshot !== s.doc.dataSnapshot && !pageChanged));
      this.routes = routeAll(this.visiblePage(s), 16, this.routeCache);
      this.routeRevision++;
      if (s.mode === '3d') {
        for (const edge of s.page.edges) {
          const route = this.routes.get(edge.id);
          if (!route || route.length < 2) continue;
          route[0] = this.connectorPoint(edge.source.nodeId, route[0]);
          route[route.length - 1] = this.connectorPoint(edge.target.nodeId, route[route.length - 1]);
        }
        this.rollHitCache();
      }
      this.syncEdges(s, modeChanged);
      if (this.relRows.size) this.applyRelRows();
      if (s.dbMarks || this.markedIds.size) this.applyDbMarks(s.dbMarks);
      this.lastNodesRef = s.page.nodes; this.lastEdgesRef = s.page.edges; this.lastPage = s.page;
    } else if (prev && (prev.selection !== s.selection || prev.flow !== s.flow)) {
      this.syncEdges(s, false);
    }
    if (prev && prev.dbMarks !== s.dbMarks) this.applyDbMarks(s.dbMarks);
    // database diagrams: the hovered table's (or row's) relationships and the rows they join light up
    if (this.updateRelations(s)) this.syncEdges(s, false);
    this.syncPaper(s);
    // Only touch the previous and current hover labels, never every table per frame.
    if (prev?.hover !== s.hover) {
      if (prev?.hover) this.labelElement(prev.hover)?.classList.remove('table-scroll-hover');
      if (s.hover) this.labelElement(s.hover)?.classList.add('table-scroll-hover');
    }
    this.syncLabelInteractivity(s);
    this.syncOverlay();
  }

  /** Hide the paper sheets while recording a video: exports show the drawing, not the page setup. */
  setSheetsHidden(hidden: boolean) { this.paperG.visible = !hidden; this.dirty = true; }

  /** Paper sheets (draw.io page view): one white sheet per printable tile, as many as the drawing
   *  covers, with dashed page breaks between them. Shadows and the grid still fall on top. */
  private syncPaper(s: RenderState) {
    const k = this.paperKey, bg = s.page.background.color ?? '';
    if (k && k.nodes === s.page.nodes && k.edges === s.page.edges && k.paper === s.page.paper && k.dark === s.dark && k.bg === bg) return;
    this.paperKey = { page: s.page.id, nodes: s.page.nodes, edges: s.page.edges, paper: s.page.paper, dark: s.dark, bg };
    const bounds = pageBounds(s.page), t = paperTiles(s.page.paper, bounds);
    // a size picked for an empty page: bring the sheet into view
    if (t && !bounds && k && k.page === s.page.id && k.paper !== s.page.paper) this.fitTo(null);
    const sheet = bg && /^#[0-9a-f]{6}$/i.test(bg) ? new THREE.Color(bg).lerp(new THREE.Color(s.dark ? '#000000' : '#ffffff'), .55).getStyle() : s.dark ? '#26241f' : '#ffffff';
    const sig = t ? [t.tw, t.th, t.i0, t.j0, t.cols, t.rows, sheet, s.dark].join('|') : '';
    if (sig === this.paperSig) return;
    this.paperSig = sig;
    // dispose the old sheets one by one: disposeTree() also detaches what it is given, and the
    // group itself must stay in the scene
    for (const old of [...this.paperG.children]) disposeTree(old);
    if (this.paperG.parent !== this.scene) this.scene.add(this.paperG);
    if (!t) { this.dirty = true; return; }
    const x0 = t.i0 * t.tw * S, z0 = t.j0 * t.th * S, w = t.cols * t.tw * S, h = t.rows * t.th * S;
    const plane = (pw: number, ph: number, color: string, opacity: number, y: number, dx = 0, dz = 0) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 }));
      m.rotation.x = -Math.PI / 2; m.position.set(x0 + pw / 2 + dx, y, z0 + ph / 2 + dz); m.renderOrder = -2;
      return m;
    };
    // soft lift: a faint shadow peeking out under the sheets, then the sheets themselves
    this.paperG.add(plane(w, h, '#000000', s.dark ? .35 : .07, -.04, 3 * S, 5 * S));
    this.paperG.add(plane(w, h, sheet, 1, -.035));
    const line = (pts: number[], color: string, dashed: boolean, opacity: number) => {
      const g = new THREE.BufferGeometry().setFromPoints(Array.from({ length: pts.length / 2 }, (_, i) => new THREE.Vector3(pts[i * 2], -.001, pts[i * 2 + 1])));
      const mat = dashed ? new THREE.LineDashedMaterial({ color, dashSize: 7 * S, gapSize: 5 * S, transparent: true, opacity })
        : new THREE.LineBasicMaterial({ color, transparent: true, opacity });
      const l = new THREE.LineSegments(g, mat); if (dashed) l.computeLineDistances();
      return l;
    };
    const edge = s.dark ? '#4a463c' : '#cbc2ae', brk = s.dark ? '#6a6456' : '#a99f88';
    this.paperG.add(line([x0, z0, x0 + w, z0, x0 + w, z0, x0 + w, z0 + h, x0 + w, z0 + h, x0, z0 + h, x0, z0 + h, x0, z0], edge, false, 1));
    const breaks: number[] = [];
    for (let c = 1; c < t.cols; c++) breaks.push(x0 + c * t.tw * S, z0, x0 + c * t.tw * S, z0 + h);
    for (let r = 1; r < t.rows; r++) breaks.push(x0, z0 + r * t.th * S, x0 + w, z0 + r * t.th * S);
    if (breaks.length) this.paperG.add(line(breaks, brk, true, .9));
    this.dirty = true;
  }

  private visiblePage(s: RenderState): DiagramPage {
    if (!s.tagFilter) return s.page;
    return { ...s.page, nodes: s.page.nodes.filter((n) => isNodeVisible(s.page, n, s.tagFilter)) };
  }

  private clearAll() {
    this.showPreview(null);
    for (const e of this.nodes.values()) disposeTree(e.group);
    for (const e of this.edges.values()) disposeTree(e.group);
    this.nodes.clear(); this.edges.clear();
    this.nodeBatch?.clear(); this.edgeBatch?.clear();
    this.packetsDirty = true;
  }

  private nodeSig(n: DiagramNode, s: RenderState, order: number) {
    return JSON.stringify([n.type, n.kind, n.transform, n.style, n.textStyle, n.text, n.customPoints, n.icon, n.status, n.meter, n.iconOffsetX, n.iconOffsetY, n.iconScale, n.badgeOffsetX, n.badgeOffsetY, n.badgeScale, n.kind === 'table' ? [visibleTableColumns(n), shownColumns(n).length, tableScrollOffset(n)] : n.columns, n.tableRows, n.lanes, n.lanesVertical, n.assetId, n.assetId ? !!s.doc.assets[n.assetId]?.dataUrl : 0, n.count, n.detailCount, n.link, n.collapsed, s.mode, order, s.anime !== false, s.page.nodes.length > 300, hasPlaceholders(n.text.title) || hasPlaceholders(n.text.subtitle) ? [n.data, s.page.name] : 0]);
  }

  private syncNodes(s: RenderState, force: boolean, countUp: boolean) {
    const page = s.page, seen = new Set<Id>();
    const visible = page.nodes.filter((n) => isNodeVisible(page, n, s.tagFilter));
    this.parentOf = s.mode === '3d' ? visualParents(visible) : new Map(visible.filter((n) => n.parentId).map((n) => [n.id, n.parentId!]));
    // groups are not drawn (their members lift one by one); containers and swimlanes are areas: they
    // rise together with everything on them (see updateHoverLift)
    this.noHoverLift = new Set(page.nodes.filter((n) => n.kind === 'group').map((n) => n.id));
    const vis = visible.filter((n) => n.kind !== 'group');
    this.nodeIndex = SpatialIndex.from(vis, boundsOf, 200);
    vis.forEach((n, order) => {
      seen.add(n.id);
      const sig = this.nodeSig(n, s, s.mode === '2d' ? order : 0);
      const cur = this.nodes.get(n.id);
      if (cur && cur.sig === sig && !force) { setNodeOrder(cur.group, order); return; }
      if (cur) disposeTree(cur.group);
      const built = buildNode(n, { flat: s.mode === '2d', doc: s.doc, selected: false });
      const g = built.group;
      g.userData.id = n.id;
      const t = n.transform;
      g.position.set((t.x + t.width / 2) * S, s.mode === '2d' ? order * 0.0015 : t.z * S, (t.y + t.height / 2) * S);
      g.rotation.y = -(t.rotation * Math.PI) / 180;
      setNodeOrder(g, order);
      const fxOn = n.style.effect && n.style.effect !== 'none';
      const entry: NodeEntry = { tableSize: n.kind === 'table' ? { x: t.width, y: t.height } : undefined, sig, group: g, top: built.top, baseX: g.position.x, baseY: g.position.y, baseZ: g.position.z, baseRotY: g.rotation.y,
        fx: fxOn ? n.style.effect : undefined, fxSpeed: Math.max(.25, Math.min(3, n.style.effectSpeed || 1)),
        fxPhase: [...n.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7) / 997 * Math.PI * 2 };
      if (fxOn && n.style.effect === 'alert') {
        // Flash only while the shape is in trouble: status DOWN or meter at/over the threshold.
        const hot = n.status === 'down' || (n.meter != null && n.meter >= (n.style.alertAbove ?? 80));
        if (!hot) entry.fx = undefined;
        else {
          const mats: NonNullable<NodeEntry['fxMats']> = [];
          g.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (!mesh.material) return;
            for (const m of (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as THREE.MeshStandardMaterial[]) {
              if (!m || !m.color) continue;
              mats.push({ m, color: m.color.clone(), emissive: m.emissive?.clone(), ei: m.emissiveIntensity ?? 1 });
            }
          });
          entry.fxMats = mats;
        }
      }
      if (fxOn && (n.style.effect === 'spin' || n.style.effect === 'sway')) {
        // Rotation effects pivot on the shape's own centre: re-parent the built
        // meshes into an inner group whose origin sits at that centre.
        g.updateMatrixWorld(true);
        type Box3Like = { setFromObject(o: THREE.Object3D): Box3Like; isEmpty(): boolean; getCenter(v: THREE.Vector3): THREE.Vector3 };
        const box = new (THREE as unknown as { Box3: new () => Box3Like }).Box3().setFromObject(g);
        if (!box.isEmpty()) {
          const centre = g.worldToLocal(box.getCenter(new THREE.Vector3()));
          centre.y = 0; // keep the pivot at base height so spin stays level
          const inner = new THREE.Group();
          inner.position.copy(centre);
          for (const child of [...g.children]) { g.remove(child); child.position.sub(centre); inner.add(child); }
          g.add(inner);
          entry.fxInner = inner;
        }
      }
      this.addLabels(n, entry, s);
      if (countUp && cur?.label && entry.label && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const key of ['.t', '.s']) {
          const label = entry.label.element.querySelector<HTMLElement>(key);
          const previous = cur.label.element.querySelector(key)?.textContent?.trim();
          const value = label?.textContent?.trim();
          if (!label || !previous || !value || previous === value || !/^-?\d+(?:\.\d+)?$/.test(value) || !/^-?\d+(?:\.\d+)?$/.test(previous)) continue;
          this.counts.set(label, { from: Number(previous), to: Number(value), digits: Math.min(8, value.split('.')[1]?.length ?? 0), start: performance.now() });
        }
      }
      this.nodesG.add(g);
      this.nodes.set(n.id, entry);
      // effects tint and move their block every frame, tables light up rows: those draw on their own
      this.nodeBatch?.set(n.id, g, !entry.fx && n.kind !== 'table' && n.kind !== 'group', performance.now());
    });
    for (const [id, e] of this.nodes) if (!seen.has(id)) { disposeTree(e.group); this.nodes.delete(id); this.nodeBatch?.remove(id, performance.now()); }
    // Recompute even for unchanged meshes: moving or resizing a support changes its descendants.
    if (s.mode === '3d') {
      const heights = stackedElevations(visible, this.parentOf, id => (this.nodes.get(id)?.top ?? 0) / S);
      for (const [id, node] of this.nodes) {
        node.baseY = (heights.get(id) ?? 0) * S;
        node.group.position.y = node.baseY;
        if (this.inheritedLast.has(id)) {
          node.group.position.x = node.baseX; node.group.position.z = node.baseZ;
          node.group.rotation.y = node.baseRotY; node.group.rotation.z = 0; node.group.scale.setScalar(1);
        }
      }
    }
    this.lift.clear(); this.inheritedLast.clear();
    this.nodeBatch?.verify(performance.now());
  }

  private addLabels(n: DiagramNode, e: NodeEntry, s: RenderState) {
    const ts = n.textStyle, w = n.transform.width * S, h = n.transform.height * S;
    const face = ts.position === 'inside' && n.kind !== 'text' && n.kind !== 'table'
      ? faceLabelLayout(shapeDef(n.type).geom, n.transform.width, n.transform.height, !!n.icon, n.customPoints ?? shapeDef(n.type).poly) : undefined;
    if (ts.position !== 'hidden' && (n.text.title || n.text.subtitle || n.kind === 'table')) {
      const wrap = document.createElement('div');
      const el = document.createElement('div');
      // 'under' is laid out as 'below' (2D, dragging, collisions); only its 3D anchor differs: the foot
      const under = ts.position === 'under';
      const pos = under ? 'below' : ts.position;
      const compactCard = pos === 'inside' && !!n.icon && n.kind === 'shape'
        && n.transform.width < 170;
      const isCard = pos === 'inside' && !!n.icon && n.transform.width >= 110 && n.kind === 'shape' || compactCard;
      el.className = `lbl pos-${n.kind === 'table' ? 'table' : pos}${n.kind !== 'table' && ts.pill && pos !== 'inside' && pos !== 'top' ? ' pill' : ''}${isCard ? ' card' : ''}${compactCard ? ' compact-card' : ''}${face ? ' face-inside' : ''}${s.mode === '3d' && (pos === 'above' || pos === 'below') ? ' projected-external' : ''}${n.kind === 'text' ? ' text' : ''}${n.kind === 'table' ? ' table' : ''}`;
      const maxFont = compactCard ? Math.min(ts.fontSize, 11) : ts.fontSize;
      el.style.setProperty('--fs', String(maxFont));
      el.style.color = ts.color;
      if (ts.underline) el.style.textDecoration = 'underline';
      if (ts.lineHeight != null) el.style.lineHeight = String(ts.lineHeight);
      if (ts.letterSpacing != null) el.style.letterSpacing = `calc(var(--z, 1) * ${ts.letterSpacing}px)`;
      if (ts.opacity != null) el.style.opacity = String(ts.opacity);
      if (ts.fontFamily && ts.fontFamily !== 'default') el.style.fontFamily = fontStack(ts.fontFamily);
      if (ts.background && /^#[0-9a-f]{6}$/i.test(ts.background)) {
        el.style.backgroundColor = ts.background;
        el.classList.add('text-background');
      }
      if (ts.border && /^#[0-9a-f]{6}$/i.test(ts.border)) { el.style.border = `calc(var(--z,1) * 1px) solid ${ts.border}`; el.classList.add('text-background'); }
      if (ts.textShadow) el.style.textShadow = '0 calc(var(--z,1) * 1px) calc(var(--z,1) * 3px) rgba(0,0,0,.35)';
      el.style.fontWeight = String(ts.weight ?? (ts.bold || n.kind === 'container' || n.kind === 'swimlane' || n.kind === 'table' ? 700 : 600));
      if (ts.spacing) el.style.padding = ts.spacing.map((v) => `calc(var(--z, 1) * ${Number(v) || 0}px)`).join(' ');
      else if (ts.padding != null) el.style.padding = `calc(var(--z, 1) * ${ts.padding}px)`;
      if (ts.italic) el.style.fontStyle = 'italic';
      el.style.textAlign = isCard || pos === 'top' ? 'left' : ts.align;
      const title = document.createElement('div'); title.className = 't'; title.textContent = resolvePlaceholders(n.text.title, n, s.page, s.doc) + (n.link ? ' ↗' : ''); el.appendChild(title);
      if (n.text.subtitle) { const sub = document.createElement('div'); sub.className = 's'; sub.textContent = resolvePlaceholders(n.text.subtitle, n, s.page, s.doc); el.appendChild(sub); }
      if (n.kind === 'table') for (const c of visibleTableColumns(n)) el.appendChild(tableRow(c));
      if (n.kind === 'table') {
        const { width, height } = n.transform;
        const { header, row } = tableLayout(height, visibleTableColumns(n).length);
        // Table content sits on the top face, using the same compartments as the mesh.
        const heading = document.createElement('div'); heading.className = 'table-heading';
        heading.append(...Array.from(el.children).filter((child) => !child.classList.contains('col')));
        el.prepend(heading);
        el.style.setProperty('--z', '1'); // model-space layout; camera scales the entire face
        el.style.transformOrigin = '50% 50%';
        el.style.width = `calc(var(--z,1) * ${width}px)`;
        el.style.height = `calc(var(--z,1) * ${height}px)`;
        el.style.setProperty('--table-header', `calc(var(--z,1) * ${header}px)`);
        el.style.setProperty('--table-row', `calc(var(--z,1) * ${row}px)`);
        const total = shownColumns(n).length, start = tableScrollOffset(n), capacity = tableCapacity(n);
        if (total > capacity) {
          el.classList.add('table-windowed');
          el.classList.toggle('table-scroll-hover', s.hover === n.id);
          el.classList.toggle('table-scroll-drag', this.scrollDragId === n.id);
          const track = document.createElement('div'); track.className = 'table-scroll-track';
          track.title = `Rows ${start + 1}–${start + capacity} / ${total} · Scroll to see more`;
          track.setAttribute('role', 'scrollbar'); track.setAttribute('aria-label', 'Table rows');
          track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', String(total - capacity)); track.setAttribute('aria-valuenow', String(start));
          const thumb = document.createElement('div'); thumb.className = 'table-scroll-thumb';
          const fraction = Math.max(.08, capacity / total);
          thumb.style.height = `${fraction * 100}%`;
          thumb.style.top = `${start / (total - capacity) * (1 - fraction) * 100}%`;
          track.appendChild(thumb); el.appendChild(track);
          track.addEventListener('pointerdown', event => this.startTableScrollDrag(n.id, event));
          track.addEventListener('wheel', event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !this.state?.editingId && this.scrollTableFromTrack(n.id, event.deltaY, event.deltaMode)) { event.preventDefault(); event.stopPropagation(); } }, { passive: false });
        }
      }
      if (pos === 'inside' && n.kind !== 'text' && n.kind !== 'table') {
        el.style.maxWidth = `calc(var(--z,1) * ${Math.max(1, n.transform.width - (isCard && !compactCard ? 56 : 12))}px)`;
        if (s.mode === '3d') el.style.maxHeight = `calc(var(--z,1) * ${Math.max(1, n.transform.height - 12)}px)`;
      }
      if (face) {
        // Its anchor and clipping bounds are both in the shape's own plane. A card sticker hugs its
        // text (like in 2D) and the face only caps its size; plain face text keeps the face width.
        const faceW = `calc(var(--z,1) * ${face.width}px)`;
        el.style.width = isCard ? 'max-content' : faceW;
        el.style.maxWidth = faceW;
        el.style.maxHeight = `calc(var(--z,1) * ${face.height}px)`;
      }
      // (a table draws its own heading across the whole top: the title width limit is not for it)
      if (pos === 'top' && n.kind !== 'table') el.style.maxWidth = `calc(var(--z,1) * ${Math.max(1, n.transform.width - (n.icon ? 42 : 20))}px)`;
      // (v1.39.3: no 3D-only width cap any more: a title wraps and sizes exactly as in 2D, so switching
      // modes no longer changes its size or cuts it short with "…")
      if (n.kind === 'text') el.style.width = `calc(var(--z,1) * ${n.transform.width}px)`;
      // text options: a fixed label width, and "no wrap" keeps each line on one row
      if (n.kind !== 'table' && ts.labelWidth && ts.labelWidth > 0) { el.style.width = `calc(var(--z,1) * ${ts.labelWidth}px)`; el.style.maxWidth = el.style.width; }
      if (ts.wrap === false) { el.style.whiteSpace = 'pre'; if (!ts.labelWidth) el.style.maxWidth = 'none'; el.style.overflowWrap = 'normal'; el.style.wordBreak = 'normal'; }
      e.labelMode = n.kind === 'table' ? 'table' : pos === 'top' ? 'header' : pos === 'above' || pos === 'below' ? pos : 'fixed';
      wrap.appendChild(el);
      const o = new CSS2DObject(wrap);
      const top = e.top + 0.01;
      if (n.kind === 'table') o.position.set(0, top, 0);
      else if (face) o.position.set((face.x + face.width / 2 - n.transform.width / 2) * S, top, (face.y + face.height / 2 - n.transform.height / 2) * S);
      else if (pos === 'inside') o.position.set(isCard ? -w / 2 + 50 * S : 0, top, 0);
      else if (pos === 'top') o.position.set(-w / 2 + (n.icon ? 34 : 12) * S, top, -h / 2 + 6 * S);
      else if (pos === 'above') o.position.set(0, top, -h / 2);
      else o.position.set(0, top, h / 2);
      if (face) {
        o.center.set(.5, .5);
        el.style.transformOrigin = '50% 50%';
      } else if (n.kind !== 'table' && (s.mode === '3d' || pos === 'top')) {
        // CSS2DObject normally centres its DOM box, and the old CSS translate
        // then moved that box along the rotated screen axes. Give each label
        // a fixed model-space attachment and rotate around that attachment.
        if (compactCard) {
          // A narrow icon block has no room for a side-by-side sticker. Put a
          // short title along its lower edge, anchored in model coordinates.
          o.position.set(0, top, h / 2 - 6 * S);
          o.center.set(.5, 1);
          el.style.transformOrigin = '50% 100%';
        } else if (pos === 'top' || isCard) {
          if (isCard) o.position.z = -h / 2 + 6 * S;
          o.center.set(0, 0);
          el.style.transformOrigin = '0 0';
        } else if (pos === 'below') {
          o.position.z += 9 * S;
          o.center.set(.5, 0);
          el.style.transformOrigin = '50% 0';
        } else if (pos === 'above') {
          o.position.z -= 9 * S;
          o.center.set(.5, 1);
          el.style.transformOrigin = '50% 100%';
        } else {
          el.style.transformOrigin = '50% 50%';
        }
      }
      if (n.kind !== 'table' && pos !== 'above' && pos !== 'below') {
        o.position.x += (ts.offsetX ?? 0) * S;
        o.position.z += (ts.offsetY ?? 0) * S;
      }
      if (under && s.mode === '3d') o.position.y = .02; // on the ground just in front of the block
      if (pos === 'above' || pos === 'below') this.makeAdjustable(el, n.id, 'label');
      e.group.add(o); e.label = o;
    }
    const badgeTxt = n.status === 'down' ? '▲ DOWN' : n.meter != null && n.kind === 'shape' ? `${Math.round(n.meter)}%` : '';
    if (badgeTxt) {
      const wrap = document.createElement('div'), el = document.createElement('div');
      el.className = 'badge' + (n.status === 'down' ? ' bad' : '');
      if (n.status !== 'down') { const bar = document.createElement('span'); bar.className = 'bar'; const fill = document.createElement('i'); fill.style.width = n.meter + '%'; fill.className = n.meter! >= 85 ? 'crit' : n.meter! >= 70 ? 'hot' : ''; bar.appendChild(fill); el.append(bar); }
      el.append(document.createTextNode(badgeTxt));
      wrap.appendChild(el);
      const o = new CSS2DObject(wrap); o.position.set((n.badgeOffsetX ?? 0) * S, e.top + 0.05, -h / 2 + (n.badgeOffsetY ?? 0) * S);
      if (s.mode === '3d') { o.center.set(.5, 1); el.style.transformOrigin = '50% 100%'; }
      if (n.badgeScale && n.badgeScale !== 1) el.style.scale = String(n.badgeScale);
      this.makeAdjustable(el, n.id, 'badge');
      e.group.add(o); e.badge = o;
    }
  }

  private edgeSig(e: DiagramEdge, pts: Vec2[], s: RenderState) {
    return JSON.stringify([pts, e.style, e.label, s.selection.has(e.id), s.mode, s.dark, this.connectorHeight(e.source.nodeId), this.connectorHeight(e.target.nodeId), this.isDown(s, e), this.relEdges.has(e.id)]);
  }

  /** Relationships of the hovered table (or of its hovered row) and the rows at their ends. */
  private relEdges = new Set<Id>();
  private relRows = new Map<Id, Set<string>>();
  private relKey = '';
  private updateRelations(s: RenderState): boolean {
    const edges = new Set<Id>(), rows = new Map<Id, Set<string>>();
    const h = s.hover, n = h ? s.page.nodes.find((x) => x.id === h) : undefined;
    if (n?.kind === 'table') {
      const mark = (id: Id, port?: string) => { if (!isColumnPort(port)) return; let set = rows.get(id); if (!set) rows.set(id, set = new Set()); set.add(port!.slice(COLUMN_PORT.length)); };
      const mine = s.hoverCol ? COLUMN_PORT + s.hoverCol : undefined;
      if (mine) mark(n.id, mine);
      for (const e of s.page.edges) {
        if (e.dbml?.startsWith('dep:')) continue; // lineage: followed end to end below
        const atS = e.source.nodeId === h, atT = e.target.nodeId === h;
        if (!atS && !atT) continue;
        if (mine && !((atS && e.source.portId === mine) || (atT && e.target.portId === mine))) continue;
        edges.add(e.id); mark(e.source.nodeId, e.source.portId); mark(e.target.nodeId, e.target.portId);
      }
      // data lineage: every step upstream and downstream of the hovered column (or table)
      for (const id of lineage(s.page.edges, h!, mine)) {
        const e = s.page.edges.find((x) => x.id === id)!;
        edges.add(id); mark(e.source.nodeId, e.source.portId); mark(e.target.nodeId, e.target.portId);
      }
    }
    const key = [...edges].sort().join(',') + '|' + [...rows].map(([id, set]) => id + ':' + [...set].sort().join(',')).sort().join(';');
    if (key === this.relKey) return false;
    this.relKey = key;
    const changed = edges.size !== this.relEdges.size || [...edges].some((id) => !this.relEdges.has(id));
    const before = this.relRows;
    this.relEdges = edges; this.relRows = rows;
    this.applyRelRows(before);
    this.dirty = true;
    return changed;
  }
  /** comparison colours: classes on table labels and their rows (no rebuild) */
  private markedIds = new Set<Id>();
  private applyDbMarks(marks?: DbMarks) {
    const kinds = ['db-add', 'db-change', 'db-rename'];
    const ids = new Set<Id>([...this.markedIds, ...(marks?.tables.keys() ?? []), ...(marks?.cols.keys() ?? [])]);
    this.markedIds = new Set();
    for (const id of ids) {
      const el = this.nodes.get(id)?.label?.element;
      if (!el) continue;
      const t = marks?.tables.get(id);
      for (const k of kinds) el.classList.toggle(k, t !== undefined && k === 'db-' + t);
      const cols = marks?.cols.get(id);
      for (const row of el.querySelectorAll<HTMLElement>('.col[data-col]')) { const m = cols?.get(row.dataset.col!); for (const k of kinds) row.classList.toggle(k, m !== undefined && k === 'db-' + m); }
      if (t || cols) this.markedIds.add(id);
    }
    this.dirty = true;
  }
  /** rows: the highlight class toggled on the labels (no rebuild); also after labels were rebuilt */
  private applyRelRows(before?: Map<Id, Set<string>>) {
    for (const [id, entry] of this.nodes) {
      const want = this.relRows.get(id);
      if (!want && !before?.has(id)) continue;
      for (const el of entry.label?.element.querySelectorAll<HTMLElement>('.col[data-col]') ?? []) el.classList.toggle('hl', !!want?.has(el.dataset.col!));
    }
  }
  connectorHeight(id: Id) {
    const node = this.nodes.get(id);
    if (this.mode === '2d') return FLAT_EDGE_HEIGHT;
    const shape = this.state ? nodeById(this.state.page, id) : undefined;
    const depth = shape && ['crowd', 'team'].includes(shape.type) ? .14 : node?.top ?? 0;
    return node ? (node.group.position.y + depth / 2) / S : 0;
  }

  /** Intersect the solid body at the same height used for the connector line. */
  /** Ray hits are kept per block end and nominal point; a hit is reused only while the block is the
   *  same built object at the same place, turn, size and connector height (a rebuilt or moved block
   *  is cast again). Before 1.32 every connector end was cast again on every change of the page. */
  private hitCache = new Map<string, { body: THREE.Object3D; sig: string; hit: Vec2 }>();
  private hitCacheNext = new Map<string, { body: THREE.Object3D; sig: string; hit: Vec2 }>();
  /** Called once per page update: entries not used by it are dropped. */
  private rollHitCache() { this.hitCache = this.hitCacheNext; this.hitCacheNext = new Map(); }
  connectorPoint(id: Id, nominal: Vec2): Vec2 {
    if (this.mode === '2d') return nominal;
    const node = this.nodes.get(id);
    const body = node?.group.children[0];
    if (!node || !(body instanceof THREE.Mesh)) return nominal;
    const g = node.group, key = `${id}|${nominal.x}|${nominal.y}`;
    const sig = `${g.position.x},${g.position.y},${g.position.z},${g.rotation.y},${g.scale.x},${this.connectorHeight(id)}`;
    const cached = this.hitCacheNext.get(key) ?? this.hitCache.get(key);
    if (cached && cached.body === body && cached.sig === sig) { this.hitCacheNext.set(key, cached); return cached.hit; }
    const hit = this.castConnectorPoint(node, body, id, nominal);
    this.hitCacheNext.set(key, { body, sig, hit });
    return hit;
  }
  private castConnectorPoint(node: NodeEntry, body: THREE.Mesh, id: Id, nominal: Vec2): Vec2 {
    const center = node.group.position;
    const direction = new THREE.Vector3(nominal.x * S - center.x, 0, nominal.y * S - center.z);
    const radius = direction.length();
    if (radius < .001) return nominal;
    direction.divideScalar(radius);
    const origin = new THREE.Vector3(center.x, this.connectorHeight(id) * S, center.z).addScaledVector(direction, radius * 3 + 1);
    node.group.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(origin, direction.negate(), 0, radius * 3 + 1);
    ray.layers.enableAll(); // a body merged into a static batch sits on another layer (staticBatch.ts)
    const hit = ray.intersectObject(body, false)[0]?.point;
    return hit ? { x: hit.x / S, y: hit.z / S } : nominal;
  }

  topHeight(id: Id) {
    if (this.mode === '2d') return 0;
    const node = this.nodes.get(id);
    return node ? (node.group.position.y + node.top) / S : 0;
  }
  private isDown(s: RenderState, e: DiagramEdge) { return nodeById(s.page, flowDirection(e.style) === -1 ? e.source.nodeId : e.target.nodeId)?.status === 'down'; }

  private syncEdges(s: RenderState, force: boolean) {
    const seen = new Set<Id>();
    const earlier: Vec2[][] = [];
    const boxes: { id: Id }[] = [];
    const rects = new Map<Id, Rect>();
    for (const e of s.page.edges) {
      const pts = this.routes.get(e.id);
      if (!pts || (!this.nodes.has(e.source.nodeId) && !e.source.point) || (!this.nodes.has(e.target.nodeId) && !e.target.point)) continue;
      const display = s.mode === '2d' ? lineJumps(pts, earlier) : pts;
      earlier.push(pts);
      seen.add(e.id);
      const xs = display.map((p) => p.x), ys = display.map((p) => p.y);
      const r = { x: Math.min(...xs) - 8, y: Math.min(...ys) - 8, width: Math.max(...xs) - Math.min(...xs) + 16, height: Math.max(...ys) - Math.min(...ys) + 16 };
      rects.set(e.id, r); boxes.push({ id: e.id });
      const sig = this.edgeSig(e, display, s);
      const cur = this.edges.get(e.id);
      if (cur && cur.sig === sig && !force) { this.setFlow(cur, s.flow && e.style.flow && !this.srcDown(s, e)); continue; }
      if (cur) disposeTree(cur.group);
      const built = this.buildEdge(e, display, s, sig);
      this.edges.set(e.id, built);
      this.edgeBatch?.set(e.id, built.group, true, performance.now());
    }
    this.edgeIndex = SpatialIndex.from(boxes, (b) => rects.get(b.id)!, 200);
    for (const [id, e] of this.edges) if (!seen.has(id)) { disposeTree(e.group); this.edges.delete(id); this.edgeBatch?.remove(id, performance.now()); }
    this.edgeBatch?.verify(performance.now());
    this.packetsDirty = true;
  }
  private srcDown(s: RenderState, e: DiagramEdge) { return s.page.nodes.find((n) => n.id === (flowDirection(e.style) === -1 ? e.target.nodeId : e.source.nodeId))?.status === 'down'; }
  private setFlow(entry: EdgeEntry, on: boolean) { entry.flow = on && entry.len > 0; entry.packets.forEach((p) => (p.visible = entry.flow)); this.packetsDirty = true; }

  private static segGeo = (() => { const g = new THREE.CylinderGeometry(1, 1, 1, 8); SHARED.add(g); return g; })();
  private static coneGeo = (() => { const g = new THREE.ConeGeometry(1, 1, 14); SHARED.add(g); return g; })();
  /** v1.37: a packet is a small ball — 80 triangles (was a 12×10 sphere, ~220); seen from afar, where
   *  it is a few pixels across, 20 (on a 1,000-block page the packets were 421,000 triangles a frame). */
  private static pktGeo = (() => { const g = new THREE.IcosahedronGeometry(.1, 1); SHARED.add(g); return g; })();
  private static pktGeoFar = (() => { const g = new THREE.IcosahedronGeometry(.1, 0); SHARED.add(g); return g; })();

  private buildEdge(e: DiagramEdge, pts2: Vec2[], s: RenderState, sig: string): EdgeEntry {
    const g = new THREE.Group(); g.userData.edgeId = e.id;
    const sel = s.selection.has(e.id), lit = this.relEdges.has(e.id);
    const color = sel ? '#5fae3f' : lit ? (s.dark ? '#3cc2b4' : '#0f8f86') : s.dark && e.style.color === '#2b2a27' ? '#ece6d8' : e.style.color;
    const m = new THREE.MeshBasicMaterial({ color, transparent: e.style.opacity < 1, opacity: e.style.opacity });
    const ya = this.connectorHeight(e.source.nodeId) * S, yb = this.connectorHeight(e.target.nodeId) * S;
    const total = polyLength(pts2) || 1;
    let acc = 0;
    const pts = pts2.map((p, i) => { if (i) acc += Math.hypot(p.x - pts2[i - 1].x, p.y - pts2[i - 1].y); return new THREE.Vector3(p.x * S, ya + (yb - ya) * (acc / total), p.y * S); });
    const r = (e.style.width / 2 + .3) * S * (sel ? 1.4 : lit ? 1.7 : 1);
    const n = pts.length;
    const seg = (a: THREE.Vector3, b: THREE.Vector3, rad: number, mat: THREE.Material) => {
      const d = new THREE.Vector3().subVectors(b, a), L = d.length(); if (L < 1e-4) return;
      const c = new THREE.Mesh(SceneRenderer.segGeo, mat); c.scale.set(rad, L, rad); c.position.copy(a).addScaledVector(d, .5); c.quaternion.setFromUnitVectors(UP, d.normalize()); g.add(c);
    };
    const endDir = new THREE.Vector3().subVectors(pts[n - 1], pts[n - 2] ?? pts[n - 1]).normalize();
    const startDir = new THREE.Vector3().subVectors(pts[0], pts[1] ?? pts[0]).normalize();
    const L = pts.map((p) => p.clone());
    const headLen = (9 + e.style.width * 1.5) * S;
    // entity-relationship ends (crow's foot) sit on the line itself: it runs to the table edge
    if (e.style.arrowEnd !== 'none' && !ER_HEADS.has(e.style.arrowEnd)) L[n - 1].addScaledVector(endDir, -headLen * .9);
    if (e.style.arrowStart !== 'none' && !ER_HEADS.has(e.style.arrowStart)) L[0].addScaledVector(startDir, -headLen * .9);
    const cum = [0]; for (let i = 1; i < L.length; i++) cum.push(cum[i - 1] + L[i].distanceTo(L[i - 1]));
    if (e.style.dash !== 'solid') {
      const dash = (e.style.dash === 'dashed' ? 8 : 2) * S, gap = (e.style.dash === 'dashed' ? 6 : 5) * S, len = cum[cum.length - 1];
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      for (let d = 0; d < len; d += dash + gap) { this.ptAt(L, cum, d, a); this.ptAt(L, cum, Math.min(len, d + dash), b); seg(a, b, r, m); }
    } else for (let i = 0; i < n - 1; i++) seg(L[i], L[i + 1], r, m);
    // (no invisible hit tubes: connectors are picked in screen space, see pick(); they cost a draw call each)
    const head = (tip: THREE.Vector3, dir: THREE.Vector3, kind: string) => {
      if (kind === 'none') return;
      if (ER_HEADS.has(kind)) {
        // | one   ⋔ many   o zero — lines across / fanning out at the table edge, drawn flat
        const k = headLen * 1.05, rr = r * .85;
        const perp = new THREE.Vector3(-dir.z, 0, dir.x); if (perp.lengthSq() < 1e-8) perp.set(1, 0, 0); perp.normalize();
        const at = (d: number, side = 0) => tip.clone().addScaledVector(dir, -d * k).addScaledVector(perp, side * k);
        const bar = (d: number) => seg(at(d, .5), at(d, -.5), rr, m);
        const ring = (d: number) => {
          const o = new THREE.Mesh(new THREE.TorusGeometry(k * .26, rr, 6, 20), m);
          o.position.copy(at(d)); o.rotation.x = Math.PI / 2; g.add(o);
          const disc = new THREE.Mesh(new THREE.CircleGeometry(k * .26, 20), new THREE.MeshBasicMaterial({ color: s.dark ? '#2b2a27' : '#fbf8f1', side: THREE.DoubleSide }));
          disc.position.copy(at(d)); disc.rotation.x = -Math.PI / 2; disc.position.y -= rr * .3; g.add(disc);
        };
        const crow = () => { const base = at(1); for (const side of [-.55, 0, .55]) seg(base, at(0, side), rr, m); };
        if (kind === 'one') bar(.55);
        else if (kind === 'oneOne') { bar(.45); bar(.8); }
        else if (kind === 'many') crow();
        else if (kind === 'oneMany') { crow(); bar(1.3); }
        else if (kind === 'zeroOne') { bar(.45); ring(1.05); }
        else if (kind === 'zeroMany') { crow(); ring(1.42); }
        return;
      }
      if (kind === 'circle' || kind === 'diamond') {
        const geo = kind === 'circle' ? new THREE.SphereGeometry(headLen * .35, 12, 8) : new THREE.OctahedronGeometry(headLen * .45);
        const o = new THREE.Mesh(geo, kind === 'diamond' ? new THREE.MeshBasicMaterial({ color: '#fbf8f1' }) : m); o.position.copy(tip).addScaledVector(dir, -headLen * .45); g.add(o);
        if (kind === 'diamond') { const l = new THREE.LineSegments(edgesOf(geo, 1), new THREE.LineBasicMaterial({ color })); o.add(l); }
        return;
      }
      const c = new THREE.Mesh(SceneRenderer.coneGeo, kind === 'triangle' ? new THREE.MeshBasicMaterial({ color: '#fbf8f1' }) : m);
      const k = headLen; c.scale.set(k * .42, k, k * .42); c.position.copy(tip).addScaledVector(dir, -k / 2); c.quaternion.setFromUnitVectors(UP, dir); g.add(c);
      if (kind === 'triangle') { const l = new THREE.LineSegments(edgesOf(SceneRenderer.coneGeo, 1), new THREE.LineBasicMaterial({ color })); c.add(l); }
    };
    head(pts[n - 1], endDir, e.style.arrowEnd); head(pts[0], startDir, e.style.arrowStart);
    const pcum = [0]; for (let i = 1; i < pts.length; i++) pcum.push(pcum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const len = pcum[pcum.length - 1];
    let label: CSS2DObject | undefined;
    if (e.label) {
      const wrap = document.createElement('div'), el = document.createElement('div'); el.className = 'elbl'; el.textContent = e.label; wrap.appendChild(el);
      const o = new CSS2DObject(wrap); this.ptAt(pts, pcum, len / 2, o.position); g.add(o); label = o;
      if (s.mode === '3d') el.style.transformOrigin = '50% 50%';
    }
    // Packets are plain positions (their visibility, scale and place are set by the flow, the
    // timeline and setFlow). v1.33: one InstancedMesh for the whole page draws every visible packet
    // (drawPackets), coloured from this connector's packet material — kept on a hidden mesh in the
    // connector's group, so tints that walk the group's materials (timeline, simulation) still reach it.
    const packets: THREE.Object3D[] = [];
    // Timeline preview owns its tracked connectors while active. A page merely
    // containing a timeline must not disable ordinary connector animation.
    const flowOn = len > 0 && s.flow && e.style.flow && !this.srcDown(s, e);
    const down = this.isDown(s, e);
    const packetColor = down ? '#e0533f' : e.style.flowColor && !sel ? e.style.flowColor : color;
    const pm = new THREE.MeshBasicMaterial({ color: packetColor });
    const k = len > 0 ? Math.max(2, Math.min(8, Math.round(len / 2))) : 0;
    // An icon packet (style.flowIcon) is a camera-facing sprite in the connector's colour; it is
    // drawn on its own (sprites never join the static batch nor the instanced dots).
    const iconTex = e.style.flowIcon ? iconTexture(e.style.flowIcon, packetColor) : null;
    const sprites: THREE.Sprite[] = [];
    for (let i = 0; i < k; i++) {
      let p: THREE.Object3D;
      if (iconTex) {
        const sm = new THREE.SpriteMaterial({ map: iconTex, transparent: true, depthTest: false, depthWrite: false });
        p = new THREE.Sprite(sm); SHARED.add((p as THREE.Sprite).geometry); p.renderOrder = 20; p.userData.baseScale = (16 + e.style.width * 2) * S; sprites.push(p as THREE.Sprite);
      } else { p = new THREE.Object3D(); p.userData.baseScale = .6 + e.style.width * .15; }
      p.scale.setScalar(p.userData.baseScale); p.visible = flowOn; p.userData.o = i / k; packets.push(p);
    }
    if (k && !iconTex) { const holder = new THREE.Mesh(SceneRenderer.pktGeo, pm); holder.visible = false; holder.userData.packets = true; g.add(holder); }
    // the line's own pieces (segments of one colour, dashes) are drawn as one batch per kind
    batchDetails(g, 2, false);
    for (const sp of sprites) { sp.userData.packets = true; g.add(sp); }
    this.edgesG.add(g);
    const entry: EdgeEntry = { sig, group: g, pts, cum: pcum, len, packets, pm: k && !iconTex ? pm : undefined, flow: flowOn, speed: e.style.flowSpeed, direction: flowDirection(e.style), label };
    this.packetsDirty = true;
    return entry;
  }

  /** Every visible packet of the page, in one InstancedMesh (one draw call; it was one per connector). */
  private packetMesh?: THREE.InstancedMesh;
  private packetsDirty = true;
  private packetM = new THREE.Matrix4();
  private drawPackets() {
    let n = 0;
    for (const e of this.edges.values()) if (e.pm && e.group.visible) for (const p of e.packets) if (p.visible) n++;
    let mesh = this.packetMesh;
    if (!n && !mesh?.count) return;
    if (!mesh || mesh.instanceMatrix.count < n) {
      if (mesh) { this.edgesG.remove(mesh); mesh.dispose(); }
      const cap = Math.max(64, 2 ** Math.ceil(Math.log2(n + 1)));
      mesh = this.packetMesh = new THREE.InstancedMesh(SceneRenderer.pktGeo, new THREE.MeshBasicMaterial({ color: '#ffffff' }), cap);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      mesh.frustumCulled = false; mesh.userData.packets = true;
      this.edgesG.add(mesh);
    }
    const geo = this.view.zoom < .35 ? SceneRenderer.pktGeoFar : SceneRenderer.pktGeo;
    if (mesh.geometry !== geo) mesh.geometry = geo;
    let i = 0;
    for (const e of this.edges.values()) {
      if (!e.pm || !e.group.visible) continue;
      let groupDone = false;
      for (const p of e.packets) {
        if (!p.visible) continue;
        if (!groupDone) { e.group.updateMatrix(); groupDone = true; }
        p.updateMatrix();
        mesh.setMatrixAt(i, this.packetM.multiplyMatrices(e.group.matrix, p.matrix));
        mesh.setColorAt(i, e.pm.color);
        i++;
      }
    }
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private ptAt(P: THREE.Vector3[], c: number[], d: number, out: THREE.Vector3) {
    let i = 0; while (i < c.length - 2 && c[i + 1] < d) i++;
    const L = c[i + 1] - c[i] || 1; return out.copy(P[i]).lerp(P[i + 1] ?? P[i], Math.min(1, Math.max(0, (d - c[i]) / L)));
  }

  /* ------------------------------------------------------------- overlay: selection boxes, guides, preview */

  private syncOverlay() {
    const s = this.state!; let k = 0;
    this.overlayG.renderOrder = 1000000;
    const want: { r: Rect; z: number; top: number; color: string; angle?: number }[] = [];
    // Group selection remains atomic in the store, but every visible member gets an outline.
    const outlined = s.page.nodes.filter((n) => isNodeVisible(s.page, n, s.tagFilter) &&
      (s.selection.has(n.id) || ancestorsOf(s.page, n.id).some((a) => a.kind === 'group' && s.selection.has(a.id))));
    for (const n of outlined) {
      const id = n.id;
      const r = n.kind === 'group' ? boundsOf(n) : n.transform, e = this.nodes.get(id);
      want.push({ r, z: s.mode === '2d' ? 0 : e ? e.baseY / S : n.transform.z, top: e?.top ?? (n.kind === 'group' ? Math.max(0, ...s.page.nodes.filter((c) => c.parentId === n.id).map((c) => (this.nodes.get(c.id)?.top ?? 0) + (c.transform.z - n.transform.z) * S)) : .05), color: n.kind === 'group' ? '#3d6fd6' : '#5fae3f', angle: n.kind === 'group' ? 0 : n.transform.rotation });
    }
    if (s.hover && !s.selection.has(s.hover) && s.mode === '2d') { const n = s.page.nodes.find((x) => x.id === s.hover); if (n) want.push({ r: n.transform, angle: n.transform.rotation, z: s.mode === '2d' ? 0 : this.elevationOf(n.id), top: this.nodes.get(n.id)?.top ?? .05, color: '#9cc97a' }); }
    if (s.dropTarget) { const n = s.page.nodes.find((x) => x.id === s.dropTarget); if (n) want.push({ r: n.transform, angle: n.transform.rotation, z: s.mode === '2d' ? 0 : this.elevationOf(n.id), top: this.nodes.get(n.id)?.top ?? .05, color: '#3d6fd6' }); }
    for (const h of s.highlight ?? []) { const n = s.page.nodes.find((x) => x.id === h); if (n) want.push({ r: boundsOf(n), z: this.elevationOf(n.id), top: this.nodes.get(n.id)?.top ?? .05, color: '#e0873f' }); }
    for (const wnt of want) {
      let box = this.selBoxes[k];
      if (!box) { const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)); box = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#5fae3f', transparent: true, depthTest: false, depthWrite: false })); box.renderOrder = 1000000; box.frustumCulled = false; this.selBoxes.push(box); this.overlayG.add(box); }
      const pad = 0, hgt = s.mode === '2d' ? 0 : Math.max(.02, wnt.top);
      box.scale.set(wnt.r.width * S + pad * 2, hgt, wnt.r.height * S + pad * 2);
      box.rotation.y = -(wnt.angle ?? 0) * Math.PI / 180;
      box.position.set((wnt.r.x + wnt.r.width / 2) * S, wnt.z * S + hgt / 2, (wnt.r.y + wnt.r.height / 2) * S);
      (box.material as THREE.LineBasicMaterial).color.set(wnt.color);
      box.visible = true; k++;
    }
    for (; k < this.selBoxes.length; k++) this.selBoxes[k].visible = false;
  }

  showGuides(lines: { x1: number; y1: number; x2: number; y2: number }[]) {
    this.guideLines.forEach((g, i) => {
      const l = lines[i]; g.visible = !!l; if (!l) return;
      const p = g.geometry.attributes.position as THREE.BufferAttribute; p.setXYZ(0, l.x1 * S, .03, l.y1 * S); p.setXYZ(1, l.x2 * S, .03, l.y2 * S); p.needsUpdate = true; g.computeLineDistances();
    });
  }
  showPreview(a: Vec2 | null, b?: Vec2, za = 0, zb = 0) {
    this.previewWorld = a && b ? [new THREE.Vector3(a.x * S, za * S, a.y * S), new THREE.Vector3(b.x * S, zb * S, b.y * S)] : [];
    this.updatePreview();
  }
  showStrokePreview(points: Vec2[]) {
    this.previewWorld = points.map((point) => new THREE.Vector3(point.x * S, .05, point.y * S));
    this.updatePreview();
  }
  showRoutePreview(points: Vec2[], sourceHeight: number, targetHeight: number) {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
    const total = lengths[lengths.length - 1] || 1;
    this.previewWorld = points.map((point, index) => new THREE.Vector3(point.x * S,
      lerp(sourceHeight, targetHeight, lengths[index] / total) * S, point.y * S));
    this.updatePreview();
  }

  private updatePreview() {
    const points = this.previewWorld.map((point) => this.planeToScreen(point.x / S, point.z / S, point.y / S));
    const visible = points.length > 1 && points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
    if (visible) this.previewSvg.removeAttribute('hidden'); else this.previewSvg.setAttribute('hidden', '');
    if (!visible) return;
    this.previewSvg.setAttribute('viewBox', `0 0 ${this.viewportWidth} ${this.viewportHeight}`);
    const path = points.map((point, index) => `${index ? 'L' : 'M'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
    this.previewHalo.setAttribute('d', path);
    this.previewLine.setAttribute('d', path);
    this.previewEnd.setAttribute('cx', String(points[points.length - 1].x));
    this.previewEnd.setAttribute('cy', String(points[points.length - 1].y));
  }

  /* ------------------------------------------------------------- camera */

  private setMode(mode: '2d' | '3d', instant: boolean) {
    const v = this.view;
    if (mode === '2d') { v.goalEl = TOP_EL; v.goalAz = Math.round(v.az / (Math.PI * 2)) * Math.PI * 2; }
    else { v.goalEl = ISO_EL; v.goalAz = Math.round((v.az - Math.PI / 4) / (Math.PI / 2)) * (Math.PI / 2) + Math.PI / 4; }
    this.applyShadows(mode);
    if (instant) { v.el = v.goalEl; v.az = v.goalAz; } else this.touched();
  }
  /** v1.37.3: the sun keeps casting in both modes (on pages that are not heavy) — whether a light casts shadows is
   *  part of every material's shader, so switching it with the mode recompiled every shader at each 3D ⇄ 2D switch
   *  (5–8 programs, a ≈ 250 ms freeze in which the camera tween jumped ahead). 2D draws no shadows all the same:
   *  flat shapes do not cast, and the shadow map is redrawn once (empty) instead of every frame. */
  private applyShadows(mode: '2d' | '3d') {
    this.sun.castShadow = !this.heavy;
    const sm = this.gl.shadowMap;
    sm.autoUpdate = mode === '3d';
    if (mode === '2d') sm.needsUpdate = true;
  }
  /** Snap back to the canonical isometric (or top) angle after a free right-drag orbit. */
  resetAngle() { if (this.state) this.setMode(this.state.mode, false); }
  setCameraView(preset: CameraView) {
    if (this.mode !== '3d') return;
    const { az, el } = CAMERA_VIEWS[preset], v = this.view;
    const turn = 2 * Math.PI;
    v.goalAz = az + Math.round((v.az - az) / turn) * turn;
    v.goalEl = el;
    this.touched();
  }

  orbit(dir: 1 | -1) { if (this.state?.mode === '3d') { this.view.goalAz += dir * Math.PI / 2; this.touched(); } }

  /** v1.39.3: when the person last moved the camera themselves (pan, zoom, orbit, 2D ⇄ 3D) — Follow AI waits */
  private manualAt = 0;
  private touched() { this.manualAt = performance.now(); }
  /** The camera is the person's right now: tilting between 2D and 3D, or moved by them in the last few seconds. */
  get cameraBusy() { const v = this.view; return v.el !== v.goalEl || v.az !== v.goalAz || performance.now() - this.manualAt < 4000; }
  /** The camera where it is heading (not a frame of a glide or a tilt) — the one worth saving for a page. */
  get restingCamera(): TimelineCamera { return this.timelineCamera ?? this.captureCamera(); }
  /** Put back a page's saved camera in the CURRENT mode: a camera saved in 3D does not tilt a 2D canvas, nor a
   *  half-finished tilt stay half-tilted (v1.39.3 — the canvas looked skewed after pages changed under it). */
  restoreView(c: { x: number; y: number; zoom: number; az: number; el: number }) {
    const turn = Math.PI * 2;
    let az = c.az, el = c.el;
    if (this.state?.mode !== '3d') { el = TOP_EL; az = Math.round(az / turn) * turn; }
    else if (el > ISO_EL + 0.35 || el < 0.03) { el = ISO_EL; az = Math.round((az - Math.PI / 4) / (Math.PI / 2)) * (Math.PI / 2) + Math.PI / 4; }
    Object.assign(this.view, { x: c.x, y: c.y, zoom: c.zoom, az, el, goalAz: az, goalEl: el, goal: null });
  }

  private holdViewUntil = 0;
  /** The view was just set on purpose (another page's camera): panels settling in the next moments
   *  must not slide it. */
  holdView(ms = 500) { this.holdViewUntil = performance.now() + ms; }
  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    const centerX = this.host.getBoundingClientRect().left + w / 2;
    // Keep drawing coordinates stable on screen when a docked panel changes width — except right after a
    // camera was restored for another page: then the saved view stays centred in the new canvas size.
    if (this.windowWidth === innerWidth && h === this.viewportHeight && performance.now() > this.holdViewUntil) {
      const { zoom, az, goal } = this.view;
      const shift = (centerX - this.viewportCenterX) / zoom;
      const dx = shift * Math.cos(az), dy = -shift * Math.sin(az);
      this.view.x += dx;
      this.view.y += dy;
      if (goal) { goal.x += dx; goal.y += dy; }
    }
    this.windowWidth = innerWidth;
    this.viewportCenterX = centerX;
    if (w === this.viewportWidth && h === this.viewportHeight) return;
    this.viewportWidth = w;
    this.viewportHeight = h;
    this.gl.setSize(w, h, false); this.css.setSize(w, h);
    const hh = (h / 2) * S, hw = (w / 2) * S;
    Object.assign(this.camera, { left: -hw, right: hw, top: hh, bottom: -hh });
    this.camera.updateProjectionMatrix();
  }

  private placeCamera() {
    const v = this.view, r = 200, ce = Math.cos(v.el);
    const tx = v.x * S, tz = v.y * S;
    this.camera.position.set(tx + r * ce * Math.sin(v.az), r * Math.sin(v.el), tz + r * ce * Math.cos(v.az));
    this.camera.lookAt(tx, 0, tz);
    if (this.camera.zoom !== v.zoom) { this.camera.zoom = v.zoom; this.camera.updateProjectionMatrix(); }
    this.camera.updateMatrixWorld();
    const la = v.az - .75;
    this.sun.position.set(tx + Math.sin(la) * 30, 60, tz + Math.cos(la) * 30); this.sun.target.position.set(tx, 0, tz);
  }

  private ray = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private setRay(cx: number, cy: number) {
    const r = this.canvasRect();
    this.ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(this.ndc, this.camera);
  }
  /** Screen → plane (px). `elevation` in px intersects a raised plane (dragging raised nodes). */
  /* ------------------------------------------------- movable labels/badges */
  private labelCb?: {
    move(id: Id, kind: 'label' | 'badge', dx: number, dy: number): void;
    resize(id: Id, kind: 'label' | 'badge', value: number): void;
    edit(id: Id): void;
  };
  setLabelCallbacks(cb: NonNullable<SceneRenderer['labelCb']>) { this.labelCb = cb; }

  /** Lets a title pill or status badge be dragged (reposition) and resized
   *  via its corner grip, in 2D and 3D alike. Active only while its node is
   *  selected (see setState), so plain clicks still select the node. */
  private makeAdjustable(el: HTMLElement, id: Id, kind: 'label' | 'badge') {
    const grip = document.createElement('span');
    grip.className = 'lgrip'; grip.title = 'Drag to resize';
    el.appendChild(grip);
    el.addEventListener('pointerdown', (event: PointerEvent) => {
      if (event.button !== 0 || !this.labelCb) return;
      event.stopPropagation(); event.preventDefault();
      if (event.detail >= 2 && kind === 'label') { this.labelCb.edit(id); return; }
      const node = this.state?.page.nodes.find((n) => n.id === id);
      const entry = this.nodes.get(id);
      if (!node || !entry) return;
      const resizing = event.target === grip;
      const elevation = (entry.group.position.y + entry.top) / S;
      const from = this.screenToPlane(event.clientX, event.clientY, elevation);
      const angle = -(node.transform.rotation ?? 0) * Math.PI / 180;
      const fontSize0 = node.textStyle.fontSize;
      const scale0 = node.badgeScale ?? 1;
      const translate0 = el.style.translate;
      const start = { x: event.clientX, y: event.clientY };
      let moved = false, lastLocal = { x: 0, y: 0 }, lastValue = kind === 'label' ? fontSize0 : scale0;
      el.setPointerCapture(event.pointerId);
      const onMove = (ev: PointerEvent) => {
        const sx = ev.clientX - start.x, sy = ev.clientY - start.y;
        if (Math.abs(sx) + Math.abs(sy) > 2) moved = true;
        if (!moved) return;
        if (resizing) {
          const grow = (sx + sy) / 2;
          if (kind === 'label') {
            lastValue = Math.min(72, Math.max(6, fontSize0 + grow / (3 * this.view.zoom)));
            el.style.setProperty('--fs', String(lastValue));
          } else {
            lastValue = Math.min(3, Math.max(.5, scale0 + grow / 90));
            el.style.scale = String(lastValue);
          }
          return;
        }
        // live preview in screen space; the real offset lands in the document on release
        const baseX = Number(el.dataset.titleX ?? 0), baseY = Number(el.dataset.titleY ?? 0);
        el.style.translate = kind === 'label' ? `${baseX + sx}px ${baseY + sy}px` : `${sx}px ${sy}px`;
        const to = this.screenToPlane(ev.clientX, ev.clientY, elevation);
        if (from && to) {
          const dx = to.x - from.x, dy = to.y - from.y;
          lastLocal = { x: dx * Math.cos(angle) - dy * Math.sin(angle), y: dx * Math.sin(angle) + dy * Math.cos(angle) };
        }
      };
      const onUp = (ev: PointerEvent) => {
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        if (el.hasPointerCapture(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
        if (!moved) return;
        if (resizing) { this.labelCb?.resize(id, kind, lastValue); return; }
        el.style.translate = translate0;
        if (lastLocal.x || lastLocal.y) this.labelCb?.move(id, kind, lastLocal.x, lastLocal.y);
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    });
  }

  /** Pointer access to labels/badges follows the selection. */
  private syncLabelInteractivity(s: RenderState) {
    for (const [id, entry] of this.nodes) {
      const on = s.selection.has(id) && !s.editingId;
      const label = entry.label?.element.firstElementChild as HTMLElement | undefined;
      if (label && (entry.labelMode === 'above' || entry.labelMode === 'below')) {
        label.style.pointerEvents = on ? 'auto' : 'none';
        label.style.cursor = on ? 'move' : '';
        label.classList.toggle('adjustable', on);
      }
      const badge = entry.badge?.element.firstElementChild as HTMLElement | undefined;
      if (badge) {
        badge.style.pointerEvents = on ? 'auto' : 'none';
        badge.style.cursor = on ? 'move' : '';
        badge.classList.toggle('adjustable', on);
      }
    }
  }

  screenToPlane(cx: number, cy: number, elevation = 0): Vec2 | null {
    this.setRay(cx, cy);
    const pl = new THREE.Plane(UP, -elevation * S), out = new THREE.Vector3();
    return this.ray.ray.intersectPlane(pl, out) ? { x: out.x / S, y: out.z / S } : null;
  }
  /** Plane (px) → host-relative screen px. */
  planeToScreen(x: number, y: number, z = 0): Vec2 {
    this.tmp.set(x * S, z * S, y * S).project(this.camera);
    return { x: (this.tmp.x + 1) / 2 * this.viewportWidth, y: (1 - this.tmp.y) / 2 * this.viewportHeight };
  }
  /** Top height of a node in px (for handle placement). */
  /** Where a block's icon is drawn: plane px, height px and its size in px; null without an icon. */
  iconAnchor(id: Id): { x: number; y: number; z: number; size: number } | null {
    const e = this.nodes.get(id); if (!e) return null;
    let found: THREE.Object3D | undefined;
    e.group.traverse((o) => { if (!found && o.userData.isIcon) found = o; });
    if (!found) return null;
    found.updateWorldMatrix(true, false);
    const p = found.getWorldPosition(this.iconV);
    return { x: p.x / S, y: p.z / S, z: p.y / S, size: Math.abs(found.scale.x) * Math.abs(e.group.scale.x || 1) / S };
  }
  private iconV = new THREE.Vector3();
  elevationOf(id: Id) { return this.mode === '2d' ? 0 : (this.nodes.get(id)?.baseY ?? 0) / S; }
  topOf(id: Id) { return (this.nodes.get(id)?.top ?? 0) / S; }
  get mode() { return this.state?.mode ?? '3d'; }

  zoomAt(cx: number, cy: number, factor: number) {
    // Wheel events may arrive faster than the render loop: both ray queries
    // must use the latest view, including the previous cursor compensation.
    this.placeCamera();
    const a = this.screenToPlane(cx, cy);
    this.view.zoom = Math.min(8, Math.max(0.08, this.view.zoom * factor)); this.view.goal = null; this.touched(); this.onManualCamera?.(); this.placeCamera();
    const b = this.screenToPlane(cx, cy);
    if (a && b) { this.view.x += a.x - b.x; this.view.y += a.y - b.y; this.placeCamera(); }
  }
  /** Told whenever the person moves the camera by hand (wheel, drag, pinch). The app uses it to
   *  stop a running simulation from pulling the view back to the step's own camera. */
  onManualCamera?: () => void;
  setZoom(z: number) { const r = this.host.getBoundingClientRect(); this.zoomAt(r.left + r.width / 2, r.top + r.height / 2, z / this.view.zoom); }
  panPlane(dx: number, dy: number) { this.view.x += dx; this.view.y += dy; this.view.goal = null; this.touched(); this.onManualCamera?.(); }
  fitTo(r: Rect | null, animate = true, pad = 60, insets?: Inset | Inset[]) {
    if (!r) {
      // nothing drawn yet: with a paper size, frame the first sheet (draw.io's page view); else the origin
      const t = this.state ? paperTiles(this.state.page.paper, null) : null;
      if (!t) { this.view.goal = { x: 0, y: 0, zoom: 1 }; return; }
      r = { x: 0, y: 0, width: t.tw, height: t.th };
    }
    const w = this.host.clientWidth || 800, h = this.host.clientHeight || 600;
    const { goalAz: az, goalEl: el } = this.view;
    const sin = Math.abs(Math.sin(az)), cos = Math.abs(Math.cos(az));
    const spanW = r.width * cos + r.height * sin;
    const top = this.mode === '3d' ? Math.max(0, ...Array.from(this.nodes.values(), (node) => (node.group.position.y + node.top) / S)) : 0;
    // Camera aims at the canvas plane, so leave room for the elevation above it.
    const spanH = (r.width * sin + r.height * cos) * Math.sin(el) + 2 * top * Math.cos(el);
    // v1.29: panels cover part of the canvas (the shape library, the Format panel, the timeline and
    // the simulation dock). Frame the drawing inside what is left and nudge it away from them,
    // rather than centring it on glass the person cannot see through.
    // v1.31: several ways around the panels may be offered; keep the one where the drawing is largest.
    // The margin shrinks with the free space, so a small free area is not half margin.
    const zoomIn = (ins: Inset) => {
      const freeW = Math.max(120, w - ins.left - ins.right), freeH = Math.max(120, h - ins.top - ins.bottom);
      const p = Math.min(pad, Math.min(freeW, freeH) * .12);
      return Math.min(4, Math.max(.08, Math.min((freeW - p * 2) / Math.max(1, spanW), (freeH - p * 2) / Math.max(1, spanH))));
    };
    const options = Array.isArray(insets) ? (insets.length ? insets : [NO_INSET]) : [insets ?? NO_INSET];
    let ins = options[0], zoom = zoomIn(ins);
    for (const o of options.slice(1)) { const z = zoomIn(o); if (z > zoom * 1.04) { ins = o; zoom = z; } }
    const goal = { x: r.x + r.width / 2, y: r.y + r.height / 2, zoom };
    // the centre of the free region, as seen from the centre of the canvas
    const dx = (ins.left - ins.right) / 2, dy = (ins.top - ins.bottom) / 2;
    if (dx || dy) {
      const sy = Math.max(.15, Math.sin(el));
      goal.x -= (dx * cos / zoom) + (dy / sy * sin / zoom);
      goal.y -= (dy / sy * cos / zoom) - (dx * sin / zoom);
    }
    if (animate) this.view.goal = goal; else { Object.assign(this.view, { x: goal.x, y: goal.y, zoom }); this.view.goal = null; }
  }
  focus(p: Vec2) { this.view.goal = { x: p.x, y: p.y }; }
  /** Serializable snapshot of where the camera is heading (tour stops). */
  captureCamera() {
    const v = this.view;
    return { x: v.goal?.x ?? v.x, y: v.goal?.y ?? v.y, zoom: v.goal?.zoom ?? v.zoom, az: v.goalAz, el: v.goalEl };
  }
  /** Glide to a stored camera; az/el only steer in 3D (2D stays top-down). */
  flyTo(c: { x: number; y: number; zoom: number; az: number; el: number }) {
    const v = this.view;
    v.goal = { x: c.x, y: c.y, zoom: c.zoom };
    if (this.state?.mode === '3d') { v.goalAz = c.az; v.goalEl = Math.min(Math.max(c.el, 0.03), Math.PI / 2 - 0.01); }
  }

  /* ------------------------------------------------------------- picking (spatial index + analytic ray/box) */

  pick(cx: number, cy: number, preferNode = false): { nodeId?: Id; edgeId?: Id; point: Vec2 } {
    const s = this.state; const p0 = this.screenToPlane(cx, cy) ?? { x: 0, y: 0 };
    if (!s) return { point: p0 };
    const maxTop = Math.max(0, ...Array.from(this.nodes.values(), (node) => (node.group.position.y + node.top) / S));
    const p1 = this.screenToPlane(cx, cy, maxTop) ?? p0;
    const q = { x: Math.min(p0.x, p1.x) - 4, y: Math.min(p0.y, p1.y) - 4, width: Math.abs(p0.x - p1.x) + 8, height: Math.abs(p0.y - p1.y) + 8 };
    const cands = this.nodeIndex.query(q);
    const order = new Map(s.page.nodes.map((n, i) => [n.id, i]));
    let best: { id: Id; t: number; order: number; zone: boolean } | null = null;
    const localRay = new THREE.Ray(), inverse = new THREE.Matrix4();
    for (const n of cands) {
      const b = n.transform, e = this.nodes.get(n.id); if (!e) continue;
      e.group.updateMatrixWorld();
      localRay.copy(this.ray.ray).applyMatrix4(inverse.copy(e.group.matrixWorld).invert());
      const hw = b.width * S / 2, hh = b.height * S / 2;
      const t = rayBox(localRay.origin, localRay.direction, -hw, 0, -hh, hw, Math.max(e.top, .03), hh);
      if (t === null) continue;
      const zone = n.kind === 'container' || n.kind === 'swimlane';
      const o = order.get(n.id)!;
      if (!best || (best.zone && !zone) || (best.zone === zone && (s.mode === '2d' ? o > best.order : t < best.t - 1e-6 || (Math.abs(t - best.t) < 1e-6 && o > best.order)))) best = { id: n.id, t, order: o, zone };
    }
    if (preferNode && best) return { nodeId: best.id, point: p0 };
    // edges
    const pe = this.screenToPlane(cx, cy, FLAT_EDGE_HEIGHT) ?? p0;
    const tol = 9;
    // Test rendered segments in screen space so raised edges can be clicked from any angle.
    const host = this.canvasRect(), cursor = { x: cx - host.left, y: cy - host.top };
    const maxHeight = Math.max(FLAT_EDGE_HEIGHT, ...Array.from(this.edges.values(), (edge) => Math.max(edge.pts[0].y, edge.pts[edge.pts.length - 1].y) / S));
    const high = this.screenToPlane(cx, cy, maxHeight) ?? pe;
    const low = this.screenToPlane(cx, cy, Math.min(0, FLAT_EDGE_HEIGHT)) ?? pe;
    const margin = tol / (this.view.zoom * Math.max(.1, Math.sin(this.view.el)));
    let be: { id: Id; d: number } | null = null;
    for (const c of this.edgeIndex.query({ x: Math.min(low.x, high.x) - margin, y: Math.min(low.y, high.y) - margin, width: Math.abs(low.x - high.x) + margin * 2, height: Math.abs(low.y - high.y) + margin * 2 })) {
      const edge = this.edges.get(c.id); if (!edge) continue;
      const pts = edge.pts.map((p) => this.planeToScreen(p.x / S, p.z / S, p.y / S));
      const hit = nearestPoly(pts, cursor);
      if (hit.d >= tol) continue;
      // Flat connectors are drawn above ordinary shapes. In 3D, only prefer
      // a connector in front of the picked solid; do not select hidden wires.
      const a = edge.pts[hit.segment], b = edge.pts[hit.segment + 1];
      const depth = a.clone().lerp(b, hit.t).sub(this.ray.ray.origin).dot(this.ray.ray.direction);
      if (best && !best.zone && s.mode === '3d' && depth > best.t + .025) continue;
      if (!be || hit.d < be.d) be = { id: c.id, d: hit.d };
    }
    if (be) return { edgeId: be.id, point: pe };
    return best ? { nodeId: best.id, point: p0 } : { point: p0 };
  }

  routeOf(id: Id) { return this.routes.get(id); }
  nearestSegmentOf(id: Id, p: Vec2) { const r = this.routes.get(id); return r ? nearestSegment(r, p) : 0; }
  /** Elevation of the displayed edge at a bend, including sloped 3D connectors. */
  edgeElevationAt(id: Id, point: Vec2) {
    const entry = this.edges.get(id);
    if (!entry?.pts.length) return this.mode === '2d' ? FLAT_EDGE_HEIGHT : 0;
    const pts = entry.pts;
    let best = Infinity, height = pts[0].y / S;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = (b.x - a.x) / S, dy = (b.z - a.z) / S;
      const t = Math.max(0, Math.min(1, ((point.x - a.x / S) * dx + (point.y - a.z / S) * dy) / (dx * dx + dy * dy || 1)));
      const x = a.x / S + t * dx, y = a.z / S + t * dy;
      const distance = (point.x - x) ** 2 + (point.y - y) ** 2;
      if (distance < best) { best = distance; height = (a.y + t * (b.y - a.y)) / S; }
    }
    return height;
  }
  /** Point actually visible under the cursor, rather than its projection onto the ground plane. */
  edgePointAtScreen(id: Id, clientX: number, clientY: number) {
    const pts = this.edges.get(id)?.pts;
    if (!pts?.length) return null;
    const rect = this.canvasRect();
    const cursor = { x: clientX - rect.left, y: clientY - rect.top };
    let best = Infinity, result = { point: { x: pts[0].x / S, y: pts[0].z / S }, elevation: pts[0].y / S };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const sa = this.planeToScreen(a.x / S, a.z / S, a.y / S), sb = this.planeToScreen(b.x / S, b.z / S, b.y / S);
      const dx = sb.x - sa.x, dy = sb.y - sa.y;
      const t = Math.max(0, Math.min(1, ((cursor.x - sa.x) * dx + (cursor.y - sa.y) * dy) / (dx * dx + dy * dy || 1)));
      const distance = (cursor.x - sa.x - t * dx) ** 2 + (cursor.y - sa.y - t * dy) ** 2;
      if (distance < best) {
        best = distance;
        result = { point: { x: (a.x + t * (b.x - a.x)) / S, y: (a.z + t * (b.z - a.z)) / S }, elevation: (a.y + t * (b.y - a.y)) / S };
      }
    }
    return result;
  }
  /** The table row painted under a screen point: its column name, null on the heading, undefined
   *  when the point is not on the table's label. */
  tableRowAtScreen(id: Id, x: number, y: number): string | null | undefined {
    const wrap = this.nodes.get(id)?.label?.element, el = wrap?.firstElementChild as HTMLElement | undefined;
    if (!wrap || !el || !el.offsetWidth) return undefined;
    const local = toLocal(wrap, el, x, y);
    if (!local || local.x < 0 || local.x > el.offsetWidth || local.y < 0 || local.y > el.offsetHeight) return undefined;
    const top = (r: HTMLElement) => r.offsetParent === el ? r.offsetTop : r.offsetTop - el.offsetTop;
    for (const row of el.querySelectorAll<HTMLElement>('.col[data-col]')) {
      const t = top(row);
      if (local.y >= t && local.y < t + row.offsetHeight) return row.dataset.col!;
    }
    return null;
  }
  /** Scroll a table window without touching the project or collaboration state. */
  private setTableScroll(id: Id, offset: number): boolean {
    const node = this.state?.page.nodes.find(n => n.id === id && n.kind === 'table');
    if (!node || !this.inputState) return false;
    const total = shownColumns(node).length;
    const capacity = tableCapacity(node);
    if (total <= capacity) return false;
    const next = clampTableOffset(total, offset, capacity);
    if (next !== tableScrollOffset(node)) {
      this.tableOffsets.set(id, next); this.tableRevision++;
      this.setState(this.inputState);
      this.titleLayoutKey = '';
    }
    return true; // consume wheel even at either end; Ctrl/Meta+wheel still zooms
  }
  private scrollTable(id: Id, delta: number, mode: number): boolean {
    const node = this.state?.page.nodes.find(n => n.id === id && n.kind === 'table');
    if (!node || shownColumns(node).length <= tableCapacity(node)) return false;
    this.wheelGesture.setScrollTarget(id);
    if (this.wheelTable !== id) { this.wheelTable = id; this.wheelRemainder = 0; }
    const pixels = delta * (mode === 1 ? 40 : mode === 2 ? 120 : 1);
    if (Math.sign(pixels) !== Math.sign(this.wheelRemainder)) this.wheelRemainder = 0;
    this.wheelRemainder += pixels;
    const step = Math.trunc(this.wheelRemainder / 40);
    if (step) { this.wheelRemainder %= 40; this.setTableScroll(id, tableScrollOffset(node) + step); }
    return true;
  }
  private scrollTableFromTrack(id: Id, delta: number, mode: number): boolean {
    const target = this.wheelGesture.scrollTarget;
    if (target === null) return false; // let the controller continue canvas zoom
    if (target !== undefined) { this.scrollTable(target, delta, mode); return true; }
    return this.scrollTable(id, delta, mode);
  }
  scrollTableAt(x: number, y: number, delta: number, mode: number): boolean {
    // Latch the wheel's destination for the burst. Camera zoom or a settling
    // hover lift can move the face away from a stationary pointer mid-burst.
    const target = this.wheelGesture.scrollTarget;
    if (target === null) return false;
    if (target !== undefined) {
      if (this.scrollTable(target, delta, mode)) return true;
      // The target was deleted or no longer scrollable. Do not suddenly zoom.
      return true;
    }
    // At overview scales the wheel navigates the canvas, not a tiny table.
    const id = this.view.zoom >= .4 ? this.pick(x, y, true).nodeId : undefined;
    if (id && this.nodes.get(id)?.labelMode === 'table' && this.scrollTable(id, delta, mode)) return true;
    this.wheelGesture.setScrollTarget(null);
    this.wheelTable = undefined; this.wheelRemainder = 0;
    return false;
  }
  /** Translate the visual perimeter port to a semantic column before the editor writes DBML. */
  tablePort(id: Id, portId: string | undefined): string | undefined {
    const n = this.state?.page.nodes.find(n => n.id === id && n.kind === 'table');
    if (!n || shownColumns(n).length <= tableCapacity(n) || !portId) return portId;
    const p = /^@([ew]):(0(?:\.\d+)?|1(?:\.0+)?)$/.exec(portId);
    if (!p) return portId;
    const rows = visibleTableColumns(n), { header, row } = tableLayout(n.transform.height, rows.length);
    const i = Math.floor((Number(p[2]) * n.transform.height - header) / Math.max(1, row));
    return rows[i] ? COLUMN_PORT + rows[i].name : portId;
  }
  routingPage(): DiagramPage | undefined { return this.state?.page; }
  routingNode(id: Id): DiagramNode | undefined { return this.state?.page.nodes.find(n => n.id === id); }
  revealTableColumn(id: Id, column: string) {
    const node = this.state?.page.nodes.find(n => n.id === id && n.kind === 'table');
    if (!node) return;
    const index = shownColumns(node).findIndex(c => c.name === column), start = tableScrollOffset(node);
    if (index >= 0 && (index < start || index >= start + tableCapacity(node))) this.setTableScroll(id, index < start ? index : index - tableCapacity(node) + 1);
  }
  private startTableScrollDrag(id: Id, event: PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    this.scrollDragCleanup?.();
    const pointer = event.pointerId;
    const original = this.nodes.get(id)?.label?.element;
    const el = original?.firstElementChild as HTMLElement | undefined;
    const track = el?.querySelector<HTMLElement>('.table-scroll-track');
    const node = this.state?.page.nodes.find(n => n.id === id);
    if (!original || !el || !track || !node) return;
    // Snapshot the projection before scrolling; rebuilding a label must not cancel the drag.
    const frame = labelFrame(original, el);
    const inverse = frame.m.inverse(), top = track.offsetTop, height = track.offsetHeight;
    const total = shownColumns(node).length, capacity = tableCapacity(node), fraction = Math.max(.08, capacity / total);
    if (!height || total <= capacity) return;
    const localY = (e: PointerEvent) => inverse.transformPoint(new DOMPoint(e.clientX - frame.x0 - frame.ox, e.clientY - frame.y0 - frame.oy)).y + frame.oy;
    const thumbTop = tableScrollOffset(node) / (total - capacity) * (1 - fraction) * height;
    const hit = localY(event) - top;
    const grab = hit >= thumbTop && hit <= thumbTop + fraction * height ? hit - thumbTop : fraction * height / 2;
    const move = (e: PointerEvent) => { if (e.pointerId !== pointer) return; e.preventDefault(); e.stopPropagation(); this.setTableScroll(id, Math.round((localY(e) - top - grab) / (height * (1 - fraction)) * (total - capacity))); };
    const end = (e: PointerEvent) => { if (e.pointerId === pointer) { e.stopPropagation(); cleanup(); } };
    const cleanup = () => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', end, true); window.removeEventListener('pointercancel', end, true); window.removeEventListener('blur', cleanup);
      this.scrollDragId = undefined;
      this.labelElement(id)?.classList.remove('table-scroll-drag');
      this.scrollDragCleanup = undefined;
    };
    this.scrollDragId = id;
    el.classList.add('table-scroll-drag');
    this.scrollDragCleanup = cleanup;
    window.addEventListener('pointermove', move, true); window.addEventListener('pointerup', end, true); window.addEventListener('pointercancel', end, true); window.addEventListener('blur', cleanup);
    move(event);
  }
  /** the DOM label of a block (tables: heading + one .col[data-col] per row) */
  labelElement(id: Id): HTMLElement | undefined { return this.nodes.get(id)?.label?.element.firstElementChild as HTMLElement | undefined; }
  midpointOf(id: Id) { const r = this.routes.get(id); return r ? pointAt(r, .5) : null; }
  queryNodes(r: Rect) { return this.nodeIndex.query(r); }

  /* ------------------------------------------------------------- frame loop */

  /** Smoothed CPU time of frame updates, rendering and UI hooks (read by the FPS meter). */
  frameMs = 0;
  /** Frames actually drawn in the last second (the loop skips drawing while nothing changes). */
  drawsPerSec = 0;
  private draws = 0; private drawsAt = 0;
  private lod = '';
  private labelZoom = NaN;
  private tableProjection = new THREE.Vector3();
  private dirty = true;
  private inputDirty = false;
  private labelPanBase?: LabelPanFrame;
  private labelPanMoved = false;
  private lastPanAt = -Infinity;
  private readonly invalidateInput = (event: Event) => {
    // v1.37: a pointer just passing over the canvas (no button down) redraws only when what it points at
    // changes — the hover state does that by itself; every move used to redraw the whole scene
    if (!(event.type === 'pointermove' && (event as PointerEvent).buttons === 0)) this.inputDirty = true;
    // Capture runs before both the canvas wheel handler and the scrollbar's
    // stopPropagation handler. Keep the same policy on either input path.
    if (event.type === 'wheel') {
      const e = event as WheelEvent;
      if (this.wheelGesture.noteWheel(e.clientX, e.clientY, performance.now(), `${e.ctrlKey}:${e.metaKey}:${e.shiftKey}`)) this.wheelRemainder = 0;
    } else if (event.type === 'pointermove') {
      const e = event as PointerEvent;
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') this.wheelGesture.notePointerMove(e.clientX, e.clientY, performance.now());
    }
  };
  private labelPanFrame(): LabelPanFrame {
    const v = this.view;
    return { x: v.x, y: v.y, zoom: v.zoom, az: v.az, el: v.el,
      width: this.viewportWidth, height: this.viewportHeight, origin: this.planeToScreen(0, 0) };
  }
  private resetLabelPan() {
    this.css.domElement.style.transform = '';
    this.css.domElement.classList.remove('pan-layer');
    this.labelPanBase = undefined;
    this.labelPanMoved = false;
  }
  private lastCamSig = '';
  private lastDraw = 0;
  private cullV = new THREE.Vector3();
  /** Ask for a redraw on the next frame (state, input, resize, async texture loads…). */
  readonly invalidate = () => { this.dirty = true; };
  /** v1.37: where the canvas is on screen, measured once at the start of each frame — when the page
   *  layout is still clean from the last paint, so it costs nothing. Measuring it later in a frame,
   *  after the labels were moved, made the browser lay out every label again (the rulers did that on
   *  each frame, even in 3D where they are hidden). Pointer handlers between frames use the same value. */
  private rectCache: DOMRect | null = null;
  private shaderKeep = new Map<string, THREE.Material>();
  private gapAvg = 16;
  private zoomSeen = NaN; private zoomMovedAt = 0; private titlesStale = false;
  canvasRect(): DOMRect { return this.rectCache ??= this.gl.domElement.getBoundingClientRect(); }
  private loop(now: number) {
    this.raf = requestAnimationFrame(this.loop);
    const frameStart = performance.now();
    this.rectCache = null; this.canvasRect();
    // Observer handles layout resizes before paint; keep the normal frame loop
    // for animation and camera updates.
    const gap = now - this.lastT;
    const dt = Math.min(.05, gap / 1000); this.lastT = now;
    // v1.37.3: the camera's step is at most 1.25 × the recent frame time. After a freeze (rebuilding the page for
    // 3D ⇄ 2D) it moved the step for all the time it was frozen — labels jumped ≈ 135 px, then glided back. The
    // average follows the device (a gap counts as at most 100 ms), so a device whose frames are all slow keeps
    // its pace and its tweens do not crawl.
    const camDt = Math.min(dt, this.gapAvg * 1.25 / 1000);
    this.gapAvg += (Math.min(gap, 100) - this.gapAvg) * .1;
    const v = this.view, k = Math.min(1, camDt * 9);
    v.az += (v.goalAz - v.az) * k; v.el += (v.goalEl - v.el) * k;
    // settle exactly, so an idle camera stops changing (and stops forcing redraws)
    if (Math.abs(v.goalAz - v.az) < 1e-5) v.az = v.goalAz;
    if (Math.abs(v.goalEl - v.el) < 1e-5) v.el = v.goalEl;
    if (v.goal) {
      v.x += (v.goal.x - v.x) * k; v.y += (v.goal.y - v.y) * k;
      if (v.goal.zoom) v.zoom += (v.goal.zoom - v.zoom) * k;
      if (Math.abs(v.goal.x - v.x) < .5 && Math.abs(v.goal.y - v.y) < .5 && (!v.goal.zoom || Math.abs(v.goal.zoom - v.zoom) < .002)) v.goal = null;
    }
    this.placeCamera();
    this.ensureGridCoverage();
    if (this.previewWorld.length) this.updatePreview();
    // grid follows the camera target
    if (this.gridMinor) {
      const gx = Math.round(v.x / 100) * 100 * S, gz = Math.round(v.y / 100) * 100 * S;
      this.gridMinor.position.set(gx, -.003, gz);
      const show = this.state?.showGrid ?? true;
      this.gridMinor.visible = show;
      const u = this.gridMinor.material.uniforms;
      if (u?.center) {
        const cam = this.camera, visW = (cam.right - cam.left) / v.zoom, visH = (cam.top - cam.bottom) / v.zoom;
        u.center.value.set(v.x * S, v.y * S);
        // 3D only: in precise 2D editing the grid stays uniform edge to edge
        u.fadeR.value = this.mode === '3d' ? .62 * Math.max(visW, visH / Math.max(.2, Math.sin(v.el))) : 1e6;
      }
    }
    // Restore last frame's preview before ordinary effects run, then apply
    // the current timeline. A stopped/deleted track must not suppress an
    // unrelated shape's effect or a connector's own flow.
    if (this.timeline) this.resetTimelineTargets();
    if (this.simLayer?.active) this.simLayer.restore();
    // flow animation (no allocation)
    if (this.state?.flow) this.flowT += dt;
    let labelsAnimating = !!this.timeline || this.animations.size > 0 || this.counts.size > 0;
    let animating = labelsAnimating || this.previewWorld.length > 0;
    let flowing = false;
    for (const e of this.edges.values()) {
      if (!e.flow) continue;
      if (this.state?.flow && e.packets.length) flowing = true;
      for (const p of e.packets) { const d = flowDistance(e.len, this.flowT, e.speed, Number(p.userData.o), e.direction); this.ptAt(e.pts, e.cum, d, p.position); }
    }
    this.fxT += dt;
    for (const node of this.nodes.values()) {
      if (!node.fx) continue;
      animating = labelsAnimating = true;
      const t = this.fxT * node.fxSpeed + node.fxPhase;
      let dy = 0, sc = 1;
      if (node.fx === 'float') dy = Math.sin(t * 2.1) * 7 * S;
      else if (node.fx === 'pulse') sc = 1 + .045 * Math.sin(t * 2.6);
      else if (node.fx === 'bounce') dy = Math.abs(Math.sin(t * 2.4)) * 13 * S;
      else if (node.fx === 'spin' && node.fxInner) node.fxInner.rotation.y = t * .9;
      else if (node.fx === 'sway' && node.fxInner) node.fxInner.rotation.z = Math.sin(t * 2.2) * .07;
      else if (node.fx === 'alert' && node.fxMats) {
        const k = .5 + .5 * Math.sin(t * 6.5);
        sc = 1 + .018 * k;
        for (const x of node.fxMats) {
          const m = x.m as THREE.MeshStandardMaterial;
          if (x.emissive && m.emissive) { m.emissive.setRGB(.95, .14, .1); m.emissiveIntensity = .12 + .8 * k; }
          else { m.color.copy(x.color).lerp(ALERT_RED, .55 * k); }
        }
      }
      node.group.scale.setScalar(sc);
      node.group.position.y = node.baseY + (this.mode === '3d' ? dy : 0);
      node.group.position.z = node.baseZ - (this.mode === '2d' ? dy : 0);
    }
    for (const [id, { spec, start }] of this.animations) {
      const node = this.nodes.get(id);
      const duration = Math.max(100, Number(spec.duration) || 600);
      const elapsed = now - start - Math.max(0, Number(spec.delay) || 0);
      if (!spec.loop && elapsed >= duration) { this.stopShapeAnimation(id); continue; }
      // A temporarily hidden/collapsed shape is not a deleted target.
      // setState removes previews only for actual deleted IDs.
      if (!node) continue;
      const progress = Math.max(0, elapsed) % duration / duration;
      const t = spec.easing === 'easeInOut' ? progress * progress * (3 - 2 * progress) : progress;
      const lift = Math.sin(Math.PI * t);
      node.group.scale.setScalar(spec.preset === 'pulse' ? 1 + .08 * lift : 1);
      const bounce = spec.preset === 'bounce' ? 22 * S * lift : 0;
      node.group.position.y = node.baseY + (this.mode === '3d' ? bounce : 0);
      node.group.position.z = node.baseZ - (this.mode === '2d' ? bounce : 0);
    }
    if (this.timeline) {
      this.applyTimeline();
      this.placeCamera();
    }
    if (this.simRt) {
      // packets, rings and outlines are WebGL only; the DOM labels are laid out again only while a
      // block is entering or leaving (that is what keeps a large page smooth while a step plays)
      if (this.simLayer?.update(this.simRt, now)) { animating = true; if (this.simLayer.labelsMoving) labelsAnimating = true; }
    }
    else if (this.simLayer?.active) { this.simLayer.clear(); this.dirty = true; }
    if (this.updateHoverLift(dt)) animating = labelsAnimating = true;
    if (this.applyInheritedMotion()) this.dirty = true;
    this.updateBatching(now);
    // v1.37: on a heavy page the connector flow alone (nothing else moving or changing) is drawn at
    // 30 frames a second instead of every frame — the dots still move at the same speed.
    // v1.37.2: decided before the packets are drawn — 1.37.0 decided it after, so the dots only moved
    // while something else (the pointer's hover lift) was animating.
    if (flowing && (animating || !this.heavy || now - this.lastDraw >= 1000 / 30 - 2)) animating = true;
    if (this.packetsDirty || animating || this.timeline) { this.drawPackets(); this.packetsDirty = false; }
    // Draw only when something can have changed: camera moved, state/input/resize invalidated,
    // or an animation is running. A slow refresh (4×/s) still catches anything we did not hear
    // about (e.g. an image texture that finished loading). An idle diagram no longer costs a
    // full WebGL + shadow + label pass 60 times a second.
    const camSig = `${v.x},${v.y},${v.zoom},${v.az},${v.el},${this.viewportWidth},${this.viewportHeight}`;
    const interval = now - this.lastLoopAt; this.lastLoopAt = now;
    this.adaptResolution(now, interval, animating || camSig !== this.lastCamSig || !!v.goal);
    const cameraChanged = camSig !== this.lastCamSig;
    // Static orthographic pan is a common screen-space translation for every label.
    // Move the existing DOM layer once, instead of projecting/sorting/writing thousands
    // of individual labels. Rebase inside the padded culling window, and on any edit,
    // zoom, orbit, animation, resize or export. The stage, not the moving layer, clips.
    let titlesUpdated = false;
    if (animating || this.dirty || this.inputDirty || cameraChanged || now - this.lastDraw > IDLE_REFRESH_MS) {
      const hasZoomDependentLabels = [...this.nodes.values()].some(n => !!n.badge || (!!n.label && n.labelMode !== 'table')) || [...this.edges.values()].some(e => !!e.label);
      if (hasZoomDependentLabels && this.labelZoom !== v.zoom) { this.css.domElement.style.setProperty('--z', String(v.zoom)); this.labelZoom = v.zoom; }
      // Label level of detail: when zoomed far out, subtitles and normal badges are unreadable
      // anyway, so hide them (cheaper DOM) and keep only titles and DOWN alerts.
      const lod = hasZoomDependentLabels ? (v.zoom < .22 ? 'lod-tiny' : v.zoom < .45 ? 'lod-far' : '') : '';
      if (lod !== this.lod) {
        if (this.lod) this.css.domElement.classList.remove(this.lod);
        if (lod) this.css.domElement.classList.add(lod);
        this.lod = lod;
      }
      this.gl.render(this.scene, this.camera); // also refreshes world matrices used by the label cull
      const frame = this.labelPanFrame();
      // v1.37.1: on a large page, the title collision layout and the auto-fit (both measure every label, ≈ 19 ms
      // a frame at 1,000 blocks) wait until the zoom has been still for 140 ms; labels still follow the zoom
      if (this.view.zoom !== this.zoomSeen) { this.zoomSeen = this.view.zoom; this.zoomMovedAt = now; }
      const zooming = this.heavy && now - this.zoomMovedAt < ZOOM_SETTLE_MS;
      // A settled camera gets a full refresh, including the final collision layout.
      const offset = !this.dirty && !labelsAnimating && !this.lift.size && cameraChanged
        ? labelPanOffset(this.labelPanBase, frame) : undefined;
      if (offset) {
        this.css.domElement.classList.add('pan-layer');
        this.css.domElement.style.transform = `translate3d(${offset.x}px, ${offset.y}px, 0)`;
        this.labelPanMoved = true; this.lastPanAt = now;
      } else if (cameraChanged || this.dirty || labelsAnimating || !this.labelPanBase || (this.labelPanMoved && now - this.lastPanAt > 120)) {
        this.resetLabelPan();
        this.cullLabels(); this.layoutTableLabels();
        this.css.render(this.scene, this.camera);
        this.labelPanBase = frame;
        if (zooming) this.titlesStale = true; else { this.layoutTitles(); this.titlesStale = false; }
        titlesUpdated = true;
      }
      this.dirty = false; this.inputDirty = false; this.lastCamSig = camSig; this.lastDraw = now; this.draws++;
    }
    if (now - this.drawsAt >= 1000) { this.drawsPerSec = Math.round((this.draws * 1000) / Math.max(1, now - this.drawsAt)); this.draws = 0; this.drawsAt = now; }
    for (const [label, item] of this.counts) {
      const progress = Math.max(0, Math.min(1, (now - item.start) / 420));
      if (label.isConnected) label.textContent = lerp(item.from, item.to, progress).toFixed(item.digits);
      if (!label.isConnected || progress >= 1) this.counts.delete(label);
    }
    // Never perform collision/layout reads against a translated layer. Refresh
    // promptly on the first quiet frame, even when no WebGL redraw is required.
    if (this.labelPanMoved && !cameraChanged && !titlesUpdated && now - this.lastPanAt > 120) {
      this.resetLabelPan(); this.cullLabels(); this.layoutTableLabels();
      this.css.render(this.scene, this.camera); this.labelPanBase = this.labelPanFrame();
      this.layoutTitles();
    }
    if (this.titlesStale && now - this.zoomMovedAt >= ZOOM_SETTLE_MS) { this.titlesStale = false; this.layoutTitles(); }
    for (const f of this.frameHooks) f();
    this.frameMs = this.frameMs * .9 + (performance.now() - frameStart) * .1;
  }

  /** v1.33: static batching runs on large 3D pages while nothing plays over them; blocks and
   *  connectors that move this frame are drawn on their own, quiet edited tiles are merged again. */
  private batchDyn = new Set<Id>();
  private updateBatching(now: number) {
    const nb = this.nodeBatch, eb = this.edgeBatch; if (!nb || !eb) return;
    // v1.37: 2D too (805 → 175 draw calls on a 270-block page; screenshots on and off match, overlaps included)
    const on = this.heavy && !this.timeline && !this.simRt && !this.simLayer?.active;
    if (nb.active !== on) { nb.suspend(!on); eb.suspend(!on); this.dirty = true; }
    if (!on) return;
    const dyn = this.batchDyn; dyn.clear();
    for (const id of this.lift.keys()) dyn.add(id);
    for (const id of this.animations.keys()) dyn.add(id);
    for (const id of this.inheritedLast) dyn.add(id);
    nb.setDynamic(dyn);
    eb.setDynamic(this.edgesLifted);
    if (nb.update(now) || eb.update(now)) this.dirty = true;
  }

  /** Hovered shape rises a few pixels along the vertical axis (3D only) and settles back when the
   *  pointer leaves — a small "pick me up" cue that keeps the isometric feel. Returns true while moving.
   *  Areas (containers, swimlanes) rise too, carrying everything on them and the connectors between
   *  those (applyInheritedMotion); they stay up while the pointer is anywhere inside them, so moving
   *  from the floor onto a shape in it does not make the whole area bob. An area holding a selected
   *  shape stays put, so the selection handles keep matching what is drawn. */
  private lift = new Map<string, { cur: number }>();
  private liftTargets = new Set<Id>();
  private updateHoverLift(dt: number): boolean {
    const hov = this.state?.hover, sel = this.state?.selection;
    const targets = this.liftTargets; targets.clear();
    if (this.mode === '3d' && !this.timeline && !this.wheelGesture.suppressHoverLift && hov && (this.nodes.has(hov) || this.noHoverLift.has(hov))) {
      let held: Set<Id> | undefined; // areas that hold a selected shape
      if (sel?.size) {
        held = new Set();
        for (const id of sel) for (let p = this.parentOf.get(id), guard = 0; p && guard++ < 64; p = this.parentOf.get(p)) held.add(p);
      }
      if (!this.noHoverLift.has(hov) && !sel?.has(hov) && !held?.has(hov)) targets.add(hov);
      // the areas it sits in (a grouped shape too: the group itself is not drawn)
      for (let p = this.parentOf.get(hov), guard = 0; p && guard++ < 64; p = this.parentOf.get(p))
        if (this.state?.page.nodes.some(n => n.id === p && (n.kind === 'container' || n.kind === 'swimlane')) && this.nodes.has(p) && !sel?.has(p) && !held?.has(p)) targets.add(p);
    }
    for (const id of targets) if (!this.lift.has(id)) this.lift.set(id, { cur: 0 });
    let moving = false;
    const LIFT = 7 * S, k = Math.min(1, dt * 14);
    for (const [id, l] of this.lift) {
      const node = this.nodes.get(id);
      if (!node) { this.lift.delete(id); continue; }
      const goal = targets.has(id) ? 1 : 0;
      const before = l.cur;
      l.cur += (goal - l.cur) * k;
      if (Math.abs(goal - l.cur) < .01) l.cur = goal;
      if (l.cur !== before) moving = true; // draw the final settling frame too
      // effects and shape animations already rewrote this frame's position: add on top; otherwise place from rest
      if (node.fx || this.animations.has(id)) node.group.position.y += l.cur * LIFT;
      else node.group.position.y = node.baseY + l.cur * LIFT;
      if (l.cur === 0 && goal === 0) { this.lift.delete(id); this.dirty = true; }
    }
    return moving;
  }

  /** Shapes inside a container move with it: when a container floats, bounces, pulses, spins,
   *  sways or lifts on hover, its children follow the same motion (around the container's centre)
   *  instead of staying behind and looking sunk into it. Returns true when something went back to rest. */
  private parentOf = new Map<Id, Id>();
  private noHoverLift = new Set<Id>();
  private inheritedLast = new Set<Id>();
  private edgesLifted = new Set<Id>();
  private motionV = new THREE.Vector3();
  private applyInheritedMotion(): boolean {
    const own = new Map<Id, { ty: number; tz: number; sc: number; ry: number; rz: number }>();
    for (const [id, n] of this.nodes) {
      const anim = !!n.fx || this.animations.has(id);
      if (!anim && !this.lift.has(id)) continue;
      own.set(id, { ty: n.group.position.y - n.baseY, tz: anim ? n.group.position.z - n.baseZ : 0, sc: n.group.scale.x, ry: n.fxInner?.rotation.y ?? 0, rz: n.fxInner?.rotation.z ?? 0 });
    }
    if (!own.size && !this.inheritedLast.size && !this.edgesLifted.size) return false;
    const touched = new Set<Id>();
    if (own.size) {
      const v = this.motionV;
      for (const [id, n] of this.nodes) {
        const chain: Id[] = [];
        let p = this.parentOf.get(id), guard = 0;
        while (p && guard++ < 64) { if (own.has(p) && this.nodes.has(p)) chain.push(p); p = this.parentOf.get(p); }
        if (!chain.length) continue; // chain: innermost ancestor first
        const self = own.get(id);
        v.set(n.baseX, n.baseY + (self?.ty ?? 0), n.baseZ + (self?.tz ?? 0));
        let sc = self?.sc ?? 1, ry = 0, rz = 0;
        for (const aid of chain) {
          const a = this.nodes.get(aid)!, m = own.get(aid)!;
          v.x -= a.baseX; v.y -= a.baseY; v.z -= a.baseZ;
          v.multiplyScalar(m.sc);
          if (m.rz) v.applyAxisAngle(Z_AXIS, m.rz);
          if (m.ry) v.applyAxisAngle(UP, m.ry);
          v.x += a.baseX; v.y += a.baseY + m.ty; v.z += a.baseZ + m.tz;
          sc *= m.sc; ry += m.ry; rz += m.rz;
        }
        n.group.position.copy(v); n.group.scale.setScalar(sc);
        n.group.rotation.y = n.baseRotY + ry; n.group.rotation.z = rz;
        touched.add(id);
      }
    }
    let restored = false;
    for (const id of this.inheritedLast) {
      if (touched.has(id)) continue;
      const n = this.nodes.get(id); if (!n) continue;
      const self = own.get(id);
      n.group.position.set(n.baseX, n.baseY + (self?.ty ?? 0), n.baseZ + (self?.tz ?? 0));
      if (!self) n.group.scale.setScalar(1);
      n.group.rotation.y = n.baseRotY; n.group.rotation.z = 0;
      restored = true;
    }
    this.inheritedLast = touched;
    // Connectors rise with the shapes they join (both ends moving the same way — a container
    // floating with everything on it), so a raised floor never hides the lines drawn on it.
    const lifted = new Set<Id>();
    if (own.size && this.state && this.mode === '3d') {
      const liftOf = (id: Id) => { const n = id ? this.nodes.get(id) : undefined; return n ? n.group.position.y - n.baseY : 0; };
      // raised by the hover lift (itself or an area it sits in)
      const hovered = (id: Id) => { for (let x: Id | undefined = id, g = 0; x && g++ < 64; x = this.parentOf.get(x)) if ((this.lift.get(x)?.cur ?? 0) > 0) return true; return false; };
      for (const e of this.state.page.edges) {
        const entry = this.edges.get(e.id); if (!entry) continue;
        const a = liftOf(e.source.nodeId), b = liftOf(e.target.nodeId);
        // A hovered area rises with its contents: a connector leaving it follows the higher end, or
        // the raised floor would hide it where it crosses the area's edge (only while hovered). Effects
        // (float, bounce…) keep the shared part only, so a connector never floats off a resting end.
        const dy = this.lift.size && (a > 1e-5 || b > 1e-5) && a > -1e-5 && b > -1e-5 && (hovered(e.source.nodeId) || hovered(e.target.nodeId)) ? Math.max(a, b)
          : a > 1e-5 && b > 1e-5 ? Math.min(a, b) : a < -1e-5 && b < -1e-5 ? Math.max(a, b) : 0;
        if (dy) { entry.group.position.y = dy; lifted.add(e.id); }
      }
    }
    for (const id of this.edgesLifted) {
      if (lifted.has(id)) continue;
      const entry = this.edges.get(id); if (entry && entry.group.position.y !== 0) { entry.group.position.y = 0; restored = true; }
    }
    this.edgesLifted = lifted;
    return restored;
  }

  /** On big diagrams, labels whose anchor is well outside the viewport are hidden (display:none
   *  via CSS2DObject.visible), so the browser only lays out and paints the ones on screen.
   *  A ~400 px margin keeps long labels that start off-screen visible. */
  private cullLabels() {
    const objs: CSS2DObject[] = [];
    for (const n of this.nodes.values()) { if (n.label) { if (n.labelMode !== 'table') objs.push(n.label); } if (n.badge) objs.push(n.badge); }
    for (const e of this.edges.values()) if (e.label) objs.push(e.label);
    if (objs.length < 150) { for (const o of objs) o.visible = true; return; }
    const mx = 1 + 800 / Math.max(1, this.viewportWidth), my = 1 + 800 / Math.max(1, this.viewportHeight), p = this.cullV;
    for (const o of objs) {
      o.getWorldPosition(p).project(this.camera);
      o.visible = Math.abs(p.x) <= mx && Math.abs(p.y) <= my;
    }
  }

  /** Table faces have a fixed affine projection. Three projected points give
   * both the transform and exact bounds; no DOM measurement or 8-corner pass. */
  private layoutTableLabels(full = false) {
    const p = this.tableProjection;
    for (const n of this.nodes.values()) {
      const size = n.tableSize, label = n.label;
      if (!size || !label) continue;
      const el = label.element.firstElementChild as HTMLElement | undefined;
      if (!el) continue;
      const project = (x: number, y: number): Vec2 => {
        p.set(x * S, n.top + .01, y * S).applyMatrix4(n.group.matrixWorld).project(this.camera);
        return { x: (p.x + 1) * this.viewportWidth / 2, y: (1 - p.y) * this.viewportHeight / 2 };
      };
      const center = project(0, 0), x = project(1, 0), y = project(0, 1);
      const bounds = projectedTableBounds(center, x, y, size.x, size.y);
      n.tableBounds = bounds;
      label.visible = full || tableInViewport(bounds, this.viewportWidth, this.viewportHeight, 384);
      if (!label.visible) continue;
      const transform = projectedTableMatrix(center, x, y);
      if (n.tableMatrix !== transform) { el.style.transform = transform; n.tableMatrix = transform; }
    }
  }

  private titleLayoutKey = '';
  private titleNodes?: DiagramNode[];

  private layoutEdgeLabels(mode: RenderState['mode']) {
    const zoom = this.view.zoom;
    for (const edge of this.edges.values()) {
      const el = edge.label?.element.firstElementChild as HTMLElement | undefined;
      if (!el) continue;
      if (mode === '2d') { el.style.transform = ''; continue; }
      // The connector is already anchored in 3D at the midpoint of its
      // routed path. Project the same X/Z basis used by shape-face labels;
      // translating or rotating the camera now changes orientation only.
      const anchor = edge.label!.getWorldPosition(new THREE.Vector3());
      const origin = this.planeToScreen(anchor.x / S, anchor.z / S, anchor.y / S);
      const x = this.planeToScreen(anchor.x / S + 1, anchor.z / S, anchor.y / S);
      const y = this.planeToScreen(anchor.x / S, anchor.z / S + 1, anchor.y / S);
      el.style.transform = projectedFaceMatrix(origin, x, y, zoom);
    }
  }

  private layoutTitles(force = false) {
    const s = this.state;
    if (!s) return;
    // Table labels are positioned before CSS2D render without any layout reads.
    // Avoid the entire collision/auto-fit pass for a table-only page.
    if (![...this.nodes.values()].some(n => n.labelMode !== 'table' && n.label || n.badge) && ![...this.edges.values()].some(e => e.label)) return;
    const v = this.view, host = this.canvasRect();
    // Labels far off screen are not painted (see the margin below), so panning must lay them out
    // again too — in steps of ~120 screen px, well inside that margin — or tables panned into
    // view stay blank until the next zoom.
    const pan = [Math.round(v.x * v.zoom / 120), Math.round(v.y * v.zoom / 120)];
    const key = [s.page.id, s.mode, s.tagFilter, s.editingId, host.width, host.height, v.zoom, v.az, v.el, ...pan].join('|');
    if (!force && !this.animations.size && !this.timeline && this.titleLayoutKey === key && this.titleNodes === s.page.nodes && this.titleEdges === s.page.edges) return;
    this.titleLayoutKey = key;
    this.titleNodes = s.page.nodes;
    this.titleEdges = s.page.edges;
    this.layoutEdgeLabels(s.mode);
    const rectOf = (el: Element): Rect => {
      const rect = el.getBoundingClientRect();
      return { x: rect.x - host.x, y: rect.y - host.y, width: rect.width, height: rect.height };
    };
    // v1.37: measuring a label forces the browser to lay the page out again if anything was written
    // since the last measurement — done per block, that was one layout per block per frame (29 s of a
    // 70 s orbit on 1,000 blocks). The measurements only serve 2D title placement, so 3D takes none,
    // and 2D writes everything first, then measures everything in one go.
    const measure = s.mode !== '3d';
    const reservedEls: Element[] = measure ? Array.from(this.css.domElement.querySelectorAll('.badge, .elbl')).filter((el) => el.parentElement?.style.display !== 'none') : [];
    const reserved: Rect[] = [];
    const solid: { id: Id; rect: Rect }[] = [];
    const pending: { id: Id; body: Rect; el: HTMLElement; mode: 'below' | 'above'; offset: Vec2 }[] = [];
    const pending3d: { id: Id; el: HTMLElement; at: THREE.Vector3; origin: Vec2 }[] = [];
    const fits: { el: HTMLElement; lo: number; hi: number; limit: number; inside: boolean }[] = [];
    const titles: { id: Id; box: Rect; body: Rect; el: HTMLElement; mode: 'below' | 'above'; offset: Vec2 }[] = [];
    for (const n of s.page.nodes) {
      const entry = this.nodes.get(n.id);
      if (!entry) continue;
      if (entry.labelMode === 'table' && entry.tableBounds) {
        if (entry.label?.visible) { solid.push({ id: n.id, rect: entry.tableBounds }); reserved.push(entry.tableBounds); }
        continue;
      }
      const wrap = entry.label?.element, el = wrap?.firstElementChild as HTMLElement | undefined;
      const t = n.transform, points: Vec2[] = [];
      for (const a of [-1, 1]) for (const b of [-1, 1]) for (const height of [0, entry.top]) {
        const p = new THREE.Vector3(a * t.width * S / 2, height, b * t.height * S / 2).applyMatrix4(entry.group.matrixWorld);
        points.push(this.planeToScreen(p.x / S, p.z / S, p.y / S));
      }
      const body = projectedBox(points);
      if (n.kind !== 'container' && n.kind !== 'swimlane' && n.kind !== 'text') solid.push({ id: n.id, rect: body });
      if (!el || !entry.labelMode) continue;
      // CSS labels are the dominant DOM cost on large pages. Keep nearby
      // labels mounted for a smooth pan, but do not paint distant ones.
      const margin = 280;
      const outside = body.x + body.width < -margin || body.y + body.height < -margin
        || body.x > host.width + margin || body.y > host.height + margin;
      if (wrap) wrap.style.visibility = outside ? 'hidden' : '';
      if (entry.badge) entry.badge.element.style.visibility = outside ? 'hidden' : '';
      if (outside) continue;
      // a table stays readable while one of its cells is edited (the editor sits over that cell)
      const editingHere = n.id === s.editingId && n.kind !== 'table';
      el.style.visibility = editingHere ? 'hidden' : '';
      if (editingHere) continue;
      if (wrap?.style.display === 'none') continue;
      // CSS2DRenderer projects only the anchor. Content painted on the top
      // face must use that same projected basis: rotate-only labels stay full
      // screen size when the face becomes narrow at a grazing camera angle.
      const angle = (n.textStyle.rotation ?? 0) * Math.PI / 180;
      const projectLocal = (x: number, y: number) => {
        const p = new THREE.Vector3(x * S, entry.top + .01, y * S).applyMatrix4(entry.group.matrixWorld);
        return this.planeToScreen(p.x / S, p.z / S, p.y / S);
      };
      const origin = projectLocal(0, 0), xAxis = projectLocal(Math.cos(angle), Math.sin(angle));
      const direction = Math.atan2(xAxis.y - origin.y, xAxis.x - origin.x);
      const rotation = `rotate(${Number.isFinite(direction) ? direction : 0}rad)`;
      const badge = entry.badge?.element.firstElementChild as HTMLElement | undefined;
      const yAxis = projectLocal(-Math.sin(angle), Math.cos(angle));
      const faceMatrix = projectedFaceMatrix(origin, xAxis, yAxis, v.zoom);
      if (badge) badge.style.transform = s.mode === '3d' ? faceMatrix : rotation + ' translateY(-118%)';
      const placement = s.mode === '3d' || el.classList.contains('face-inside') || entry.labelMode === 'header' ? '' : el.classList.contains('card') ? ' translateX(50%)'
        : entry.labelMode === 'below' ? ' translateY(calc(10px * var(--z, 1)))'
        : entry.labelMode === 'above' ? ' translateY(calc(-100% - 8px * var(--z, 1)))' : '';
      // External labels use the same planar projection as labels on the face.
      // Rotating a full-sized DOM pill around its anchor produces the tall,
      // screen-space strips seen beside cylinders at side camera angles.
      el.style.transform = s.mode === '3d' ? faceMatrix : rotation + placement;
      if ((n.textStyle.autoFit || n.kind === 'shape') && n.textStyle.position === 'inside') {
        // the text and the box both scale with the zoom (font-size × --z), so a fitted size holds at
        // every zoom: fit again only past a half-octave of zoom, not on every frame of a zoom gesture
        const signature = [Math.round(Math.log2(Math.max(.01, v.zoom)) * 2), t.width.toFixed(1), t.height.toFixed(1), s.mode].join(':');
        if (el.dataset.fit !== signature) {
          el.dataset.fit = signature;
          const max = el.classList.contains('compact-card') ? Math.min(n.textStyle.fontSize, 11) : n.textStyle.fontSize;
          const limit = Math.max(1, (s.mode === '3d' ? t.height * v.zoom : Math.min(t.height * v.zoom, body.height)) - 6 * v.zoom);
          fits.push({ el, lo: Math.min(6, max), hi: max, limit, inside: el.classList.contains('face-inside') });
        }
      }
      // Inside labels and headers are part of the shape. Only external labels can move.
      if (entry.labelMode !== 'above' && entry.labelMode !== 'below') {
        if (measure) reservedEls.push(el);
        continue;
      }
      const labelOffset = new THREE.Vector3((n.textStyle.offsetX ?? 0) * S, 0, (n.textStyle.offsetY ?? 0) * S).applyMatrix4(entry.group.matrixWorld);
      const groupOrigin = entry.group.matrixWorld.elements;
      const projected = this.planeToScreen(labelOffset.x / S, labelOffset.z / S, labelOffset.y / S);
      const projectedOrigin = this.planeToScreen(groupOrigin[12] / S, groupOrigin[14] / S, groupOrigin[13] / S);
      const offset = { x: projected.x - projectedOrigin.x, y: projected.y - projectedOrigin.y };
      if (s.mode === '3d') {
        // Collision avoidance in screen space would choose a different slot as the camera moves. In 3D
        // the title stays at a model-space anchor instead: its own anchor, the person's offset, and the
        // slot 2D picks for it (flatTitleSlots), so a title sits on the same side of its block in both modes.
        pending3d.push({ id: n.id, el, at: labelOffset, origin: projectedOrigin });
        continue;
      }
      pending.push({ id: n.id, body, el, mode: entry.labelMode, offset });
    }
    fitLabels(fits);
    if (pending3d.length) {
      const slots = this.flatTitleSlots(s, key);
      for (const p of pending3d) {
        const slot = slots.get(p.id);
        const to = this.planeToScreen(p.at.x / S + (slot?.x ?? 0), p.at.z / S + (slot?.y ?? 0), p.at.y / S);
        const x = to.x - p.origin.x, y = to.y - p.origin.y;
        p.el.dataset.titleX = String(x); p.el.dataset.titleY = String(y);
        p.el.style.translate = `${x}px ${y}px`;
      }
    }
    if (!measure || !pending.length) return;
    // every write is done: one layout, then all the measurements
    for (const el of reservedEls) reserved.push(rectOf(el));
    for (const p of pending) {
      const box = rectOf(p.el);
      // Remove the previous screen offset from measurements without disturbing text rotation.
      box.x -= Number(p.el.dataset.titleX ?? 0);
      box.y -= Number(p.el.dataset.titleY ?? 0);
      if (box.width && box.height) titles.push({ ...p, box });
    }
    if (!titles.length) return;
    const segments: [Vec2, Vec2][] = [];
    for (const edge of this.edges.values()) {
      const pts = edge.pts.map((p) => this.planeToScreen(p.x / S, p.z / S, p.y / S));
      for (let i = 1; i < pts.length; i++) segments.push([pts[i - 1], pts[i]]);
    }
    // v1.37: each title is scored against what is near it only (see RectGrid / titleSearchArea)
    const solidGrid = new RectGrid<{ id: Id; rect: Rect }>(), labelGrid = new RectGrid<Rect>(), segGrid = segmentGrid(segments);
    for (const item of solid) solidGrid.insert(item.rect, item);
    for (const r of reserved) labelGrid.insert(r, r);
    // v1.39.3: 3D → 2D switches the page to 2D at once, but the camera still tilts down to the plan for a
    // moment. Scoring slots on screen through a tilted camera picked a different slot almost every frame
    // (the titles jittered, then settled). Until the camera is flat, each title goes to its plan-view slot
    // (flatTitleSlots: the one 2D settles on), projected through the moving camera.
    const tilting = v.el !== v.goalEl || v.az !== v.goalAz;
    const plan = tilting ? this.flatTitleSlots(s, key, true) : undefined;
    for (const { id, box, body, el, mode, offset } of titles) {
      const r = plan?.get(id);
      if (r) {
        const c = this.planeToScreen(r.x + r.width / 2, r.y + r.height / 2, 0);
        const x = c.x - (box.x + box.width / 2), y = c.y - (box.y + box.height / 2);
        el.dataset.titleX = String(x); el.dataset.titleY = String(y);
        el.style.translate = `${x}px ${y}px`;
        continue;
      }
      const area = titleSearchArea(box, body, mode, v.zoom);
      const obstacles = solidGrid.query(area).filter((item) => item.id !== id).map((item) => item.rect);
      // A label the user has placed by hand stays exactly where they put it:
      // nearest slot + their offset, no collision avoidance fighting the drag.
      const pinned = offset.x !== 0 || offset.y !== 0;
      const gap = 5 * v.zoom;
      const placed = pinned
        ? { x: body.x + (body.width - box.width) / 2, y: mode === 'below' ? body.y + body.height + gap : body.y - box.height - gap, width: box.width, height: box.height }
        : placeTitle(box, body, mode, obstacles, labelGrid.query(area), segGrid.query(area), v.zoom);
      placed.x += offset.x; placed.y += offset.y;
      const x = placed.x - box.x, y = placed.y - box.y;
      el.dataset.titleX = String(x); el.dataset.titleY = String(y);
      el.style.translate = `${x}px ${y}px`;
      reserved.push(placed); labelGrid.insert(placed, placed);
    }
  }

  private flatSlots?: { nodes: DiagramNode[]; edges: unknown[]; key: string; zoom: number; complete: boolean; slots: Map<Id, Vec2>; rects: Map<Id, Rect> };
  /**
   * v1.39.3: the slot 2D's collision avoidance picks for each Above / Below title, as a shift in plane
   * units from its default place (centred, just past the block). It runs the same placeTitle on the
   * plan view (the page seen from straight above, scale 1), so it is what 2D shows, and it does not
   * depend on the camera: 3D adds it to the title's model-space anchor. Measured once per change of the
   * page (orbiting and zooming reuse it); a pass with titles not laid out yet (culled far away) is
   * measured again when the view changes.
   */
  private flatTitleSlots(s: RenderState, key: string): Map<Id, Vec2>;
  /** with ects: where each title lands on the plan (plane units, the person's offset included) */
  private flatTitleSlots(s: RenderState, key: string, rects: true): Map<Id, Rect>;
  private flatTitleSlots(s: RenderState, key: string, rects = false): Map<Id, Vec2> | Map<Id, Rect> {
    const c = this.flatSlots;
    // (the zoom counts: titles keep their size on screen, so on the plan they grow as the view zooms out —
    // slots measured at another zoom put a title where 2D does not, and it slid there, then back)
    const z = Math.max(.01, this.view.zoom);
    // (3D only needs the side a title takes: a looser match keeps a zoom gesture from re-measuring every frame;
    // the 3D → 2D glide must land exactly where 2D draws)
    const tol = rects ? 1e-3 : 0.15;
    if (c && c.nodes === s.page.nodes && c.edges === s.page.edges && Math.abs(c.zoom - z) < z * tol && (c.complete || c.key === key)) return rects ? c.rects : c.slots;
    const slots = new Map<Id, Vec2>(), placedRects = new Map<Id, Rect>();
    let complete = true;
    const solid: { id: Id; rect: Rect }[] = [], reserved: Rect[] = [];
    const titles: { id: Id; body: Rect; box: Rect; mode: 'below' | 'above'; pin: Vec2 }[] = [];
    const p = new THREE.Vector3();
    const centred = (at: THREE.Vector3, w: number, h: number, dy = 0): Rect => ({ x: at.x / S - w / 2, y: at.z / S - h / 2 + dy, width: w, height: h });
    for (const n of s.page.nodes) {
      const entry = this.nodes.get(n.id);
      if (!entry) continue;
      const t = n.transform;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        p.set(a * t.width * S / 2, 0, b * t.height * S / 2).applyMatrix4(entry.group.matrixWorld);
        x0 = Math.min(x0, p.x / S); x1 = Math.max(x1, p.x / S); y0 = Math.min(y0, p.z / S); y1 = Math.max(y1, p.z / S);
      }
      const body = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      if (n.kind !== 'container' && n.kind !== 'swimlane' && n.kind !== 'text') solid.push({ id: n.id, rect: body });
      if (n.kind === 'table') reserved.push(body);
      // a status badge sits above the block's back edge, lifted by 118 % of its height (as in 2D)
      const badge = entry.badge?.element.firstElementChild as HTMLElement | undefined;
      if (badge?.offsetWidth) {
        const bw = badge.offsetWidth / z, bh = badge.offsetHeight / z;
        reserved.push(centred(entry.badge!.getWorldPosition(p), bw, bh, -1.18 * bh));
      }
      const el = entry.label?.element.firstElementChild as HTMLElement | undefined;
      if (!el || (entry.labelMode !== 'above' && entry.labelMode !== 'below')) continue;
      if (entry.label!.element.style.display === 'none') continue;
      if (!el.offsetWidth || !el.offsetHeight) { complete = false; continue; }
      const box = { x: 0, y: 0, width: el.offsetWidth / z, height: el.offsetHeight / z };
      // rotate the person's offset into the plan, the way 2D does
      p.set((n.textStyle.offsetX ?? 0) * S, 0, (n.textStyle.offsetY ?? 0) * S).applyMatrix4(entry.group.matrixWorld);
      const m = entry.group.matrixWorld.elements;
      titles.push({ id: n.id, body, box, mode: entry.labelMode, pin: { x: (p.x - m[12]) / S, y: (p.z - m[14]) / S } });
    }
    for (const edge of this.edges.values()) {
      const el = edge.label?.element.firstElementChild as HTMLElement | undefined;
      if (el?.offsetWidth) reserved.push(centred(edge.label!.getWorldPosition(p), el.offsetWidth / z, el.offsetHeight / z));
    }
    const segments: [Vec2, Vec2][] = [];
    for (const edge of this.edges.values())
      for (let i = 1; i < edge.pts.length; i++) segments.push([{ x: edge.pts[i - 1].x / S, y: edge.pts[i - 1].z / S }, { x: edge.pts[i].x / S, y: edge.pts[i].z / S }]);
    const solidGrid = new RectGrid<{ id: Id; rect: Rect }>(), labelGrid = new RectGrid<Rect>(), segGrid = segmentGrid(segments);
    for (const item of solid) solidGrid.insert(item.rect, item);
    for (const r of reserved) labelGrid.insert(r, r);
    for (const { id, body, box, mode, pin } of titles) {
      const home = { x: body.x + (body.width - box.width) / 2, y: mode === 'below' ? body.y + body.height + 5 : body.y - box.height - 5, width: box.width, height: box.height };
      // a title placed by hand keeps its place (as in 2D): only its rectangle is reserved
      const pinned = pin.x !== 0 || pin.y !== 0;
      const area = titleSearchArea(box, body, mode, 1);
      const placed = pinned ? { ...home } : placeTitle(box, body, mode, solidGrid.query(area).filter((item) => item.id !== id).map((item) => item.rect), labelGrid.query(area), segGrid.query(area), 1);
      if (!pinned) slots.set(id, { x: placed.x - home.x, y: placed.y - home.y });
      placed.x += pin.x; placed.y += pin.y;
      placedRects.set(id, placed);
      reserved.push(placed); labelGrid.insert(placed, placed);
    }
    this.flatSlots = { nodes: s.page.nodes, edges: s.page.edges, key, zoom: z, complete, slots, rects: placedRects };
    return rects ? placedRects : slots;
  }

  /**
   * What the person would see as broken text right now (current page, current zoom): text that
   * spills out of its shape, and labels painted over each other. Labels on a 3D face are skewed
   * parallelograms, so they are compared by their real outline, not their bounding boxes.
   */
  labelIssues(): { id: Id; ids: Id[]; text: string; params: Record<string, string> }[] {
    const quads: { id: Id; q: Vec2[]; parents: Set<Id> }[] = [];
    const issues: { id: Id; ids: Id[]; text: string; params: Record<string, string> }[] = [];
    const page = this.state?.page;
    const byId = new Map((page?.nodes ?? []).map((n) => [n.id, n]));
    const name = (id: Id) => byId.get(id)?.text.title?.trim() || byId.get(id)?.text.subtitle?.trim() || '…';
    for (const node of page?.nodes ?? []) {
      const entry = this.nodes.get(node.id);
      const wrap = entry?.label?.element;
      const el = wrap?.firstElementChild as HTMLElement | undefined;
      if (!entry || !wrap || !el || wrap.style.display === 'none' || wrap.style.visibility === 'hidden' || el.style.visibility === 'hidden') continue;
      if (!el.offsetWidth || !el.offsetHeight || !(el.textContent ?? '').trim()) continue;
      const outside = node.textStyle.position === 'inside' && node.kind !== 'table' && node.kind !== 'text'
        && el.offsetHeight > node.transform.height * this.view.zoom + 1;
      if (outside) issues.push({ id: node.id, ids: [node.id], text: 'The text of “{a}” does not fit. Turn on Auto-fit or make the shape longer.', params: { a: name(node.id) } });
      const parents = new Set<Id>();
      for (let p = node.parentId; p && !parents.has(p); p = byId.get(p)?.parentId) parents.add(p);
      quads.push({ id: node.id, q: labelQuad(wrap, el), parents });
    }
    for (let i = 0; i < quads.length; i++) for (let j = i + 1; j < quads.length; j++) {
      const a = quads[i], b = quads[j];
      if (penetration(a.q, b.q) <= 3) continue;
      const [first, second] = a.id < b.id ? [a, b] : [b, a];
      issues.push({ id: second.id, ids: [first.id, second.id], text: 'The labels of “{a}” and “{b}” overlap. Change the label position or move the shapes apart.', params: { a: name(second.id), b: name(first.id) } });
    }
    return issues;
  }

  private titleEdges?: DiagramEdge[];

  private ensureGridCoverage() {
    if (!this.state?.showGrid) return;
    const required = gridSpanForView(this.viewportWidth, this.viewportHeight, this.view.zoom, this.view.el);
    if (required > this.gridSpan || required < this.gridSpan / 2) this.makeGrid(this.state.dark, required);
    // Move only the finite coverage plane. The shader samples absolute world
    // coordinates, so panning never shifts or resizes the 10 px cells.
    if (this.gridMinor) this.gridMinor.position.set(
      Math.round(this.view.x / 100) * 100 * S, -.003,
      Math.round(this.view.y / 100) * 100 * S
    );
  }

  private makeGrid(dark: boolean, spanPx = 4000) {
    if (this.gridMinor) { this.gridMinor.removeFromParent(); this.gridMinor.geometry.dispose(); this.gridMinor.material.dispose(); }
    this.gridSpan = spanPx;
    // One world-anchored procedural grid avoids finite helper edges, moving
    // origins, and different spacing for minor/major lines at low zoom.
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { minorColor: { value: new THREE.Color(dark ? '#2b2924' : '#e9e2d4') }, majorColor: { value: new THREE.Color(dark ? '#3c3930' : '#d6ccb9') }, center: { value: new THREE.Vector2() }, fadeR: { value: 1e6 } },
      vertexShader: `varying vec2 worldGrid; void main() { vec4 p = modelMatrix * vec4(position, 1.0); worldGrid = p.xz; gl_Position = projectionMatrix * viewMatrix * p; }`,
      fragmentShader: `varying vec2 worldGrid;
        uniform vec3 minorColor; uniform vec3 majorColor; uniform vec2 center; uniform float fadeR;
        float gridLine(float interval) {
          vec2 coord = worldGrid / interval;
          vec2 derivative = max(fwidth(coord), vec2(0.00001));
          vec2 distanceToLine = abs(fract(coord + 0.5) - 0.5) / derivative;
          return 1.0 - min(min(distanceToLine.x, distanceToLine.y), 1.0);
        }
        void main() {
          float minor = gridLine(${(10 * S).toFixed(8)});
          float major = gridLine(${(100 * S).toFixed(8)});
          float alpha = max(minor * 0.58, major * 0.78);
          // soften the grid towards the edges of the view so the paper, not the grid, frames the diagram
          alpha *= 1.0 - smoothstep(0.65, 1.0, length(worldGrid - center) / max(fadeR, 0.0001));
          if (alpha < 0.01) discard;
          gl_FragColor = vec4(mix(minorColor, majorColor, major), alpha);
        }`
    });
    this.gridMinor = new THREE.Mesh(new THREE.PlaneGeometry(spanPx * S, spanPx * S), material);
    this.gridMinor.rotation.x = -Math.PI / 2;
    const gx = Math.round(this.view.x / 100) * 100 * S;
    const gz = Math.round(this.view.y / 100) * 100 * S;
    this.gridMinor.position.set(gx, -.003, gz);
    // Draw the grid before every other see-through object. Transparent objects are otherwise sorted
    // by distance to the camera, and a lifted (hovered) container could end up drawn BEFORE the
    // grid — the grid lines then painted over its floor, as if the block had sunk into the canvas.
    this.gridMinor.renderOrder = -10;
    this.scene.add(this.gridMinor);
  }

  /* ------------------------------------------------------------- export */

  async exportPng(o: { scale: number; transparent: boolean; fit: boolean; background: string; bounds?: Rect | null }): Promise<{ blob: Blob; width: number; height: number }> {
    await document.fonts?.ready; // canvas text needs the web fonts the labels use
    this.resetLabelPan();
    const saved = { ...this.view, goal: null }, pr = this.gl.getPixelRatio();
    const gm = this.gridMinor?.visible;
    if (o.fit && o.bounds) this.fitTo(o.bounds, false, 30);
    if (this.gridMinor) this.gridMinor.visible = false;
    this.overlayG.visible = false; this.paperG.visible = false; // the drawing only: no sheets in the image
    this.gl.setPixelRatio(o.scale);
    this.resize(); this.placeCamera();
    this.css.domElement.style.setProperty('--z', String(this.view.zoom)); this.labelZoom = this.view.zoom;
    this.gl.render(this.scene, this.camera); this.cullLabels(); this.layoutTableLabels(true); this.css.render(this.scene, this.camera);
    this.layoutTitles(true);
    const W = this.gl.domElement.width, H = this.gl.domElement.height;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d')!;
    if (!o.transparent) { x.fillStyle = o.background; x.fillRect(0, 0, W, H); }
    x.drawImage(this.gl.domElement, 0, 0);
    // labels: painted from the live DOM with their real transforms (faces in 3D, pills, cards, badges)
    paintLabels(x, this.css.domElement, o.scale);
    this.gl.setPixelRatio(pr); this.resize(); this.overlayG.visible = true; this.paperG.visible = true;
    if (this.gridMinor) this.gridMinor.visible = !!gm;
    Object.assign(this.view, saved); this.placeCamera();
    this.invalidate();
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png'));
    return { blob, width: W, height: H };
  }
}

function rayBox(o: THREE.Vector3, d: THREE.Vector3, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number | null {
  let tmin = -Infinity, tmax = Infinity;
  for (const [oo, dd, a, b] of [[o.x, d.x, x0, x1], [o.y, d.y, y0, y1], [o.z, d.z, z0, z1]] as const) {
    if (Math.abs(dd) < 1e-9) { if (oo < a || oo > b) return null; continue; }
    let t1 = (a - oo) / dd, t2 = (b - oo) / dd; if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); if (tmin > tmax) return null;
  }
  return tmax < 0 ? null : tmin;
}

function nearestPoly(pts: Vec2[], p: Vec2) {
  let best = { d: Infinity, segment: 0, t: 0 };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L));
    const d = Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
    if (d < best.d) best = { d, segment: i - 1, t };
  }
  return best;
}

/** A label's painted placement: untransformed top-left, its transform (`translate` included) and origin. */
function labelFrame(wrap: HTMLElement, el: HTMLElement) {
  const box = wrap.getBoundingClientRect();
  const cs = getComputedStyle(el);
  let m = new DOMMatrix(cs.transform && cs.transform !== 'none' ? cs.transform : undefined);
  if (cs.translate && cs.translate !== 'none') {
    const [tx, ty = '0'] = cs.translate.split(' ');
    m = new DOMMatrix().translate(parseFloat(tx) || 0, parseFloat(ty) || 0).multiply(m);
  }
  const [ox, oy] = cs.transformOrigin.split(' ').map((v) => parseFloat(v) || 0);
  return { x0: box.left + el.offsetLeft, y0: box.top + el.offsetTop, m, ox, oy };
}
/** The four screen corners of a label as painted. */
function labelQuad(wrap: HTMLElement, el: HTMLElement): Vec2[] {
  const { x0, y0, m, ox, oy } = labelFrame(wrap, el), w = el.offsetWidth, h = el.offsetHeight;
  return [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => {
    const p = m.transformPoint(new DOMPoint(x - ox, y - oy));
    return { x: x0 + ox + p.x, y: y0 + oy + p.y };
  });
}
/** A screen point in the label's own (untransformed) coordinates. */
function toLocal(wrap: HTMLElement, el: HTMLElement, x: number, y: number): Vec2 | undefined {
  const { x0, y0, m, ox, oy } = labelFrame(wrap, el);
  if (Math.abs(m.a * m.d - m.b * m.c) < 1e-9) return undefined;
  const p = m.inverse().transformPoint(new DOMPoint(x - x0 - ox, y - y0 - oy));
  return { x: p.x + ox, y: p.y + oy };
}

/** How deep two convex outlines overlap (separating axis test; 0 = apart). */
function penetration(a: Vec2[], b: Vec2[]) {
  let depth = Infinity;
  for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1e-6) continue;
    const nx = -(q.y - p.y) / len, ny = (q.x - p.x) / len;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const v of a) { const d = v.x * nx + v.y * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const v of b) { const d = v.x * nx + v.y * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    const overlap = Math.min(a1, b1) - Math.max(a0, b0);
    if (overlap <= 0) return 0;
    depth = Math.min(depth, overlap);
  }
  return depth === Infinity ? 0 : depth;
}
