// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, expect, test, vi } from 'vitest';
import { createDocument, createNode, createPage } from '../../src/core/model';
import { addNodes } from '../../src/core/ops';
import { contentKey, loadProject, readSession, restoreHistory, restoreLast, restoreSession, saveProject, saveSession, startAutosave } from '../../src/state/persistence';
import { history, useEditor } from '../../src/state/store';

afterEach(() => { localStorage.clear(); history.clear(); vi.restoreAllMocks(); });

test('saved diagram and undo history survive loading the project again', async () => {
  const base = createDocument('Saved changes');
  useEditor.getState().setDoc(base);
  const shape = createNode('process', 80, 90, base.pages[0].layers[0].id);
  useEditor.getState().run(addNodes(base.pages[0].id, [shape]));
  const edited = useEditor.getState().doc;
  expect(await saveProject(edited)).toBe('saved');

  const loaded = await loadProject(base.id);
  expect(loaded.doc.pages[0].nodes.map((node) => node.id)).toContain(shape.id);
  restoreHistory(loaded.history, loaded.doc);
  expect(history.canUndo).toBe(true);
  expect(history.undo(loaded.doc)?.pages[0].nodes).toHaveLength(0);
});

test('F5 before the debounce writes the latest edit and its undo state to recovery', async () => {
  const base = createDocument('Quick edit');
  useEditor.getState().setDoc(base);
  await saveProject(base);
  const saver = startAutosave(60_000);
  try {
    const shape = createNode('process', 80, 90, base.pages[0].layers[0].id);
    useEditor.getState().run(addNodes(base.pages[0].id, [shape]));
    dispatchEvent(new Event('pagehide'));
    const restored = await restoreLast();
    expect(restored?.doc.pages[0].nodes.map((node) => node.id)).toContain(shape.id);
    expect(restored?.doc).not.toHaveProperty('editorRecoveryAt');
    restoreHistory(restored?.history, restored!.doc);
    expect(history.canUndo).toBe(true);
  } finally { saver.stop(); }
});

test('content identity distinguishes two edits with the same timestamp', () => {
  expect(contentKey('{"updatedAt":123,"name":"before"}')).not.toBe(contentKey('{"updatedAt":123,"name":"after"}'));
});

test('F5 finds the newest IndexedDB project when the last-project localStorage key is missing', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(9_000_000_000_000);
  const base = createDocument('IndexedDB fallback');
  useEditor.getState().setDoc(base);
  const shape = createNode('process', 80, 90, base.pages[0].layers[0].id);
  useEditor.getState().run(addNodes(base.pages[0].id, [shape]));
  await saveProject(useEditor.getState().doc);
  localStorage.clear();

  const restored = await restoreLast();
  expect(restored?.doc.id).toBe(base.id);
  expect(restored?.doc.pages[0].nodes.map((node) => node.id)).toContain(shape.id);
});

test('F5 restores Shapes category, search, open groups, panel tabs and Timeline without editing the diagram', () => {
  const doc = createDocument('UI session');
  useEditor.getState().setDoc(doc);
  useEditor.getState().set({ libraryCategory: 'architecture', libraryQuery: 'cache',
    librarySections: { 'group:Cloud & Infrastructure': false, 'library:scratchpad': true },
    libraryScrollTop: 145, inspectorTab: 'data', sideTab: 'comments', timelineOpen: true,
    tool: 'connect', leftOpen: true, rightOpen: false });
  saveSession({ x: 10, y: 20, zoom: 1.2, az: 0, el: 1 });
  const session = readSession(doc.id)!;
  useEditor.getState().set({ libraryCategory: 'all', libraryQuery: '', librarySections: {},
    libraryScrollTop: 0, inspectorTab: 'style', sideTab: 'layers', timelineOpen: false,
    tool: 'select', leftOpen: false, rightOpen: true });
  restoreSession(session);
  const state = useEditor.getState();
  expect(state).toMatchObject({ libraryCategory: 'architecture', libraryQuery: 'cache',
    librarySections: { 'group:Cloud & Infrastructure': false, 'library:scratchpad': true },
    libraryScrollTop: 145, inspectorTab: 'data', sideTab: 'comments', timelineOpen: true,
    tool: 'connect', leftOpen: true, rightOpen: false });
  expect(state.doc).toBe(doc);
  expect(readSession(doc.id)?.camera?.zoom).toBe(1.2);
  expect(readSession('another-document')).toBeUndefined();
});

test('page tabs retain their own camera, selection and filter; the panels stay one layout across switches and F5', () => {
  const doc = createDocument('Page workspaces');
  const [first] = doc.pages;
  const second = createPage('Second');
  doc.pages.push(second);
  const firstNode = createNode('process', 40, 50, first.layers[0].id);
  const secondNode = createNode('process', 70, 80, second.layers[0].id);
  first.nodes.push(firstNode);
  second.nodes.push(secondNode);
  useEditor.getState().setDoc(doc);

  const firstCamera = { x: 120, y: 230, zoom: 2.4, az: 0.7, el: 0.8 };
  const secondCamera = { x: -50, y: 310, zoom: 0.65, az: 1.3, el: 0.6 };
  useEditor.getState().select([firstNode.id]);
  useEditor.getState().set({ tagFilter: 'customer', mode: '3d', inspectorTab: 'text',
    timelineOpen: true, tool: 'connect', sideTab: 'comments', leftOpen: false, rightOpen: true,
    libraryCategory: 'architecture', libraryQuery: 'database', librarySections: { 'group:Database': true }, libraryScrollTop: 164 });
  saveSession(firstCamera);
  useEditor.getState().setPage(second.id);
  useEditor.getState().select([secondNode.id]);
  useEditor.getState().set({ tagFilter: 'service', mode: '2d', inspectorTab: 'data',
    timelineOpen: false, tool: 'hand', sideTab: 'layers', leftOpen: true, rightOpen: false,
    libraryCategory: 'flowchart', libraryQuery: 'decision', librarySections: { 'group:Flowchart': false }, libraryScrollTop: 36 });
  saveSession(secondCamera, { [first.id]: firstCamera, [second.id]: secondCamera });

  useEditor.getState().setPage(first.id);
  // per page: selection, tag filter, 2D / 3D. The panels and the library keep what was last set —
  // going back to a page must not open or close panels (the canvas would slide sideways).
  expect(useEditor.getState()).toMatchObject({ pageId: first.id, tagFilter: 'customer', mode: '3d',
    inspectorTab: 'data', timelineOpen: false, tool: 'hand', sideTab: 'layers', leftOpen: true,
    rightOpen: false, libraryCategory: 'flowchart', libraryQuery: 'decision', libraryScrollTop: 36 });
  expect([...useEditor.getState().selection]).toEqual([firstNode.id]);
  expect(readSession(doc.id)?.pageViews?.[first.id].camera).toEqual(firstCamera);
  expect(readSession(doc.id)?.pageViews?.[second.id].camera).toEqual(secondCamera);

  saveSession(firstCamera, { [first.id]: firstCamera, [second.id]: secondCamera });
  useEditor.getState().setDoc(doc);
  restoreSession(readSession(doc.id)!);
  expect(useEditor.getState()).toMatchObject({ pageId: first.id, tagFilter: 'customer', libraryQuery: 'decision', tool: 'hand', leftOpen: true });
  useEditor.getState().set({ leftOpen: false, libraryQuery: 'gateway' });
  useEditor.getState().setPage(second.id);
  expect(useEditor.getState()).toMatchObject({ pageId: second.id, tagFilter: 'service', mode: '2d',
    leftOpen: false, rightOpen: false, libraryQuery: 'gateway' });
  expect([...useEditor.getState().selection]).toEqual([secondNode.id]);
});
