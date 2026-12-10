import { afterEach, expect, test, vi } from 'vitest';
import * as A from '../../src/state/actions';
import { useEditor } from '../../src/state/store';
import { createDocument } from '../../src/core/model';

afterEach(() => { vi.unstubAllGlobals(); (A.env as { renderer?: unknown }).renderer = undefined; });

test('a tour stop asked for before the canvas is ready is added once the canvas is there', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
  useEditor.getState().setDoc(createDocument());
  (A.env as { renderer?: unknown }).renderer = undefined;
  A.addTourStop();
  expect(useEditor.getState().doc.tour?.length ?? 0).toBe(0);
  for (let i = 0; i < 5; i++) frames.shift()!(0);       // a few frames without a canvas
  (A.env as { renderer?: unknown }).renderer = { captureCamera: () => ({ x: 1, y: 2, zoom: 1, az: 0, el: 0 }) };
  frames.shift()!(0);
  expect(useEditor.getState().doc.tour).toHaveLength(1);
  expect(useEditor.getState().doc.tour![0].camera).toEqual({ x: 1, y: 2, zoom: 1, az: 0, el: 0 });
});

test('if the canvas never comes, the user is told instead of nothing happening', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.push(cb); return frames.length; });
  useEditor.getState().setDoc(createDocument());
  const notify = vi.spyOn(useEditor.getState(), 'notify');
  A.addTourStop();
  while (frames.length) frames.shift()!(0);
  expect(useEditor.getState().doc.tour?.length ?? 0).toBe(0);
  expect(notify).toHaveBeenCalled();
});
