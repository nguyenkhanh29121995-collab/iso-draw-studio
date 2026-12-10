import * as THREE from 'three';
import { expect, test } from 'vitest';
import { BATCHED_LAYER, StaticBatcher } from '../../src/render/staticBatch';

/** A block: an opaque body with a faded outline child (not merged: it hangs under the body). */
function block(x: number, color = '#88aaff') {
  const g = new THREE.Group(); g.position.set(x, 0, 0);
  const body = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color }));
  const outline = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: .5 }));
  body.add(outline); g.add(body);
  return { g, body, outline };
}
const drawn = (o: THREE.Object3D) => o.layers.test(new THREE.Camera().layers);

test('still blocks of one tile become one mesh whatever their colour (v1.37: colour per vertex); their own bodies leave the camera, their faded children stay', () => {
  const parent = new THREE.Group(), b = new StaticBatcher(parent, 1000, 0);
  const blocks = [block(0), block(2), block(4, '#ff0000')];
  blocks.forEach((x, i) => { parent.add(x.g); b.set('n' + i, x.g, true, 0); });
  b.suspend(false);
  expect(b.update(1)).toBe(true);
  expect(b.stats.merged).toBe(3);
  expect(b.stats.meshes).toBe(1); // blue and red bodies together (outlines are faded: not merged)
  for (const x of blocks) { expect(drawn(x.body)).toBe(false); expect(x.body.layers.isEnabled(BATCHED_LAYER)).toBe(true); expect(x.body.visible).toBe(true); expect(x.outline.visible).toBe(true); }
  const merged = parent.getObjectByName('static-batch')!.children as THREE.Mesh[];
  expect(merged.every((m) => m.geometry.getAttribute('batchId'))).toBe(true);
  // each vertex carries its own block's colour; the merged material is white and uses them
  const geo = merged[0].geometry, ids = geo.getAttribute('batchId'), col = geo.getAttribute('color');
  const red = new THREE.Color('#ff0000'), colourOf = (id: number) => { for (let i = 0; i < ids.count; i++) if (ids.getX(i) === id) return [col.getX(i), col.getY(i), col.getZ(i)]; return null; };
  expect(colourOf(2)).toEqual([red.r, red.g, red.b]);
  expect(colourOf(0)).not.toEqual([red.r, red.g, red.b]);
  expect((merged[0].material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
});

test('a moving block draws on its own and goes back; a moved or rebuilt block makes its tile merge again', () => {
  const parent = new THREE.Group(), b = new StaticBatcher(parent, 1000, 100);
  const blocks = [block(0), block(2)];
  blocks.forEach((x, i) => { parent.add(x.g); b.set('n' + i, x.g, true, 0); });
  b.suspend(false);
  expect(b.update(50)).toBe(false);  // not quiet long enough
  expect(b.update(200)).toBe(true);
  b.setDynamic(new Set(['n0']));
  expect(drawn(blocks[0].body)).toBe(true);
  expect(drawn(blocks[1].body)).toBe(false);
  b.setDynamic(new Set());
  expect(drawn(blocks[0].body)).toBe(false);
  // the renderer moved n1 (stacking): it draws on its own until the tile is merged again
  blocks[1].g.position.y = 3;
  b.verify(300);
  expect(drawn(blocks[1].body)).toBe(true);
  expect(b.update(350)).toBe(false);
  expect(b.update(500)).toBe(true);
  expect(drawn(blocks[1].body)).toBe(false);
  // rebuilt: a new group under the same id
  const fresh = block(2);
  parent.add(fresh.g); b.set('n1', fresh.g, true, 600);
  expect(drawn(fresh.body)).toBe(true);
  b.update(800);
  expect(drawn(fresh.body)).toBe(false);
});

test('suspended (a timeline or simulation plays): everything draws on its own; blocks kept out never merge', () => {
  const parent = new THREE.Group(), b = new StaticBatcher(parent, 1000, 0);
  const a = block(0), fx = block(2);
  parent.add(a.g, fx.g);
  b.set('a', a.g, true, 0); b.set('fx', fx.g, false, 0);
  b.suspend(false); b.update(1);
  expect(drawn(a.body)).toBe(false);
  expect(drawn(fx.body)).toBe(true);
  b.suspend(true);
  expect(drawn(a.body)).toBe(true);
  expect(parent.getObjectByName('static-batch')!.visible).toBe(false);
  b.suspend(false);
  expect(drawn(a.body)).toBe(false);
  b.remove('a', 5);
  expect(drawn(a.body)).toBe(true);
});

test('v1.37.1: a changed block leaves the merged mesh alone — the rest of its tile stays merged until it merges again', () => {
  const parent = new THREE.Group(), b = new StaticBatcher(parent, 1000, 100);
  const blocks = [block(0), block(2), block(4)];
  blocks.forEach((x, i) => { parent.add(x.g); b.set('n' + i, x.g, true, 0); });
  b.suspend(false); b.update(200);
  // n0 moved (a drag): only n0 draws on its own
  blocks[0].g.position.x = .5; b.verify(300);
  expect(drawn(blocks[0].body)).toBe(true);
  expect(drawn(blocks[1].body)).toBe(false);
  expect(drawn(blocks[2].body)).toBe(false);
  // n1 rebuilt (a new group, same id): its old triangles stay masked even when it stops moving
  const fresh = block(2); parent.add(fresh.g); b.set('n1', fresh.g, true, 320);
  b.setDynamic(new Set(['n1'])); b.setDynamic(new Set());
  expect(drawn(fresh.body)).toBe(true);
  expect(drawn(blocks[2].body)).toBe(false);
  // …and n1's old triangles are masked off the merged mesh (no ghost under the new block)
  const tile = [...(b as unknown as { tiles: Map<string, { index: Map<string, number>; mask: THREE.DataTexture }> }).tiles.values()][0];
  expect((tile.mask.image.data as Uint8Array)[tile.index.get('n1')!]).toBe(255);
  expect((tile.mask.image.data as Uint8Array)[tile.index.get('n2')!]).toBe(0);
  expect(b.update(350)).toBe(false); // still moving recently
  expect(b.update(500)).toBe(true);  // quiet: merged again, all three
  expect(drawn(blocks[0].body)).toBe(false); expect(drawn(fresh.body)).toBe(false); expect(drawn(blocks[2].body)).toBe(false);
  expect(b.stats.merged).toBe(3);
});
