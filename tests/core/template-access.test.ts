import { describe, expect, it } from 'vitest';
import { TEMPLATE_CATALOG, templateFilter } from '../../src/core/templateAccess';
import { TEMPLATES } from '../../src/core/templates';

describe('template switches', () => {
  it('lists every built-in template plus the two database starters', () => {
    expect(TEMPLATE_CATALOG.map((x) => x.id)).toEqual(['dbml', 'nosql', ...TEMPLATES.map((x) => x.id)]);
  });
  it('global master, category and template; then group and user layers (most specific key wins)', () => {
    const flow = TEMPLATES.find((x) => x.category === 'flowchart')!.id;
    const arch = TEMPLATES.find((x) => x.category === 'architecture')!.id;
    expect(templateFilter(undefined)(flow)).toBe(true);
    const g = templateFilter({ enabled: true, off: ['c:flowchart', 't:dbml'] });
    expect([g(flow), g(arch), g('dbml'), g('nosql')]).toEqual([false, true, false, true]);
    // a group turns one flowchart back on, the user turns databases off
    const u = templateFilter({ enabled: true, off: ['c:flowchart'], layers: [{ ['t:' + flow]: true }, { 'c:database': false }] });
    expect([u(flow), u('nosql'), u(arch)]).toEqual([true, false, true]);
    // master off: only what a layer switches on
    const m = templateFilter({ enabled: false, off: [], layers: [{ 'c:architecture': true }] });
    expect([m(arch), m(flow)]).toEqual([true, false]);
    // organisation templates (not in the catalog) are never blocked here
    expect(m('org-123')).toBe(true);
  });
});
