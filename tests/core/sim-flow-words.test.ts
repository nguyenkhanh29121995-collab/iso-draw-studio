/** v1.34: what a flow carries and says survives a save and a reload; junk is dropped. */
import { expect, test } from 'vitest';
import { normalizeSimulation } from '../../src/core/simulation';

const sim = (flow: object) => normalizeSimulation({ steps: [{ id: 's', title: 'x', durationMs: 3000, flows: [{ id: 'f', route: ['e1'], kind: 'request', intervalMs: 900, speed: 1, ...flow }] }] })!.steps[0].flows![0];

test('carrier, call, answer and reply tag are kept', () => {
  const f = sim({ carrier: 'actor', label: 'POST /orders', arrivalText: '201 Created', replyLabel: '200 · 18 ms', onArrival: 'reply' });
  expect(f).toMatchObject({ carrier: 'actor', label: 'POST /orders', arrivalText: '201 Created', replyLabel: '200 · 18 ms' });
});

test('a plain packet, an unknown carrier and empty words leave nothing behind', () => {
  expect(sim({ carrier: 'packet', arrivalText: '  ', replyLabel: '' })).not.toHaveProperty('carrier');
  expect(sim({ carrier: 'packet' })).not.toHaveProperty('arrivalText');
  expect(sim({ carrier: 'rocket' }).carrier).toBe('packet');
  expect(sim({ arrivalText: 'x'.repeat(90) }).arrivalText).toHaveLength(40);
});
