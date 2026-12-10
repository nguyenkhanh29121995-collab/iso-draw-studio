// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { runCommand } from '../../src/state/commands';
import { useEditor } from '../../src/state/store';

const screen = (phone: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: phone && q.includes('max-width: 760px'), addEventListener() {}, removeEventListener() {} }));
afterEach(() => { vi.unstubAllGlobals(); useEditor.getState().set({ simOpen: false, timelineOpen: false }); });

test('on a wide screen the timeline and the simulation panel can be open together', () => {
  screen(false);
  runCommand('simulation'); runCommand('timeline');
  expect([useEditor.getState().simOpen, useEditor.getState().timelineOpen]).toEqual([true, true]);
  runCommand('simulation');
  expect([useEditor.getState().simOpen, useEditor.getState().timelineOpen]).toEqual([false, true]);
});

test('on a phone they take turns: opening one closes the other', () => {
  screen(true);
  runCommand('simulation');
  runCommand('timeline');
  expect([useEditor.getState().simOpen, useEditor.getState().timelineOpen]).toEqual([false, true]);
  runCommand('simulation');
  expect([useEditor.getState().simOpen, useEditor.getState().timelineOpen]).toEqual([true, false]);
  runCommand('simulation'); // closing leaves the other closed too
  expect([useEditor.getState().simOpen, useEditor.getState().timelineOpen]).toEqual([false, false]);
});
