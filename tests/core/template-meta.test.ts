/** v1.36: the light template list loaded at start (core/templateMeta) matches the builders
 *  (core/templates, downloaded when a template is used): same ids, names, descriptions, categories, icons. */
import { expect, test } from 'vitest';
import { TEMPLATE_META } from '../../src/core/templateMeta';
import { TEMPLATES } from '../../src/core/templates';

test('every template is listed once, with the same words and icons as its builder', () => {
  expect(TEMPLATE_META).toEqual(TEMPLATES.map(({ id, name, description, category, icons }) => ({ id, name, description, category, icons })));
});
