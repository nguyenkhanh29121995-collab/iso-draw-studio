/** v1.36: the simulation's tags are placed the same way on screen and in the exported video. */
import { expect, test } from 'vitest';
import { stackTags, statusMotion } from '../../src/render/simTagPaint';

const size = () => ({ w: 80, h: 20 });

test('tags in the same place stack upwards, status chips first; apart they stay put', () => {
  const tags = [{ kind: 'call' as const, x: 100, y: 200 }, { kind: 'status' as const, x: 105, y: 200 }, { kind: 'reply' as const, x: 400, y: 200 }];
  const placed = stackTags(tags, size, () => 0);
  expect(placed.map((p) => [p.tag.kind, p.y])).toEqual([['status', 200], ['call', 177], ['reply', 200]]);
});

test('a status chip pops in, rises 18 px and fades in its last quarter', () => {
  expect(statusMotion(0)).toMatchObject({ lift: 0, opacity: 1, scale: .7 });
  expect(statusMotion(700)).toMatchObject({ lift: 9, opacity: 1, scale: 1 });
  expect(statusMotion(1400)).toMatchObject({ lift: 18, opacity: 0 });
});
