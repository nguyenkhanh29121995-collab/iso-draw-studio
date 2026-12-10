// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { fromGliffy } from '../../src/core/io/gliffy';

test('Gliffy JSON keeps editable labels and constrained/free line ends', () => {
  const shape = (id: number, x: number, title: string) => ({
    id, x, y: 20, width: 100, height: 60, uid: 'com.gliffy.shape.basic.basic_v1.default.rectangle',
    graphic: { type: 'Shape', Shape: { fillColor: '#ffffff', strokeColor: '#333333' } },
    children: [{ id: id + 100, x: 2, y: 0, width: 96, height: 20,
      graphic: { type: 'Text', Text: { html: `<p>${title}</p>` } } }]
  });
  const line = { id: 3, x: 0, y: 0, width: 100, height: 100,
    graphic: { type: 'Line', Line: { controlPath: [[100, 50], [180, 50], [250, 50]], endArrow: 2 } },
    constraints: { startConstraint: { StartPositionConstraint: { nodeId: 1, px: 1, py: .5 } } }
  };
  const page = fromGliffy(JSON.stringify({ contentType: 'application/gliffy+json', metadata: { title: 'Flow' },
    stage: { background: '#ffffff', objects: [shape(1, 0, 'Begin'), shape(2, 250, 'End'), line] } }));
  expect(page.name).toBe('Flow');
  expect(page.nodes.map((node) => node.text.title)).toEqual(['Begin', 'End']);
  expect(page.edges).toHaveLength(1);
  expect(page.edges[0].source.portId).toBe('e');
  expect(page.edges[0].target).toEqual({ nodeId: '', point: { x: 250, y: 50 } });
  expect(page.edges[0].waypoints).toEqual([{ x: 180, y: 50 }]);
});
