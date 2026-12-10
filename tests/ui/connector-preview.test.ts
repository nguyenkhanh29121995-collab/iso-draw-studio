// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { SceneRenderer } from '../../src/render/SceneRenderer';
import { S } from '../../src/render/shapes3d';
import { Vector3 } from 'three';

test('connector preview draws a visible multi-segment route and clears after release', () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const halo = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  const end = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  svg.append(halo, line, end);
  const renderer = Object.create(SceneRenderer.prototype) as SceneRenderer;
  Object.assign(renderer, { previewSvg: svg, previewHalo: halo, previewLine: line, previewEnd: end,
    viewportWidth: 800, viewportHeight: 600,
    planeToScreen: (x: number, y: number, elevation: number) => ({ x, y: y - elevation }) });
  renderer.showRoutePreview([{ x: 100, y: 100 }, { x: 280, y: 100 }, { x: 280, y: 180 }], 20, 40);
  expect(svg.hasAttribute('hidden')).toBe(false);
  expect(line.getAttribute('d')).toBe('M100.0 80.0 L280.0 66.2 L280.0 140.0');
  expect(halo.getAttribute('d')).toBe(line.getAttribute('d'));
  expect(end.getAttribute('cx')).toBe('280');
  renderer.showPreview(null);
  expect(svg.hasAttribute('hidden')).toBe(true);
});

test('3D connector drag uses the displayed line elevation instead of the ground plane', () => {
  const renderer = Object.create(SceneRenderer.prototype) as SceneRenderer;
  const pts = [new Vector3(100 * S, 20 * S, 100 * S), new Vector3(300 * S, 40 * S, 100 * S)];
  Object.assign(renderer, {
    edges: new Map([['edge', { pts }]]),
    gl: { domElement: { getBoundingClientRect: () => ({ left: 10, top: 15 }) } },
    planeToScreen: (x: number, y: number, elevation: number) => ({ x, y: y - elevation })
  });
  expect(renderer.edgeElevationAt('edge', { x: 200, y: 100 })).toBeCloseTo(30);
  expect(renderer.edgePointAtScreen('edge', 210, 85)).toEqual({ point: { x: 200, y: 100 }, elevation: 30 });
});
