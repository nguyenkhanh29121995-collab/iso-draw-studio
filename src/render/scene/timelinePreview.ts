/**
 * Timeline preview targets: the spotlight tint on blocks and connectors, the packets a tracked
 * connector shows, and restoring everything a preview frame touched. The renderer owns the maps;
 * these helpers only read and write them.
 */
import * as THREE from 'three';
import { flowDistance } from '../../core/flow';
import type { Id } from '../../core/types';
import { SHARED } from '../shapes3d';
import type { EdgeEntry, NodeEntry } from './common';
import { ptAt } from './screenMath';

const SPOTLIGHT_MUTED = new THREE.Color('#b7c0bf');
const SPOTLIGHT_ACTIVE = new THREE.Color('#13e4c5');

export type TimelineMaterials = Map<THREE.Material, { color: THREE.Color; emissive?: THREE.Color; intensity?: number }>;

export function resetTimelineTargets(materials: TimelineMaterials, labels: Set<HTMLElement>, shapes: Map<Id, NodeEntry>, edges: Map<Id, EdgeEntry>) {
  for (const [material, saved] of materials) {
    const m = material as THREE.MeshStandardMaterial;
    m.color.copy(saved.color);
    if (saved.emissive) { m.emissive.copy(saved.emissive); m.emissiveIntensity = saved.intensity ?? 1; }
  }
  materials.clear();
  for (const label of labels) label.style.removeProperty('opacity');
  for (const label of labels) label.style.removeProperty('filter');
  labels.clear();
  for (const entry of shapes.values()) {
    entry.group.visible = true;
    entry.group.scale.setScalar(1);
  }
  for (const entry of edges.values()) {
    for (const child of entry.group.children) if (!child.userData.packets) child.visible = true; // the packet-colour holder stays hidden
    for (const packet of entry.packets) {
      packet.visible = entry.flow;
      packet.scale.setScalar(Number(packet.userData.baseScale) || 1);
    }
  }
  shapes.clear();
  edges.clear();
}

export function spotlight(materials: TimelineMaterials, labels: Set<HTMLElement>, group: THREE.Group, value: number, label?: HTMLElement, active = false) {
  const progress = Math.max(0, Math.min(1, value));
  group.traverse((child) => {
    if (!(child instanceof THREE.Mesh || child instanceof THREE.Line)) return;
    const materialList = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materialList) {
      const m = material as THREE.MeshStandardMaterial;
      if (!m.color || SHARED.has(m)) continue;
      if (!materials.has(m)) materials.set(m, {
        color: m.color.clone(), emissive: m.emissive?.clone(), intensity: m.emissiveIntensity
      });
      const original = materials.get(m)!;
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
    labels.add(label);
  }
}

/** `flow`: the page's flow switch (packets show only while it is on). */
export function timelinePackets(entry: EdgeEntry, at: number, start: number, active: boolean, flow: boolean) {
  for (const packet of entry.packets) {
    packet.visible = active && flow;
    if (!packet.visible) continue;
    packet.scale.setScalar((Number(packet.userData.baseScale) || 1) * 1.8);
    const distance = flowDistance(entry.len, (at - start) / 1000, entry.speed, Number(packet.userData.o), entry.direction);
    ptAt(entry.pts, entry.cum, distance, packet.position);
  }
}
