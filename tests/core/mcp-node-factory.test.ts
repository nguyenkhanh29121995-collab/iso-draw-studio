import { expect, it } from 'vitest';
import { SHAPES } from '../../src/core/shapes';
import { createEdge as clientEdge, createNode as clientNode } from '../../src/core/model';
import { createEdge as serverEdge, createNode as serverNode } from '../../server/src/mcp/nodeFactory';

/** v1.38: blocks Claude creates through MCP must be the blocks the editor would make (else the canvas, the
 *  inspector and exports see something different). Ids are random on both sides: compared without them. */
const strip = (o: unknown): unknown => JSON.parse(JSON.stringify(o, (k, v) => (k === 'id' && typeof v === 'string' && /^(n-|ln-|e-)/.test(v) ? '#' : v)));

it('the server builds every shape type exactly as createNode', () => {
  for (const d of SHAPES) {
    if (d.kind === 'table') continue; // capped by row count on the client; same defaults otherwise (checked below)
    expect(strip(serverNode(d.type, 300, 200, 'L')), d.type).toEqual(strip(clientNode(d.type, 300, 200, 'L')));
  }
  const t = SHAPES.find((d) => d.kind === 'table')!;
  expect(strip(serverNode(t.type, 0, 0, 'L'))).toEqual(strip(clientNode(t.type, 0, 0, 'L')));
});
it('…and connectors as createEdge', () => {
  expect(strip(serverEdge('a', 'b', 'L', { label: 'x' }))).toEqual(strip(clientEdge('a', 'b', 'L', { label: 'x' })));
});
