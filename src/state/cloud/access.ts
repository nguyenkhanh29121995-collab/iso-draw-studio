/** Cloud sync: role, page locks and access view of the open project. */
import { EMBED } from '../embed';
import { t } from '../../i18n';
import { useEditor } from '../store';
import { type AccessView, type Grant, type Role, canManage } from './types';
import { applyRoomLock, cs, ed, useCloud, vars } from './core';
import { ApiError, api } from './http';

/** Is the open project still mine to open, and with which role and page locks? (the owner or a
 *  manager may have changed who has access, an admin may have trashed it or given it away) */
export async function recheckAccess(id: string) {
  if (!cs().remote[id] || cs().blocked) return;
  try { await refreshAccess(id); }
  catch (e) {
    const s = (e as ApiError).status;
    if ((s === 401 || s === 403 || s === 404 || s === 410) && ed().doc.id === id) {
      useEditor.setState({ readOnly: true, lockedPages: new Set() });
      useCloud.setState({ sync: 'error', access: undefined, lastError: t('You no longer have access to this project — open another one from the Projects list') });
      ed().notify(t('You no longer have access to this project — open another one from the Projects list'));
    }
  }
}
/** Pages of the open project this person may not change (from the project, the live socket or the access view). */
export function applyLockedPages(id: string, pages: string[] | undefined) {
  if (ed().doc.id !== id || !pages) return;
  const cur = ed().lockedPages;
  if (cur.size === pages.length && pages.every((p) => cur.has(p))) return;
  useEditor.setState({ lockedPages: new Set(pages) });
}
/** Role, page locks and who has access, for the open project (after opening it, and when access changes). */
export async function refreshAccess(id = ed().doc.id): Promise<AccessView | null> {
  if (cs().status !== 'signedIn' || !cs().remote[id]) return null;
  const rev = ++vars.accessRevision;
  const a = await api<AccessView>('GET', `/api/projects/${encodeURIComponent(id)}/access`);
  if (ed().doc.id !== id || rev !== vars.accessRevision || cs().blocked) return null;
  const m = cs().remote[id];
  const changed = m && m.role !== a.role;
  applyRoomLock(id, a.roomLocked === true, a.role);
  if (changed) {
    if (!EMBED && !ed().inspecting) {
      ed().notify(a.role === 'view' ? t('You can now only view this project') : t('Your access to this project changed: {role}', { role: roleName(a.role) }));
    }
  }
  applyLockedPages(id, a.lockedPages);
  useCloud.setState({ access: { ...a, id } });
  return a;
}
/** Open "Who can edit this page" (owners and managers) */
export function openPageEditors(pageId: string) { useCloud.setState({ lockTarget: pageId }); ed().set({ dialog: 'pageEditors' }); }
/** May this person choose who edits pages of the open project? */
export const canLockPages = () => cs().status === 'signedIn' && !!cs().remote[ed().doc.id] && canManage(cs().remote[ed().doc.id]?.role) && (cs().access?.id !== ed().doc.id || cs().access?.policy.pageLocks !== false);
export const roleName = (r: Role | Grant) => r === 'owner' ? t('Owner') : r === 'manage' ? t('Can manage') : r === 'edit' ? t('Can edit') : t('Can view');
