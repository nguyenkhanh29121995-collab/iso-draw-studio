import { expect, test } from 'vitest';
import { checkTranslations } from '../../scripts/i18n-check';

/** v1.33: every interface string has Vietnamese, and no string is translated two ways in two files. */
test('every interface string is translated, and only one way', () => {
  const { missing, clashes } = checkTranslations();
  expect(missing.map((m) => `${m.key} ← ${m.where.join(', ')}`)).toEqual([]);
  expect(clashes).toEqual([]);
}, 60_000);
