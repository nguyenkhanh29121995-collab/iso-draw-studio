// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { escapeLayers, registerEscape, releaseField } from '../../src/ui/escape';
const key = (opts: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, ...opts });
describe('unified Escape', () => {
  it('closes dropdown before parent, only one layer per press', () => {
    const closed: string[] = [];
    const parent = registerEscape(() => closed.push('parent'), 60);
    const child = registerEscape(() => closed.push('child'), 100);
    try { const e = key(); escapeLayers(e); expect(e.defaultPrevented).toBe(true); expect(closed).toEqual(['child']); child(); escapeLayers(key()); expect(closed).toEqual(['child', 'parent']); }
    finally { child(); parent(); }
  });
  it('uses most recently opened layer at equal priority and removes stale layers', () => {
    const closed: string[] = [];
    const a = registerEscape(() => closed.push('a'));
    const b = registerEscape(() => closed.push('b'));
    try { escapeLayers(key()); expect(closed).toEqual(['b']); b(); escapeLayers(key()); expect(closed).toEqual(['b','a']); }
    finally { a(); b(); }
  });
  it('ignores IME, non-Escape, consumed and repeated events', () => {
    let calls = 0; const off = registerEscape(() => calls++);
    try { escapeLayers(key({ isComposing: true })); escapeLayers(key({ key: 'Enter' })); const e = key(); e.preventDefault(); escapeLayers(e); const repeat = key({ repeat: true }); escapeLayers(repeat); expect(repeat.defaultPrevented).toBe(true); expect(calls).toBe(0); }
    finally { off(); }
  });
  it('releases focused text field without running canvas commands', () => {
    const input = document.createElement('input'); document.body.append(input); input.focus();
    const e = key(); Object.defineProperty(e, 'target', { value: input });
    try { expect(releaseField(e)).toBe(true); expect(document.activeElement).not.toBe(input); expect(e.defaultPrevented).toBe(true); }
    finally { input.remove(); }
  });
});
