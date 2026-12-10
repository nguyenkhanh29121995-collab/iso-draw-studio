import { describe, expect, it } from 'vitest';
import { parseCsv, peopleFromCsv, settingsDiff } from '../../src/core/adminText';

describe('people from CSV', () => {
  it('reads a header in any order, quotes and semicolons', () => {
    expect(peopleFromCsv('Nhóm;Họ tên;Email\nLOS;"Nguyễn, Lan";Lan@Bank.vn\n;Minh;minh@bank.vn\n')).toEqual([
      { email: 'lan@bank.vn', name: 'Nguyễn, Lan', group: 'LOS' },
      { email: 'minh@bank.vn', name: 'Minh', group: undefined },
    ]);
  });
  it('without a header the order is email, name, group', () => {
    expect(peopleFromCsv('﻿a@b.vn,An,Risk\r\nc@d.vn\r\n')).toEqual([{ email: 'a@b.vn', name: 'An', group: 'Risk' }, { email: 'c@d.vn', name: undefined, group: undefined }]);
  });
  it('keeps doubled quotes and skips empty lines', () => {
    expect(parseCsv('a,"say ""hi""",c\n\n\nd')).toEqual([['a', 'say "hi"', 'c'], ['d']]);
  });
  it('tab separated (pasted from Excel)', () => {
    expect(peopleFromCsv('email\tname\nx@y.vn\tX')).toEqual([{ email: 'x@y.vn', name: 'X', group: undefined }]);
  });
});

describe('settings diff', () => {
  it('lists changed leaves with dotted paths', () => {
    const a = { branding: { appName: 'A', tone: 'info' }, limits: { n: 1 }, list: [1] };
    const b = { branding: { appName: 'B', tone: 'info' }, limits: { n: 1 }, list: [1, 2], extra: true };
    expect(settingsDiff(a, b)).toEqual([
      { path: 'branding.appName', from: '"A"', to: '"B"' },
      { path: 'extra', from: '—', to: 'true' },
      { path: 'list', from: '[1]', to: '[1,2]' },
    ]);
  });
});
