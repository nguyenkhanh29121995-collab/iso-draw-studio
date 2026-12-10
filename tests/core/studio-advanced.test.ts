import { expect, test } from 'vitest';
import { appearance, applyAppearance, applyTokens, removeToken, updateMaster } from '../../src/core/components';
import { pageIssues } from '../../src/core/bindings';
import { buildShowcase } from '../../src/core/showcase';
import { typeFromStyle } from '../../src/core/io/drawio';
import { toHtmlViewer } from '../../src/core/io/export';
import { pageToSvg } from '../../src/core/io/svg';
import { createDocument, createNode, DEFAULT_PORTS, portPosition } from '../../src/core/model';
import { migrate } from '../../src/core/schema';
import { duplicatePageData } from '../../src/core/ops';
import { cameraLerp, lerp, mergeTimelineWindows, normalizeTimeline, sample, timelineCompleted, timelineConnectorActive, trackWindow, windowProgress, windowsProgress } from '../../src/core/timeline';

test('timeline interpolates and clipboard page clones remap target IDs', () => {
  const doc = createDocument();
  const page = doc.pages[0];
  const node = createNode('process', 0, 0, page.activeLayerId);
  page.nodes.push(node);
  const keys = [{ at: 0, value: 0 }, { at: 1000, value: 2 }];
  page.timeline = { duration: 1000, loop: false, tracks: [{ kind: 'shape', id: 'track', target: node.id, keys }] };
  expect(sample(keys, 250, lerp)).toBe(.5);
  expect(normalizeTimeline(page.timeline)).toEqual(page.timeline);
  const copy = duplicatePageData(page);
  expect(copy.timeline?.tracks[0]).toMatchObject({ target: copy.nodes[0].id });
  const start = { x: 0, y: 0, zoom: 1, az: 3, el: 1 };
  expect(cameraLerp(start, { ...start, az: -3 }, .5).az).toBeCloseTo(Math.PI);
  const html = toHtmlViewer(doc);
  expect(html).toContain('Play timeline');
  expect(html).toContain(`data-id=\\"${node.id}\\"`);
});

test('timeline progress ends at the track’s last change instead of extending to global duration', () => {
  const track = { id: 'stage', kind: 'spotlight' as const, target: 'node', group: 'Application', keys: [
    { at: 0, value: 0 }, { at: 600, value: 0 }, { at: 1100, value: 1 }, { at: 6500, value: 1 }
  ] };
  const window = trackWindow(track);
  expect(window).toEqual({ start: 600, end: 1100 });
  expect(windowProgress(window, 400)).toEqual({ state: 'Upcoming', progress: 0 });
  expect(windowProgress(window, 850)).toEqual({ state: 'Running', progress: .5 });
  expect(windowProgress(window, 4000)).toEqual({ state: 'Done', progress: 1 });
  expect(normalizeTimeline({ duration: 6500, loop: false, tracks: [track] })?.tracks[0]).toMatchObject({ group: 'Application' });
  expect(timelineConnectorActive(track, 850, true)).toBe(true);
  expect(timelineConnectorActive(track, 850, false)).toBe(false);
  expect(timelineConnectorActive(track, 4000, true)).toBe(false);
  expect(timelineCompleted({ duration: 6500, loop: false, tracks: [track] }, 4000, false)).toBe(false);
  expect(timelineCompleted({ duration: 6500, loop: false, tracks: [track] }, 6500, false)).toBe(true);
  expect(timelineCompleted({ duration: 6500, loop: false, tracks: [track] }, 6500, true)).toBe(false);
});

test('group progress stays visible after completion and does not advance through idle gaps', () => {
  const windows = [{ start: 500, end: 1500 }, { start: 3000, end: 4000 }];
  expect(windowsProgress([], 2000)).toEqual({ state: 'No keys', progress: 0 });
  expect(windowsProgress(windows, 0)).toEqual({ state: 'Upcoming', progress: 0 });
  expect(windowsProgress(windows, 1000)).toEqual({ state: 'Running', progress: .25 });
  expect(windowsProgress(windows, 2000)).toEqual({ state: 'Running', progress: .5 });
  expect(windowsProgress(windows, 3500)).toEqual({ state: 'Running', progress: .75 });
  expect(windowsProgress(windows, 6500)).toEqual({ state: 'Done', progress: 1 });
});

test('overlapping tracks share one continuous progress span instead of hiding each other', () => {
  const windows = [{ start: 300, end: 900 }, { start: 400, end: 850 }, { start: 850, end: 1200 }];
  expect(mergeTimelineWindows(windows)).toEqual([{ start: 300, end: 1200 }]);
  expect(windowsProgress(windows, 750)).toEqual({ state: 'Running', progress: .5 });
  expect(windowsProgress(windows, 1200)).toEqual({ state: 'Done', progress: 1 });
  expect(windows).toHaveLength(3);
});

test('new and saved shapes expose three anchors on each side without moving existing midpoint connectors', () => {
  const doc = createDocument();
  const node = createNode('rounded', 100, 100, doc.pages[0].activeLayerId);
  expect(node.ports).toHaveLength(12);
  expect(node.ports.map((port) => port.id)).toContain('e-75');
  expect(portPosition(node, 'e', .25).y).toBeLessThan(portPosition(node, 'e', .75).y);
  node.ports = DEFAULT_PORTS().filter((port) => port.offset === .5);
  doc.pages[0].nodes.push(node);
  const loaded = migrate(JSON.parse(JSON.stringify(doc))).doc.pages[0].nodes[0];
  expect(loaded.ports).toHaveLength(12);
  expect(loaded.ports.find((port) => port.id === 'e')).toMatchObject({ side: 'e', offset: .5 });
});

test('component updates propagate while independent properties and tokens survive', () => {
  const doc = createDocument();
  const page = doc.pages[0];
  const a = createNode('process', 0, 0, page.activeLayerId);
  updateMaster(doc, { id: 'component', name: 'Process', appearance: appearance(a) });
  a.componentId = 'component';
  const b = createNode('process', 0, 0, page.activeLayerId);
  applyAppearance(b, appearance(a));
  b.componentId = 'component';
  b.style.fill = '#000000';
  page.nodes.push(a, b);
  updateMaster(doc, { id: 'component', name: 'Process', appearance: { ...appearance(a), style: { ...a.style, fill: '#ffffff', strokeWidth: 4 } } });
  expect(doc.pages[0].nodes.map((node) => [node.style.fill, node.style.strokeWidth])).toEqual([['#ffffff', 4], ['#000000', 4]]);
  const linked = { ...b, tokenLinks: { fill: 'shared' } };
  expect(applyTokens(linked, new Map([['shared', { id: 'shared', name: 'Shared colour', kind: 'fill', value: '#abcdef' }]])).style.fill).toBe('#abcdef');
});

test('common BPMN and UML stencils retain their specific shape type', () => {
  expect(typeFromStyle('shape=mxgraph.bpmn.gateway2;gatewayType=parallel;', 50, 50)).toBe('bpmnAnd');
  expect(typeFromStyle('shape=mxgraph.uml25.class;swimlane;', 50, 50)).toBe('umlClass');
});

test('custom polygons and freehand strokes retain their editable points in JSON and SVG', () => {
  const doc = createDocument();
  const p = doc.pages[0];
  const custom = createNode('custom', 80, 80, p.activeLayerId, { customPoints: [[0, 0], [1, 0], [.5, 1]] });
  const freehand = createNode('freehand', 280, 80, p.activeLayerId, { customPoints: [[0, .5], [.5, 0], [1, .5]], text: { title: '' } });
  p.nodes.push(custom, freehand);
  const loaded = migrate(JSON.parse(JSON.stringify(doc))).doc;
  expect(loaded.pages[0].nodes.map((n) => n.customPoints)).toEqual([custom.customPoints, freehand.customPoints]);
  const svg = pageToSvg(p, doc).svg;
  expect(svg).toContain('<polygon points=');
  expect(svg).toContain('<polyline points=');
});

test('deleting a linked design token preserves the displayed value and unlinks every page', () => {
  const doc = createDocument();
  doc.tokens = [{ id: 'color', name: 'Accent', kind: 'fill', value: '#abcdef' }];
  for (let i = 0; i < 2; i++) {
    const page = i ? { ...doc.pages[0], id: `page-${i}`, nodes: [] } : doc.pages[0];
    if (i) doc.pages.push(page);
    const node = createNode('rounded', 100, 100, page.activeLayerId);
    node.tokenLinks = { fill: 'color' };
    page.nodes.push(node);
  }
  removeToken(doc, 'color');
  expect(doc.tokens).toEqual([]);
  expect(doc.pages.flatMap((page) => page.nodes.map((node) => [node.style.fill, node.tokenLinks?.fill]))).toEqual([
    ['#abcdef', undefined], ['#abcdef', undefined]
  ]);
});

test('studio showcase has connected pages, valid links, tokens, data and playable spotlight', () => {
  const bundle = buildShowcase();
  const doc = createDocument();
  doc.pages = bundle.pages;
  bundle.install(doc);
  expect(doc.pages).toHaveLength(3);
  expect(doc.pages.flatMap((page) => pageIssues(page, doc))).toEqual([]);
  expect(doc.pages[0].timeline?.tracks.some((track) => track.kind === 'spotlight')).toBe(true);
  expect(normalizeTimeline(doc.pages[0].timeline)?.tracks.length).toBe(doc.pages[0].timeline?.tracks.length);
  expect(doc.tokens?.length).toBeGreaterThan(0);
  expect(doc.components?.length).toBeGreaterThan(0);
  expect(doc.pages[0].nodes.some((node) => node.actions.some((action) => action.type === 'gotoPage'))).toBe(true);
});
