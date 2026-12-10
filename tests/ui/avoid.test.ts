import { expect, test } from 'vitest';
import { roomFor } from '../../src/ui/sim/useAvoid';

const card = { left: 12, right: 400, height: 60 };

test('a card stays in its corner when nothing is there', () => {
  expect(roomFor(card, 12, 800, [])).toEqual({ top: 12, maxHeight: undefined, dx: 0 });
  // a panel at the bottom only caps the height
  expect(roomFor(card, 12, 800, [{ left: 0, right: 900, top: 500, bottom: 790 }])).toEqual({ top: 12, maxHeight: 480, dx: 0 });
});

test('a panel moved over the corner pushes the card below it; stacked panels push it below both', () => {
  expect(roomFor(card, 12, 800, [{ left: 0, right: 900, top: 0, bottom: 150 }]).top).toBe(158);
  expect(roomFor(card, 12, 800, [{ left: 0, right: 900, top: 0, bottom: 150 }, { left: 100, right: 600, top: 152, bottom: 300 }]).top).toBe(308);
});

test('panels beside the card, or in the lower half, do not move it', () => {
  expect(roomFor(card, 12, 800, [{ left: 500, right: 900, top: 0, bottom: 150 }]).top).toBe(12);
  expect(roomFor(card, 12, 800, [{ left: 0, right: 900, top: 420, bottom: 700 }]).top).toBe(12);
});

test('a card the user moved keeps its place and only gets a height cap', () => {
  const r = roomFor({ ...card, height: 400 }, 60, 800, [{ left: 0, right: 900, top: 0, bottom: 150 }, { left: 0, right: 900, top: 520, bottom: 790 }], true);
  expect(r.top).toBe(60);
  expect(r.maxHeight).toBe(452);
});

test('a panel docked on a side moves the card sideways, past it, not down', () => {
  // docked left, 420 px wide, the whole height
  const left = roomFor(card, 12, 800, [{ left: 0, right: 420, top: 0, bottom: 800 }], false, 1400);
  expect(left).toEqual({ top: 12, maxHeight: undefined, dx: 416 });
  // a guide in the top right with a panel docked right
  const guide = { left: 1040, right: 1388, height: 300 };
  expect(roomFor(guide, 60, 800, [{ left: 980, right: 1400, top: 0, bottom: 800 }], false, 1400).dx).toBe(-416);
});
