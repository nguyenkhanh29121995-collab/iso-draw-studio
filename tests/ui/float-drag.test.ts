import { expect, test } from 'vitest';
import { clampOffset } from '../../src/ui/useFloatDrag';
import { DEFAULT_SHORTCUTS, normalizeCombo, ShortcutRegistry } from '../../src/core/shortcuts';

const stage = { left: 0, top: 50, width: 1000, height: 600 };

test('a card that fits stays wholly inside the canvas', () => {
  const home = { left: 600, top: 100, width: 340, height: 200 };
  expect(clampOffset({ x: 0, y: 0 }, home, stage)).toEqual({ x: 0, y: 0 });
  expect(clampOffset({ x: 5000, y: 5000 }, home, stage)).toEqual({ x: 60, y: 350 });   // right and bottom edges (canvas bottom 650)
  expect(clampOffset({ x: -5000, y: -5000 }, home, stage)).toEqual({ x: -600, y: -50 }); // left and top edges
  expect(clampOffset({ x: -120, y: 40 }, home, stage)).toEqual({ x: -120, y: 40 });
});

test('a card wider or taller than the canvas keeps its left edge and its header in view', () => {
  const wide = { left: 0, top: 400, width: 1180, height: 240 };
  const o = clampOffset({ x: -300, y: -800 }, wide, stage);
  expect(o.x).toBe(0);              // its handle (on the left) stays reachable
  expect(400 + o.y).toBe(50);       // its header at the top of the canvas
  const tall = { left: 10, top: 60, width: 300, height: 900 };
  expect(clampOffset({ x: 0, y: 300 }, tall, stage).y).toBe(-10); // pinned with its header at the top
});

test('the timeline and simulation shortcuts are bound and clash with nothing else', () => {
  const by = (id: string) => DEFAULT_SHORTCUTS.find((s) => s.id === id)?.keys;
  expect(by('timeline')).toBe('Alt+T');
  expect(by('simulation')).toBe('Alt+S');
  expect(by('simPreview')).toBe('Alt+Shift+S');
  const seen = new Map<string, string>();
  for (const s of DEFAULT_SHORTCUTS) {
    if (!s.keys) continue;
    const c = normalizeCombo(s.keys), other = seen.get(c);
    if (other) expect(other).toBe(s.id); // the same command may have two combos, two commands may not share one
    seen.set(c, s.id);
  }
  const r = new ShortcutRegistry();
  expect(r.resolve('Alt+s')).toBe('simulation');
  expect(r.resolve('Alt+Shift+S')).toBe('simPreview');
  expect(r.resolve('Alt+T')).toBe('timeline');
});
