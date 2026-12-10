import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/core/model';
import { COLOR_THEMES, applyColorTheme, roleOf, themeById } from '../../src/core/colorThemes';

function sample() {
  const doc = createDocument('T'); const p = doc.pages[0]; const L = p.layers[0].id;
  const db = createNode('database', 0, 0, L), srv = createNode('server', 200, 0, L), box = createNode('container', -50, -50, L), txt = createNode('text', 0, 300, L, { text: { title: 'Hello' } });
  p.nodes.push(box, db, srv, txt); p.edges.push(createEdge(srv.id, db.id, L));
  return { doc, p, db, srv, box, txt };
}

describe('diagram colour themes', () => {
  it('maps shapes to roles', () => {
    const { db, srv, box, txt } = sample();
    expect([roleOf(db), roleOf(srv), roleOf(box), roleOf(txt)]).toEqual(['data', 'compute', 'container', 'neutral']);
  });
  it('every theme defines every role with valid colours', () => {
    for (const th of COLOR_THEMES) for (const sw of Object.values(th.roles)) { expect(/^#[0-9a-f]{6}$/i.test(sw.fill) && /^#[0-9a-f]{6}$/i.test(sw.stroke)).toBe(true); }
  });
  it('recolours the whole page (shapes, connectors, labels, page colour) as one undoable command', () => {
    const { doc, p, db, srv } = sample();
    const next = applyColorTheme(p.id, 'neon').apply(doc);
    const np = next.pages[0], neon = themeById('neon')!;
    expect(np.nodes.find((n) => n.id === db.id)!.style.fill).toBe(neon.roles.data.fill);
    expect(np.nodes.find((n) => n.id === srv.id)!.style.stroke).toBe(neon.roles.compute.stroke);
    expect(np.edges[0].style.color).toBe(neon.edge);
    expect(np.background.color).toBe(neon.background);
    expect(np.nodes.every((n) => n.kind === 'group' || n.textStyle.color === neon.text)).toBe(true);
    expect(doc.pages[0].nodes.find((n) => n.id === db.id)!.style.fill).not.toBe(neon.roles.data.fill); // original untouched
  });
  it('limits to the selection and keeps the page colour', () => {
    const { doc, p, db, srv } = sample();
    const np = applyColorTheme(p.id, 'blueprint', [db.id]).apply(doc).pages[0];
    expect(np.nodes.find((n) => n.id === db.id)!.style.fill).toBe(themeById('blueprint')!.roles.data.fill);
    expect(np.nodes.find((n) => n.id === srv.id)!.style.fill).toBe(p.nodes.find((n) => n.id === srv.id)!.style.fill);
    expect(np.background).toEqual(p.background);
  });
});
