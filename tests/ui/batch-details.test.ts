// @vitest-environment jsdom
import * as THREE from 'three';
import { expect, test } from 'vitest';
import { batchDetails, buildNode, SHARED } from '../../src/render/shapes3d';
import { createNode, createDocument } from '../../src/core/model';

const drawn = (g: THREE.Object3D) => { let n = 0; g.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh || (o as THREE.Line).isLine) n++; }); return n; };
const doc = createDocument();

test('a crowd draws its people as one batch per colour, not two meshes per person', () => {
  const n = createNode('crowd', 0, 0, doc.pages[0].layers[0].id);
  const { group } = buildNode(n, { flat: false, doc, selected: false });
  const batches = group.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];
  expect(batches.length).toBeGreaterThan(0);
  // 24 people → 48 parts, now at most 7 colours × (body, head)
  expect(batches.reduce((a, b) => a + b.count, 0)).toBe(48);
  expect(batches.length).toBeLessThanOrEqual(14);
  expect(drawn(group)).toBeLessThan(20);
  // the plate (the block's body) stays first, so connector hit tests still find it
  expect((group.children[0] as THREE.InstancedMesh).isInstancedMesh).toBeFalsy();
  // bodies keep casting shadows, heads do not
  expect(batches.some((b) => b.castShadow)).toBe(true);
  expect(batches.some((b) => !b.castShadow)).toBe(true);
});

test('batching keeps every part where it was and with the colour it had', () => {
  const geo = new THREE.BoxGeometry(1, 1, 1); SHARED.add(geo);
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ color: '#ffffff' }));
  g.add(body);
  const parts: { pos: THREE.Vector3; color: string }[] = [];
  for (let i = 0; i < 5; i++) {
    const color = i % 2 ? '#ff0000' : '#00ff00';
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color }));
    m.position.set(i, i * .5, -i); m.scale.setScalar(1 + i * .1);
    g.add(m); parts.push({ pos: m.position.clone(), color });
  }
  const lone = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#0000ff' })); g.add(lone);
  batchDetails(g, 2);
  expect(g.children[0]).toBe(body);
  expect(g.children).toContain(lone); // one of a kind: left alone
  const batches = g.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];
  expect(batches.map((b) => b.count).sort()).toEqual([2, 3]);
  const m4 = new THREE.Matrix4(), p = new THREE.Vector3();
  const seen: { pos: THREE.Vector3; color: string }[] = [];
  for (const b of batches) for (let i = 0; i < b.count; i++) {
    b.getMatrixAt(i, m4); p.setFromMatrixPosition(m4);
    seen.push({ pos: p.clone(), color: '#' + (b.material as THREE.MeshStandardMaterial).color.getHexString() });
  }
  for (const want of parts) expect(seen.some((s) => s.color === want.color && s.pos.distanceTo(want.pos) < 1e-6)).toBe(true);
  for (const b of batches) expect(b.parent).toBe(g);
});

test('a server keeps one draw for all its slots', () => {
  const n = { ...createNode('server', 0, 0, doc.pages[0].layers[0].id), icon: undefined };
  const { group } = buildNode(n, { flat: false, doc, selected: false });
  const batches = group.children.filter((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh[];
  expect(batches.length).toBe(1);
  expect(batches[0].count).toBeGreaterThanOrEqual(3);
});
