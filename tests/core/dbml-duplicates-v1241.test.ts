import { describe, expect, it } from 'vitest';
import { createDocument, createPage } from '../../src/core/model';
import { copyFragment, deleteItems, pasteFragment } from '../../src/core/ops';
import { parseDbml } from '../../src/core/dbml/parse';
import { pageFromDbml, syncCanvasEdit } from '../../src/core/dbml/patch';

const code = 'Table APPLICATION {\n id integer [pk]\n}\n';
function fixture() {
  const page = pageFromDbml(createPage(), code).page;
  const original = page.nodes[0];
  const doc = { ...createDocument(), pages: [page] };
  const copy = pasteFragment(page.id, copyFragment(page, [original.id]), { x: 20, y: 20 });
  const copied = syncCanvasEdit(page, copy.cmd.apply(doc).pages[0])!;
  return { page, original, doc, copied, copyId: copy.ids[0] };
}
describe('DBML table identity regression 1.24.1', () => {
  it('gives copies a distinct declaration and preserves the original when deleting them', () => {
    const { page, original, doc, copied, copyId } = fixture();
    expect(copied.nodes).toHaveLength(2);
    expect(copied.nodes.find(n => n.id === original.id)?.dbml).toBe('table:public.APPLICATION');
    expect(copied.nodes.find(n => n.id === copyId)?.dbml).toBe('table:public.APPLICATION_2');
    const removed = deleteItems(page.id, [copyId]).apply({ ...doc, pages: [copied] }).pages[0];
    const result = syncCanvasEdit(copied, removed)!;
    expect(result.nodes.map(n => n.id)).toEqual([original.id]);
    expect(parseDbml(result.dbml!).tables).toHaveLength(1);
  });
  it('does not delete the declaration when a legacy duplicate key is removed', () => {
    const { page, original } = fixture();
    const legacy = { ...page, nodes: [original, { ...original, id: 'legacy-copy' }] };
    const result = syncCanvasEdit(legacy, { ...legacy, nodes: [original] })!;
    expect(result.nodes.map(n => n.id)).toEqual([original.id]);
    expect(result.dbml).toBe(code);
  });
  it('marks both declarations as errors and keeps the last valid diagram', () => {
    const { page, original } = fixture();
    const invalid = pageFromDbml(page, code + code);
    expect(invalid.ast.errors).toHaveLength(2);
    expect(invalid.page.nodes.map(n => n.id)).toEqual([original.id]);
  });
  it('keeps both table IDs on a conflicting canvas rename and recovers after correcting the code', () => {
    const { copied, copyId } = fixture();
    const renamed = { ...copied, nodes: copied.nodes.map(n => n.id === copyId ? { ...n, text: { ...n.text, title: 'APPLICATION' } } : n) };
    const invalid = syncCanvasEdit(copied, renamed)!;
    expect(parseDbml(invalid.dbml!).errors).toHaveLength(2);
    expect(invalid.nodes.map(n => n.id)).toEqual(copied.nodes.map(n => n.id));
    expect(pageFromDbml(invalid, copied.dbml!).page.nodes).toHaveLength(2);
  });
  it('allows the same table name in distinct schemas', () => {
    expect(parseDbml('Table a.users {\n id int\n}\nTable b.users {\n id int\n}').errors).toEqual([]);
  });
});
