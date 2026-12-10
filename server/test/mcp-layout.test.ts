// v1.39.3: auto layout of a flow with loops back (the LOS intake page): the main flow runs straight,
// the loops do not pile blocks into the first column
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoLayout } from '../src/mcp/executor.js';

const node = (id: string) => ({ id, kind: 'shape', type: 'rect', transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 }, style: {}, data: {} });
const edge = (a: string, b: string) => ({ id: `${a}-${b}`, source: { nodeId: a }, target: { nodeId: b } });
const doc = (ids: string[], pairs: [string, string][]) => ({
  id: 'd', name: 'd', assets: {},
  pages: [{ id: 'p', name: 'P', layers: [], nodes: ids.map(node), edges: pairs.map(([a, b]) => edge(a, b)) }]
}) as never;
const centres = (r: ReturnType<typeof autoLayout>) =>
  new Map((r.doc.pages[0].nodes as { id: string; transform: { x: number; y: number; width: number; height: number } }[])
    .map((n) => [n.id, { x: n.transform.x + n.transform.width / 2, y: n.transform.y + n.transform.height / 2 }]));

test('a loop back does not decide the columns', () => {
  // start → ocr → check → (missing) ask → ocr ; check → (ok) score → end
  const r = autoLayout(doc(['start', 'ocr', 'check', 'ask', 'score', 'end'],
    [['start', 'ocr'], ['ocr', 'check'], ['check', 'ask'], ['ask', 'ocr'], ['check', 'score'], ['score', 'end']]), { pageId: 'p' });
  const c = centres(r);
  const xs = ['start', 'ocr', 'check', 'score', 'end'].map((id) => c.get(id)!.x);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] > xs[i - 1], `column of step ${i} after step ${i - 1}: ${xs}`);
  assert.ok(c.get('ask')!.x > c.get('check')!.x, 'the "ask again" block comes after the check, not in the first column');
});

test('a straight chain stays on one line', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const c = centres(autoLayout(doc(ids, [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e']]), { pageId: 'p' }));
  assert.equal(new Set(ids.map((id) => c.get(id)!.y)).size, 1);
});

test('branches do not overlap and the parent sits between them', () => {
  const c = centres(autoLayout(doc(['a', 'b1', 'b2', 'b3', 'z'], [['a', 'b1'], ['a', 'b2'], ['a', 'b3'], ['b1', 'z'], ['b2', 'z'], ['b3', 'z']]), { pageId: 'p' }));
  const ys = ['b1', 'b2', 'b3'].map((id) => c.get(id)!.y).sort((p, q) => p - q);
  assert.ok(ys[1] - ys[0] >= 80 && ys[2] - ys[1] >= 80, `gap between branches: ${ys}`);
  assert.equal(c.get('a')!.y, ys[1]);
  assert.equal(c.get('z')!.y, ys[1]);
});

test('a pure cycle still lays out without throwing', () => {
  const c = centres(autoLayout(doc(['a', 'b', 'c'], [['a', 'b'], ['b', 'c'], ['c', 'a']]), { pageId: 'p' }));
  assert.equal(new Set(['a', 'b', 'c'].map((id) => c.get(id)!.x)).size, 3);
});
