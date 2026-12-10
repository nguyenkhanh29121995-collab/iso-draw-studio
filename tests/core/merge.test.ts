import { expect, test } from 'vitest';
import { mergeDocuments } from '../../src/core/merge';
import { createDocument, createNode } from '../../src/core/model';

test('independent edits and additions on a shared page merge without losing either author', () => {
  const base = createDocument();
  base.pages[0].nodes.push(createNode('process', 0, 0, base.pages[0].activeLayerId));
  const mine = structuredClone(base), theirs = structuredClone(base);
  mine.pages[0].nodes[0].text.title = 'My title';
  theirs.pages[0].nodes[0].style.fill = '#ff0000';
  mine.pages[0].nodes.push(createNode('process', 200, 0, mine.pages[0].activeLayerId));
  theirs.pages[0].nodes.push(createNode('process', 400, 0, theirs.pages[0].activeLayerId));
  const merged = mergeDocuments(base, mine, theirs);
  expect(merged?.pages[0].nodes).toHaveLength(3);
  expect(merged?.pages[0].nodes[0]).toMatchObject({ text: { title: 'My title' }, style: { fill: '#ff0000' } });
});

test('simultaneous writes to the same shape field stay a conflict', () => {
  const base = createDocument();
  base.pages[0].nodes.push(createNode('process', 0, 0, base.pages[0].activeLayerId));
  const mine = structuredClone(base), theirs = structuredClone(base);
  mine.pages[0].nodes[0].text.title = 'First';
  theirs.pages[0].nodes[0].text.title = 'Second';
  expect(mergeDocuments(base, mine, theirs)).toBeNull();
});
