import { tableDividerVertices } from './tableLod';
import { visibleTableColumns, tableLayout } from '../core/tableLayout';
/**
 * Shape builders: DiagramNode → THREE.Group (isometric "paper model" look).
 * Geometry is built in node-local space: origin = node centre on the ground, +Y up,
 * plane x → three x, plane y (down) → three z. Units: three = px * S.
 */
import * as THREE from 'three';
import { iconPath, isSolidIcon } from '../core/icons';
import { shapeDef, type Geom } from '../core/shapes';
import { faceLabelLayout } from './faceLabel';
import type { DiagramDocument, DiagramNode } from '../core/types';

export const S = 1 / 40;

/* ---------------------------------------------------------------- art style
 * 'anime': cel-shaded candy colours, ink silhouettes, gleam stickers — the
 * isometric-anime look. 'paper': the previous soft illustrated style. */
let ANIME = true;
export const setArtStyle = (anime: boolean) => { ANIME = anime; };
export const isAnime = () => ANIME;
/** Large-page LOD: skip the decorative extras (ink shells, gleams, faces) so
 *  very big diagrams stay smooth; colors and cel shading are kept. */
let LITE = false;
export const setDetailLite = (lite: boolean) => { LITE = lite; };
const INK = '#2f2a33';
let toonTex: THREE.DataTexture | null = null;
/** 4-step luminance ramp: shadow / mid / lit / highlight — classic cel bands. */
function toonRamp() {
  if (!toonTex) {
    toonTex = new THREE.DataTexture(new Uint8Array([120, 172, 228, 255]), 4, 1, THREE.RedFormat);
    toonTex.minFilter = toonTex.magFilter = THREE.NearestFilter;
    toonTex.needsUpdate = true;
    SHARED.add(toonTex);
  }
  return toonTex;
}

const PAL = ['#7fb3f0', '#f4d47c', '#a9d98b', '#f29c9c', '#c9b6f2', '#f6b37f', '#7fd1c7'];

/* ---------------------------------------------------------------- shared caches (no per-frame allocation) */
const geoCache = new Map<string, THREE.BufferGeometry>();
const texCache = new Map<string, THREE.Texture>();
export const SHARED = new Set<object>();
function cachedGeo(key: string, make: () => THREE.BufferGeometry) {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); SHARED.add(g); }
  return g;
}

export function iconTexture(name: string, color: string): THREE.Texture | null {
  const d = iconPath(name); if (!d || typeof document === 'undefined') return null;
  const key = name + color;
  let t = texCache.get(key);
  if (t) return t;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  if (!x || typeof Path2D === 'undefined') return null;
  x.scale(128 / 24, 128 / 24); x.lineWidth = 1.8; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = color;
  const path = new Path2D(d);
  if (isSolidIcon(name)) { x.fillStyle = color; x.fill(path); } else x.stroke(path);
  t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  texCache.set(key, t); SHARED.add(t);
  return t;
}

const imgTex = new Map<string, THREE.Texture>();
/** Called when a picture finishes loading, so an idle canvas redraws once instead of polling. */
const textureListeners = new Set<() => void>();
export const onTextureReady = (cb: () => void) => { textureListeners.add(cb); return () => { textureListeners.delete(cb); }; };
function imageTexture(doc: DiagramDocument, id?: string) {
  // a picture still loading (stored by key since v1.15): drawn without it, redrawn once it is here
  if (!id || !doc.assets[id]?.dataUrl) return null;
  let t = imgTex.get(id);
  if (!t) { t = new THREE.TextureLoader().load(doc.assets[id].dataUrl, () => { for (const cb of textureListeners) cb(); }); t.colorSpace = THREE.SRGBColorSpace; imgTex.set(id, t); SHARED.add(t); }
  return t;
}

/* ---------------------------------------------------------------- 2D outlines (plane coords, centred) */
type P = [number, number];
export function outline(geom: Geom, w: number, h: number, r: number, poly?: [number, number][]): THREE.Shape {
  const s = new THREE.Shape();
  const pts = (arr: P[]) => { arr.forEach(([x, y], i) => (i ? s.lineTo(x, -y) : s.moveTo(x, -y))); s.closePath(); return s; };
  const hw = w / 2, hh = h / 2;
  switch (geom) {
    case 'poly': if (poly && poly.length > 2) return pts(poly.map(([px, py]) => [(px - .5) * w, (py - .5) * h] as P)); break;
    case 'diamond': return pts([[0, -hh], [hw, 0], [0, hh], [-hw, 0]]);
    case 'hexagon': return pts([[-hw / 2, -hh], [hw / 2, -hh], [hw, 0], [hw / 2, hh], [-hw / 2, hh], [-hw, 0]]);
    case 'triangle': return pts([[0, -hh], [hw, hh], [-hw, hh]]);
    case 'parallelogram': return pts([[-hw + w * .18, -hh], [hw, -hh], [hw - w * .18, hh], [-hw, hh]]);
    case 'arrow': return pts([[-hw, -hh * .4], [hw * .2, -hh * .4], [hw * .2, -hh], [hw, 0], [hw * .2, hh], [hw * .2, hh * .4], [-hw, hh * .4]]);
    case 'note': { const f = Math.min(14 * S, w * .2); return pts([[-hw, -hh], [hw - f, -hh], [hw, -hh + f], [hw, hh], [-hw, hh]]); }
    case 'ellipse': { s.absellipse(0, 0, hw, hh, 0, Math.PI * 2, false, 0); return s; }
    case 'ring': {
      // the band is a quarter of the radius wide, at least a few pixels
      const band = Math.max(.12, Math.min(hw, hh) * .26);
      s.absellipse(0, 0, hw, hh, 0, Math.PI * 2, false, 0);
      const hole = new THREE.Path();
      hole.absellipse(0, 0, Math.max(.01, hw - band), Math.max(.01, hh - band), 0, Math.PI * 2, true, 0);
      s.holes.push(hole);
      return s;
    }
    case 'pill': r = Math.min(hw, hh); break;
    case 'document': {
      // three-space coordinates (plane y = -shape y): straight top edge, wavy bottom edge
      const d = new THREE.Shape(); d.moveTo(-hw, hh); d.lineTo(hw, hh); d.lineTo(hw, -hh * .64);
      d.quadraticCurveTo(hw * .5, -hh * 1.2, 0, -hh * .7); d.quadraticCurveTo(-hw * .5, -hh * .2, -hw, -hh * .7); d.closePath(); return d;
    }
    case 'cloud': {
      const c = new THREE.Shape();
      c.moveTo(-hw * .6, -hh * .7);
      c.bezierCurveTo(-hw * 1.15, -hh * .7, -hw * 1.1, hh * .2, -hw * .55, hh * .15);
      c.bezierCurveTo(-hw * .55, hh * .95, hw * .15, hh * 1.05, hw * .25, hh * .45);
      c.bezierCurveTo(hw * .7, hh * .9, hw * 1.15, hh * .3, hw * .85, -hh * .1);
      c.bezierCurveTo(hw * 1.15, -hh * .6, hw * .6, -hh * .9, hw * .35, -hh * .7);
      c.closePath(); return c;
    }
  }
  // rounded rectangle
  r = Math.max(0, Math.min(r, hw, hh));
  s.moveTo(-hw + r, -hh); s.lineTo(hw - r, -hh); s.quadraticCurveTo(hw, -hh, hw, -hh + r); s.lineTo(hw, hh - r); s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh); s.quadraticCurveTo(-hw, hh, -hw, hh - r); s.lineTo(-hw, -hh + r); s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

/** v1.37.1: points per curve from the size of the outline's longest curve — a block's rounded corner (radius ≈ 0.15,
 *  arc ≈ 0.24) gets 4 instead of 12, a cloud or a large pill keeps 12. Every curve of an outline uses the same
 *  count, so it is set by the longest. A 1,000-block page went from ≈ 0.9 to ≈ 0.35 million triangles. */
let curveFloor = 3; // 12 while a sketch-style block is built: its pencil outline gets its wobble from many short edges
export function curveSegs(shape: THREE.Shape, max = 12): number {
  let len = 0;
  const all = [shape, ...shape.holes];
  for (const p of all) for (const c of p.curves) if (!(c instanceof THREE.LineCurve)) len = Math.max(len, c.getLength());
  return Math.max(Math.min(curveFloor, max), Math.min(max, Math.ceil(len * 16)));
}
function shapeGeo(shape: THREE.Shape) { return new THREE.ShapeGeometry(shape, curveSegs(shape)); }

function extrude(shape: THREE.Shape, depth: number, bevel = 0, curveSegments = curveSegs(shape)) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(depth - bevel * 2, 0.002), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments });
  if (bevel) g.translate(0, 0, bevel);
  g.rotateX(-Math.PI / 2);
  return g;
}

export interface BuildOpts { flat: boolean; doc: DiagramDocument; selected: boolean }
export interface Built { group: THREE.Group; top: number; hitHeight: number }

function material(n: DiagramNode, color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  const st = n.style;
  const transparent = st.opacity < 1 || st.fillOpacity < 1;
  const surface = st.surface === 'metal' ? { roughness: .32, metalness: .45 }
    : st.surface === 'satin' ? { roughness: .42, metalness: .08 } : { roughness: .68, metalness: 0 };
  const m = ANIME && st.surface !== 'metal'
    ? (new THREE.MeshToonMaterial({ color, gradientMap: toonRamp(), transparent, opacity: st.opacity * st.fillOpacity, depthWrite: !transparent, ...(extra as object) }) as unknown as THREE.MeshStandardMaterial)
    : new THREE.MeshStandardMaterial({ color, ...surface, flatShading: false, transparent, opacity: st.opacity * st.fillOpacity, depthWrite: !transparent, ...extra });
  if (st.glass) {
    // glass: see-through body, glossy where the material supports it
    m.transparent = true; m.opacity = Math.min(m.opacity, .5 * st.opacity); m.depthWrite = false;
    if ('roughness' in m) { m.roughness = .08; m.metalness = .12; }
  }
  if (st.lightResponse === 'unlit') { m.emissive.set(color); m.emissiveIntensity = .72; m.color.multiplyScalar(.28); }
  if (st.glow) { m.emissive = new THREE.Color(st.glowColor); m.emissiveIntensity = .35; }
  return m;
}

/** v1.37.1: outline edges by geometry content. EdgesGeometry hashes every vertex as a string and was the largest cost of
 *  building a page (≈ 250 ms of 1.8 s for 1,000 blocks); blocks of the same shape and size have the same outline, so
 *  the edge positions are kept (up to 512 shapes) and each block gets its own copy — a copy is a memcpy, and nothing
 *  shared has to outlive a block. */
const edgeCache = new Map<number, Float32Array>();
function geoHash(geo: THREE.BufferGeometry): number {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const u = new Uint32Array((pos.array as Float32Array).buffer, (pos.array as Float32Array).byteOffset, pos.count * pos.itemSize);
  let h = 2166136261 ^ u.length;
  for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619);
  const idx = geo.getIndex();
  if (idx) for (let i = 0; i < idx.count; i++) h = Math.imul(h ^ idx.getX(i), 16777619);
  return h >>> 0;
}
export function edgesOf(geo: THREE.BufferGeometry, threshold = 35): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!pos || !(pos.array instanceof Float32Array) || pos.itemSize !== 3 || (pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return new THREE.EdgesGeometry(geo, threshold);
  const key = (geoHash(geo) ^ Math.imul(threshold, 2654435761)) >>> 0;
  let arr = edgeCache.get(key);
  if (arr) { edgeCache.delete(key); edgeCache.set(key, arr); } // most recently used last
  else {
    const eg = new THREE.EdgesGeometry(geo, threshold);
    arr = (eg.getAttribute('position')?.array as Float32Array | undefined) ?? new Float32Array(0);
    eg.dispose();
    edgeCache.set(key, arr);
    if (edgeCache.size > 512) edgeCache.delete(edgeCache.keys().next().value!);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(arr.slice(), 3));
  return out;
}

function strokeLines(geo: THREE.BufferGeometry, n: DiagramNode, color?: string) {
  const st = n.style;
  if (!st.strokeEnabled) return null;
  const eg = edgesOf(geo, 35);
  // v1.37: a rounded outline can have no edge sharper than the threshold — nothing to draw then (an
  // empty line was still an object of its own on every frame, on large pages hundreds of them)
  if (!eg.getAttribute('position')?.count) { eg.dispose(); return null; }
  const col = color ?? (n.status === 'down' ? '#d8442f' : st.glow ? st.glowColor : st.stroke);
  const mat = st.strokeDash === 'solid'
    ? new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: Math.min(1, .45 + st.strokeWidth * .2) * st.opacity })
    : new THREE.LineDashedMaterial({ color: col, dashSize: st.strokeDash === 'dashed' ? 7 * S : 1.5 * S, gapSize: 5 * S, transparent: true, opacity: .85 * st.opacity });
  if (st.sketch && 'opacity' in mat) mat.opacity = Math.min(1, mat.opacity + .25);
  const l = new THREE.LineSegments(st.sketch ? sketchy(eg) : eg, mat);
  if (st.strokeDash !== 'solid') l.computeLineDistances();
  return l;
}

/** Hand-drawn look: every edge drawn twice, each copy nudged by a small deterministic wobble. */
function sketchy(eg: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = eg.getAttribute('position'); if (!src) return eg;
  const PASSES = 3;
  const out = new Float32Array(src.count * 3 * PASSES);
  // pen overshoot: each pass nudges both ends of every edge by a few px, like a quick hand-drawn line
  const j = (i: number, k: number) => (Math.sin(i * 12.9898 + k * 78.233) * 43758.5453 % 1) * 3.6 * S;
  for (let pass = 0; pass < PASSES; pass++) for (let i = 0; i < src.count; i++) {
    const o = (pass * src.count + i) * 3;
    out[o] = src.getX(i) + j(i, pass * 3 + 1); out[o + 1] = src.getY(i) + j(i, pass * 3 + 2) * .25; out[o + 2] = src.getZ(i) + j(i, pass * 3 + 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  eg.dispose();
  return g;
}

/** Rough.js-style hachure: diagonal pencil strokes in the shape's colour on white paper. */
function hachureTexture(color: string): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const key = 'hachure' + color;
  const hit = texCache.get(key); if (hit) return hit;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'); if (!x) return null;
  x.fillStyle = '#fffdf8'; x.fillRect(0, 0, 128, 128);
  x.strokeStyle = color; x.lineWidth = 3.2; x.lineCap = 'round'; x.globalAlpha = .9;
  for (let i = -128; i < 256; i += 18) {
    x.beginPath();
    // slightly bent strokes so the fill does not look machine-ruled
    x.moveTo(i, 128); x.quadraticCurveTo(i + 64 + ((i * 7) % 5), 64 + ((i * 13) % 7), i + 128, 0);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  texCache.set(key, t); SHARED.add(t);
  return t;
}

/** Top-face decal for icon shapes. */
function iconDecal(name: string, color: string, size: number, x: number, z: number, y: number) {
  const t = iconTexture(name, color); if (!t) return null;
  const m = new THREE.Mesh(cachedGeo('decal', () => new THREE.PlaneGeometry(1, 1)), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.scale.set(size, size, 1); m.position.set(x, y + .004, z); m.renderOrder = 2;
  m.userData.isIcon = true;
  return m;
}

function modelCount(value: number | undefined, fallback: number, min: number, max: number) {
  return value != null && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

export function buildNode(n: DiagramNode, o: BuildOpts): Built {
  curveFloor = n.style.sketch ? 12 : 3;
  try { return buildNodeInner(n, o); } finally { curveFloor = 3; }
}
function buildNodeInner(n: DiagramNode, o: BuildOpts): Built {
  const def = shapeDef(n.type);
  const g = new THREE.Group();
  const w = n.transform.width * S, h = n.transform.height * S;
  const flat = o.flat;
  let depth = n.kind === 'group' ? 0 : Math.max(.002, n.transform.depth * S);
  if (flat) depth = Math.min(depth, .02);
  if (n.kind === 'container' || n.kind === 'swimlane') depth = Math.max(depth, .02);
  const fill = n.status === 'down' ? '#bdb6aa' : n.style.fillEnabled ? n.style.fill : '#ffffff';
  const r = n.style.radius * S;
  const add = (m: THREE.Object3D) => { g.add(m); return m; };
  const mesh = (geo: THREE.BufferGeometry, color = fill, outlineIt = true, extra?: Partial<THREE.MeshStandardMaterialParameters>) => {
    // Extruded paper-cut shapes get a bright pastel face and a gently darker
    // side, instead of one uniformly shaded slab.
    const top = material(n, color, extra);
    // anime shadows lean violet; paper shadows stay warm graphite
    const side = geo instanceof THREE.ExtrudeGeometry
      ? material(n, new THREE.Color(color).lerp(new THREE.Color(ANIME ? '#6f6396' : '#686368'), ANIME ? .28 : .19).getStyle(), extra)
      : undefined;
    if (side) top.color.lerp(new THREE.Color(ANIME ? '#ffffff' : '#fffdf7'), ANIME ? .2 : .15);
    const m = new THREE.Mesh(geo, side ? [top, side] : top);
    if (!n.style.fillEnabled && n.kind !== 'container') for (const part of side ? [top, side] : [top]) { part.transparent = true; part.opacity = .06; }
    m.castShadow = n.style.shadow && !flat; m.receiveShadow = true;
    if (outlineIt) { const l = strokeLines(geo, n); if (l) m.add(l); }
    // ink silhouette: a back-face shell a few px larger — the anime contour line
    if (ANIME && !LITE && !flat && !n.style.sketch && n.style.fillEnabled && n.kind !== 'container' && n.kind !== 'swimlane' && depth > .12) {
      geo.computeBoundingBox?.();
      const bb = geo.boundingBox;
      if (bb) {
        const sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z;
        if (sx > .2 && sz > .2) {
          const t = Math.min(1.1 * S, sx * .04, sz * .04);
          const shell = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: INK, side: THREE.BackSide, transparent: true, opacity: .7 * n.style.opacity }));
          const kx = 1 + (2 * t) / sx, ky = 1 + t / Math.max(sy, .05), kz = 1 + (2 * t) / sz;
          shell.scale.set(kx, ky, kz);
          // grow around the part's own centre (queue segments, offset parts) — not around the shape origin,
          // which pushed the contour out to one side as a thick black slab
          const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
          shell.position.set(cx * (1 - kx), bb.min.y * (1 - ky), cz * (1 - kz));
          m.add(shell);
        }
      }
    }
    return add(m) as THREE.Mesh;
  };
  let top = depth;
  const geom: Geom = n.kind === 'group' ? 'text' : def.geom;
  switch (geom) {
    case 'cylinder': {
      const geo = new THREE.CylinderGeometry(.5, .5, 1, 32); geo.translate(0, .5, 0); geo.scale(w, depth, h); // v1.37.1: 40 → 32 sides
      mesh(geo);
      if (!flat && depth > .3) {
        const rings = modelCount(n.detailCount, 2, 0, 8);
        const heights = n.detailCount == null ? [.38, .72] : Array.from({ length: rings }, (_, i) => (i + 1) / (rings + 1));
        for (const k of heights) {
          const ring = new THREE.Mesh(cachedGeo('ring', () => new THREE.TorusGeometry(.5, .012, 4, 32)), new THREE.MeshBasicMaterial({ color: new THREE.Color(fill).multiplyScalar(.72) }));
          ring.rotation.x = Math.PI / 2;
          ring.scale.set(w * 1.005, h * 1.005, 1);
          ring.position.y = depth * k;
          add(ring);
        }
      }
      break;
    }
    case 'sphere': { const geo = new THREE.SphereGeometry(.5, 24, 16); geo.scale(w, depth, h); geo.translate(0, depth / 2, 0); mesh(geo, fill, false); break; }
    case 'cone': { const geo = new THREE.ConeGeometry(.5, 1, 32); geo.translate(0, .5, 0); geo.scale(w, depth, h); mesh(geo); break; }
    case 'pyramid': { const geo = new THREE.ConeGeometry(.5 * Math.SQRT2, 1, 4); geo.rotateY(Math.PI / 4); geo.translate(0, .5, 0); geo.scale(w, depth, h); mesh(geo); break; }
    case 'actor': {
      const base = new THREE.CylinderGeometry(.5, .5, .06, 28); base.scale(w, 1, h); base.translate(0, .03, 0); mesh(base, '#efe7d8');
      const bodyH = flat ? .01 : Math.max(.01, depth - .06 - w * .34), body = new THREE.CylinderGeometry(w * .2, w * .28, bodyH, 18); body.translate(0, .06 + bodyH / 2, 0); mesh(body, fill, false);
      const headY = .06 + bodyH + w * .16;
      const head = new THREE.SphereGeometry(w * .18, 16, 12); head.translate(0, headY, 0); mesh(head, new THREE.Color(fill).multiplyScalar(1.08).getStyle(), false);
      if (ANIME && !LITE && !flat) {
        // tiny face: two ink eyes and blush dots, so people read as characters
        const dot = (x: number, y: number, z: number, size: number, color: string) => {
          const d = new THREE.Mesh(cachedGeo('eye', () => new THREE.SphereGeometry(1, 8, 6)), new THREE.MeshBasicMaterial({ color }));
          d.scale.setScalar(size); d.position.set(x, y, z); add(d);
        };
        dot(-w * .065, headY + w * .03, w * .155, w * .022, INK);
        dot(w * .065, headY + w * .03, w * .155, w * .022, INK);
        dot(-w * .12, headY - w * .02, w * .13, w * .02, '#f6a1b0');
        dot(w * .12, headY - w * .02, w * .13, w * .02, '#f6a1b0');
      }
      top = .06 + bodyH + w * .34; break;
    }
    case 'crowd': {
      const plate = new THREE.BoxGeometry(w, .14, h); plate.translate(0, .07, 0); mesh(plate);
      const N = Math.min(60, n.count ?? 24), R = 3, C = Math.ceil(N / R), sp = Math.min(w / (C + .5), h / (R + .5));
      const bodyG = cachedGeo('crowdBody', () => new THREE.CylinderGeometry(.075, .1, .27, 8)), headG = cachedGeo('crowdHead', () => new THREE.SphereGeometry(.085, 10, 8));
      if (!flat) for (let i = 0; i < N; i++) {
        const row = i % R, col = Math.floor(i / R), x = (col - (C - 1) / 2) * sp, z = (row - (R - 1) / 2) * sp, c = PAL[(i * 5) % PAL.length];
        const b = new THREE.Mesh(bodyG, new THREE.MeshStandardMaterial({ color: c, flatShading: true })); b.position.set(x, .275, z); b.castShadow = true; add(b);
        const hd = new THREE.Mesh(headG, new THREE.MeshStandardMaterial({ color: c, flatShading: true })); hd.position.set(x, .5, z); add(hd);
      }
      top = flat ? .14 : .6; break;
    }
    case 'server': {
      mesh(extrude(outline('box', w, h, Math.min(r, .08)), depth));
      if (!flat) { const slots = modelCount(n.detailCount, Math.max(2, Math.min(6, Math.round(depth / .45))), 0, 12); for (let i = 0; i < slots; i++) { const sl = new THREE.Mesh(cachedGeo('slot', () => new THREE.BoxGeometry(1, 1, 1)), new THREE.MeshStandardMaterial({ color: '#fbf8f1' })); sl.scale.set(w * .7, depth / (slots * 3.2), .02); sl.position.set(0, depth * (i + .5) / slots, h / 2 + .01); add(sl); } }
      break;
    }
    case 'ring': {
      // a smooth band: a whole ellipse is one curve, so it needs many more segments than a corner
      mesh(extrude(outline('ring', w, h, 0), depth, 0, 72));
      break;
    }
    case 'queue': {
      const k = modelCount(n.detailCount, 4, 1, 12), gap = Math.min(w * .03, w / k / 3), cw = (w - gap * (k - 1)) / k;
      for (let i = 0; i < k; i++) { const geo = extrude(outline('box', cw, h, .04), depth); geo.translate(-w / 2 + cw / 2 + i * (cw + gap), 0, 0); mesh(geo, i % 2 ? new THREE.Color(fill).multiplyScalar(.92).getStyle() : fill); }
      break;
    }
    case 'container': case 'swimlane': {
      const geo = extrude(outline('box', w, h, Math.min(r, w / 4, h / 4)), Math.max(depth, .02));
      const m = mesh(geo, fill, false);
      m.castShadow = false;
      // dashed or solid frame border on top edge
      const border = strokeLines(shapeGeo(outline('box', w, h, Math.min(r, w / 4, h / 4))).rotateX(-Math.PI / 2).translate(0, depth + .004, 0), n);
      if (border) add(border);
      if (geom === 'swimlane' && n.lanes) {
        let off = 0;
        for (const l of n.lanes.slice(0, -1)) { off += l.size * S; const ln = new THREE.Mesh(cachedGeo('slot', () => new THREE.BoxGeometry(1, 1, 1)), new THREE.MeshBasicMaterial({ color: n.style.stroke })); if (n.lanesVertical) { ln.scale.set(.02, .01, h); ln.position.set(-w / 2 + off, depth + .006, 0); } else { ln.scale.set(w, .01, .02); ln.position.set(0, depth + .006, -h / 2 + off); } add(ln); }
        const head = new THREE.Mesh(cachedGeo('slot', () => new THREE.BoxGeometry(1, 1, 1)), new THREE.MeshBasicMaterial({ color: n.style.stroke })); if (n.lanesVertical) { head.scale.set(w, .01, .02); head.position.set(0, depth + .006, -h / 2 + 28 * S); } else { head.scale.set(.02, .01, h); head.position.set(-w / 2 + 28 * S, depth + .006, 0); } add(head);
      }
      break;
    }
    case 'table': {
      mesh(extrude(outline('box', w, h, Math.min(r, .15)), depth));
      const rows = visibleTableColumns(n).length;
      const { header, row } = tableLayout(n.transform.height, rows);
      const hdr = new THREE.Mesh(cachedGeo('slot', () => new THREE.BoxGeometry(1, 1, 1)), new THREE.MeshStandardMaterial({ color: n.style.stroke === '#2b2a27' ? '#ece6fa' : n.style.stroke, flatShading: true }));
      hdr.scale.set(w * .98, .01, header * S);
      hdr.position.set(0, depth + .005, -h / 2 + header * S / 2);
      add(hdr);
      if (rows > 1) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(tableDividerVertices(w, h, header * S, row * S, rows, depth + .0085), 3));
        const lines = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#dcd3c2' }));
        lines.name = 'table-row-detail';
        add(lines);
      }
      break;
    }
    case 'image': {
      const t = imageTexture(o.doc, n.assetId);
      const geo = new THREE.BoxGeometry(w, Math.max(depth, .02), h); geo.translate(0, Math.max(depth, .02) / 2, 0);
      const side = material(n, '#e8e2d6');
      const m = new THREE.Mesh(geo, [side, side, t ? new THREE.MeshBasicMaterial({ map: t, transparent: n.style.opacity < 1, opacity: n.style.opacity }) : side, side, side, side]);
      m.castShadow = n.style.shadow && !flat; add(m); const l = strokeLines(geo, n); if (l) m.add(l);
      break;
    }
    case 'lifeline': {
      // a dashed line down the middle, plus an invisible strip to click and attach connectors to
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, .02, -h / 2), new THREE.Vector3(0, .02, h / 2)]),
        new THREE.LineDashedMaterial({ color: n.style.stroke, dashSize: 8 * S, gapSize: 6 * S, transparent: true, opacity: .9 * n.style.opacity }));
      line.computeLineDistances(); add(line);
      const hit = new THREE.Mesh(cachedGeo('decal', () => new THREE.PlaneGeometry(1, 1)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
      hit.rotation.x = -Math.PI / 2; hit.scale.set(Math.max(w, 12 * S), h, 1); hit.position.y = .002; add(hit);
      top = .03; depth = .03;
      break;
    }
    case 'text': {
      // invisible hit/selection plane
      const m = new THREE.Mesh(cachedGeo('decal', () => new THREE.PlaneGeometry(1, 1)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.scale.set(w, h, 1); m.position.y = .002; add(m); top = .004; depth = .004;
      break;
    }
    case 'poly': { if (n.type === 'freehand') {
      const points = (n.customPoints ?? []).map(([x, y]) => new THREE.Vector3((x - .5) * w, .025, (y - .5) * h));
      if (points.length >= 2) {
        const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.min(320, Math.max(8, points.length * 2)), Math.max(.012, n.style.strokeWidth * S / 2), 5, false), new THREE.MeshBasicMaterial({ color: n.style.stroke, transparent: true, opacity: n.style.opacity }));
        add(tube);
      }
      const hit = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }));
      hit.rotation.x = -Math.PI / 2; hit.position.y = .001; add(hit);
      top = .04;
      break;
    }
      const bevel = flat ? 0 : Math.min(Math.max(0, Number(n.style.bevel) || 0) * S, depth / 3, w / 12, h / 12);
      mesh(extrude(outline('poly', w - bevel * 2, h - bevel * 2, r, n.customPoints ?? def.poly), depth, bevel));
      break;
    }
    default: {
      const ggeo = geom === 'box' ? 'box' : geom === 'card' ? 'box' : geom;
      const canRound = geom === 'box' || geom === 'card' || geom === 'pill';
      const corner = n.style.rounded === false ? 0 : n.style.rounded && !canRound ? Math.max(r, Math.min(w, h) * .13) : canRound ? Math.max(r, Math.min(w, h) * .13) : r;
      // a bevel on a sharp corner sticks out as spikes (the dark triangles at the corners): only round corners get one
      const bevel = flat || corner < 2 * S || n.style.sketch ? 0 : Math.min(Math.max(0, Number(n.style.bevel ?? (canRound ? (ANIME ? 6 : 4) : 0))) * S, depth / 3, w / 12, h / 12, corner * .8);
      // In the top-down view, draw a quiet offset silhouette directly under
      // each card. This supplies a soft illustrated shadow even without 3D
      // lighting, while leaving the node's geometry and ports untouched.
      if (canRound && flat && n.style.shadow && n.style.fillEnabled && n.status !== 'down') {
        const shadowGeo = shapeGeo(outline(ggeo as Geom, w, h, corner))
          .rotateX(-Math.PI / 2).translate(.075, .001, .085);
        const shadow = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({
          color: '#596b67', transparent: true, opacity: .17 * n.style.opacity,
          depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
        }));
        add(shadow);
      }
      mesh(extrude(outline(ggeo as Geom, w - bevel * 2, h - bevel * 2, corner, n.customPoints ?? def.poly), depth, bevel));
      if (canRound && n.style.fillEnabled && n.status !== 'down') {
        const inset = Math.min(.12, Math.min(w, h) * .12);
        const faceShape = outline(ggeo as Geom, Math.max(.02, w - bevel * 2 - inset), Math.max(.02, h - bevel * 2 - inset), Math.max(0, corner - inset / 2));
        const faceGeo = shapeGeo(faceShape).rotateX(-Math.PI / 2).translate(0, depth + .002, 0);
        if (n.style.sketch) {
          // sketch: pencil hachure in the fill colour on a paper-white face
          const tex = hachureTexture(n.style.fill);
          add(new THREE.Mesh(faceGeo, new THREE.MeshBasicMaterial({ map: tex, color: '#ffffff', transparent: true, opacity: n.style.opacity, depthWrite: false })));
        } else {
          // a soft lighter face; no gleam stripes, rim lines or side lip (they read as stray white bars and lines)
          add(new THREE.Mesh(faceGeo, new THREE.MeshBasicMaterial({ color: '#fffdf7', transparent: true, opacity: .1 * n.style.opacity, depthWrite: false })));
        }
      }
    }
  }
  // "multiple": two copies of the body stacked behind, offset up and to the right.
  // Copied BEFORE the icon decal is added: only the front block carries the icon.
  if (n.style.multiple && n.kind !== 'group' && n.kind !== 'text' && n.kind !== 'container' && n.kind !== 'swimlane') {
    const body = g.children.filter((c) => (c as THREE.Mesh).isMesh);
    for (const k of [2, 1]) for (const c of body) {
      const copy = c.clone();
      copy.position.x += 8 * S * k; copy.position.z -= 8 * S * k;
      copy.renderOrder = -k;
      g.add(copy);
    }
  }
  // icon decal on the top face (moved / resized by hand when the user did so: iconOffsetX/Y, iconScale)
  const iconScale = Math.max(.3, Math.min(4, n.iconScale ?? 1));
  const iconAt = (name: string, color: string, size: number, x: number, z: number, y: number) =>
    iconDecal(name, color, size * iconScale, x + (n.iconOffsetX ?? 0) * S, z + (n.iconOffsetY ?? 0) * S, y);
  if (n.icon && n.kind !== 'group' && n.kind !== 'text' && n.kind !== 'table' && geom !== 'crowd' && geom !== 'actor') {
    const inside = n.textStyle.position === 'inside' && (n.text.title || n.text.subtitle);
    const iconColor = n.style.stroke && n.style.stroke !== '#2b2a27' ? n.style.stroke : '#2b2a27';
    if (inside) {
      const face = faceLabelLayout(geom, n.transform.width, n.transform.height, true, n.customPoints ?? def.poly);
      if (face.icon) {
        const d = iconAt(n.icon, iconColor, face.icon.size * S,
          (face.icon.x - n.transform.width / 2) * S, (face.icon.y - n.transform.height / 2) * S, top);
        if (d) add(d);
      }
    } else if (n.kind === 'container' || n.kind === 'swimlane') {
      const d = iconAt(n.icon, iconColor, 18 * S, -w / 2 + 20 * S, -h / 2 + 18 * S, top); if (d) add(d);
    } else if (inside && w > 100 * S) {
      const sz = Math.min(h * .55, 28 * S); const d = iconAt(n.icon, iconColor, sz, -w / 2 + 14 * S + sz / 2, 0, top); if (d) add(d);
    } else {
      const sz = Math.min(w, h) * .45; const d = iconAt(n.icon, iconColor, sz, 0, 0, top); if (d) add(d);
    }
  }
  if (n.status === 'down' && !flat) for (const a of [Math.PI / 4, -Math.PI / 4]) { const x = new THREE.Mesh(cachedGeo('slot', () => new THREE.BoxGeometry(1, 1, 1)), new THREE.MeshBasicMaterial({ color: '#e0533f' })); x.scale.set(Math.min(w, h) * .9, .03, .12); x.position.y = top + .03; x.rotation.y = a; add(x); }
  batchDetails(g);
  return { group: g, top, hitHeight: Math.max(top, .05) };
}

/** Small repeated parts (people in a crowd, server slots, cylinder rings, faces) are built as one
 *  mesh each, on a shared geometry. Parts that also look the same — same geometry, same material
 *  settings and colour, same shadow and draw order — are drawn together as one InstancedMesh: one
 *  draw call (and one shadow draw) instead of one per part. They keep their own material, so effects
 *  that tint a block's materials (ghost, spotlight, alert) still see exactly the colours they did.
 *  The block's body (first child, unless keepFirst is off) and anything with children, a texture or user
 *  data stay as they are. Connectors use it too, for the pieces of their line. */
export function batchDetails(g: THREE.Group, min = 2, keepFirst = true) {
  const groups = new Map<string, THREE.Mesh[]>();
  g.children.forEach((c, i) => {
    const m = c as THREE.Mesh;
    if ((keepFirst && i === 0) || !m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || m.children.length || Array.isArray(m.material)) return;
    if (!SHARED.has(m.geometry) || Object.keys(m.userData).length) return;
    const mt = m.material as THREE.MeshStandardMaterial;
    if (!mt || (mt.type !== 'MeshStandardMaterial' && mt.type !== 'MeshBasicMaterial') || mt.map || SHARED.has(mt)) return;
    const key = [m.geometry.uuid, mt.type, mt.color?.getHexString(), mt.emissive?.getHexString() ?? '', mt.emissiveIntensity ?? '', mt.opacity, mt.transparent, mt.side, mt.flatShading, mt.depthTest, mt.depthWrite,
      m.castShadow, m.receiveShadow, m.renderOrder, m.visible].join('|');
    let list = groups.get(key); if (!list) groups.set(key, list = []);
    list.push(m);
  });
  for (const list of groups.values()) {
    if (list.length < min) continue;
    const first = list[0];
    const inst = new THREE.InstancedMesh(first.geometry, first.material as THREE.Material, list.length);
    list.forEach((m, i) => { m.updateMatrix(); inst.setMatrixAt(i, m.matrix); });
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = first.castShadow; inst.receiveShadow = first.receiveShadow; inst.renderOrder = first.renderOrder;
    inst.computeBoundingSphere(); inst.computeBoundingBox();
    inst.userData.batched = list.length;
    // take the place of the first part, so draw order among siblings stays the same
    const at = g.children.indexOf(first);
    for (const m of list) { if (m !== first) (m.material as THREE.Material).dispose(); m.removeFromParent(); }
    g.children.splice(Math.min(at, g.children.length), 0, inst); inst.parent = g;
    inst.dispatchEvent({ type: 'added' } as never);
  }
}

/** v1.37.3: asked before a material is disposed; returns true when it keeps the material instead (see the renderer's
 *  shader keeper: one material per compiled shader stays, so the shader is not deleted with the last block using it
 *  and compiled again at the next 3D ⇄ 2D switch). */
let keepMaterial: ((m: THREE.Material) => boolean) | null = null;
export function setMaterialKeeper(fn: ((m: THREE.Material) => boolean) | null) { keepMaterial = fn; }

export function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry && !SHARED.has(m.geometry)) m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mt of mats) if (!SHARED.has(mt) && !keepMaterial?.(mt)) mt.dispose();
    if ((c as unknown as { isCSS2DObject?: boolean }).isCSS2DObject) (c as unknown as { element: HTMLElement }).element.remove();
  });
  o.removeFromParent();
}
