import { expect, it } from 'vitest';
import { SHAPES, SHAPE_GROUPS } from '../../src/core/shapes';
import { EXPANDED_SHAPES } from '../../src/core/expandedShapes';
import { EXPANDED_ICONS } from '../../src/core/expandedIcons';
import { createNode } from '../../src/core/model';
import { SHAPE_GROUP } from '../../server/src/shapeCatalog';
import { shapeFilter } from '../../src/core/shapeAccess';
import { typeFromStyle } from '../../src/core/io/drawio';
it('adds 500 distinct vector symbols with registered geometry and permissions', () => {
  expect(EXPANDED_SHAPES).toHaveLength(500);
  expect(new Set(Object.values(EXPANDED_ICONS)).size).toBe(500);
  expect(new Set(SHAPES.map(d => d.type)).size).toBe(SHAPES.length);
  for (const d of EXPANDED_SHAPES) {
    expect(SHAPE_GROUPS).toContain(d.group);
    expect(SHAPE_GROUP[d.type]).toBe(d.group);
    expect(createNode(d.type, 100, 100, 'layer').icon).toBe(d.icon);
    expect(typeFromStyle(d.drawio, d.w, d.h)).toBe(d.type);
    expect(shapeFilter({ enabled: true, off: ['g:' + d.group] })(d.type)).toBe(false);
  }
});
