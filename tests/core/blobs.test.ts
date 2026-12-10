// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { create } from 'zustand';
import {
  blobKeyOf, ensureUploaded, hydrateDoc, installHydrator, loadPictures, missingKeys, setBlobBackends, stripDoc
} from '../../src/collab/blobs';
import { createDocument } from '../../src/core/model';
import { normalize } from '../../src/core/schema';
import type { DiagramDocument } from '../../src/core/types';
import { loadProject, saveProject, storedJson } from '../../src/state/persistence';

type Doc = DiagramDocument;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const until = async (cond: () => boolean, what: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('Timed out: ' + what); await new Promise((r) => setTimeout(r, 5)); }
};
let n = 0;
const picture = (size = 2000) => `data:image/png;base64,${'P'.repeat(size)}${++n}`;
const withAsset = (doc: Doc, id: string, a: Partial<Doc['assets'][string]>): Doc =>
  ({ ...doc, assets: { ...doc.assets, [id]: { id, mime: 'image/png', dataUrl: '', hash: id, width: 4, height: 4, ...a } } });

afterEach(() => setBlobBackends({ fetchRemote: async () => null, missingRemote: async () => [], uploadRemote: async () => undefined }));

test('stored form carries the key only; filling in gives back the same objects', async () => {
  const dataUrl = picture();
  const key = (await blobKeyOf(dataUrl))!;
  expect(key).toBe(sha(dataUrl));
  const doc = withAsset(createDocument('p'), 'a1', { dataUrl, blob: key });
  const stored = stripDoc(doc);
  expect(stored.assets.a1).toMatchObject({ blob: key, dataUrl: '' });
  expect(stripDoc(doc)).toBe(stored); // memoized: autosave and sync share it
  expect(hydrateDoc(stored).assets.a1).toBe(doc.assets.a1); // identity kept: nothing redraws
  const plain = createDocument('no pictures');
  expect(stripDoc(plain)).toBe(plain);
  expect(hydrateDoc(plain)).toBe(plain);
  // a picture without a key (older document) stays inline until it gets one
  const legacy = withAsset(plain, 'a2', { dataUrl });
  expect(stripDoc(legacy).assets.a2.dataUrl).toBe(dataUrl);
  // a stored picture survives the schema check
  expect(normalize(JSON.parse(JSON.stringify(stored))).assets.a1).toMatchObject({ blob: key, dataUrl: '' });
});

test('missing pictures are fetched (retrying while the uploader is still busy) and filled in', async () => {
  const dataUrl = picture(), key = sha(dataUrl);
  const doc = withAsset(createDocument('p'), 'a1', { blob: key });
  expect(missingKeys(doc)).toEqual([key]);
  let calls = 0;
  setBlobBackends({ fetchRemote: async (k) => (++calls >= 2 && k === key ? dataUrl : null) });
  expect(await loadPictures([key])).toBe(true);
  expect(calls).toBe(2);
  expect(missingKeys(doc)).toEqual([]);
  expect(hydrateDoc(doc).assets.a1.dataUrl).toBe(dataUrl);
});

test('the server is sent only the pictures it lacks, each once', async () => {
  const a = picture(), b = picture();
  const ka = (await blobKeyOf(a))!, kb = (await blobKeyOf(b))!;
  const server = new Set([ka]);
  const sent: string[] = [];
  setBlobBackends({ missingRemote: async (keys) => keys.filter((k) => !server.has(k)), uploadRemote: async (k) => { sent.push(k); server.add(k); } });
  const doc = withAsset(withAsset(createDocument('p'), 'a', { dataUrl: a, blob: ka }), 'b', { dataUrl: b, blob: kb });
  expect(await ensureUploaded(doc)).toBe(true);
  expect(await ensureUploaded(doc)).toBe(true);
  expect(sent).toEqual([kb]);
  // without a server (or signed out) the caller learns it, and sends the pictures inline instead
  const c = picture(), kc = (await blobKeyOf(c))!;
  setBlobBackends({ missingRemote: async () => { throw new Error('offline'); } });
  expect(await ensureUploaded(withAsset(doc, 'c', { dataUrl: c, blob: kc }))).toBe(false);
});

test('the editor hydrator keys inline pictures quietly and fills in pictures that arrive by key', async () => {
  const store = create<{ doc: Doc }>(() => ({ doc: createDocument('p') }));
  const inline = picture();
  store.setState({ doc: withAsset(store.getState().doc, 'old', { dataUrl: inline }) });
  const stop = installHydrator(store);
  try {
    await until(() => !!store.getState().doc.assets.old.blob, 'inline picture keyed');
    expect(store.getState().doc.assets.old).toMatchObject({ blob: sha(inline), dataUrl: inline });
    const remote = picture(), key = sha(remote);
    setBlobBackends({ fetchRemote: async (k) => (k === key ? remote : null) });
    store.setState({ doc: withAsset(store.getState().doc, 'new', { blob: key }) });
    await until(() => store.getState().doc.assets.new.dataUrl === remote, 'picture filled in');
  } finally { stop(); }
});

test('local saves keep pictures once, in their own table: the project JSON stays small', async () => {
  const dataUrl = picture(200_000);
  const key = (await blobKeyOf(dataUrl))!;
  const doc = withAsset(createDocument('Pictures'), 'a1', { dataUrl, blob: key });
  expect(storedJson(doc).data.length).toBeLessThan(5_000);
  expect(await saveProject(doc)).toBe('saved');
  const loaded = await loadProject(doc.id);
  expect(loaded.doc.assets.a1.dataUrl).toBe(dataUrl);
});
