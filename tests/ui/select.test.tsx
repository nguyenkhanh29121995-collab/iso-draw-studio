// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { Select } from '../../src/ui/Select';

const hosts: HTMLElement[] = [];
afterEach(() => { for (const host of hosts) host.remove(); hosts.length = 0; document.querySelectorAll('.paper-select-menu').forEach((item) => item.remove()); });

test('custom dropdown selects values, respects disabled options and keyboard navigation', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.appendChild(host); hosts.push(host);
  const root = createRoot(host), change = vi.fn();
  await act(async () => root.render(<Select value="a" aria-label="Choice" onChange={change}>
    <option value="a">Alpha</option><option value="x" disabled>Unavailable</option><option value="b">Beta</option>
  </Select>));
  const button = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  expect(button.textContent).toContain('Alpha');
  await act(async () => button.click());
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelectorAll('[role="option"]')).toHaveLength(3);
  await act(async () => document.querySelector('[role="listbox"]')!.dispatchEvent(new Event('scroll', { bubbles: true })));
  expect(button.getAttribute('aria-expanded')).toBe('true');
  await act(async () => button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
  await act(async () => button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(change).toHaveBeenCalledWith({ target: { value: 'b' }, currentTarget: { value: 'b' } });
  await act(async () => button.click());
  await act(async () => (document.querySelector('[role="option"][aria-disabled="true"]') as HTMLElement).click());
  expect(change).toHaveBeenCalledTimes(1);
  await act(async () => (document.querySelectorAll('[role="option"]')[2] as HTMLElement).click());
  expect(change).toHaveBeenCalledTimes(2);
  expect(host.querySelector('select')).toBeNull();
  await act(async () => root.unmount());
});

test('disabled custom dropdown never opens', async () => {
  const host = document.createElement('div'); document.body.appendChild(host); hosts.push(host);
  const root = createRoot(host);
  await act(async () => root.render(<Select value="one" disabled onChange={() => undefined}><option value="one">One</option></Select>));
  const button = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  expect(button.disabled).toBe(true);
  await act(async () => button.click());
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  await act(async () => root.unmount());
});

test('upward dropdown stays attached to the trigger near the bottom of the viewport', async () => {
  const host = document.createElement('div'); document.body.appendChild(host); hosts.push(host);
  const root = createRoot(host);
  await act(async () => root.render(<Select value="linear" onChange={() => undefined}>
    <option value="linear">Linear</option><option value="in">Ease in</option>
    <option value="out">Ease out</option><option value="both">Ease in/out</option>
  </Select>));
  const button = host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({ left: 174, right: 280, width: 106, top: 680, bottom: 714, height: 34, x: 174, y: 680, toJSON: () => undefined });
  await act(async () => button.click());
  const menu = document.querySelector<HTMLElement>('.paper-select-menu')!;
  expect(Number.parseFloat(menu.style.top)).toBeGreaterThan(520);
  expect(Number.parseFloat(menu.style.top)).toBeCloseTo(680 - (4 * 31 + 12) - 5);
  await act(async () => root.unmount());
});
