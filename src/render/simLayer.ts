/** What a running simulation adds on top of the diagram (v1.29, phases 2–3).
 *
 *  - packets that travel a whole route of connectors, one mesh each, pooled; a down node or a
 *    broken link stops them with a red ring, a hot node makes them queue in a visible line, and a
 *    reply walks back along the same route;
 *  - rings where packets land (green for success, red for failure, teal when queued for later);
 *  - the glowing outline around the blocks a step points at, and a red halo under hot blocks;
 *  - blocks entering and leaving: rise, pop, fade, or "draw" — the connectors reaching the block are
 *    drawn first and the block appears when the line arrives.
 *
 *  Everything is a function of the frame handed in (core/simulation.ts frameAt) — nothing is
 *  remembered between frames except pooled meshes. `restore()` undoes the previous frame's changes
 *  to the diagram's own objects before the renderer's ordinary effects run, `update()` applies the
 *  current one, so a stopped simulation leaves every block exactly as the document draws it.
 */
import * as THREE from 'three';
import { t } from '../i18n';
import type { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import {
  FX_MS, HOT_DWELL_MS, packetSpeed, replyElapsed, resolveRoute, routeBlock, routeEdgesOf, routeLandsHot, schedulePackets,
  type ResolvedRoute,
} from '../core/simPackets';
import {
  APPEAR_MS, DRAW_MS, EXIT_MS, SIM_FLOW_STYLE, type SimFlowKind, type SimFrame, type SimLine, type SimState,
} from '../core/simulation';
import { shapeDef, type Geom } from '../core/shapes';
import type { DiagramNode, DiagramPage, Rect } from '../core/types';
import { S, SHARED, outline as shapeOutline } from './shapes3d';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface SimNodeEntry { group: THREE.Group; baseX: number; baseY: number; baseZ: number; top: number; label?: CSS2DObject; badge?: CSS2DObject }
export interface SimEdgeEntry { group: THREE.Group; pts: THREE.Vector3[]; cum: number[]; len: number; label?: CSS2DObject; packets: THREE.Object3D[] }

export interface SimHost {
  scene: THREE.Scene;
  mode: () => '2d' | '3d';
  node: (id: string) => SimNodeEntry | undefined;
  edge: (id: string) => SimEdgeEntry | undefined;
  /** the node's bounds on the plane and its rotation in degrees */
  rect: (id: string) => { r: Rect; angle: number } | undefined;
  /** the page colour packets and ghosts fade towards */
  paper: () => THREE.Color;
  /** which way the camera looks (the focus outline puts its upright lines on the silhouette) */
  viewDir: (out: THREE.Vector3) => THREE.Vector3;
}

export interface SimRuntime {
  frame: SimFrame;
  /** the page as the step shows it (frame applied) */
  page: DiagramPage;
  reduced: boolean;
  /** document status per node, so a shape drawn as DOWN blocks packets even without a step change */
  docDown: ReadonlySet<string>;
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;
/** v1.32.1: how long a focus outline takes to be traced round a block, and to fade when the focus moves on */
const FOCUS_IN_MS = 450, FOCUS_OUT_MS = 300;
const easeOutBack = (t: number) => { const c = 1.55; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; };
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

const OK = '#2fb36b', FAIL = '#d33b2c', QUEUED = '#0e9c8f', HOT = '#e5372b', STARTING = '#e0a32e';

/** The footprint a focus outline follows: round things are ellipses, boxes keep their corners,
 *  every other outline (hexagon, diamond, cloud, a custom polygon…) is used as it is. */
const ROUND = new Set<Geom>(['cylinder', 'sphere', 'cone', 'ellipse', 'actor', 'ring']);
function footprintGeom(geom: Geom): Geom {
  if (ROUND.has(geom)) return 'ellipse';
  if (geom === 'pill' || geom === 'poly' || geom === 'diamond' || geom === 'hexagon' || geom === 'triangle' || geom === 'parallelogram'
    || geom === 'arrow' || geom === 'note' || geom === 'document' || geom === 'cloud') return geom;
  return 'box';
}
/** Points around a block's footprint, centred, in plane units (x right, z = plane y down), grown by `pad`. */
const footprints = new Map<string, [number, number][]>();
function footprint(n: DiagramNode, pad: number): [number, number][] {
  const def = shapeDef(n.type), geom = footprintGeom(def.geom);
  const w = n.transform.width + pad * 2, h = n.transform.height + pad * 2, r = geom === 'box' ? Math.min(n.style.radius + pad, w / 2, h / 2) : 0;
  const key = `${geom}|${w}|${h}|${r}|${geom === 'poly' ? JSON.stringify(def.poly) : ''}`;
  let pts = footprints.get(key);
  if (!pts) {
    const shape = shapeOutline(geom, w, h, r, def.poly);
    const raw = shape.getPoints(geom === 'ellipse' ? 28 : 5);
    pts = raw.map((p) => [p.x, -p.y] as [number, number]);
    // drop the closing duplicate and points closer than half a pixel
    pts = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts![i - 1][0], p[1] - pts![i - 1][1]) > .5);
    const [f, l] = [pts[0], pts[pts.length - 1]];
    if (pts.length > 2 && Math.hypot(f[0] - l[0], f[1] - l[1]) < .5) pts.pop();
    if (footprints.size > 200) footprints.clear();
    footprints.set(key, pts);
  }
  return pts;
}

/** Geometry per packet kind — a different silhouette for each, so colour is never the only cue. */
const GEO: Record<string, THREE.BufferGeometry> = {};
/** v1.34 — what a flow carries, when it is not a plain packet: a person walking the call over (body and
 *  head, standing), a document (a flat sheet), a letter (an envelope). Shared geometry, made once. */
function carrierGeo(carrier: 'actor' | 'doc' | 'mail') {
  const key = 'carrier-' + carrier;
  if (!GEO[key]) {
    if (carrier === 'actor') {
      const body = new THREE.CylinderGeometry(.62, .9, 2.1, 12); body.translate(0, 1.05, 0);
      const head = new THREE.SphereGeometry(.72, 14, 10); head.translate(0, 2.75, 0);
      GEO[key] = mergeGeometries([body.toNonIndexed(), head.toNonIndexed()])!;
    } else if (carrier === 'doc') { GEO[key] = new THREE.BoxGeometry(1.7, .22, 2.2); GEO[key].translate(0, .6, 0); }
    else { GEO[key] = new THREE.BoxGeometry(2.2, .3, 1.5); GEO[key].translate(0, .6, 0); }
    SHARED.add(GEO[key]);
  }
  return GEO[key];
}

/** v1.34 — words over the simulation (drawn as DOM by the overlay): the call riding with a flow's
 *  leading packet, the answer travelling back, and the status chip where a call lands. */
export interface SimTag { key: string; x: number; y: number; z: number; text: string; kind: 'call' | 'reply' | 'status'; tone: 'ok' | 'fail' | 'queued' | 'info'; age: number; color: string }
/** A call that landed (or was stopped) a moment ago, for the event log. */
export interface SimEvent { key: string; flowId: string; from: string; to: string; text: string; status: string; tone: SimTag['tone']; age: number }

/** What a landed call says: the flow's own words, or a default from what happens on arrival. */
function arrivalStatus(flow: { onArrival?: string; arrivalText?: string }): { text: string; tone: SimTag['tone'] } | undefined {
  const tone: SimTag['tone'] = flow.onArrival === 'fail' ? 'fail' : flow.onArrival === 'enqueue' ? 'queued' : flow.onArrival === 'success' || flow.onArrival === 'reply' ? 'ok' : 'info';
  if (flow.arrivalText) return { text: flow.arrivalText, tone };
  if (flow.onArrival === 'success') return { text: '200 OK', tone };
  if (flow.onArrival === 'fail') return { text: t('Failed'), tone };
  if (flow.onArrival === 'enqueue') return { text: t('Queued'), tone };
  return undefined;
}

function packetGeo(kind: SimFlowKind) {
  const key = kind === 'response' || kind === 'invalidate' ? 'oct'
    : kind === 'write' || kind === 'message' ? 'box'
    : kind === 'error' ? 'tet'
    : kind === 'push' ? 'cone' : 'ball';
  if (!GEO[key]) {
    GEO[key] = key === 'oct' ? new THREE.OctahedronGeometry(1, 0)
      : key === 'box' ? new THREE.BoxGeometry(1.5, 1.5, 1.5)
      : key === 'tet' ? new THREE.TetrahedronGeometry(1.25, 0)
      : key === 'cone' ? new THREE.ConeGeometry(1, 1.9, 10)
      : new THREE.SphereGeometry(1, 14, 10);
    SHARED.add(GEO[key]);
  }
  return GEO[key];
}

/** v1.32.1 — a glow around a block's footprint that spreads the same distance on every side.
 *  (It used to be a round spot stretched to the block's size × 2.1: a long flat block got a long
 *  thin oval reaching far out at its ends and hardly past its sides.) The plane is the footprint plus
 *  `margin` on each side; the shader measures each point's distance to the rounded footprint and fades
 *  over the margin, so the falloff is even all round, and the plane turns with the block. */
/* (the uniforms are halfSize and corner: `half` is reserved in GLSL ES and `round` is a built-in) */
function haloMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { color: { value: new THREE.Color() }, opacity: { value: .5 }, halfSize: { value: new THREE.Vector2(1, 1) }, margin: { value: .5 }, corner: { value: .1 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 color; uniform float opacity; uniform vec2 halfSize; uniform float margin; uniform float corner; varying vec2 vUv;
      void main() {
        vec2 full = halfSize + vec2(margin);
        vec2 p = (vUv - .5) * 2. * full;
        vec2 q = abs(p) - halfSize + vec2(corner);
        float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - corner; // < 0 inside the footprint
        float k = clamp(d / margin, 0., 1.);
        float a = pow(1. - k, 1.7);
        if (a <= .002) discard;
        gl_FragColor = vec4(color, opacity * a);
      }`,
  });
}

class Pool<T extends THREE.Object3D> {
  private items: T[] = [];
  private used = 0;
  constructor(private make: () => T, private parent: THREE.Object3D) {}
  take(): T {
    let it = this.items[this.used];
    if (!it) { it = this.make(); this.items.push(it); this.parent.add(it); }
    this.used++; it.visible = true;
    return it;
  }
  reset() { for (let i = 0; i < this.items.length; i++) this.items[i].visible = false; this.used = 0; }
  get size() { return this.items.length; }
  dispose() { for (const it of this.items) { this.parent.remove(it); const m = it as unknown as THREE.Mesh; if (m.material && !Array.isArray(m.material) && (m.material as THREE.ShaderMaterial).isShaderMaterial) m.material.dispose(); } this.items = []; this.used = 0; }
}

/** Every glowing line of a frame (focus outlines, the starting ring, connectors being drawn in)
 *  is one short cylinder; they are drawn as one instanced mesh per colour, so a frame with a few
 *  hundred of them costs a handful of draw calls instead of hundreds (v1.31.1). */
class SegBatch {
  private batches = new Map<THREE.Material, { mesh: THREE.InstancedMesh; n: number }>();
  constructor(private geo: THREE.BufferGeometry, private parent: THREE.Object3D) {}
  add(mat: THREE.Material, m: THREE.Matrix4) {
    let b = this.batches.get(mat);
    if (!b || b.n >= b.mesh.instanceMatrix.count) b = this.grow(mat, b);
    b.mesh.setMatrixAt(b.n++, m);
  }
  private grow(mat: THREE.Material, old?: { mesh: THREE.InstancedMesh; n: number }) {
    const mesh = new THREE.InstancedMesh(this.geo, mat, old ? old.mesh.instanceMatrix.count * 2 : 256);
    mesh.renderOrder = 999991;
    mesh.frustumCulled = false; // the bounds of the shared unit cylinder say nothing about where the lines are
    if (old) {
      (mesh.instanceMatrix.array as Float32Array).set(old.mesh.instanceMatrix.array as Float32Array);
      this.parent.remove(old.mesh); old.mesh.dispose();
    }
    this.parent.add(mesh);
    const b = { mesh, n: old?.n ?? 0 };
    this.batches.set(mat, b);
    return b;
  }
  /** what the frame added becomes visible */
  flush() { for (const b of this.batches.values()) { b.mesh.count = b.n; b.mesh.visible = b.n > 0; b.mesh.instanceMatrix.needsUpdate = true; } }
  reset() { for (const b of this.batches.values()) { b.n = 0; b.mesh.count = 0; b.mesh.visible = false; } }
  /** lines drawn this frame (for the measurements) */
  get drawn() { let n = 0; for (const b of this.batches.values()) n += b.n; return n; }
  get drawCalls() { let n = 0; for (const b of this.batches.values()) if (b.n) n++; return n; }
  dispose() { for (const b of this.batches.values()) { this.parent.remove(b.mesh); b.mesh.dispose(); } this.batches.clear(); }
}

const tmpDir = new THREE.Vector3(), tmpPos = new THREE.Vector3(), tmpScale = new THREE.Vector3(), tmpQuat = new THREE.Quaternion(), tmpMat = new THREE.Matrix4();

export class SimLayer {
  private root = new THREE.Group();
  private mats = new Map<string, THREE.MeshBasicMaterial>();
  private packets: Pool<THREE.Mesh>;
  private rings: Pool<THREE.Mesh>;
  private halos: Pool<THREE.Mesh>;
  private segs: SegBatch;
  private touchedNodes = new Set<SimNodeEntry>();
  private touchedEdges = new Set<SimEdgeEntry>();
  private savedColors = new Map<THREE.Material, THREE.Color>();
  private touchedLabels = new Set<HTMLElement>();
  /** live while a simulation is drawn; the renderer clears the layer when it turns off */
  active = false;
  /** the packets drawn in the last frame, for the legend and the measurements */
  lastPacketCount = 0;
  /** v1.34: this frame's tags and recent calls (read by the overlay) */
  tags: SimTag[] = [];
  events: SimEvent[] = [];
  private seg = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
  private ring = new THREE.RingGeometry(.78, 1, 40);
  private plane = new THREE.PlaneGeometry(1, 1);
  /** when each focused block got the focus, and when each block lost it (for the trace in and the fade out) */
  private focusSince = new Map<string, number>();
  private focusGone = new Map<string, number>();

  constructor(private host: SimHost) {
    this.root.name = 'simulation';
    this.root.renderOrder = 999990;
    host.scene.add(this.root);
    this.packets = new Pool(() => { const m = new THREE.Mesh(packetGeo('request'), this.mat(OK)); m.renderOrder = 999995; return m; }, this.root);
    this.rings = new Pool(() => { const m = new THREE.Mesh(this.ring, this.mat(OK, true)); m.rotation.x = -Math.PI / 2; m.renderOrder = 999992; return m; }, this.root);
    this.halos = new Pool(() => {
      const m = new THREE.Mesh(this.plane, haloMaterial());
      m.renderOrder = -1; return m;
    }, this.root);
    this.segs = new SegBatch(this.seg, this.root);
  }

  /** A material per colour; the ring ones are see-through and drawn over everything. */
  private mat(color: string, ring = false) {
    const key = color + (ring ? ':r' : '');
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthTest: !ring, depthWrite: false, side: THREE.DoubleSide });
      this.mats.set(key, m);
    }
    return m;
  }

  /** Put back what the last frame changed on the diagram's own blocks and connectors. */
  restore() {
    for (const n of this.touchedNodes) {
      n.group.visible = true; n.group.scale.setScalar(1);
      n.group.position.y = n.baseY; n.group.position.z = n.baseZ;
      if (n.label) n.label.visible = true;
      if (n.badge) n.badge.visible = true;
    }
    this.touchedNodes.clear();
    for (const e of this.touchedEdges) { e.group.visible = true; if (e.label) e.label.visible = true; }
    this.touchedEdges.clear();
    for (const [m, c] of this.savedColors) (m as THREE.MeshBasicMaterial).color.copy(c);
    this.savedColors.clear();
    for (const el of this.touchedLabels) el.style.removeProperty('opacity');
    this.touchedLabels.clear();
    this.packets.reset(); this.rings.reset(); this.halos.reset(); this.segs.reset();
  }

  clear() { this.restore(); this.active = false; this.lastPacketCount = 0; this.tags = []; this.events = []; this.focusSince.clear(); this.focusGone.clear(); }

  dispose() {
    this.clear();
    this.packets.dispose(); this.rings.dispose(); this.halos.dispose(); this.segs.dispose();
    for (const m of this.mats.values()) m.dispose();
    this.host.scene.remove(this.root);
  }

  /** true while a block is entering or leaving: its labels move with it and need laying out */
  labelsMoving = false;

  /** Draw the frame. Returns true while something on it moves, so the renderer keeps drawing. */
  update(rt: SimRuntime, now: number): boolean {
    this.labelsMoving = rt.frame.reveals.size > 0;
    this.active = true;
    const { frame } = rt;
    const pulse = rt.reduced ? .5 : .5 + .5 * Math.sin(now / 260);
    let moving = false;

    // --- blocks entering and leaving --------------------------------------------------
    for (const [id, reveal] of frame.reveals) {
      const n = this.host.node(id);
      if (!n) continue;
      moving = true;
      this.touchedNodes.add(n);
      if (reveal.kind === 'enter' && reveal.style === 'draw' && reveal.since < DRAW_MS) {
        // the block waits for its connectors to be drawn up to it
        n.group.visible = false;
        if (n.label) n.label.visible = false;
        if (n.badge) n.badge.visible = false;
        this.drawIncoming(id, rt, reveal.since / DRAW_MS);
        continue;
      }
      const since = reveal.kind === 'enter' && reveal.style === 'draw' ? reveal.since - DRAW_MS : reveal.since;
      const dur = reveal.kind === 'enter' ? APPEAR_MS : EXIT_MS;
      const p = rt.reduced ? (reveal.kind === 'enter' ? 1 : 0) : clamp01(since / dur);
      const style = reveal.style === 'draw' ? 'rise' : reveal.style;
      let lift = 0, scale = 1, ghost = 0, alpha = 1;
      if (reveal.kind === 'enter') {
        if (style === 'rise') { lift = (1 - easeOut(p)) * 46 * S - Math.sin(p * Math.PI) * 4 * S * (1 - p); ghost = (1 - clamp01(p * 1.6)) * .75; alpha = clamp01(p * 1.8); }
        else if (style === 'pop') { scale = .55 + .45 * easeOutBack(p); ghost = (1 - clamp01(p * 2)) * .5; alpha = clamp01(p * 2.2); }
        else if (style === 'fade') { ghost = (1 - easeOut(p)) * .9; alpha = .25 + .75 * easeOut(p); }
      } else {
        const q = easeOut(p);
        if (style === 'pop') scale = 1 - .45 * q; else { scale = 1 - .12 * q; lift = -q * 10 * S; }
        ghost = q * .9; alpha = 1 - q;
      }
      n.group.scale.setScalar(Math.max(.01, scale));
      if (this.host.mode() === '3d') n.group.position.y = n.baseY + lift; else n.group.position.z = n.baseZ - lift;
      if (ghost > .01) this.ghost(n.group, ghost);
      for (const o of [n.label, n.badge]) if (o) { o.element.style.opacity = alpha.toFixed(3); this.touchedLabels.add(o.element); }
    }

    // --- the outline around focused blocks, and the red halo under hot ones -----------
    // v1.32.1: an outline is traced round the block when it gets the focus (0.45 s) and fades when
    // it loses it (0.3 s), instead of switching on and off between two frames
    const nodeData = (id: string) => rt.page.nodes.find((x) => x.id === id);
    for (const id of frame.focusIds) if (!this.focusSince.has(id)) { this.focusSince.set(id, now); this.focusGone.delete(id); }
    for (const [id] of this.focusSince) if (!frame.focusIds.includes(id)) { this.focusSince.delete(id); this.focusGone.set(id, now); }
    const drawFocus = (id: string, enter: number, leave: number) => {
      if (frame.reveals.get(id)?.kind === 'exit') return;
      const n = this.host.node(id), at = this.host.rect(id), data = nodeData(id);
      if (!n || !at || !data || !n.group.visible) return;
      this.outline(n, data, at.r, at.angle, frame.focusColor, rt, pulse, enter, leave);
      this.halo(n, at.r, at.angle, frame.focusColor, (.22 + .1 * pulse) * easeOut(enter) * (1 - leave), 20);
    };
    for (const id of frame.focusIds) {
      const enter = rt.reduced ? 1 : clamp01((now - (this.focusSince.get(id) ?? now)) / FOCUS_IN_MS);
      drawFocus(id, enter, 0);
      if (!rt.reduced) moving = true;
    }
    for (const [id, since] of this.focusGone) {
      const leave = rt.reduced ? 1 : clamp01((now - since) / FOCUS_OUT_MS);
      if (leave >= 1) { this.focusGone.delete(id); continue; }
      drawFocus(id, 1, leave);
      moving = true;
    }
    for (const [id, overlay] of frame.nodes) {
      if (overlay.state !== 'hot' && overlay.state !== 'starting') continue;
      const n = this.host.node(id), at = this.host.rect(id), data = nodeData(id);
      if (!n || !at || !data || !n.group.visible) continue;
      // an even glow ~34 px round the block, breathing gently (it was a big oval reaching far past long blocks)
      if (overlay.state === 'hot') this.halo(n, at.r, at.angle, HOT, .5 + .14 * pulse, 34);
      else {
        // starting: a pale block (not ready yet) with a ring that keeps going round its foot
        if (!frame.reveals.has(id)) this.ghost(n.group, .32 - .1 * pulse);
        this.spinner(n, data, at.r, at.angle, rt.reduced ? 0 : now);
        this.halo(n, at.r, at.angle, STARTING, .32 + .1 * pulse, 26);
      }
      if (!rt.reduced) moving = true;
    }

    // --- packets ------------------------------------------------------------------------
    const routeEdges = routeEdgesOf(rt.page.edges);
    const state = (id: string): SimState | undefined => frame.nodes.get(id)?.state ?? (rt.docDown.has(id) ? 'down' : undefined);
    const line = (id: string): SimLine | undefined => frame.edges.get(id)?.line;
    let count = 0;
    const tags: SimTag[] = [], events: SimEvent[] = [];
    const nameOf = (id: string) => rt.page.nodes.find((n) => n.id === id)?.text.title || '?';
    const tmpV = new THREE.Vector3();
    for (const flow of frame.flows) {
      const route = resolveRoute(flow.route, routeEdges, flow.back);
      if (!route) continue;
      const geo = this.geometry(route);
      if (!geo) continue;
      const block = routeBlock(route, state, line);
      if (block === 'dead') continue;
      const blockD = block ? geo.offsets[block.hop] + geo.lengths[block.hop] * block.frac : undefined;
      const hot = !block && routeLandsHot(route, state);
      const speed = packetSpeed(flow);
      // reduced motion: packets step from place to place twice a second instead of gliding
      const elapsed = rt.reduced ? Math.floor(flow.elapsedMs / 500) * 500 : flow.elapsedMs;
      const end = (flow.endMs ?? frame.step!.durationMs) - (flow.startMs ?? 0);
      const dwellMs = hot ? HOT_DWELL_MS : 0;
      const list = schedulePackets({ elapsed, intervalMs: flow.intervalMs, speed, total: geo.total, blockD, dwellMs, emitUntil: end });
      const color = SIM_FLOW_STYLE[flow.kind].color;
      const carrier = flow.carrier && flow.carrier !== 'packet' ? flow.carrier : undefined;
      const status = arrivalStatus(flow);
      let lead: { d: number } | undefined;
      let landed: { age: number } | undefined;
      for (const p of list) {
        if (p.phase === 'travel' || p.phase === 'queued' || (p.phase === 'blocked' && p.age < 260)) {
          const m = this.packets.take();
          m.geometry = carrier ? carrierGeo(carrier) : packetGeo(flow.kind);
          m.material = this.mat(p.phase === 'blocked' ? FAIL : color);
          m.scale.setScalar((carrier === 'actor' ? 6.5 : carrier ? 6 : 5.2) * S);
          geo.at(p.d, m.position); m.position.y += (carrier ? 2 : 7) * S;
          // a person faces where they walk, and bobs a little; other things spin as before
          if (carrier === 'actor') { geo.at(Math.min(geo.total, p.d + 4), tmpV); m.rotation.y = Math.atan2(tmpV.x - m.position.x, tmpV.z - m.position.z); if (!rt.reduced) m.position.y += Math.abs(Math.sin(p.life / 120)) * 2.2 * S; }
          else if (!rt.reduced) m.rotation.y = p.life / 380;
          count++;
          if (p.phase === 'travel' && (!lead || p.d > lead.d)) lead = { d: p.d };
        }
        if ((p.phase === 'arrived' || p.phase === 'blocked') && p.age < 6000) {
          const stopped = p.phase === 'blocked';
          events.push({ key: `${flow.id}#${p.k}`, flowId: flow.id, from: nameOf(route.nodes[0]), to: nameOf(route.nodes[route.nodes.length - 1]),
            text: flow.label ?? t(SIM_FLOW_STYLE[flow.kind].label), status: stopped ? t('stopped') : status?.text ?? t('arrived'), tone: stopped ? 'fail' : status?.tone ?? 'info', age: p.age });
          if (p.phase === 'arrived' && (!landed || p.age < landed.age)) landed = { age: p.age };
        }
        if (p.phase === 'blocked') this.ringAt(geo, p.d, FAIL, p.age, rt.reduced);
        if (p.phase === 'arrived') {
          const kind = flow.onArrival ?? 'none';
          if (kind === 'success' || kind === 'reply') this.ringAt(geo, geo.total, OK, p.age, rt.reduced);
          else if (kind === 'fail') this.ringAt(geo, geo.total, FAIL, p.age, rt.reduced);
          else if (kind === 'enqueue') this.ringAt(geo, geo.total, QUEUED, p.age, rt.reduced);
        }
      }
      // the call's name rides over the leading packet; the answer pops up where it lands
      if (flow.label && lead) { geo.at(lead.d, tmpV); tags.push({ key: flow.id + ':call', x: tmpV.x, y: tmpV.y + (carrier === 'actor' ? 26 : 16) * S, z: tmpV.z, text: flow.label, kind: 'call', tone: 'info', age: 0, color }); }
      if (status && landed && landed.age < 1400) { geo.at(geo.total, tmpV); tags.push({ key: flow.id + ':status', x: tmpV.x, y: tmpV.y + 24 * S, z: tmpV.z, text: status.text, kind: 'status', tone: status.tone, age: landed.age, color }); }
      if (flow.onArrival === 'reply' && !block) {
        const back = this.geometry(route, true)!;
        const replies = schedulePackets({ elapsed: replyElapsed({ elapsed, speed, total: geo.total, dwellMs }), intervalMs: flow.intervalMs, speed, total: back.total, emitUntil: end });
        let replyLead: number | undefined;
        for (const p of replies) {
          if (p.phase !== 'travel') continue;
          const m = this.packets.take();
          m.geometry = packetGeo('response'); m.material = this.mat(SIM_FLOW_STYLE.response.color);
          m.scale.setScalar(5.2 * S); back.at(p.d, m.position); m.position.y += 7 * S;
          count++;
          if (replyLead === undefined || p.d > replyLead) replyLead = p.d;
        }
        if (flow.replyLabel && replyLead !== undefined) { back.at(replyLead, tmpV); tags.push({ key: flow.id + ':reply', x: tmpV.x, y: tmpV.y + 16 * S, z: tmpV.z, text: flow.replyLabel, kind: 'reply', tone: 'ok', age: 0, color: SIM_FLOW_STYLE.response.color }); }
      }
      if (list.length) moving = true;
    }
    this.lastPacketCount = count;
    this.tags = tags;
    events.sort((a, b) => a.age - b.age);
    this.events = events.slice(0, 12);
    this.segs.flush();
    return moving;
  }

  /** Lengths of the route's connectors and a way to turn a distance into a point on them. */
  private geometry(route: ResolvedRoute, reversed = false) {
    const hops = reversed ? [...route.hops].reverse().map((h) => ({ ...h, forward: !h.forward })) : route.hops;
    const entries = hops.map((h) => this.host.edge(h.edgeId));
    if (entries.some((e) => !e || !(e.len > 0))) return;
    const lengths = entries.map((e) => e!.len / S);
    const offsets: number[] = []; let total = 0;
    for (const l of lengths) { offsets.push(total); total += l; }
    const at = (d: number, out: THREE.Vector3) => {
      let i = 0; while (i < lengths.length - 1 && d > offsets[i] + lengths[i]) i++;
      const e = entries[i]!, local = Math.max(0, Math.min(lengths[i], d - offsets[i])) * S;
      const dist = hops[i].forward ? local : e.len - local;
      let j = 0; while (j < e.cum.length - 2 && e.cum[j + 1] < dist) j++;
      const seg = (e.cum[j + 1] - e.cum[j]) || 1;
      return out.copy(e.pts[j]).lerp(e.pts[j + 1] ?? e.pts[j], Math.max(0, Math.min(1, (dist - e.cum[j]) / seg)));
    };
    return { lengths, offsets, total, at };
  }

  private ringAt(geo: { at: (d: number, out: THREE.Vector3) => THREE.Vector3 }, d: number, color: string, age: number, reduced: boolean) {
    const r = this.rings.take();
    const t = clamp01(age / FX_MS);
    r.material = this.mat(color, true);
    (r.material as THREE.MeshBasicMaterial).opacity = reduced ? .7 : 1 - t;
    geo.at(d, r.position); r.position.y += 2 * S;
    r.scale.setScalar((reduced ? 14 : 6 + 20 * easeOut(t)) * S);
  }

  /** Fade a block's own colours toward the paper — a pale ghost, not a dark see-through one. */
  private ghost(group: THREE.Group, amount: number) {
    const paper = this.host.paper();
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh && !(o as THREE.Line).isLine) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of list) {
        const mm = m as THREE.MeshBasicMaterial;
        if (!mm?.color || SHARED.has(mm)) continue;
        if (!this.savedColors.has(mm)) this.savedColors.set(mm, mm.color.clone());
        mm.color.copy(this.savedColors.get(mm)!).lerp(paper, amount);
      }
    });
  }

  /** Where a footprint point lands in the scene, for a block at `r` turned by `angle` degrees. */
  private place(r: Rect, angle: number) {
    const cx = (r.x + r.width / 2) * S, cz = (r.y + r.height / 2) * S;
    const a = -angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    return (px: number, pz: number, y: number) => new THREE.Vector3(cx + (px * cos - pz * sin) * S, y, cz + (px * sin + pz * cos) * S);
  }

  /** A glowing line that follows the block's own outline (a cylinder gets ellipses, a hexagon six
   *  sides) at its foot and its top, joined by upright lines at its corners and at the left and
   *  right edges the camera sees. The lines are depth-tested: a block in front hides them. */
  private outline(n: SimNodeEntry, data: DiagramNode, r: Rect, angle: number, color: string, rt: SimRuntime, pulse: number, enter = 1, leave = 0) {
    const pts = footprint(data, 7);
    const at = this.place(r, angle);
    const y0 = n.baseY + .02, y1 = this.host.mode() === '3d' ? n.baseY + Math.max(.04, n.top) + 2 * S : y0;
    // entering: the line is traced round from the front corner and thickens; leaving: it thins away
    const grow = easeOut(enter), radius = (rt.reduced ? 1.6 : 1.3 + .9 * pulse) * S * (.35 + .65 * grow) * (1 - easeOut(leave));
    if (radius < .05 * S) return;
    const mat = this.mat(color);
    const N = pts.length, start = this.frontPoint(pts, angle);
    const loop = (y: number, part: number) => {
      const upto = part * N;
      for (let k = 0; k < N && k < upto; k++) {
        const i = (start + k) % N, p = pts[i], q = pts[(i + 1) % N];
        const f = Math.min(1, upto - k); // the segment being traced is drawn part of the way
        const a = at(p[0], p[1], y), b = at(q[0], q[1], y);
        this.segment(a, f < 1 ? b.sub(a).multiplyScalar(f).add(a) : b, radius, mat);
      }
    };
    const trace = easeOut(clamp01(enter / .8));
    loop(y1, trace);
    if (y1 === y0) return;
    loop(y0, trace);
    // the upright lines rise from the foot once most of the outline is there
    const rise = clamp01((enter - .45) / .55);
    if (rise > 0) for (const i of this.uprights(pts, angle)) this.segment(at(pts[i][0], pts[i][1], y0), at(pts[i][0], pts[i][1], y0 + (y1 - y0) * easeOut(rise)), radius * .8, mat);
  }

  /** The footprint point nearest the viewer: tracing starts there, so the first thing drawn is in sight. */
  private frontPoint(pts: [number, number][], angle: number) {
    const dir = this.host.viewDir(this.tmp);
    const a = angle * Math.PI / 180, vx = dir.x * Math.cos(a) + dir.z * Math.sin(a), vz = -dir.x * Math.sin(a) + dir.z * Math.cos(a);
    let best = 0, bd = Infinity;
    for (let i = 0; i < pts.length; i++) { const d = pts[i][0] * vx + pts[i][1] * vz; if (d < bd) { bd = d; best = i; } }
    return best;
  }

  /** Which footprint points get an upright line: real corners (a turn sharper than ~28°), and the
   *  two points furthest left and right as the camera looks at the block — its silhouette. */
  private uprights(pts: [number, number][], angle: number) {
    const out = new Set<number>();
    const N = pts.length;
    for (let i = 0; i < N; i++) {
      const a = pts[(i + N - 1) % N], b = pts[i], c = pts[(i + 1) % N];
      const u = Math.atan2(b[1] - a[1], b[0] - a[0]), v = Math.atan2(c[1] - b[1], c[0] - b[0]);
      let turn = Math.abs(v - u); if (turn > Math.PI) turn = 2 * Math.PI - turn;
      if (turn > .5) out.add(i);
    }
    // rounded boxes: one upright per rounded corner, where the corner bulges out the most
    if (out.size < 3) for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      let best = -Infinity, at = -1;
      for (let i = 0; i < N; i++) { const d = pts[i][0] * dx + pts[i][1] * dz; if (d > best) { best = d; at = i; } }
      const p = pts[at], w = Math.max(...pts.map((x) => Math.abs(x[0]))), h = Math.max(...pts.map((x) => Math.abs(x[1])));
      // only a true corner: near both the side and the end of the box (an ellipse has none)
      if (Math.abs(p[0]) > w * .8 && Math.abs(p[1]) > h * .8) out.add(at);
    }
    // the silhouette, from the camera's direction turned into the block's own frame
    const dir = this.host.viewDir(this.tmp);
    const a = angle * Math.PI / 180, vx = dir.x * Math.cos(a) + dir.z * Math.sin(a), vz = -dir.x * Math.sin(a) + dir.z * Math.cos(a);
    const px = -vz, pz = vx; // across the view
    let lo = 0, hi = 0;
    for (let i = 1; i < N; i++) {
      const d = pts[i][0] * px + pts[i][1] * pz;
      if (d < pts[lo][0] * px + pts[lo][1] * pz) lo = i;
      if (d > pts[hi][0] * px + pts[hi][1] * pz) hi = i;
    }
    // a silhouette point right next to a corner that already has its line would draw a double line
    for (const i of [lo, hi]) if (![...out].some((j) => Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) < 10)) out.add(i);
    return out;
  }
  private tmp = new THREE.Vector3();

  /** "Starting": three quarters of a ring around the block's foot, going round. */
  private spinner(n: SimNodeEntry, data: DiagramNode, r: Rect, angle: number, now: number) {
    const at = this.place(r, angle);
    const a = (data.transform.width / 2 + 17), b = (data.transform.height / 2 + 17);
    const y = n.baseY + .04, start = (now / 1000) * 2.6, span = Math.PI * 1.5, K = 26;
    const mat = this.mat(STARTING);
    let prev = at(Math.cos(start) * a, Math.sin(start) * b, y);
    for (let k = 1; k <= K; k++) {
      const t = start + (span * k) / K;
      const next = at(Math.cos(t) * a, Math.sin(t) * b, y);
      // thick at the head, thinner towards the tail, like a loading ring
      this.segment(prev, next, (1.4 + 1.6 * (k / K)) * S, mat);
      prev = next;
    }
  }

  /** A soft glow under a block, `margin` px past its footprint on every side, turned with it. */
  private halo(n: SimNodeEntry, r: Rect, angle: number, color: string, opacity: number, margin: number) {
    const h = this.halos.take();
    const u = (h.material as THREE.ShaderMaterial).uniforms;
    const hw = r.width / 2 * S, hh = r.height / 2 * S, m = margin * S;
    u.color.value.set(color); u.opacity.value = opacity;
    u.halfSize.value.set(hw, hh); u.margin.value = m; u.corner.value = Math.min(hw, hh, 10 * S);
    // just above whatever the block stands on (a pool, a zone), so that surface cannot cover it
    h.position.set((r.x + r.width / 2) * S, n.baseY + .6 * S, (r.y + r.height / 2) * S);
    h.rotation.set(-Math.PI / 2, 0, -angle * Math.PI / 180);
    h.scale.set(2 * (hw + m), 2 * (hh + m), 1);
  }

  private segment(a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material) {
    const dir = tmpDir.subVectors(b, a);
    const len = dir.length(); if (len < 1e-5) return;
    tmpPos.copy(a).addScaledVector(dir, .5);
    tmpQuat.setFromUnitVectors(UP, dir.multiplyScalar(1 / len));
    this.segs.add(mat, tmpMat.compose(tmpPos, tmpQuat, tmpScale.set(radius, len, radius)));
  }
  /** glowing lines drawn in the last frame, and the draw calls they took */
  get lineStats() { return { lines: this.segs.drawn, drawCalls: this.segs.drawCalls }; }

  /** "Draw" entrance: every connector that reaches the block is hidden and redrawn growing from
   *  its other end, so the line visibly travels to where the block is about to appear. */
  private drawIncoming(id: string, rt: SimRuntime, progress: number) {
    const p = rt.reduced ? 1 : easeOut(clamp01(progress));
    for (const e of rt.page.edges) {
      const toMe = e.target.nodeId === id, fromMe = e.source.nodeId === id;
      if (!toMe && !fromMe) continue;
      const entry = this.host.edge(e.id);
      if (!entry || !(entry.len > 0)) continue;
      entry.group.visible = false;
      if (entry.label) entry.label.visible = false;
      this.touchedEdges.add(entry);
      const mat = this.mat(e.style.color || '#6f6a5d');
      const radius = (e.style.width / 2 + .3) * S;
      // walk from the far end toward this block
      const reach = entry.len * p;
      const pts = toMe ? entry.pts : [...entry.pts].reverse();
      let walked = 0;
      for (let i = 0; i < pts.length - 1 && walked < reach; i++) {
        const seg = pts[i].distanceTo(pts[i + 1]);
        const end = Math.min(seg, reach - walked);
        const b = pts[i].clone().lerp(pts[i + 1], seg ? end / seg : 1);
        this.segment(pts[i], b, radius, mat);
        walked += seg;
      }
      // a bright head on the growing line
      const head = this.packets.take();
      head.geometry = packetGeo('request'); head.material = this.mat(e.style.color || '#6f6a5d');
      head.scale.setScalar(3.6 * S);
      const tmp = new THREE.Vector3();
      let w = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const seg = pts[i].distanceTo(pts[i + 1]);
        if (w + seg >= reach) { tmp.copy(pts[i]).lerp(pts[i + 1], seg ? (reach - w) / seg : 1); break; }
        w += seg; tmp.copy(pts[i + 1]);
      }
      head.position.copy(tmp);
    }
  }
}

const UP = new THREE.Vector3(0, 1, 0);
