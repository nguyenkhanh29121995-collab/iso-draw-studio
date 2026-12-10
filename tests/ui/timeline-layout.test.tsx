// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { Timeline } from '../../src/ui/Timeline';
import { createDocument, createNode } from '../../src/core/model';
import { useEditor } from '../../src/state/store';

const initialDoc = useEditor.getState().doc;
afterEach(() => {
  useEditor.getState().setDoc(initialDoc);
  useEditor.getState().set({ timelineOpen: false });
  localStorage.removeItem('isodraw.timeline.layout');
});

/** the editor is its own chunk (v1.23): let React.lazy finish before looking at it */
async function editorLoaded() {
  await act(async () => { await import('../../src/ui/TimelineEditor'); await new Promise((r) => setTimeout(r, 0)); });
}

function pointer(target: Element, type: string, x: number, y: number) {
  const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  target.dispatchEvent(event);
}

test('expanding tracks keeps panel size and both timeline dividers can be resized', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.removeItem('isodraw.timeline.layout');
  const doc = createDocument();
  const page = doc.pages[0];
  const node = createNode('process', 100, 100, page.activeLayerId); page.nodes.push(node);
  page.timeline = { duration: 2000, loop: false, tracks: [
    { id: 'a', kind: 'spotlight', target: node.id, group: 'Application', keys: [{ at: 0, value: 0 }, { at: 1000, value: 1 }] },
    { id: 'b', kind: 'spotlight', target: node.id, group: 'Application', keys: [{ at: 0, value: 0 }, { at: 1000, value: 1 }] }
  ] };
  useEditor.getState().setDoc(doc);
  useEditor.getState().set({ timelineOpen: true });
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Timeline />));
    await editorLoaded();
    const panel = host.querySelector<HTMLElement>('.timeline-body')!;
    // v1.35.2: one height for both tabs of the panel, 360 px by default (was 270 for the timeline alone)
    expect(panel.style.height).toBe('360px');
    expect(panel.style.getPropertyValue('--timeline-label-width')).toBe('240px');
    await act(async () => host.querySelector<HTMLButtonElement>('.timeline-summary > button')!.click());
    expect(host.querySelectorAll('.timeline-child')).toHaveLength(2);
    expect(panel.style.height).toBe('360px');

    const heightGrip = host.querySelector<HTMLButtonElement>('.timeline-height-grip')!;
    heightGrip.setPointerCapture = vi.fn(); heightGrip.hasPointerCapture = () => true; heightGrip.releasePointerCapture = vi.fn();
    await act(async () => { pointer(heightGrip, 'pointerdown', 0, 100); pointer(heightGrip, 'pointermove', 0, 60); pointer(heightGrip, 'pointerup', 0, 60); });
    expect(panel.style.height).toBe('400px');

    const columnGrip = host.querySelector<HTMLButtonElement>('.timeline-column-grip')!;
    columnGrip.setPointerCapture = vi.fn(); columnGrip.hasPointerCapture = () => true; columnGrip.releasePointerCapture = vi.fn();
    await act(async () => { pointer(columnGrip, 'pointerdown', 240, 0); pointer(columnGrip, 'pointermove', 290, 0); pointer(columnGrip, 'pointerup', 290, 0); });
    expect(panel.style.getPropertyValue('--timeline-label-width')).toBe('290px');

    // v1.32.2: the width is taken from either edge (useFloatDrag; dragging is covered end to end)
    expect(panel.querySelector('.float-edge.l')).not.toBeNull();
    expect(panel.querySelector('.float-edge.r')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem('isodraw.timeline.layout') || '{}')).toEqual({ height: 400, labelWidth: 290 });

    await act(async () => host.querySelector<HTMLButtonElement>('.timeline-child > button')!.click());
    expect(host.querySelector('.timeline-details-toggle')?.getAttribute('aria-expanded')).toBe('true');
    expect(host.textContent).toContain('Track easing');
    await act(async () => { pointer(heightGrip, 'pointerdown', 0, 100); pointer(heightGrip, 'pointermove', 0, 140); pointer(heightGrip, 'pointerup', 0, 140); });
    expect(panel.style.height).toBe('360px');
    expect(host.querySelector('.timeline-details-toggle')?.getAttribute('aria-expanded')).toBe('false');
    expect(host.textContent).not.toContain('Track easing');
    await act(async () => host.querySelector<HTMLButtonElement>('.timeline-details-toggle')!.click());
    expect(host.textContent).toContain('Track easing');
    await act(async () => host.querySelector<HTMLButtonElement>('.timeline-summary > button')!.click());
    expect(host.querySelectorAll('.timeline-child')).toHaveLength(0);
    expect(host.querySelector('.timeline-details')).toBeNull();
  } finally {
    await act(async () => root.unmount()); host.remove();
  }
});

test('playback fills a track during its active interval, then resets when stopped', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.spyOn(performance, 'now').mockReturnValue(0);
  const doc = createDocument();
  const page = doc.pages[0];
  const node = createNode('process', 100, 100, page.activeLayerId); page.nodes.push(node);
  page.timeline = { duration: 2000, loop: false, tracks: [
    { id: 'stage', kind: 'spotlight', target: node.id, keys: [
      { at: 0, value: 0 }, { at: 500, value: 0 }, { at: 1500, value: 1 }
    ] }
  ] };
  useEditor.getState().setDoc(doc);
  useEditor.getState().set({ timelineOpen: true });
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  const fill = () => host.querySelector<HTMLElement>('.timeline-span-progress')!.style.transform;
  // by name: the first button of the row is the move handle since v1.32.2
  const byText = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('.timeline-controls > button')].find((b) => b.textContent === text)!;
  const advance = async (at: number) => {
    const [id, callback] = frames.entries().next().value!;
    frames.delete(id);
    await act(async () => callback(at));
  };
  try {
    await act(async () => root.render(<Timeline />));
    await editorLoaded();
    expect(fill()).toBe('scaleX(0)');
    await act(async () => byText('Play timeline').click());
    await advance(500);
    expect(fill()).toBe('scaleX(0)');
    await advance(1000);
    expect(fill()).toBe('scaleX(0.5)');
    expect(host.querySelector<HTMLElement>('.timeline-playhead')!.style.left).toBe('50%');
    await advance(1500);
    expect(fill()).toBe('scaleX(1)');
    await act(async () => byText('Stop timeline').click());
    expect(fill()).toBe('scaleX(0)');
  } finally {
    await act(async () => root.unmount()); host.remove();
    vi.unstubAllGlobals(); vi.restoreAllMocks();
  }
});

// v1.35: the timeline is a tab of the simulation panel and takes its width; its own height is kept
test('the timeline takes the shared panel width and keeps its saved height', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.setItem('isodraw.timeline.layout', JSON.stringify({ height: 300, labelWidth: 240, widthPx: 800 }));
  localStorage.setItem('isodraw.float.simPanel.w', '800');
  const doc = createDocument();
  doc.pages[0].timeline = { duration: 2000, loop: false, tracks: [] };
  useEditor.getState().setDoc(doc);
  useEditor.getState().set({ timelineOpen: true });
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Timeline />));
    await editorLoaded();
    const panel = host.querySelector<HTMLElement>('.timeline-body')!;
    expect(panel.style.width).toBe('800px');
    expect(panel.style.height).toBe('300px');
  } finally {
    await act(async () => root.unmount()); host.remove();
  }
});
