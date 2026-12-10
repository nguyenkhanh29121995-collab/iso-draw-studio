// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { SceneRenderer } from '../../src/render/SceneRenderer';

/** A renderer without WebGL: only what the adaptive pixel ratio touches. */
function renderer(dpr: number, heavy = false) {
  Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true });
  let pr = Math.min(dpr, 2), resizes = 0;
  const r = Object.create(SceneRenderer.prototype) as SceneRenderer;
  Object.assign(r, {
    heavy, resScale: 1, adaptiveResolution: true, slowFrames: 0, slowTime: 0, fastFrames: 0, lastAnimAt: 0, dirty: false,
    gl: { getPixelRatio: () => pr, setPixelRatio: (v: number) => { pr = v; } },
    resize: () => { resizes++; }
  });
  const run = r as unknown as { adaptResolution(now: number, interval: number, moving: boolean): void };
  let now = 0;
  const frames = (n: number, interval: number, moving = true) => { for (let i = 0; i < n; i++) { now += interval; run.adaptResolution(now, interval, moving); } };
  return { r, frames, pr: () => pr, resizes: () => resizes };
}

test('slow frames while something moves lower the pixel ratio step by step, never under 1', () => {
  const t = renderer(2);
  t.frames(24, 40);
  expect(t.pr()).toBe(2); // not before about a second of slow frames
  t.frames(1, 40);
  expect(t.pr()).toBeCloseTo(1.6);
  t.frames(25, 40);
  expect(t.pr()).toBeCloseTo(1.28);
  t.frames(200, 40);
  expect(t.pr()).toBeGreaterThanOrEqual(1.2); // floor: 0.6 of full
  expect(t.pr()).toBeGreaterThanOrEqual(1);
});

test('once still, the canvas goes back to full sharpness; fast frames also climb back', () => {
  const t = renderer(2);
  t.frames(60, 40);
  expect(t.pr()).toBeLessThan(2);
  t.frames(10, 100, false); // 1 s still: not yet
  expect(t.pr()).toBeLessThan(2);
  t.frames(10, 100, false);
  expect(t.pr()).toBe(2);
  t.frames(25, 40);
  const low = t.pr();
  t.frames(120, 16);
  expect(t.pr()).toBeGreaterThan(low);
});

test('a screen at 1× has nothing to lower; a pause (a hidden tab) does not count as a slow frame', () => {
  const one = renderer(1);
  one.frames(200, 60);
  expect(one.pr()).toBe(1);
  expect(one.resizes()).toBe(0);
  const t = renderer(2);
  t.frames(100, 1000); // background tab: one frame a second
  expect(t.pr()).toBe(2);
  const slow = renderer(2);
  slow.frames(8, 180); // a very slow device reacts after about a second too, not after 30 frames
  expect(slow.pr()).toBeCloseTo(1.6);
});

test('heavy pages start from 1.25 and never go under 1', () => {
  const t = renderer(3, true);
  (t.r as unknown as { applyPixelRatio(): void }).applyPixelRatio();
  expect(t.pr()).toBe(1.25);
  t.frames(300, 50);
  expect(t.pr()).toBe(1);
});
