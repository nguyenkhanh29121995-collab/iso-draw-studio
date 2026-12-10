import { expect, test } from 'vitest';
import { placeTitle, projectedFaceMatrix } from '../../src/render/labelLayout';

test('shape and connector captions share the canvas projection at any zoom', () => {
  const origin = { x: 100, y: 50 }, x = { x: 112, y: 54 }, y = { x: 96, y: 58 };
  expect(projectedFaceMatrix(origin, x, y, 2)).toBe('matrix(6, 2, -2, 4, 0, 0)');
  expect(projectedFaceMatrix(origin, x, y, 4)).toBe('matrix(3, 1, -1, 2, 0, 0)');
});

test('Below and Above labels stay on the selected side even when connectors occupy the closest slot', () => {
  const body = { x: 100, y: 100, width: 220, height: 90 };
  const title = { x: 0, y: 0, width: 110, height: 26 };
  const segments = [
    [{ x: 210, y: 190 }, { x: 210, y: 330 }],
    [{ x: 150, y: 100 }, { x: 150, y: 20 }]
  ] as [{ x: number; y: number }, { x: number; y: number }][];
  const below = placeTitle(title, body, 'below', [], [], segments, 1);
  const above = placeTitle(title, body, 'above', [], [], segments, 1);
  expect(below.y).toBeGreaterThan(body.y + body.height);
  expect(above.y + above.height).toBeLessThan(body.y);
  expect(below.x).not.toBe(155); // avoid the connector leaving the centre
});
