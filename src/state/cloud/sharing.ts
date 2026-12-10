/** Cloud sync: share links, members, groups, team projects and page locks. */
import { t } from '../../i18n';
import { createDocument } from '../../core/model';
import { useEditor } from '../store';
import type { AccessView, Grant, MemberInfo, MyGroup, Role, ShareInfo } from './types';
import { cs, ed, forServer, setRemote, synced, useCloud } from './core';
import { api } from './http';
import { syncNow } from './sync';
import { openCloudProject } from './projects';

/* ------------------------------------------------------------------ sharing */

export const listShares = () => api<{ shares: ShareInfo[]; members: MemberInfo[] }>('GET', `/api/projects/${ed().doc.id}/shares`);
export async function createShare(role: 'view' | 'edit', expiresInDays?: number) { await syncNow(); return api<ShareInfo>('POST', `/api/projects/${ed().doc.id}/shares`, { role, expiresInDays }); }
export const revokeShare = (sid: string) => api('DELETE', `/api/projects/${ed().doc.id}/shares/${sid}`);
export const removeMember = (uid: string) => api('DELETE', `/api/projects/${ed().doc.id}/members/${uid}`);
/** Give one existing account view / edit / manage access (again for the same person = change the role). */
export const shareWithUser = (email: string, role: Role | Grant) =>
  api<{ ok: true; member: MemberInfo }>('POST', `/api/projects/${ed().doc.id}/members`, { email, role: role === 'owner' ? 'manage' : role });
export const shareWithUserId = (userId: string, role: Grant) =>
  api<{ ok: true; member: MemberInfo }>('POST', `/api/projects/${ed().doc.id}/members`, { userId, role });
/** v1.24: leave a project shared with me */
export async function leaveProject() {
  const id = ed().doc.id, me = cs().user?.id;
  if (!me) return;
  await api('DELETE', `/api/projects/${encodeURIComponent(id)}/members/${me}`);
  setRemote(id, null); synced.delete(id);
  useEditor.setState({ readOnly: true, lockedPages: new Set() });
  useCloud.setState({ access: undefined });
}
/** v1.24: a whole group (members who join later too) */
export const shareWithGroup = (groupId: string, role: Grant) =>
  api<{ ok: true; group: { groupId: string; name: string; role: Grant; members: number } }>('POST', `/api/projects/${ed().doc.id}/groups`, { groupId, role });
export const removeGroupShare = (groupId: string) => api('DELETE', `/api/projects/${ed().doc.id}/groups/${groupId}`);
/** v1.24: move the open project into a group (team project), out of it, or change the role its members get */
export async function setProjectTeam(groupId: string | null, role?: 'view' | 'edit') {
  await syncNow();
  const a = await api<AccessView>('PUT', `/api/projects/${encodeURIComponent(ed().doc.id)}/team`, { groupId, role });
  useCloud.setState({ access: { ...a, id: ed().doc.id } });
  return a;
}
/** v1.24: lock a page to these people and groups (owners and managers always edit it) */
export const lockPage = (pageId: string, userIds: string[], groupIds: string[]) =>
  api('PUT', `/api/projects/${encodeURIComponent(ed().doc.id)}/locks/${encodeURIComponent(pageId)}`, { userIds, groupIds });
export const unlockPage = (pageId: string) => api('DELETE', `/api/projects/${encodeURIComponent(ed().doc.id)}/locks/${encodeURIComponent(pageId)}`);
export const myGroups = () => api<{ teams: boolean; teamCreators: 'members' | 'managers'; teamDefaultRole: 'view' | 'edit'; groups: MyGroup[] }>('GET', '/api/me/groups');
export const shareTargets = (q: string) =>
  api<{ people: { userId: string; name: string; email: string }[]; groups: { groupId: string; name: string; members?: number }[]; scope: 'anyone' | 'groups' }>('GET', '/api/share-targets?q=' + encodeURIComponent(q));
/** v1.24: a new, empty project that belongs to a group from the start; opened right away */
export async function createTeamProject(groupId: string, name: string, role?: 'view' | 'edit') {
  const doc = createDocument(name.trim() || t('Untitled diagram'));
  await api('POST', '/api/projects', { id: doc.id, name: doc.name, data: await forServer(doc), groupId, groupRole: role });
  await openCloudProject(doc.id);
}
