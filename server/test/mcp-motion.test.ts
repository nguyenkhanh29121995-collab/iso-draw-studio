// v1.39.3: Claude writes a page's simulation, timeline and block effects through MCP — cleaned by the editor's
// own readers (a copy kept in step with src/core), ids checked against the page, undoable
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyChange, getSimulation, setSimulation, setTimeline, updateBlocks } from '../src/mcp/executor.js';
import { MODULES, serverCopy } from '../../scripts/gen-server-core.js';

const node = (id: string) => ({ id, kind: 'shape', type: 'server', transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 }, style: {}, text: { title: id }, data: {}, tags: [] });
const doc = () => ({ id: 'd', name: 'd', assets: {}, pages: [{ id: 'p', name: 'P', layers: [{ id: 'l' }], activeLayerId: 'l',
  nodes: [node('web'), node('api'), node('db')], edges: [{ id: 'e1', source: { nodeId: 'web' }, target: { nodeId: 'api' }, style: {} }, { id: 'e2', source: { nodeId: 'api' }, target: { nodeId: 'db' }, style: {} }] }] }) as never;
type P = { simulation?: { steps: { id: string; title: string; durationMs: number; flows?: { route: string[] }[] }[] }; timeline?: { duration: number; tracks: unknown[] }; nodes: { id: string; style: { effect?: string }; animation?: { preset: string } }[] };
const page0 = (d: unknown) => (d as { pages: P[] }).pages[0];

test('the server copies of simulation.ts / timeline.ts match the app (run: npx tsx scripts/gen-server-core.ts)', () => {
  const root = join(import.meta.dirname, '..', '..');
  for (const m of MODULES) assert.equal(readFileSync(join(root, `server/src/shared/${m}.ts`), 'utf8'), serverCopy(m, readFileSync(join(root, `src/core/${m}.ts`), 'utf8')), `server/src/shared/${m}.ts is stale`);
});

test('set_simulation: cleaned (ids filled, durations clamped), readable back, undoable', () => {
  const r = setSimulation(doc(), { pageId: 'p', simulation: { steps: [
    { title: 'Request', durationMs: 50, flows: [{ route: ['e1', 'e2'], kind: 'request', intervalMs: 600, speed: 1 }], focusIds: ['api'] },
    { title: 'DB down', changes: [{ targetId: 'db', prop: 'state', value: 'down' }] }] } });
  const sim = page0(r.doc).simulation!;
  assert.equal(sim.steps.length, 2);
  assert.ok(sim.steps.every((s) => typeof s.id === 'string' && s.id));
  assert.equal(sim.steps[0].durationMs, 400, 'clamped to the editor minimum');
  assert.deepEqual((getSimulation(r.doc, { pageId: 'p' }).result as { simulation: unknown }).simulation, sim);
  assert.equal(page0(applyChange(r.doc, r.change, 'before').doc).simulation, undefined);
  // and removing it
  const off = setSimulation(r.doc, { pageId: 'p', simulation: null });
  assert.equal(page0(off.doc).simulation, undefined);
});

test('set_simulation: an id that is not on the page is refused with the reason', () => {
  assert.throws(() => setSimulation(doc(), { pageId: 'p', simulation: { steps: [{ title: 'x', flows: [{ route: ['e1', 'nope'], kind: 'request', intervalMs: 500, speed: 1 }] }] } }), /connector nope/);
  assert.throws(() => setSimulation(doc(), { pageId: 'p', simulation: { steps: [] } }), /at least one step/);
});

test('set_timeline: tracks on page ids only; undoable', () => {
  const r = setTimeline(doc(), { pageId: 'p', timeline: { duration: 4000, loop: true, tracks: [{ id: 't1', kind: 'shape', target: 'api', keys: [{ at: 0, value: 0 }, { at: 1000, value: 1 }] }] } });
  assert.equal(page0(r.doc).timeline!.tracks.length, 1);
  assert.equal(page0(applyChange(r.doc, r.change, 'before').doc).timeline, undefined);
  assert.throws(() => setTimeline(doc(), { pageId: 'p', timeline: { duration: 4000, tracks: [{ id: 't', kind: 'shape', target: 'ghost', keys: [] }] } }), /ghost/);
});

test('update_blocks: effect and animation', () => {
  const r = updateBlocks(doc(), { pageId: 'p', updates: [{ id: 'db', effect: 'alert', animation: { preset: 'bounce', duration: 800 } }] });
  const db = page0(r.doc).nodes.find((n) => n.id === 'db')!;
  assert.equal(db.style.effect, 'alert');
  assert.equal(db.animation!.preset, 'bounce');
  assert.throws(() => updateBlocks(doc(), { pageId: 'p', updates: [{ id: 'db', effect: 'explode' }] }), /must be one of/);
});
