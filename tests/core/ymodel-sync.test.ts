import { expect, it } from 'vitest';
import client from '../../src/collab/ymodel.ts?raw';
import server from '../../server/src/ymodel.ts?raw';
import clientText from '../../src/collab/textmerge.ts?raw';
import serverText from '../../server/src/textmerge.ts?raw';
import clientChunks from '../../src/collab/chunks.ts?raw';
import serverChunks from '../../server/src/chunks.ts?raw';

it('the server copies of the Yjs document model are identical to src/collab (copy them over after editing)', () => {
  expect(client.length).toBeGreaterThan(1000);
  expect(server).toBe(client);
  expect(serverText).toBe(clientText);
  expect(serverChunks).toBe(clientChunks);
});
