/**
 * Images out of documents (v1.15). An embedded picture `assets[id] = { dataUrl: 'data:image/png;…' }`
 * becomes `{ dataUrl: '', blob: '<SHA-256 of the data URL>' }`; the data URL itself is stored once in
 * the `blobs` table and served (immutable, cacheable) from /api/blobs/<key>. A document with ten
 * pictures is then a few KB to save, sync and keep versions of, instead of megabytes.
 */
import { createHash } from 'node:crypto';

export const BLOB_KEY = /^[0-9a-f]{64}$/;
const IMAGE = /^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/;
export const blobKey = (dataUrl: string) => createHash('sha256').update(dataUrl, 'utf8').digest('hex');
export const isImageDataUrl = (v: unknown): v is string => typeof v === 'string' && IMAGE.test(v);
export const mimeOf = (dataUrl: string) => dataUrl.slice(5, dataUrl.search(/[;,]/));
export interface NewBlob { key: string; mime: string; data: string }

/** One asset value: the stripped copy and the blob to store, or null when it holds no inline image. */
export function externalizeAsset(value: unknown): { value: Record<string, unknown>; blob: NewBlob } | null {
  const a = value as { dataUrl?: unknown } | null;
  if (!a || typeof a !== 'object' || Array.isArray(a) || !isImageDataUrl(a.dataUrl)) return null;
  const key = blobKey(a.dataUrl); // from the content itself, whatever key the sender claimed
  return { value: { ...a, dataUrl: '', blob: key }, blob: { key, mime: mimeOf(a.dataUrl), data: a.dataUrl } };
}

/** Pull every inline image out of a document (returns the same object when there was none). */
export function externalizeDoc<T>(doc: T): { doc: T; blobs: NewBlob[] } {
  const assets = doc && typeof doc === 'object' ? (doc as { assets?: unknown }).assets : undefined;
  if (!assets || typeof assets !== 'object' || Array.isArray(assets)) return { doc, blobs: [] };
  let out: Record<string, unknown> | null = null;
  const blobs: NewBlob[] = [];
  for (const [id, value] of Object.entries(assets as Record<string, unknown>)) {
    const x = externalizeAsset(value);
    if (!x) continue;
    blobs.push(x.blob);
    (out ??= { ...(assets as Record<string, unknown>) })[id] = x.value;
  }
  return out ? { doc: { ...(doc as object), assets: out } as T, blobs } : { doc, blobs };
}
