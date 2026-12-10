import { expect, test } from 'vitest';
import { bindingValue, readBinding, resolveBoundPage } from '../../src/core/bindings';
import { createEdge, createNode, createPage } from '../../src/core/model';
import { resolvePlaceholders } from '../../src/core/text';

test('binding resolution updates derived data without mutating saved shapes or connectors', () => {
  const page = createPage('Loan');
  const a = createNode('process', 0, 0, page.activeLayerId);
  const b = createNode('process', 200, 0, page.activeLayerId);
  const edge = createEdge(a.id, b.id, page.activeLayerId);
  a.bindings = { 'property.score': { path: 'loan.score' }, fill: { path: 'loan.fill' } };
  edge.bindings = { flowSpeed: { path: 'loan.speed', fallback: '2' } };
  page.nodes.push(a, b);
  page.edges.push(edge);
  const resolved = resolveBoundPage(page, { loan: { score: 642, speed: 'invalid', fill: '#ffccac' } });
  expect(resolvePlaceholders('Risk Score: %score%', resolved.nodes[0], resolved)).toBe('Risk Score: 642');
  expect(resolved.nodes[0].style.fill).toBe('#ffccac');
  expect(resolved.edges[0].style.flowSpeed).toBe(2);
  expect(a.data).toEqual({});
  expect(edge.style.flowSpeed).not.toBe(2);
});

test('threshold warnings preserve a valid source value and paths only use own properties', () => {
  expect(bindingValue({ loan: { pd: 3.8 } }, 'property.pd', { path: 'loan.pd', warnAbove: 3.5 }))
    .toEqual({ value: '3.8', warning: 'Above configured limit (3.5)' });
  expect(readBinding({}, 'constructor.name')).toBeUndefined();
});
