// @vitest-environment jsdom
/** v1.34: the admin section search hides what does not match — accents ignored, a group whose title
 *  matches keeps everything in it, an empty group disappears. */
import { expect, test } from 'vitest';
import { applyFilter, matchesQuery } from '../../src/ui/admin/SectionFilter';

const html = `
  <section class="ag"><header class="ag-head"><b>Trình chiếu &amp; hoạt ảnh</b></header>
    <label class="ag-kid">Timeline hoạt ảnh</label><label class="ag-kid">Mô phỏng từng bước</label></section>
  <section class="ag"><header class="ag-head"><b>Bảo mật</b></header>
    <label class="afield">Mật khẩu</label><label class="afield">Xác thực 2 lớp</label></section>`;

test('words match without accents, all of them', () => {
  expect(matchesQuery('Mô phỏng từng bước', 'mo phong')).toBe(true);
  expect(matchesQuery('Mô phỏng từng bước', 'phong timeline')).toBe(false);
});

test('only matching items stay; a group whose title matches keeps its items; empty groups go', () => {
  const root = document.createElement('div'); root.innerHTML = html;
  const hidden = () => [...root.querySelectorAll('[data-sf-hide]')].map((e) => e.textContent!.replace(/\s+/g, ' ').slice(0, 12).trim());
  expect(applyFilter(root, 'mo phong')).toBe(1);
  expect(hidden()).toEqual(['Timeline hoạ', 'Bảo mật Mật', 'Mật khẩu', 'Xác thực 2 l']);
  expect(applyFilter(root, 'bao mat')).toBe(2);
  expect(hidden()).toEqual(['Trình chiếu', 'Timeline hoạ', 'Mô phỏng từn']);
  expect(applyFilter(root, '')).toBe(-1);
  expect(hidden()).toEqual([]);
});

test('a group found by its title counts, even with only buttons inside; a row of buttons is searchable', () => {
  const root = document.createElement('div');
  root.innerHTML = `<section class="ag"><header class="ag-head"><b>Email thử</b></header><div class="asub-body"><div class="acts"><button>Gửi</button></div></div></section>
    <section class="ag"><header class="ag-head"><b>Cảnh báo</b></header><div class="asub-body"><div class="acts"><button>Gửi cảnh báo thử</button></div><label class="afield">Webhook</label></div></section>`;
  expect(applyFilter(root, 'email')).toBe(1);
  expect(applyFilter(root, 'canh bao thu')).toBe(1);               // the button row matched, the webhook field did not
  expect(root.querySelector('.afield')!.hasAttribute('data-sf-hide')).toBe(true);
  expect(applyFilter(root, 'canh bao')).toBe(2);                    // the title matched: all of it stays
  expect(root.querySelector('.afield')!.hasAttribute('data-sf-hide')).toBe(false);
  expect(applyFilter(root, 'webhook')).toBe(1);
  expect(root.querySelectorAll('[data-sf-hide]').length).toBe(3); // the "Email thử" group with its buttons row, and the alert buttons row
});
