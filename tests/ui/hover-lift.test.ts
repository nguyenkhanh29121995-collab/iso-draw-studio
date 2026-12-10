// @vitest-environment jsdom
import { Group, Vector3 } from 'three';
import { expect, test } from 'vitest';
import { SceneRenderer } from '../../src/render/SceneRenderer';
import { S } from '../../src/render/shapes3d';
import { WheelGesture } from '../../src/render/wheelGesture';

/** A renderer without WebGL: only the pieces the hover lift and the inherited motion use. */
function scene() {
  const node = (x: number) => { const group = new Group(); group.position.set(x, 0, 0); return { group, baseX: x, baseY: 0, baseZ: 0, baseRotY: 0 }; };
  const edgeGroup = new Group();
  const r = Object.create(SceneRenderer.prototype) as SceneRenderer;
  const state = {
    mode: '3d', hover: undefined as string | undefined, selection: new Set<string>(),
    page: { edges: [{ id: 'e-out', source: { nodeId: 'kid' }, target: { nodeId: 'outside' } }],
      // only containers and swimlanes rise with what they hold (a group is not drawn)
      nodes: [{ id: 'vpc', kind: 'container' }, { id: 'cluster', kind: 'container' }, { id: 'kid', kind: 'shape' }, { id: 'outside', kind: 'shape' }] }
  };
  // area "vpc" holds area "cluster", which holds "kid"; "outside" sits on the ground
  Object.assign(r, {
    timeline: undefined, state,
    nodes: new Map([['vpc', node(0)], ['cluster', node(1)], ['kid', node(2)], ['outside', node(9)]]),
    edges: new Map([['e-out', { group: edgeGroup }]]),
    parentOf: new Map([['cluster', 'vpc'], ['kid', 'cluster']]),
    liftAreas: new Set(['vpc', 'cluster']), noHoverLift: new Set<string>(),
    lift: new Map(), liftTargets: new Set(), animations: new Map(),
    inheritedLast: new Set(), edgesLifted: new Set(), motionV: new Vector3(),
    wheelGesture: new WheelGesture() // 1.27.7: no wheel burst in progress, so hovering lifts
  });
  const internal = r as unknown as { updateHoverLift(dt: number): boolean; applyInheritedMotion(): boolean };
  const settle = () => { for (let i = 0; i < 20; i++) { internal.updateHoverLift(1); internal.applyInheritedMotion(); } };
  const y = (id: string) => Math.round(((r as unknown as { nodes: Map<string, { group: Group }> }).nodes.get(id)!.group.position.y / S) * 10) / 10;
  return { state, settle, y, edgeY: () => Math.round((edgeGroup.position.y / S) * 10) / 10 };
}

test('a hovered container rises with everything on it; the areas around it rise too, so nothing bobs', () => {
  const { state, settle, y } = scene();
  state.hover = 'cluster';
  settle();
  expect([y('vpc'), y('cluster'), y('kid'), y('outside')]).toEqual([7, 14, 14, 0]);
  state.hover = 'kid'; // onto a shape inside: the areas stay up, the shape rises on top
  settle();
  expect([y('vpc'), y('cluster'), y('kid')]).toEqual([7, 14, 21]);
  state.hover = undefined;
  settle();
  expect([y('vpc'), y('cluster'), y('kid')]).toEqual([0, 0, 0]);
});

test('a connector leaving a hovered area follows its raised end, so the floor never hides it', () => {
  const { state, settle, edgeY } = scene();
  state.hover = 'cluster';
  settle();
  expect(edgeY()).toBe(14);
  state.hover = undefined;
  settle();
  expect(edgeY()).toBe(0);
});

test('an area holding a selected shape (or selected itself) stays put, so the handles match', () => {
  const { state, settle, y } = scene();
  state.selection = new Set(['kid']);
  state.hover = 'cluster';
  settle();
  expect([y('vpc'), y('cluster'), y('kid')]).toEqual([0, 0, 0]);
  state.selection = new Set(['cluster']);
  settle();
  expect([y('vpc'), y('cluster')]).toEqual([0, 0]);
});
