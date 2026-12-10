/** v1.31: a step simulation edited by two people at once. Steps, and the changes, flows, numbers,
 *  callouts and notes inside them, are id-keyed collections in the shared document, so two people
 *  editing different steps — or different parts of one step — both keep their work. */
import { describe, expect, test } from 'vitest';
import * as Y from 'yjs';
import { applyJsonToY, genesis, YJsonView, type Json } from '../../src/collab/ymodel';
import { createDocument } from '../../src/core/model';
import type { Simulation, SimStep } from '../../src/core/simulation';
import type { DiagramDocument } from '../../src/core/types';

type Doc = DiagramDocument;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

class Client {
  doc = new Y.Doc();
  view = new YJsonView(this.doc);
  shown!: Doc;
  outbox: Uint8Array[] = [];
  constructor(state: Uint8Array) {
    Y.applyUpdate(this.doc, state, 'remote');
    this.doc.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'remote') this.outbox.push(u); });
    this.shown = this.view.json() as unknown as Doc;
  }
  edit(fn: (d: Doc) => Doc) {
    const next = fn(this.shown);
    applyJsonToY(this.doc, this.shown as unknown as Json, next as unknown as Json, 'local');
    this.shown = next;
  }
  receive(u: Uint8Array) { Y.applyUpdate(this.doc, u, 'remote'); this.shown = this.view.json() as unknown as Doc; }
}
const flush = (clients: Client[]) => { for (const c of clients) for (const u of c.outbox.splice(0)) for (const o of clients) if (o !== c) o.receive(u); };
const sim = (d: Doc) => d.pages[0].simulation!;
const editStep = (d: Doc, id: string, fn: (s: SimStep) => SimStep): Doc => ({
  ...d, pages: d.pages.map((p, i) => i ? p : { ...p, simulation: { ...p.simulation!, steps: p.simulation!.steps.map((s) => s.id === id ? fn(s) : s) } }),
});

function start() {
  const d = createDocument('Shared');
  const simulation: Simulation = {
    version: 1, autoAdvance: true, loop: false,
    steps: ['s1', 's2', 's3'].map((id, i) => ({
      id, title: `Step ${i + 1}`, durationMs: 4000,
      metrics: [{ id: 'm1', label: 'Latency', value: '40 ms' }],
      changes: [{ id: `c-${id}`, targetId: 'n1', prop: 'meter', value: 10 * (i + 1) }],
    })),
  };
  d.pages[0].simulation = simulation;
  const { doc } = genesis(plain(d) as unknown as Json, 'p1');
  const state = Y.encodeStateAsUpdate(doc);
  return { a: new Client(state), b: new Client(state) };
}

describe('simulation editing by two people at once', () => {
  test('two different steps edited at the same time both keep their change', () => {
    const { a, b } = start();
    a.edit((d) => editStep(d, 's1', (s) => ({ ...s, explanation: 'Written by A' })));
    b.edit((d) => editStep(d, 's3', (s) => ({ ...s, durationMs: 9000 })));
    flush([a, b]);
    for (const c of [a, b]) {
      expect(sim(c.shown).steps.find((s) => s.id === 's1')!.explanation).toBe('Written by A');
      expect(sim(c.shown).steps.find((s) => s.id === 's3')!.durationMs).toBe(9000);
    }
    expect(a.shown).toEqual(b.shown);
  });

  test('one adds a step while the other edits a step: both land', () => {
    const { a, b } = start();
    a.edit((d) => ({ ...d, pages: d.pages.map((p, i) => i ? p : { ...p, simulation: { ...p.simulation!, steps: [...p.simulation!.steps, { id: 's4', title: 'New', durationMs: 3000 }] } }) }));
    b.edit((d) => editStep(d, 's2', (s) => ({ ...s, title: 'Renamed by B' })));
    flush([a, b]);
    for (const c of [a, b]) {
      expect(sim(c.shown).steps.map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4']);
      expect(sim(c.shown).steps[1].title).toBe('Renamed by B');
    }
  });

  test('inside one step, a change and a number edited by two people both survive', () => {
    const { a, b } = start();
    a.edit((d) => editStep(d, 's2', (s) => ({ ...s, changes: s.changes!.map((c) => ({ ...c, value: 77 })) })));
    b.edit((d) => editStep(d, 's2', (s) => ({ ...s, metrics: s.metrics!.map((m) => ({ ...m, value: '250 ms' })) })));
    flush([a, b]);
    for (const c of [a, b]) {
      const s2 = sim(c.shown).steps[1];
      expect(s2.changes![0].value).toBe(77);
      expect(s2.metrics![0].value).toBe('250 ms');
    }
  });

  test('a reorder and an edit at the same time: the new order and the edit both hold', () => {
    const { a, b } = start();
    a.edit((d) => ({ ...d, pages: d.pages.map((p, i) => i ? p : { ...p, simulation: { ...p.simulation!, steps: [p.simulation!.steps[2], p.simulation!.steps[0], p.simulation!.steps[1]] } }) }));
    b.edit((d) => editStep(d, 's1', (s) => ({ ...s, durationMs: 1234 })));
    flush([a, b]);
    for (const c of [a, b]) {
      expect(sim(c.shown).steps.map((s) => s.id)).toEqual(['s3', 's1', 's2']);
      expect(sim(c.shown).steps[1].durationMs).toBe(1234);
    }
  });
});

describe('document model version', () => {
  test('the editor announces the same model version the shared document uses', async () => {
    const { COLLAB_MODEL } = await import('../../src/collab/ymodel');
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../../src/ui/Presence.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(new RegExp(`PRESENCE_COLLAB_MODEL = ${COLLAB_MODEL};`));
    const server = readFileSync(new URL('../../server/src/ymodel.ts', import.meta.url), 'utf8');
    expect(server).toMatch(new RegExp(`COLLAB_MODEL = ${COLLAB_MODEL};`));
  });
});
