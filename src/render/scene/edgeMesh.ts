/**
 * Connector meshes: the routed line (solid or dashed tubes), its arrow / entity-relationship heads,
 * its label, its flow packets, and the one InstancedMesh that draws every visible packet of a page.
 */
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { flowDirection } from '../../core/flow';
import { polyLength } from '../../core/routing';
import type { DiagramEdge, Id, Vec2 } from '../../core/types';
import { ER_HEADS } from '../../core/types';
import { S, SHARED, batchDetails } from '../shapes3d';
import { UP, type EdgeEntry, type RenderState } from './common';
import { ptAt } from './screenMath';

const segGeo = (() => { const g = new THREE.CylinderGeometry(1, 1, 1, 8); SHARED.add(g); return g; })();
const coneGeo = (() => { const g = new THREE.ConeGeometry(1, 1, 14); SHARED.add(g); return g; })();
const pktGeo = (() => { const g = new THREE.SphereGeometry(.1, 12, 10); SHARED.add(g); return g; })();

/** What the renderer knows about a connector's surroundings when it is built. */
export interface EdgeContext {
  /** a relationship of the hovered table (drawn thicker, teal) */
  lit: boolean;
  /** heights of the two ends in world units */
  ya: number; yb: number;
  /** the block the flow starts from is DOWN (asked only when the flow could run) */
  srcDown: () => boolean;
  /** the block the flow runs into is DOWN */
  down: boolean;
}

export function buildEdge(edgesG: THREE.Group, e: DiagramEdge, pts2: Vec2[], s: RenderState, sig: string, cx: EdgeContext): EdgeEntry {
  const g = new THREE.Group(); g.userData.edgeId = e.id;
  const sel = s.selection.has(e.id), lit = cx.lit;
  const color = sel ? '#5fae3f' : lit ? (s.dark ? '#3cc2b4' : '#0f8f86') : s.dark && e.style.color === '#2b2a27' ? '#ece6d8' : e.style.color;
  const m = new THREE.MeshBasicMaterial({ color, transparent: e.style.opacity < 1, opacity: e.style.opacity });
  const ya = cx.ya, yb = cx.yb;
  const total = polyLength(pts2) || 1;
  let acc = 0;
  const pts = pts2.map((p, i) => { if (i) acc += Math.hypot(p.x - pts2[i - 1].x, p.y - pts2[i - 1].y); return new THREE.Vector3(p.x * S, ya + (yb - ya) * (acc / total), p.y * S); });
  const r = (e.style.width / 2 + .3) * S * (sel ? 1.4 : lit ? 1.7 : 1);
  const n = pts.length;
  const seg = (a: THREE.Vector3, b: THREE.Vector3, rad: number, mat: THREE.Material) => {
    const d = new THREE.Vector3().subVectors(b, a), L = d.length(); if (L < 1e-4) return;
    const c = new THREE.Mesh(segGeo, mat); c.scale.set(rad, L, rad); c.position.copy(a).addScaledVector(d, .5); c.quaternion.setFromUnitVectors(UP, d.normalize()); g.add(c);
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
    for (let d = 0; d < len; d += dash + gap) { ptAt(L, cum, d, a); ptAt(L, cum, Math.min(len, d + dash), b); seg(a, b, r, m); }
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
      if (kind === 'diamond') { const l = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color })); o.add(l); }
      return;
    }
    const c = new THREE.Mesh(coneGeo, kind === 'triangle' ? new THREE.MeshBasicMaterial({ color: '#fbf8f1' }) : m);
    const k = headLen; c.scale.set(k * .42, k, k * .42); c.position.copy(tip).addScaledVector(dir, -k / 2); c.quaternion.setFromUnitVectors(UP, dir); g.add(c);
    if (kind === 'triangle') { const l = new THREE.LineSegments(new THREE.EdgesGeometry(coneGeo), new THREE.LineBasicMaterial({ color })); c.add(l); }
  };
  head(pts[n - 1], endDir, e.style.arrowEnd); head(pts[0], startDir, e.style.arrowStart);
  const pcum = [0]; for (let i = 1; i < pts.length; i++) pcum.push(pcum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const len = pcum[pcum.length - 1];
  let label: CSS2DObject | undefined;
  if (e.label) {
    const wrap = document.createElement('div'), el = document.createElement('div'); el.className = 'elbl'; el.textContent = e.label; wrap.appendChild(el);
    const o = new CSS2DObject(wrap); ptAt(pts, pcum, len / 2, o.position); g.add(o); label = o;
    if (s.mode === '3d') el.style.transformOrigin = '50% 50%';
  }
  // Packets are plain positions (their visibility, scale and place are set by the flow, the
  // timeline and setFlow). v1.33: one InstancedMesh for the whole page draws every visible packet
  // (drawPackets), coloured from this connector's packet material — kept on a hidden mesh in the
  // connector's group, so tints that walk the group's materials (timeline, simulation) still reach it.
  const packets: THREE.Object3D[] = [];
  // Timeline preview owns its tracked connectors while active. A page merely
  // containing a timeline must not disable ordinary connector animation.
  const flowOn = len > 0 && s.flow && e.style.flow && !cx.srcDown();
  const down = cx.down;
  const pm = new THREE.MeshBasicMaterial({ color: down ? '#e0533f' : color });
  const k = len > 0 ? Math.max(2, Math.min(8, Math.round(len / 2))) : 0;
  for (let i = 0; i < k; i++) { const p = new THREE.Object3D(); p.userData.baseScale = .6 + e.style.width * .15; p.scale.setScalar(p.userData.baseScale); p.visible = flowOn; p.userData.o = i / k; packets.push(p); }
  if (k) { const holder = new THREE.Mesh(pktGeo, pm); holder.visible = false; holder.userData.packets = true; g.add(holder); }
  // the line's own pieces (segments of one colour, dashes) are drawn as one batch per kind
  batchDetails(g, 2, false);
  edgesG.add(g);
  const entry: EdgeEntry = { sig, group: g, pts, cum: pcum, len, packets, pm: k ? pm : undefined, flow: flowOn, speed: e.style.flowSpeed, direction: flowDirection(e.style), label };
  return entry;
}

/** Every visible packet of the page, in one InstancedMesh (one draw call; it was one per connector).
 *  Returns the mesh to keep (a bigger one replaces `mesh` when the packets outgrow it). */
export function drawPackets(edges: Map<Id, EdgeEntry>, edgesG: THREE.Group, mesh: THREE.InstancedMesh | undefined, packetM: THREE.Matrix4): THREE.InstancedMesh | undefined {
  let n = 0;
  for (const e of edges.values()) if (e.pm && e.group.visible) for (const p of e.packets) if (p.visible) n++;
  if (!n && !mesh?.count) return mesh;
  if (!mesh || mesh.instanceMatrix.count < n) {
    if (mesh) { edgesG.remove(mesh); mesh.dispose(); }
    const cap = Math.max(64, 2 ** Math.ceil(Math.log2(n + 1)));
    mesh = new THREE.InstancedMesh(pktGeo, new THREE.MeshBasicMaterial({ color: '#ffffff' }), cap);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    mesh.frustumCulled = false; mesh.userData.packets = true;
    edgesG.add(mesh);
  }
  let i = 0;
  for (const e of edges.values()) {
    if (!e.pm || !e.group.visible) continue;
    let groupDone = false;
    for (const p of e.packets) {
      if (!p.visible) continue;
      if (!groupDone) { e.group.updateMatrix(); groupDone = true; }
      p.updateMatrix();
      mesh.setMatrixAt(i, packetM.multiplyMatrices(e.group.matrix, p.matrix));
      mesh.setColorAt(i, e.pm.color);
      i++;
    }
  }
  mesh.count = i;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}
