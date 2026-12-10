import { expect, it } from 'vitest';
import { SHAPES } from '../../src/core/shapes';
import { SHAPE_GROUP } from '../../server/src/shapeCatalog';

it('the server copy of the shape catalogue matches the library (else run scripts/gen-shape-catalog.ts)', () => {
  expect(Object.keys(SHAPE_GROUP).length).toBe(SHAPES.length);
  for (const d of SHAPES) expect(SHAPE_GROUP[d.type]).toBe(d.group);
});
