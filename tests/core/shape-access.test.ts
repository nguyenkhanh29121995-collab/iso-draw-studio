import { describe, expect, it } from 'vitest';
import { countAllowed, shapeFilter } from '../../src/core/shapeAccess';
import { SHAPES } from '../../src/core/shapes';

const k8s = SHAPES.filter((d) => d.group === 'Kubernetes');

describe('shape library switches', () => {
  it('no rules = everything allowed; unknown types always allowed', () => {
    const ok = shapeFilter(undefined);
    expect(SHAPES.every((d) => ok(d.type))).toBe(true);
    expect(shapeFilter({ enabled: false, off: [] })('image-not-a-library-shape')).toBe(true);
  });
  it('global: master AND group AND shape', () => {
    expect(countAllowed({ enabled: false, off: [] })).toBe(0);
    const ok = shapeFilter({ enabled: true, off: ['g:Kubernetes', 's:server'] });
    expect(k8s.some((d) => ok(d.type))).toBe(false);
    expect(ok('server')).toBe(false);
    expect(ok('database')).toBe(true);
    expect(countAllowed({ enabled: true, off: ['g:Kubernetes', 's:server'] })).toBe(SHAPES.length - k8s.length - 1);
  });
  it('layers: the most specific key in a layer wins, later layers replace earlier results', () => {
    // master off for everyone, but this user gets Kubernetes except one shape
    const one = k8s[0].type;
    const ok = shapeFilter({ enabled: false, off: [], layers: [{ 'g:Kubernetes': true, ['s:' + one]: false }] });
    expect(ok(k8s[1].type)).toBe(true);
    expect(ok(one)).toBe(false);
    expect(ok('database')).toBe(false);
    // group layer says '*' on and database off; the personal layer turns database back on
    const ok2 = shapeFilter({ enabled: false, off: [], layers: [{ '*': true, 's:database': false }, { 's:database': true }] });
    expect(ok2('database')).toBe(true);
    expect(ok2('server')).toBe(true);
    // personal '*' off beats a more specific group-layer on (later layer wins)
    const ok3 = shapeFilter({ enabled: true, off: [], layers: [{ 's:server': true }, { '*': false }] });
    expect(ok3('server')).toBe(false);
  });
});
