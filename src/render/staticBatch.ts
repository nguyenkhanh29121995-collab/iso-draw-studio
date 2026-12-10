/** v1.33 — static batching for very large pages.
 *
 *  A page with thousands of blocks used to cost one draw call per mesh of every block (body, outline,
 *  icon, details) and of every connector: ~17,000 calls a frame on a 2,000-block page. Here the still
 *  parts of many items are merged, per square tile of the canvas and per material, into one mesh:
 *  one draw call per (tile × material) instead of one per part.
 *
 *  Nothing is lost by it:
 *  - every merged vertex knows which item it came from (attribute `batchId`), and each tile has a small
 *    mask texture: the vertex shader drops the vertices of masked items. An item that moves (hover lift,
 *    an animation, a container carrying it) or was just rebuilt is masked in the merged mesh and drawn
 *    from its own meshes again, at once — no rebuild needed;
 *  - an edited item makes its tile "dirty": the tile is merged again once things are quiet for a moment
 *    (one tile per frame at most), and until then its items draw on their own as before;
 *  - while a timeline preview or a simulation runs (they tint, hide and move single blocks) batching is
 *    suspended and every item draws on its own;
 *  - the items' own meshes stay in the scene (hidden while merged), so picking, connector hit tests and
 *    everything that reads them see what they always saw.
 *  Only opaque meshes (and decals see-through by their picture alone) and plain lines with ordinary
 *  materials are merged; anything faded, dashed,
 *  drawn by a custom shader, or flagged by the renderer stays as it is. */
import * as THREE from 'three';

type Id = string;
interface Item { id: Id; group: THREE.Object3D; tile: string; parts: THREE.Object3D[]; snap: string; batchable: boolean }
/** `built`: has merged meshes. `pending`: needs merging again once quiet. `stale`: items whose triangles in the merged
 *  mesh are out of date (changed, moved, removed) — masked off it while the rest of the tile stays merged. */
interface Tile { key: string; ids: Id[]; index: Map<Id, number>; mask?: THREE.DataTexture; meshes: THREE.Object3D[]; built: boolean; pending: boolean; stale: Set<Id>; dirtyAt: number }

const ALLOWED = new Set(['MeshStandardMaterial', 'MeshToonMaterial', 'MeshBasicMaterial', 'MeshLambertMaterial', 'LineBasicMaterial']);

/** The parts of an item that can join a merged mesh. */
function mergeable(o: THREE.Object3D): boolean {
  const m = o as THREE.Mesh;
  if (!o.visible || o.userData.packets || o.userData.noBatch) return false;
  const isLine = (o as THREE.LineSegments).isLineSegments === true;
  if (!m.isMesh && !isLine) return false;
  if ((m as unknown as THREE.SkinnedMesh).isSkinnedMesh || m.morphTargetInfluences?.length) return false;
  if (!m.geometry?.getAttribute('position')) return false;
  const mats = Array.isArray(m.material) ? m.material : [m.material];
  // meshes: see-through only through a picture's own alpha (icon decals) or as a flat tint that does not
  // write depth (the soft light face on a block's top, v1.37); lines (block outlines, ~75 % opaque) are
  // merged too: the same colour and opacity blend the same in any order
  return mats.every((mt) => mt && ALLOWED.has(mt.type) && mt.visible && !(mt as THREE.MeshBasicMaterial).alphaMap
    && (isLine || (mt.opacity >= 1 && (!mt.transparent || !!(mt as THREE.MeshBasicMaterial).map)) || (mt.transparent && !mt.depthWrite && mt.type === 'MeshBasicMaterial')));
}

const colorHex = (c?: THREE.Color) => (c ? c.getHexString() : '');
/** Parts with the same signature can share one merged mesh and one material. */
function signature(mt: THREE.Material, line: boolean, hasUv: boolean, hasNormal: boolean) {
  const m = mt as THREE.MeshStandardMaterial & { gradientMap?: THREE.Texture | null };
  // v1.37: the colour is not part of it — each vertex carries its part's colour (fewer, larger merges)
  return [line ? 'L' : 'M', mt.type, colorHex(m.emissive), m.emissiveIntensity ?? '', m.roughness ?? '', m.metalness ?? '', m.flatShading ? 1 : 0,
    mt.side, m.map?.uuid ?? '', m.gradientMap?.uuid ?? '', (m as unknown as { wireframe?: boolean }).wireframe ? 1 : 0, mt.depthTest ? 1 : 0, mt.depthWrite ? 1 : 0,
    mt.polygonOffset ? `${mt.polygonOffsetFactor},${mt.polygonOffsetUnits}` : '', mt.transparent ? 't' + mt.opacity : '', mt.blending, mt.alphaTest, hasUv && m.map ? 'uv' : '', hasNormal && !line ? 'n' : ''].join('|');
}

/** The vertex shader drops the vertices of items the tile's mask marks. */
function maskMaterial(src: THREE.Material, mask: THREE.DataTexture, size: number) {
  const m = src.clone();
  m.userData.batchMask = true;
  // the colour comes from the vertices (see merge): the material itself is white
  (m as THREE.MeshBasicMaterial).vertexColors = true;
  (m as THREE.MeshBasicMaterial).color?.setRGB(1, 1, 1);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.batchMask = { value: mask };
    shader.uniforms.batchSize = { value: size };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float batchId;\nuniform sampler2D batchMask;\nuniform float batchSize;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nif (texture2D(batchMask, vec2((batchId + 0.5) / batchSize, 0.5)).r > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
  };
  m.customProgramCacheKey = () => 'static-batch';
  return m;
}

/** Layer the camera does not draw: a merged part is moved there instead of being hidden, because
 *  `visible` would also hide what hangs under it (the outline and ink shell of a block's body), and
 *  those may not be merged. Layers are not inherited, so its children keep drawing. Rays that must
 *  still hit the part (connector end points) enable all layers. */
export const BATCHED_LAYER = 31;
const showPart = (o: THREE.Object3D, own: boolean) => { if (own) o.layers.set(0); else o.layers.set(BATCHED_LAYER); };

interface Chunk { pos: Float32Array; norm?: Float32Array; uv?: Float32Array; col: [number, number, number]; id: number }

export class StaticBatcher {
  private items = new Map<Id, Item>();
  private tiles = new Map<string, Tile>();
  private dynamic = new Set<Id>();
  private suspended = true;
  private root = new THREE.Group();
  private inv = new THREE.Matrix4();
  private tmpM = new THREE.Matrix4();
  private tmpN = new THREE.Matrix3();
  /** for tests and the FPS meter: merged meshes in the scene, items merged */
  stats = { meshes: 0, merged: 0 };

  constructor(private parent: THREE.Object3D, private tileSize = 1500 / 40, private quietMs = 400) {
    this.root.name = 'static-batch';
    parent.add(this.root);
  }

  private tileOf(g: THREE.Object3D) {
    return `${Math.floor(g.position.x / this.tileSize)},${Math.floor(g.position.z / this.tileSize)}`;
  }
  private snapOf(g: THREE.Object3D) {
    const p = g.position, s = g.scale;
    return `${p.x},${p.y},${p.z},${g.rotation.x},${g.rotation.y},${g.rotation.z},${s.x},${s.y},${s.z},${g.visible ? 1 : 0}`;
  }

  /** An item was built (or rebuilt). `batchable`: false keeps it out of merging for good (effects, tables…). */
  set(id: Id, group: THREE.Object3D, batchable: boolean, now: number) {
    this.remove(id, now);
    const item: Item = { id, group, tile: this.tileOf(group), parts: [], snap: this.snapOf(group), batchable };
    this.items.set(id, item);
    if (!batchable) return;
    const tile = this.tiles.get(item.tile) ?? this.newTile(item.tile);
    tile.ids.push(id);
    this.dirty(tile, now);
  }

  remove(id: Id, now: number) {
    const item = this.items.get(id); if (!item) return;
    this.items.delete(id);
    const tile = this.tiles.get(item.tile); if (!tile) return;
    this.maskItem(tile, id, true); tile.stale.add(id);
    for (const p of item.parts) showPart(p, true);
    const i = tile.ids.indexOf(id); if (i >= 0) tile.ids.splice(i, 1);
    this.dirty(tile, now);
  }

  clear() {
    for (const t of this.tiles.values()) this.dropTile(t);
    this.tiles.clear(); this.items.clear(); this.dynamic.clear();
    this.stats = { meshes: 0, merged: 0 };
  }

  /** After the renderer placed every item again (stacking): items that moved leave their merged mesh. */
  verify(now: number) {
    for (const item of this.items.values()) {
      const snap = this.snapOf(item.group);
      if (snap === item.snap) continue;
      item.snap = snap;
      if (!item.batchable) continue;
      const tileKey = this.tileOf(item.group);
      if (tileKey !== item.tile) { const { id, group, batchable } = item; this.set(id, group, batchable, now); continue; }
      const tile = this.tiles.get(item.tile)!;
      this.maskItem(tile, item.id, true); tile.stale.add(item.id);
      for (const p of item.parts) showPart(p, true);
      this.dirty(tile, now);
    }
  }

  /** Items moving right now (hover lift, animations, carried by a container): drawn on their own. */
  setDynamic(ids: Set<Id>) {
    for (const id of this.dynamic) if (!ids.has(id)) this.toggle(id, false);
    for (const id of ids) if (!this.dynamic.has(id)) this.toggle(id, true);
    this.dynamic = new Set(ids);
  }
  private toggle(id: Id, own: boolean) {
    const item = this.items.get(id); if (!item?.batchable) return;
    const tile = this.tiles.get(item.tile); if (!tile?.built || !tile.index.has(id) || tile.stale.has(id)) return;
    this.maskItem(tile, id, own);
    for (const p of item.parts) showPart(p, own || this.suspended);
  }

  /** Off (a timeline or simulation is playing, a small page, 2D): every item draws on its own. */
  suspend(on: boolean) {
    if (on === this.suspended) return;
    this.suspended = on;
    this.root.visible = !on;
    for (const tile of this.tiles.values()) if (tile.built) for (const id of tile.index.keys()) {
      const item = this.items.get(id); if (!item) continue;
      const own = on || this.dynamic.has(id) || this.isMasked(tile, id);
      for (const p of item.parts) showPart(p, own);
    }
  }
  get active() { return !this.suspended; }

  /** Merge quiet dirty tiles; at most one per call (once per frame), so a big edit never stalls a frame. */
  update(now: number): boolean {
    if (this.suspended) return false;
    for (const tile of this.tiles.values()) {
      if (!tile.pending || now - tile.dirtyAt < this.quietMs) continue;
      this.build(tile);
      return true;
    }
    return false;
  }

  private newTile(key: string): Tile {
    const t: Tile = { key, ids: [], index: new Map(), meshes: [], built: false, pending: false, stale: new Set(), dirtyAt: 0 };
    this.tiles.set(key, t);
    return t;
  }
  /** v1.37.1: a change no longer takes the whole tile apart — only the changed items leave the merged mesh (masked
   *  off it, drawn on their own) and the tile merges again once quiet. Dragging 50 blocks on a 1,000-block page drew
   *  every block of every tile they touched on its own (≈ 2,100 draw calls) and re-merged tiles mid-drag. */
  private dirty(tile: Tile, now: number) {
    tile.dirtyAt = now;
    tile.pending = true;
  }
  private isMasked(tile: Tile, id: Id) {
    const i = tile.index.get(id); if (i === undefined || !tile.mask) return true;
    return (tile.mask.image.data as Uint8Array)[i] > 0;
  }
  private maskItem(tile: Tile, id: Id, hidden: boolean) {
    const i = tile.index.get(id); if (i === undefined || !tile.mask) return;
    const data = tile.mask.image.data as Uint8Array;
    const v = hidden ? 255 : 0;
    if (data[i] !== v) { data[i] = v; tile.mask.needsUpdate = true; }
  }
  private dropTile(tile: Tile) {
    for (const m of tile.meshes) {
      this.root.remove(m);
      (m as THREE.Mesh).geometry.dispose();
      const mats = (m as THREE.Mesh).material; for (const mt of Array.isArray(mats) ? mats : [mats]) mt.dispose();
    }
    this.stats.meshes -= tile.meshes.length;
    tile.meshes = [];
    tile.mask?.dispose(); tile.mask = undefined;
    for (const id of tile.index.keys()) { const item = this.items.get(id); if (item) for (const p of item.parts) showPart(p, true); }
    tile.index.clear();
  }

  private build(tile: Tile) {
    this.dropTile(tile);
    if (!tile.ids.length) { this.tiles.delete(tile.key); return; }
    const size = Math.max(1, tile.ids.length);
    const mask = new THREE.DataTexture(new Uint8Array(size), size, 1, THREE.RedFormat, THREE.UnsignedByteType);
    mask.minFilter = mask.magFilter = THREE.NearestFilter; mask.needsUpdate = true;
    tile.mask = mask;
    this.parent.updateMatrixWorld(true);
    this.inv.copy(this.parent.matrixWorld).invert();
    const groups = new Map<string, { line: boolean; material: THREE.Material; chunks: Chunk[] }>();
    tile.ids.forEach((id, index) => {
      const item = this.items.get(id); if (!item) return;
      tile.index.set(id, index);
      item.parts = [];
      item.group.updateMatrixWorld(true);
      item.group.traverse((o) => {
        if (o === item.group) return;
        // a hidden branch stays hidden: nothing under it is merged
        for (let a: THREE.Object3D | null = o.parent; a && a !== item.group; a = a.parent) if (!a.visible) return;
        if (!o.visible || !mergeable(o)) return;
        const added = this.collect(o, index, groups);
        if (added) item.parts.push(o);
      });
    });
    for (const [, g] of groups) {
      const mesh = this.merge(g.chunks, g.line, maskMaterial(g.material, mask, size));
      this.root.add(mesh); tile.meshes.push(mesh);
    }
    this.stats.meshes += tile.meshes.length;
    tile.built = true; tile.pending = false; tile.stale.clear();
    // merged: the items' own parts hide (unless they are moving right now)
    for (const id of tile.ids) {
      const item = this.items.get(id); if (!item) continue;
      const own = this.dynamic.has(id);
      this.maskItem(tile, id, own);
      for (const p of item.parts) showPart(p, own);
    }
    this.stats.merged = [...this.tiles.values()].reduce((a, t) => a + (t.built ? t.index.size : 0), 0);
  }

  /** The part's triangles (or line segments) in the batch's own space, split by material. */
  private collect(o: THREE.Object3D, id: number, groups: Map<string, { line: boolean; material: THREE.Material; chunks: Chunk[] }>) {
    const line = (o as THREE.LineSegments).isLineSegments === true;
    const mesh = o as THREE.Mesh;
    const inst = (o as THREE.InstancedMesh).isInstancedMesh ? o as THREE.InstancedMesh : undefined;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    let geo = mesh.geometry as THREE.BufferGeometry;
    if (geo.index) geo = geo.toNonIndexed();
    const pos = geo.getAttribute('position'), nor = geo.getAttribute('normal'), uv = geo.getAttribute('uv');
    // whole geometry, or one range per material group
    const ranges = geo.groups.length && Array.isArray(mesh.material) ? geo.groups.map((g) => ({ start: g.start, count: Math.min(g.count, pos.count - g.start), mat: mats[g.materialIndex ?? 0] }))
      : [{ start: 0, count: pos.count, mat: mats[0] }];
    const matrices: THREE.Matrix4[] = [];
    if (inst) for (let i = 0; i < inst.count; i++) { const im = new THREE.Matrix4(); inst.getMatrixAt(i, im); matrices.push(new THREE.Matrix4().multiplyMatrices(o.matrixWorld, im).premultiply(this.inv)); }
    else matrices.push(this.tmpM.multiplyMatrices(this.inv, o.matrixWorld).clone());
    let any = false;
    for (const r of ranges) {
      if (!r.mat || r.count <= 0) continue;
      const key = signature(r.mat, line, !!uv, !!nor);
      let g = groups.get(key); if (!g) groups.set(key, g = { line, material: r.mat, chunks: [] });
      for (const m of matrices) {
        const p = new Float32Array(r.count * 3), v = new THREE.Vector3();
        const nm = this.tmpN.getNormalMatrix(m);
        const n = !line && nor ? new Float32Array(r.count * 3) : undefined;
        const t = !line && uv && (r.mat as THREE.MeshBasicMaterial).map ? new Float32Array(r.count * 2) : undefined;
        for (let i = 0; i < r.count; i++) {
          const k = r.start + i;
          v.fromBufferAttribute(pos, k).applyMatrix4(m); p[i * 3] = v.x; p[i * 3 + 1] = v.y; p[i * 3 + 2] = v.z;
          if (n) { v.fromBufferAttribute(nor, k).applyMatrix3(nm).normalize(); n[i * 3] = v.x; n[i * 3 + 1] = v.y; n[i * 3 + 2] = v.z; }
          if (t) { t[i * 2] = uv.getX(k); t[i * 2 + 1] = uv.getY(k); }
        }
        const c = (r.mat as THREE.MeshBasicMaterial).color;
        g.chunks.push({ pos: p, norm: n, uv: t, col: c ? [c.r, c.g, c.b] : [1, 1, 1], id });
        any = true;
      }
    }
    if (geo !== mesh.geometry) geo.dispose();
    return any;
  }

  private merge(chunks: Chunk[], line: boolean, material: THREE.Material) {
    const total = chunks.reduce((a, c) => a + c.pos.length / 3, 0);
    const pos = new Float32Array(total * 3), ids = new Float32Array(total), col = new Float32Array(total * 3);
    const hasN = !line && chunks.every((c) => c.norm), hasUv = !line && chunks.every((c) => c.uv);
    const nor = hasN ? new Float32Array(total * 3) : undefined, uv = hasUv ? new Float32Array(total * 2) : undefined;
    let at = 0;
    for (const c of chunks) {
      const n = c.pos.length / 3;
      pos.set(c.pos, at * 3); ids.fill(c.id, at, at + n);
      for (let i = 0; i < n; i++) { const k = (at + i) * 3; col[k] = c.col[0]; col[k + 1] = c.col[1]; col[k + 2] = c.col[2]; }
      if (nor && c.norm) nor.set(c.norm, at * 3);
      if (uv && c.uv) uv.set(c.uv, at * 2);
      at += n;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (nor) geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('batchId', new THREE.BufferAttribute(ids, 1));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeBoundingSphere(); geo.computeBoundingBox();
    const obj = line ? new THREE.LineSegments(geo, material) : new THREE.Mesh(geo, material);
    obj.userData.staticBatch = true;
    return obj;
  }

  dispose() { this.clear(); this.parent.remove(this.root); }
}
