/**
 * Block meshes as the scene renderer keeps them: the signature that decides a rebuild, the draw
 * order between blocks, and the per-block effect set-up (alert tint, spin / sway pivot).
 */
import * as THREE from 'three';
import { shownColumns, visibleTableColumns, tableScrollOffset } from '../../core/tableLayout';
import { hasPlaceholders } from '../../core/text';
import type { DiagramNode } from '../../core/types';
import type { NodeEntry, RenderState } from './common';

/** Draw order between blocks goes on the groups (three.js sorts see-through objects by their
 *  group's order first); the parts inside keep their own order — the icon decal is drawn after the
 *  face it sits on. Overwriting every part with the block's order hid icons under the opaque
 *  sketch (hachure) face. */
export function setNodeOrder(g: THREE.Object3D, order: number) {
  g.traverse((o) => { if ((o as THREE.Group).isGroup === true || o.type === 'Group') o.renderOrder = order; });
}

export function nodeSig(n: DiagramNode, s: RenderState, order: number) {
  return JSON.stringify([n.type, n.kind, n.transform, n.style, n.textStyle, n.text, n.customPoints, n.icon, n.status, n.meter, n.iconOffsetX, n.iconOffsetY, n.iconScale, n.badgeOffsetX, n.badgeOffsetY, n.badgeScale, n.kind === 'table' ? [visibleTableColumns(n), shownColumns(n).length, tableScrollOffset(n)] : n.columns, n.tableRows, n.lanes, n.lanesVertical, n.assetId, n.assetId ? !!s.doc.assets[n.assetId]?.dataUrl : 0, n.count, n.detailCount, n.link, n.collapsed, s.mode, order, s.anime !== false, s.page.nodes.length > 300, hasPlaceholders(n.text.title) || hasPlaceholders(n.text.subtitle) ? [n.data, s.page.name] : 0]);
}

/** Effect set-up of a freshly built block `g` (its entry already carries `fx` when an effect is on). */
export function setupNodeEffects(n: DiagramNode, g: THREE.Group, entry: NodeEntry, fxOn: boolean) {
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
}
