/** Editor actions: the scratchpad and shape libraries. */
import { t } from '../../i18n';
import { command, editDoc } from '../../core/history';
import { boundsOf, createNode, uid, unionRect } from '../../core/model';
import { copyFragment, pasteFragment } from '../../core/ops';
import type { DiagramDocument, Vec2, LibraryItem } from '../../core/types';
import { blobKeyOf } from '../../collab/blobs';
import { allowedNodes, notify, page, pid, st, viewCenter } from './base';
import { sha1 } from './importing';
import { download } from './exporting';

/* ---------------------------------------------------------------- scratchpad (custom library) */

export async function addToScratchpad() {
  const frag = copyFragment(page(), [...st().selection]); if (!frag.nodes.length) { notify(t('Select shapes to add to the scratchpad')); return; }
  const name = frag.nodes.find((n) => n.kind !== 'group')?.text.title || 'Item';
  const { thumbFor } = await import('../../core/io/library');
  const item = { id: uid('li-'), name, nodes: frag.nodes, edges: frag.edges, thumb: thumbFor(st().doc, frag) };
  st().run(command('Add to scratchpad', (doc) => editDoc(doc, (d) => {
    if (!d.libraries.some((l) => l.id === 'scratchpad')) d.libraries = [{ id: 'scratchpad', name: 'Scratchpad', items: [] }, ...d.libraries];
    d.libraries = d.libraries.map((l) => (l.id === 'scratchpad' ? { ...l, items: [...l.items, item] } : l));
  })));
  notify(t('Added to scratchpad'));
}
export function insertLibraryItem(libId: string, itemId: string, at?: Vec2) {
  const it = st().doc.libraries.find((l) => l.id === libId)?.items.find((i) => i.id === itemId); if (!it) return;
  const b = unionRect(it.nodes.map(boundsOf)); const c = at ?? viewCenter();
  const { cmd, ids } = pasteFragment(pid(), { nodes: allowedNodes(it.nodes), edges: it.edges }, b ? { x: c.x - (b.x + b.width / 2), y: c.y - (b.y + b.height / 2) } : { x: 0, y: 0 }, page().activeLayerId);
  st().run(cmd); st().select(ids);
}
export function removeLibraryItem(libId: string, itemId: string) {
  st().run(command('Remove from library', (doc) => editDoc(doc, (d) => { d.libraries = d.libraries.map((l) => (l.id === libId ? { ...l, items: l.items.filter((i) => i.id !== itemId) } : l)); })));
}

/* ---------------------------------------------------------------- libraries */

export async function exportLibrary(libId: string, format: 'json' | 'drawio' = 'json') {
  const lib = st().doc.libraries.find((l) => l.id === libId); if (!lib) return;
  const { libraryToDrawio, libraryToJson } = await import('../../core/io/library');
  const base = (lib.name || 'library').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'library';
  if (format === 'drawio') download(libraryToDrawio(lib, st().doc), `${base}.xml`, 'application/xml');
  else download(libraryToJson(lib), `${base}.isolib.json`, 'application/json');
}

/** SVG/PNG files → shapes in the "My shapes" library (drag onto the canvas like any shape). */
export async function importShapeFiles(files: File[]) {
  const assets: DiagramDocument['assets'] = {};
  const items: LibraryItem[] = [];
  for (const file of files.slice(0, 50)) {
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Shape';
    const isSvg = /\.svg$/i.test(file.name) || file.type === 'image/svg+xml';
    if (!isSvg && !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { notify(`${file.name}: use SVG, PNG, JPG, WebP or GIF`); continue; }
    if (file.size > 2e6) { notify(`${file.name}: over 2 MB, skipped`); continue; }
    let dataUrl: string, mime: string, w = 120, h = 120;
    if (isSvg) {
      // light sanitise: no scripts, no event handlers, no external loads via <use>/href="http…"
      const text = (await file.text())
        .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
        .replace(/(xlink:href|href)\s*=\s*("https?:[^"]*"|'https?:[^']*')/gi, '');
      if (!/<svg[\s>]/i.test(text)) { notify(`${file.name}: not an SVG document`); continue; }
      const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
      const wa = /<svg[^>]*\swidth\s*=\s*["']([\d.]+)/i.exec(text), ha = /<svg[^>]*\sheight\s*=\s*["']([\d.]+)/i.exec(text);
      w = Number(vb?.[1] ?? wa?.[1]) || 120; h = Number(vb?.[2] ?? ha?.[1]) || 120;
      mime = 'image/svg+xml';
      dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
    } else {
      const url = URL.createObjectURL(file);
      const img = new Image();
      try { await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('bad image')); img.src = url; }); }
      catch { URL.revokeObjectURL(url); notify(`${file.name}: cannot read this image`); continue; }
      const k = Math.min(1, 512 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      mime = file.type === 'image/png' || file.type === 'image/gif' ? 'image/png' : 'image/jpeg';
      dataUrl = c.toDataURL(mime, .9); w = c.width; h = c.height;
    }
    const hash = await sha1(dataUrl);
    const existing = Object.values({ ...st().doc.assets, ...assets }).find((a) => a.hash === hash);
    const id = existing?.id ?? 'a-' + hash.slice(0, 12);
    const blob = existing ? null : await blobKeyOf(dataUrl);
    if (!existing) assets[id] = { id, mime, dataUrl, hash, width: Math.round(w), height: Math.round(h), ...(blob ? { blob } : {}) };
    // normalise placement size: longest side 120 canvas px
    const k2 = 120 / Math.max(w, h, 1);
    const node = createNode('image', 0, 0, '', { assetId: id, text: { title: name }, transform: { x: 0, y: 0, width: Math.round(w * k2), height: Math.round(h * k2) } });
    // a small preview for the library panel (not a second copy of the whole picture in the document)
    items.push({ id: uid('li-'), name, nodes: [node], edges: [], thumb: await smallThumb(dataUrl) });
  }
  if (!items.length) return;
  st().run(command('Import custom shapes', (doc) => editDoc(doc, (d) => {
    Object.assign(d.assets, assets);
    if (!d.libraries.some((l) => l.id === 'custom')) d.libraries = [...d.libraries, { id: 'custom', name: 'My shapes', items: [] }];
    d.libraries = d.libraries.map((l) => (l.id === 'custom' ? { ...l, items: [...l.items, ...items] } : l));
  })));
  notify(`${items.length} shape${items.length > 1 ? 's' : ''} added to “My shapes” — drag them from the library panel`);
}

export async function importLibrary(file: File) {
  if (file.size > 20e6) throw new Error('Library file too large (20 MB max)');
  const assets: DiagramDocument['assets'] = {};
  const { parseLibrary, thumbFor } = await import('../../core/io/library');
  const lib = await parseLibrary(await file.text(), file.name, assets);
  lib.items = lib.items.map((it) => ({ ...it, thumb: thumbFor({ ...st().doc, assets: { ...st().doc.assets, ...assets } }, it) }));
  st().run(command('Import library', (doc) => editDoc(doc, (d) => { Object.assign(d.assets, assets); d.libraries = [...d.libraries, lib]; })));
  notify(`Library “${lib.name}” added (${lib.items.length} shapes)`);
}
export function removeLibrary(libId: string) {
  st().run(command('Remove library', (doc) => editDoc(doc, (d) => { d.libraries = d.libraries.filter((l) => l.id !== libId); })));
}

/** A ≤ 88×80 PNG of a picture, for library thumbnails (undefined if the browser cannot draw it). */
async function smallThumb(src: string): Promise<string | undefined> {
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('bad image')); img.src = src; });
    const w = img.naturalWidth || 88, h = img.naturalHeight || 80, k = Math.min(1, 88 / w, 80 / h);
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } catch { return undefined; }
}
