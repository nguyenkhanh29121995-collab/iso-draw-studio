import { expect, test } from 'vitest';
import { gridSpanForView } from '../../src/render/grid';
import { lineJumps } from '../../src/core/routing';
import { routeAll } from '../../src/core/routing';
import { createDocument, createEdge, createNode } from '../../src/core/model';
import { migrate, checkIntegrity } from '../../src/core/schema';
import { fromDrawioXml, toDrawioXml } from '../../src/core/io/drawio';

test('grid expands to cover the viewport as the canvas zooms out', () => {
  const top = Math.PI / 2;
  const normal = gridSpanForView(1700, 850, 1, top);
  const zoomedOut = gridSpanForView(1700, 850, .2, top);
  expect(zoomedOut).toBeGreaterThan(normal);
  expect(zoomedOut).toBeGreaterThan(1700 / .2);
  expect(zoomedOut % 100).toBe(0);
  expect(gridSpanForView(1700, 850, .2, .6)).toBeGreaterThan(zoomedOut);
});

test('a connector may end at a freely placed point and round-trip through JSON and draw.io', async () => {
  const doc = createDocument();
  const page = doc.pages[0];
  const node = createNode('process', 100, 100, page.activeLayerId);
  page.nodes.push(node);
  const edge = createEdge(node.id, '', page.activeLayerId, { target: { nodeId: '', point: { x: 320, y: 170 } } });
  page.edges.push(edge);
  expect(checkIntegrity(doc)).toEqual([]);
  expect(routeAll(page).get(edge.id)?.at(-1)).toEqual({ x: 320, y: 170 });
  expect(migrate(JSON.parse(JSON.stringify(doc))).doc.pages[0].edges[0].target.point).toEqual({ x: 320, y: 170 });
  const [imported] = await fromDrawioXml(toDrawioXml(doc));
  expect(imported.edges[0].target.point).toEqual({ x: 320, y: 170 });
});

test('a later connector bridges an interior crossing without moving its endpoints', () => {
  const route = [{ x: 0, y: 50 }, { x: 100, y: 50 }];
  const earlier = [[{ x: 50, y: 0 }, { x: 50, y: 100 }]];
  const display = lineJumps(route, earlier);
  expect(display.length).toBeGreaterThan(route.length);
  expect(display[0]).toEqual(route[0]);
  expect(display.at(-1)).toEqual(route.at(-1));
  expect(display.some((point) => point.x > 48 && point.x < 52 && point.y > 55)).toBe(true);
  expect(lineJumps(route, [[{ x: 200, y: 0 }, { x: 200, y: 100 }]])).toEqual(route);
});
