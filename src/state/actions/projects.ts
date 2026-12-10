/** Editor actions: local projects and the view (fit, zoom, 2D / 3D). */
import { canvasInsets } from '../../ui/canvasInset';
import { t } from '../../i18n';
import { boundsOf, createDocument, pageBounds, uid, unionRect } from '../../core/model';
import { renameDocument } from '../../core/ops';
import type { DiagramDocument } from '../../core/types';
import { deleteProject, listProjects, loadProject, restoreHistory, saveProject } from '../persistence';
import { history } from '../store';
import { templateAllowed } from '../config';
import { env, notify, page, st, templateById } from './base';

/* ---------------------------------------------------------------- projects */

export async function newProject(fromTemplate = 'architecture') {
  const doc = createDocument('Untitled diagram');
  // a new project starts from the template only when this user may use it (else a blank page)
  const tpl = templateAllowed(fromTemplate) ? await templateById(fromTemplate) : undefined;
  if (tpl?.buildBundle) { const bundle = tpl.buildBundle(); doc.pages = bundle.pages; bundle.install(doc); doc.name = tpl.name; }
  else if (tpl) { const p = tpl.build(); p.name = tpl.name; doc.pages = [p]; }
  try { if (await saveProject(st().doc) !== 'saved') throw new Error('IndexedDB unavailable'); } catch { notify(t('Could not save the current project to IndexedDB. It has not been replaced.')); return; }
  st().setDoc(doc);
  try { st().set({ saveState: await saveProject(doc) }); } catch { st().set({ saveState: 'error' }); }
}
export async function openProject(id: string) {
  try { if (await saveProject(st().doc) !== 'saved') throw new Error('IndexedDB unavailable'); } catch { notify(t('Could not save the current project to IndexedDB. It has not been replaced.')); return; }
  const r = await loadProject(id);
  st().setDoc(r.doc);
  restoreHistory(r.history, r.doc);
  st().set({ saveState: 'saved', canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel, redoLabel: history.redoLabel });
  if (r.warnings.length) notify(`${r.warnings.length} issue(s) fixed while opening`);
}
export async function duplicateProject() {
  const d: DiagramDocument = JSON.parse(JSON.stringify(st().doc)); d.id = uid('d-'); d.name = st().doc.name + ' (copy)';
  try { if (await saveProject(st().doc) !== 'saved') throw new Error('IndexedDB unavailable'); } catch { notify(t('Could not save the current project to IndexedDB. It has not been replaced.')); return; }
  st().setDoc(d); notify(t('Project duplicated'));
  try { st().set({ saveState: await saveProject(d) }); } catch { st().set({ saveState: 'error' }); }
}
export const renameProject = (name: string) => st().run(renameDocument(name.trim().slice(0, 120) || st().doc.name));
export async function removeProject(id: string) { await deleteProject(id); if (id === st().doc.id) { const list = await listProjects(); if (list[0]) await openProject(list[0].id); else await newProject('blank'); } }

/* ---------------------------------------------------------------- view */

export const fit = () => {
  const r = env.renderer; if (!r) return;
  r.fitTo(pageBounds(page()), true, 60, r.host ? canvasInsets(r.host) : undefined);
};
export function zoomSelection() { const p = page(); const r = unionRect([...st().selection].map((id) => p.nodes.find((n) => n.id === id)).filter((n): n is NonNullable<typeof n> => !!n).map(boundsOf)); if (r) env.renderer?.fitTo(r); }
export function toggleMode() { const m = st().mode === '3d' ? '2d' : '3d'; st().set({ mode: m }); }
