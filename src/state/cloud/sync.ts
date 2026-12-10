/** Cloud sync: pushing and receiving the open document (debounced sync, merges, conflicts). */
import { t } from '../../i18n';
import { migrate } from '../../core/schema';
import { uid } from '../../core/model';
import type { DiagramDocument } from '../../core/types';
import { activeSession, collabActive } from '../../collab/registry';
import { hydrateDoc } from '../../collab/blobs';
import { saveProject, withPictures } from '../persistence';
import { replaceDisallowed } from '../../core/shapeAccess';
import { keepLockedPages } from '../../core/pageAccess';
import { history as commands, useEditor } from '../store';
import type { Role } from './types';
import { cs, ed, forServer, merge3, revision, setRemote, synced, useCloud, vars } from './core';
import { ApiError, api } from './http';
import { signedOutByServer } from './auth';
import { applyLockedPages } from './access';

/* ------------------------------------------------------------------ sync */

let inflight: Promise<void> | null = null;
let adopting = false;

export async function receiveRemote(project: string, version: number) {
  // live (Yjs): the change already arrived as an update — only the version bookkeeping moves on
  if (collabActive(project)) {
    const m = cs().remote[project];
    if (m && version > m.version) setRemote(project, { ...m, version });
    return;
  }
  const start = ed(), meta = cs().remote[project];
  if (!meta || version <= meta.version || start.doc.id !== project || inflight || start.present || commands.inTransaction) return;
  if (cs().sync === 'conflict') return;
  const same = synced.get(project);
  // A restored document without a verified matching version must never be overwritten automatically.
  if (!same && meta.contentKey !== revision(start.doc)) return;
  const result = await api<{ data: DiagramDocument; version: number; role: Role; name: string }>('GET', '/api/projects/' + project);
  if (inflight || commands.inTransaction || ed().present || ed().doc.id !== project || result.version <= (cs().remote[project]?.version ?? 0)) return;
  const doc = hydrateDoc(migrate(result.data).doc);
  doc.id = project;
  doc.name = result.name;
  // Live edits usually got here first: the saved copy is what we already show. Then only the
  // bookkeeping moves forward — no document swap, so nothing re-renders.
  const key = revision(doc);
  if (key === revision(ed().doc)) {
    synced.set(project, ed().doc);
    setRemote(project, { ...meta, version: result.version, role: result.role, localUpdatedAt: doc.updatedAt, contentKey: key });
    useCloud.setState({ sync: 'synced' });
    return;
  }
  const merged = same && same !== ed().doc ? merge3(same, ed().doc, doc) : doc;
  if (!merged) { useCloud.setState({ sync: 'conflict', conflict: { serverVersion: result.version } }); return; }
  const pageId = merged.pages.some((page) => page.id === ed().pageId) ? ed().pageId : merged.pages[0].id;
  const page = merged.pages.find((page) => page.id === pageId)!;
  const ids = new Set([...page.nodes, ...page.edges].map((item) => item.id));
  adopting = true;
  try {
    synced.set(project, doc);
    setRemote(project, { ...meta, version: result.version, role: result.role, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
    // Undo/redo now applies inverse patches onto the live document, so the
    // stack SURVIVES remote updates — undoing reverts only this user's edits.
    useEditor.setState({ doc: merged, pageId, selection: new Set([...ed().selection].filter((id) => ids.has(id))), canUndo: commands.canUndo, canRedo: commands.canRedo, undoLabel: commands.undoLabel, redoLabel: commands.redoLabel, readOnly: result.role === 'view' });
    useCloud.setState({ sync: 'synced' });
  } finally { adopting = false; }
  if (merged !== doc) scheduleSync(300);
}


/** Push the open document now (create on first sync, then compare-and-set updates). */
export async function syncNow(label?: string): Promise<void> {
  if (cs().status !== 'signedIn' || cs().blocked || ed().roomLocked) return;
  if (inflight) { vars.pending = true; return inflight; }
  inflight = (async () => {
    if (commands.inTransaction) { scheduleSync(); return; }
    if (ed().present) return;
    const doc = ed().doc, meta = cs().remote[doc.id];
    if (meta?.role === 'view') return;
    // live co-editing carries this project: make sure the server has everything, no document upload
    if (meta && collabActive(doc.id)) { await activeSession(doc.id)?.flush(); return; }
    const last = synced.get(doc.id);
    if (!label && !cs().conflict && meta && (last ? last === doc : meta.contentKey === revision(doc))) return;
    useCloud.setState({ sync: 'syncing' });
    try {
      if (!meta) {
        try {
          const r = await api<{ id: string; version: number }>('POST', '/api/projects', { id: doc.id, name: doc.name, data: await forServer(doc) });
          setRemote(doc.id, { version: r.version, role: 'owner', ownerId: cs().user?.id, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
          synced.set(doc.id, doc);
        } catch (e) {
          // id taken by someone else's project: keep ours under a new id
          if (e instanceof ApiError && e.status === 409 && !e.body.ownerIsYou) {
            const copy = { ...doc, id: uid('d-') };
            if (ed().doc !== doc) return; // another project was opened meanwhile (e.g. a shared link)
            useEditor.setState({ doc: copy });
            const r = await api<{ version: number }>('POST', '/api/projects', { id: copy.id, name: copy.name, data: await forServer(copy) });
            setRemote(copy.id, { version: r.version, role: 'owner', ownerId: cs().user?.id, localUpdatedAt: copy.updatedAt, contentKey: revision(copy) });
            synced.set(copy.id, copy);
          } else if (e instanceof ApiError && e.status === 409) {
            const p = await api<{ version: number; role: Role }>('GET', '/api/projects/' + doc.id);
            setRemote(doc.id, { version: p.version, role: p.role }); vars.pending = true;
          } else throw e;
        }
      } else {
        const r = await api<{ version: number }>('PUT', '/api/projects/' + doc.id, { name: doc.name, data: await forServer(doc), baseVersion: meta.version, label, activity: commands.undoLabel });
        setRemote(doc.id, { ...meta, version: r.version, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
        synced.set(doc.id, doc);
      }
      useCloud.setState({ sync: 'synced', lastError: undefined, conflict: undefined });
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 409 && typeof err.body.currentVersion === 'number') {
        const base = synced.get(doc.id);
        const latest = await api<{ data: DiagramDocument; version: number; role: Role; name: string }>('GET', '/api/projects/' + doc.id).catch(() => null);
        const remote = latest ? hydrateDoc(migrate(latest.data).doc) : null;
        if (remote && latest) { remote.id = doc.id; remote.name = latest.name; }
        if (remote && latest && ed().doc.id === doc.id && revision(remote) === revision(ed().doc)) {
          // the server already holds exactly our document (our last push landed as the tab closed)
          synced.set(doc.id, ed().doc);
          setRemote(doc.id, { ...meta, version: latest.version, role: latest.role, localUpdatedAt: remote.updatedAt, contentKey: revision(remote) });
          useCloud.setState({ sync: 'synced', conflict: undefined });
          return;
        }
        const merged = base && remote && ed().doc.id === doc.id ? merge3(base, ed().doc, remote) : null;
        if (merged && latest && remote) {
          synced.set(doc.id, remote);
          setRemote(doc.id, { ...meta, version: latest.version, localUpdatedAt: remote.updatedAt, contentKey: revision(remote) });
          adopting = true;
          try { commands.clear(); useEditor.setState({ doc: merged, canUndo: false, canRedo: false, undoLabel: undefined, redoLabel: undefined }); }
          finally { adopting = false; }
          useCloud.setState({ sync: 'synced', conflict: undefined });
          vars.pending = true;
        } else useCloud.setState({ sync: 'conflict', conflict: { serverVersion: err.body.currentVersion as number } });
      }
      else if (err.status === 422 && err.body?.code === 'shapes_disabled' && Array.isArray(err.body.shapes) && ed().doc.id === doc.id) {
        // the admin switched these shapes off for us: swap the new blocks for a plain shape and save again
        const bad = new Set((err.body.shapes as unknown[]).filter((x): x is string => typeof x === 'string'));
        let changed = 0;
        const fixed = { ...ed().doc, pages: ed().doc.pages.map((p) => { const r = replaceDisallowed(p.nodes, (ty) => !bad.has(ty)); changed += r.changed; return r.changed ? { ...p, nodes: r.nodes } : p; }) };
        if (changed) {
          useEditor.setState({ doc: fixed });
          ed().notify(t('{n} block(s) used shapes turned off by the administrator and became a plain shape', { n: changed }));
          useCloud.setState({ sync: 'syncing' }); vars.pending = true;
        } else useCloud.setState({ sync: 'error', lastError: t('Some shapes in this diagram are turned off by the administrator') });
      }
      else if (err.status === 404 && meta && ed().doc.id === doc.id) {
        // The server has no such project for this account any more: another account signed in on this
        // browser (the guest session changed), the database was restored, or it was deleted for good.
        // Nothing is lost: forget the old link and save the diagram again as this account's own project.
        setRemote(doc.id, null); synced.delete(doc.id);
        ed().notify(t('This project was not on the server for this account — it was saved again as your own project'));
        useCloud.setState({ sync: 'syncing', lastError: undefined }); vars.pending = true;
      }
      else if (err.status === 410 && ed().doc.id === doc.id) {
        useEditor.setState({ readOnly: true });
        useCloud.setState({ sync: 'error', lastError: t('This project is in the trash — restore it from Trash to edit it again') });
      }
      else if (err.status === 503 && err.body?.code === 'maintenance') useCloud.setState({ sync: 'error', lastError: t('Maintenance in progress — your changes are kept here and saved when it ends') });
      else if (err.status === 401) { if (!cs().blocked) signedOutByServer('revoked'); }
      // a temporary password: nothing is wrong with the project — it syncs once the person picked their own
      else if (err.status === 403 && err.body?.code === 'must_change_password') useCloud.setState({ sync: 'error', lastError: t('Choose your own password first — your changes are kept here') });
      // v1.24: a page got locked while this person was editing it: the server's copy of those pages wins
      else if (err.status === 403 && Array.isArray(err.body?.pages) && ed().doc.id === doc.id) {
        const pages = (err.body.pages as unknown[]).filter((x): x is string => typeof x === 'string');
        const latest = await api<{ data: DiagramDocument; version: number; role: Role; name: string; lockedPages?: string[] }>('GET', '/api/projects/' + doc.id).catch(() => null);
        if (latest && ed().doc.id === doc.id) {
          const remote = hydrateDoc(migrate(latest.data).doc); remote.id = doc.id; remote.name = latest.name;
          const locked = new Set([...pages, ...(latest.lockedPages ?? [])]);
          applyLockedPages(doc.id, [...locked]);
          const merged = keepLockedPages(remote, ed().doc, locked);
          synced.set(doc.id, remote);
          setRemote(doc.id, { ...meta!, version: latest.version, role: latest.role, localUpdatedAt: remote.updatedAt, contentKey: revision(remote) });
          adopting = true;
          try { useEditor.setState({ doc: merged }); } finally { adopting = false; }
          ed().notify(t('This page is locked — only the people the owner chose can edit it'));
          useCloud.setState({ sync: 'syncing' }); vars.pending = true;
        } else useCloud.setState({ sync: 'error', lastError: err.message });
      }
      else if (err.status === 403 && err.body?.code === 'room_locked') { /* request() has already frozen the room and requested fresh access */ }
      else if (err.status === 403) { const m = cs().remote[doc.id]; if (m) setRemote(doc.id, { ...m, role: 'view' }); useEditor.setState({ readOnly: true }); useCloud.setState({ sync: 'error', lastError: err.message }); }
      else useCloud.setState({ sync: 'error', lastError: err.message });
    }
  })();
  try { await inflight; } finally { inflight = null; if (vars.pending) { vars.pending = false; scheduleSync(300); } }
}
export function scheduleSync(delay = 1500) { clearTimeout(vars.timer); if (cs().blocked || ed().roomLocked) return; vars.timer = setTimeout(() => void syncNow(), delay); }

/** Watch the editor document and push changes (debounced). */
export function startCloudSync() {
  let last = ed().doc;
  return useEditor.subscribe((s) => {
    if (s.doc === last) return;
    const switched = s.doc.id !== last.id;
    last = s.doc;
    if (adopting || s.present || s.readOnly || cs().status !== 'signedIn') return;
    if (switched) return; // opening another project is not an edit
    scheduleSync();
  });
}

/** Resolve a conflict: take the server copy, or overwrite it with ours. */
export async function resolveConflict(choice: 'theirs' | 'mine') {
  const id = ed().doc.id;
  // first live contact after an offline stretch: Yjs applies the choice and shares it at once
  const live = activeSession(id);
  if (live?.inConflict) {
    live.resolve(choice);
    useCloud.setState({ sync: 'syncing', conflict: undefined });
    ed().notify(choice === 'mine' ? t('Your version was saved; the other one is in Version history') : t('Loaded the latest version from the server'));
    return;
  }
  const p = await api<{ data: DiagramDocument; version: number; role: Role }>('GET', '/api/projects/' + id);
  if (choice === 'theirs') {
    const doc = { ...(await withPictures(migrate(p.data).doc)), id };
    setRemote(id, { version: p.version, role: p.role, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
    synced.set(id, doc);
    adopting = true;
    try { ed().setDoc(doc); useEditor.setState({ readOnly: p.role === 'view' }); }
    finally { adopting = false; }
    await saveProject(ed().doc).catch(() => undefined);
    useCloud.setState({ sync: 'synced', conflict: undefined });
    ed().notify(t('Loaded the latest version from the server'));
  } else {
    setRemote(id, { version: p.version, role: p.role });
    useCloud.setState({ conflict: undefined });
    await syncNow('Overwrote a concurrent change');
    ed().notify(t('Your version was saved; the other one is in Version history'));
  }
}
