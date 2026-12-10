import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdminMonitor, sharedSample } from '../src/adminMonitor.js';
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

test('20 simultaneous subscribers and a REST reader share one collection', async () => {
  let calls = 0; const m = new AdminMonitor();
  const read = m.register('metrics', 1000, async () => { calls++; await sleep(5); return { count: calls }; });
  const samples: unknown[] = [];
  const off = Array.from({ length: 20 }, () => m.subscribe('metrics', f => samples.push(f.data)));
  assert.deepEqual(await read(), { count: 1 }); await sleep(10);
  assert.equal(calls, 1); assert.equal(samples.length, 20);
  off.forEach(fn => fn());
});
test('unsubscribe last listener stops recurring collection', async () => {
  let calls = 0; const m = new AdminMonitor(); m.register('x', 20, async () => ++calls);
  const off = m.subscribe('x', () => {}); await sleep(5); off(); await sleep(150);
  assert.equal(calls, 1);
});
test('subscribe during pending collection does not launch or send twice', async () => {
  let release!: (n: number) => void, calls = 0; const m = new AdminMonitor();
  m.register('x', 1000, () => { calls++; return new Promise<number>(r => { release = r; }); });
  const off1 = m.subscribe('x', () => assert.fail('unsubscribed'));
  await sleep(0); off1(); const frames: unknown[] = []; const off2 = m.subscribe('x', f => frames.push(f.data));
  release(42); await sleep(5); assert.deepEqual(frames, [42]); assert.equal(calls, 1); off2();
});
test('collection errors are isolated and retry after interval', async () => {
  let now = 0, calls = 0; const m = new AdminMonitor(() => now);
  const read = m.register('x', 50, async () => { if (++calls === 1) throw new Error('db private detail'); return 2; });
  await assert.rejects(read(), /Monitoring sample unavailable/); now = 60; assert.equal(await read(), 2);
});
test('sharedSample deduplicates concurrent work, expires, and retries failures', async () => {
  let now = 0, calls = 0;
  const read = sharedSample(async () => { calls++; if (calls === 2) throw new Error('failure'); return calls; }, 50, () => now);
  assert.deepEqual(await Promise.all(Array.from({ length: 30 }, read)), Array(30).fill(1));
  assert.equal(await read(), 1); now = 51; await assert.rejects(read(), /failure/); assert.equal(await read(), 3);
});
test('separate topics share costly data and keep independent cadence', async () => {
  let now = 0, loads = 0; const m = new AdminMonitor(() => now);
  const db = sharedSample(async () => ++loads, 100, () => now);
  const a = m.register('a', 10, db), b = m.register('b', 60, db);
  assert.deepEqual(await Promise.all([a(), b()]), [1, 1]); now = 20; assert.equal(await a(), 1); now = 110; assert.equal(await b(), 2); assert.equal(loads, 2);
});
