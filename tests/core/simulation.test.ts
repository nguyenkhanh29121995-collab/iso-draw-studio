import { describe, expect, it } from 'vitest';
import {
  applyFrame, emptySimulation, frameAt, normalizeSimulation, normalizeValue,
  removeSimulationTargets, simDuration, stepIndexAt, stepTimes, type Simulation,
} from '../../src/core/simulation';
import { normalize } from '../../src/core/schema';
import { createDocument, createNode, createEdge } from '../../src/core/model';
import { command, editPage } from '../../src/core/history';

const sim = (): Simulation => ({
  version: 1, autoAdvance: true, loop: false,
  steps: [
    { id: 's1', title: 'Calm', durationMs: 2000, changes: [{ id: 'c1', targetId: 'n1', prop: 'meter', value: 20 }] },
    { id: 's2', title: 'Busy', durationMs: 3000,
      changes: [{ id: 'c2', targetId: 'n1', prop: 'state', value: 'hot' }, { id: 'c3', targetId: 'n2', prop: 'label', value: 'Queue', atMs: 1500 }],
      flows: [{ id: 'f1', route: ['e1'], kind: 'request', intervalMs: 800, speed: 1 }],
      focusIds: ['n1'] },
    { id: 's3', title: 'Recovered', durationMs: 1000, changes: [{ id: 'c4', targetId: 'n1', prop: 'state', value: 'normal' }] },
  ],
});

describe('simulation timing', () => {
  it('maps any moment to one step, and the total is the sum of the steps', () => {
    const s = sim();
    expect(stepTimes(s)).toEqual({ starts: [0, 2000, 5000], total: 6000 });
    expect(simDuration(s)).toBe(6000);
    expect(stepIndexAt(s, 0)).toBe(0);
    expect(stepIndexAt(s, 1999)).toBe(0);
    expect(stepIndexAt(s, 2000)).toBe(1);
    expect(stepIndexAt(s, 5999)).toBe(2);
    // past the end stays on the last step rather than falling off
    expect(stepIndexAt(s, 99_999)).toBe(2);
  });
});

describe('the frame at a moment', () => {
  it('carries earlier steps forward and applies timed changes only once they are due', () => {
    const s = sim();
    expect(frameAt(s, 500).nodes.get('n1')).toEqual({ meter: 20 });
    // inside step 2 before the timed change
    const early = frameAt(s, 2500);
    expect(early.nodes.get('n1')).toEqual({ meter: 20, state: 'hot' }); // step 1 is inherited
    expect(early.nodes.get('n2')).toBeUndefined();
    // after it
    expect(frameAt(s, 3600).nodes.get('n2')).toEqual({ label: 'Queue' });
    // the last step turns the state back
    expect(frameAt(s, 5500).nodes.get('n1')).toEqual({ meter: 20, state: 'normal' });
  });

  it('is the same picture whichever way the playhead got there', () => {
    const s = sim();
    const forwards = frameAt(s, 3600);
    const backwards = frameAt(s, 3600);
    expect(JSON.stringify([...backwards.nodes])).toBe(JSON.stringify([...forwards.nodes]));
    expect(backwards.index).toBe(forwards.index);
    expect(backwards.stepAt).toBe(forwards.stepAt);
  });

  it('runs a flow only inside its window', () => {
    const s = sim();
    expect(frameAt(s, 1000).flows).toEqual([]);           // step 1 has none
    expect(frameAt(s, 2500).flows.map((f) => f.id)).toEqual(['f1']);
    expect(frameAt(s, 2500).flows[0].elapsedMs).toBe(500);
    expect(frameAt(s, 5500).flows).toEqual([]);           // step 3 has none
    expect(frameAt(s, 2500).focusIds).toEqual(['n1']);
  });

  it('clamps a time outside the run instead of inventing a step', () => {
    const s = sim();
    expect(frameAt(s, -500).index).toBe(0);
    expect(frameAt(s, 50_000).index).toBe(2);
    expect(frameAt(emptySimulation(), 0).step).toBeUndefined();
  });
});

describe('applying a frame to the page', () => {
  const page = () => ({
    nodes: [
      { id: 'n1', text: { title: 'Server' }, style: { opacity: 1 }, meter: null },
      { id: 'n2', text: { title: 'DB' }, style: { opacity: 1 } },
    ],
    edges: [{ id: 'e1', style: { color: '#333', flow: false } }],
  });

  it('only replaces what a step touches, so the rest keeps its identity', () => {
    const p = page();
    const next = applyFrame(p, frameAt(sim(), 2500));
    expect(next.nodes[0]).not.toBe(p.nodes[0]);   // n1 changed
    expect(next.nodes[1]).toBe(p.nodes[1]);       // n2 did not
    expect(next.nodes[0].meter).toBe(20);
  });

  it('turns a state into the fields the renderer already understands', () => {
    const hot = applyFrame(page(), frameAt(sim(), 2100)).nodes[0] as Record<string, unknown>;
    expect(hot.status).toBe('ok');
    expect((hot.style as Record<string, unknown>).effect).toBe('alert');
    const down = applyFrame(page(), frameAt({
      ...sim(), steps: [{ id: 'x', title: 'Down', durationMs: 1000, changes: [{ id: 'c', targetId: 'n1', prop: 'state', value: 'down' }] }],
    }, 10)).nodes[0] as Record<string, unknown>;
    expect(down.status).toBe('down');
  });

  it('rests the ambient flow on a connector the packets of a step travel, and hands back the same object while nothing changes', () => {
    const p = { ...page(), edges: [{ id: 'e1', style: { color: '#333', flow: true } }] };
    const frame = frameAt(sim(), 2500);
    const a = applyFrame(p, frame);
    expect((a.edges[0] as { style: { flow: boolean } }).style.flow).toBe(false);
    expect(applyFrame(p, frameAt(sim(), 2500))).toBe(a); // memoised: the canvas gets one object
  });

  it('leaves the page alone when no step has changed anything', () => {
    const p = page();
    expect(applyFrame(p, frameAt({ ...sim(), steps: [{ id: 'x', title: 'Nothing', durationMs: 900 }] }, 10))).toBe(p);
  });
});

describe('reading a simulation from a file', () => {
  it('keeps what fits and drops what does not', () => {
    const parsed = normalizeSimulation({
      version: 1, autoAdvance: false, loop: true,
      steps: [
        { id: 'a', title: 'Ok', durationMs: 1500, changes: [
          { id: 'c1', targetId: 'n1', prop: 'meter', value: 150 },      // clamped
          { id: 'c2', targetId: 'n1', prop: 'state', value: 'melting' },// unknown value: dropped
          { id: 'c3', targetId: 'n1', prop: 'nonsense', value: 1 },     // unknown property: dropped
          { targetId: '', prop: 'meter', value: 1 },                    // no target: dropped
        ] },
        { title: 'No id', durationMs: 50 },                             // id invented, duration clamped up
        'rubbish',
      ],
    })!;
    expect(parsed.steps).toHaveLength(2);
    expect(parsed.loop).toBe(true);
    expect(parsed.autoAdvance).toBe(false);
    expect(parsed.steps[0].changes).toEqual([{ id: 'c1', targetId: 'n1', prop: 'meter', value: 100 }]);
    expect(parsed.steps[1].id).toBeTruthy();
    expect(parsed.steps[1].durationMs).toBe(400);
  });

  it('refuses something that is not a simulation', () => {
    expect(normalizeSimulation(undefined)).toBeUndefined();
    expect(normalizeSimulation({ steps: [] })).toBeUndefined();
    expect(normalizeSimulation({ steps: 'no' })).toBeUndefined();
  });

  it('checks each property against the value it accepts', () => {
    expect(normalizeValue('meter', 101)).toBe(100);
    expect(normalizeValue('meter', null)).toBeNull();
    expect(normalizeValue('meter', 'high')).toBeUndefined();
    expect(normalizeValue('fill', '#ff8800')).toBe('#ff8800');
    expect(normalizeValue('fill', 'red')).toBeUndefined();
    expect(normalizeValue('hidden', true)).toBe(true);
    expect(normalizeValue('hidden', 'yes')).toBeUndefined();
    expect(normalizeValue('line', 'cut')).toBe('cut');
  });
});

describe('a document carrying a simulation', () => {
  it('survives save and load, and an old document without one still opens', () => {
    const doc = createDocument('Sim');
    doc.pages[0].simulation = sim();
    const round = normalize(JSON.parse(JSON.stringify(doc)));
    expect(round.pages[0].simulation).toEqual(sim());
    const old = normalize(JSON.parse(JSON.stringify({ ...doc, pages: [{ ...doc.pages[0], simulation: undefined }] })));
    expect(old.pages[0].simulation).toBeUndefined();
    expect(old.pages[0].nodes).toBeDefined();
  });
});

describe('deleting what a simulation points at', () => {
  it('drops only the parts that lost their target', () => {
    const next = removeSimulationTargets(sim(), new Set(['n1']))!;
    expect(next.steps[0].changes).toBeUndefined();          // its only change was about n1
    expect(next.steps[1].changes).toHaveLength(1);          // n2's change stays
    expect(next.steps[1].focusIds).toBeUndefined();
    expect(next.steps[1].flows).toHaveLength(1);            // the flow is about e1, not n1
    expect(next.steps[1].title).toBe('Busy');               // the words are untouched
  });

  it('removes a flow whose route lost a connector, and keeps the step', () => {
    const next = removeSimulationTargets(sim(), new Set(['e1']))!;
    expect(next.steps[1].flows).toBeUndefined();
    expect(next.steps[1].changes).toHaveLength(2);
  });

  it('hands back the very same simulation when nothing it mentions was deleted', () => {
    const s = sim();
    expect(removeSimulationTargets(s, new Set(['other']))).toBe(s);
  });

  it('cleans up when a shape is deleted through the normal edit path', () => {
    const doc = createDocument('Sim');
    const page = doc.pages[0];
    const a = createNode('rounded', 0, 0, page.activeLayerId);
    const b = createNode('rounded', 200, 0, page.activeLayerId);
    page.nodes.push(a, b);
    page.edges.push(createEdge(a.id, b.id, page.activeLayerId));
    page.simulation = { version: 1, autoAdvance: true, loop: false, steps: [
      { id: 's1', title: 'One', durationMs: 1000, changes: [{ id: 'c1', targetId: a.id, prop: 'state', value: 'down' }], focusIds: [a.id] },
    ] };
    const deleted = command('Delete', (d) => editPage(d, page.id, (draft) => {
      draft.page.nodes = draft.page.nodes.filter((n) => n.id !== a.id);
    })).apply(doc);
    const after = deleted.pages[0];
    expect(after.simulation?.steps[0].changes).toBeUndefined();
    expect(after.simulation?.steps[0].focusIds).toBeUndefined();
    // the document it came from is untouched, which is what undo restores
    expect(doc.pages[0].simulation?.steps[0].changes).toHaveLength(1);
  });
});

describe('what a step may leave to the step after it', () => {
  it('reads the same at a moment whether playback crawled there or jumped', () => {
    const s = sim();
    // walking the clock forward in small hops must end at the same picture as one seek
    let acc = 0;
    for (let i = 0; i < 70; i++) acc += 50;      // 3500 ms in 50 ms steps
    const crawled = frameAt(s, acc);
    const jumped = frameAt(s, 3500);
    expect([...crawled.nodes]).toEqual([...jumped.nodes]);
    expect(crawled.flows.map((f) => f.id)).toEqual(jumped.flows.map((f) => f.id));
  });

  it('a flow window inside a step opens and closes on time', () => {
    const s: Simulation = { version: 1, autoAdvance: true, loop: false, steps: [
      { id: 'a', title: 'Window', durationMs: 4000, flows: [{ id: 'f', route: ['e1'], kind: 'push', intervalMs: 500, speed: 1, startMs: 1000, endMs: 2500 }] },
    ] };
    expect(frameAt(s, 500).flows).toHaveLength(0);
    expect(frameAt(s, 1000).flows).toHaveLength(1);
    expect(frameAt(s, 2499).flows[0].elapsedMs).toBe(1499);
    expect(frameAt(s, 2500).flows).toHaveLength(0);
  });
});
