import { expect, test } from 'vitest';
import { createNode, portPosition } from '../../src/core/model';
import { projectedPerimeterPort } from '../../src/interaction/projectedPort';

test('dragging selects an arbitrary position on either shape in 2D and tilted 3D', () => {
  const node = createNode('process', 200, 180, 'layer');
  for (const project of [
    ({ x, y }: { x: number; y: number }) => ({ x, y }),
    ({ x, y }: { x: number; y: number }) => ({ x: x * .72 - y * .68, y: x * .36 + y * .34 })
  ]) {
    const p = project(portPosition(node, 'w', .37));
    const selected = projectedPerimeterPort(node, p, project);
    expect(selected.portId).toBe('@w:0.37');
    expect(selected.distance).toBeCloseTo(0);
    const q = project(portPosition(node, 'n', .72));
    expect(projectedPerimeterPort(node, q, project).portId).toBe('@n:0.72');
  }
});
