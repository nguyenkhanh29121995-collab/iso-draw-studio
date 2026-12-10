/** v1.23: the Admin panel's calls to the server, in the Admin panel's own chunk (they were part of the
 *  main bundle every visitor downloads). Everything in cloud.ts is re-exported, so the panel imports
 *  this one module. */
export * from './cloud';
import { ApiError, BASE, adminCache, adminProjectContent, api, ed, fileFrom, qs, serverText } from './cloud';
import type { AdminEffective, AdminEnv, AdminGroupDetail, AdminGroupSummary, AdminHealth, AdminOrgAsset, AdminProject, AdminScope, AdminSession, AdminSettings, AdminShare, AdminStats, AdminUser, AiUsageRow, AiUsageSummary, AlertStateRow, ApiToken, AuditEntry, BackupRun, BroadcastInput, BulkAction, CloudUser, ImportResult, InstanceInfo, LdapCheck, LdapSettings, LdapSyncRun, LiveRoom, SecretsReport, SettingsHistoryEntry, SiemStatus, SigninGroup, TableSize, TokenScope, UserOverrides, UserOverridesInfo, UserQuery, UserRole, UserStatus, Webhook } from './cloud';
import { t } from '../i18n';
import { migrate } from '../core/schema';
import { saveProject, withPictures } from './persistence';
import { useEditor } from './store';


export function clearAdminCache() { adminCache.clear(); }
export async function adminStats() { return (await api<{ stats: AdminStats; admins: string[] }>('GET', '/api/admin/stats')); }
/** everyone, light (pickers): no usage numbers */
export async function adminScope() { return await api<{ scope: AdminScope }>('GET', '/api/admin/users?scopeOnly=1'); }
export async function adminUsersScoped() { return await api<{ users: AdminUser[]; scope: AdminScope }>('GET', '/api/admin/users'); }
/** v1.22 — the Users list: one page from the server, with counts for the filter chips */
export async function adminUserPage(o: UserQuery) {
  return await api<{ scope: AdminScope; total: number; counts: Record<UserStatus, number>; inactiveDays: number; users: AdminUser[] }>('GET', '/api/admin/users' + qs({ ...o, limit: o.limit ?? 50, offset: o.offset ?? 0 }));
}
export async function adminUserSummary(id: string) { return (await api<{ user: AdminUser }>('GET', '/api/admin/users/' + encodeURIComponent(id) + '/summary')).user; }
export async function adminUsersCsv(o: UserQuery): Promise<Blob> { return fileFrom('/api/admin/users.csv' + qs({ ...o, limit: undefined, offset: undefined })); }
export async function adminEditUserFull(id: string, patch: { name?: string; email?: string; password?: string; role?: UserRole; reset2fa?: boolean; mustChangePassword?: boolean }) { await api('PUT', `/api/admin/users/${id}`, patch); }
export async function adminGroups() { return (await api<{ groups: AdminGroupSummary[] }>('GET', '/api/admin/groups')).groups; }
export async function adminGroup(id: string) { return await api<AdminGroupDetail>('GET', `/api/admin/groups/${id}`); }
export async function adminCreateGroup(name: string) { return await api<AdminGroupDetail>('POST', '/api/admin/groups', { name }); }
export async function adminSaveGroup(id: string, body: { name?: string; overrides?: UserOverrides; members?: { userId: string; isManager: boolean }[] }) { return await api<AdminGroupDetail>('PUT', `/api/admin/groups/${id}`, body); }
export async function adminGroupLock(id: string, locked: boolean) { return await api<{ ok: boolean; locked: boolean }>('POST', `/api/admin/groups/${encodeURIComponent(id)}/lock`, { locked }); }
export async function adminDeleteGroup(id: string) { await api('DELETE', `/api/admin/groups/${id}`); }
export async function adminOrgAssets() { return (await api<{ assets: AdminOrgAsset[] }>('GET', '/api/admin/org-assets')).assets; }
export async function adminCreateOrgAsset(b: { kind: 'template' | 'library'; name: string; description?: string; data: unknown; groupIds: string[] }) { return await api<{ id: string }>('POST', '/api/admin/org-assets', b); }
export async function adminUpdateOrgAsset(id: string, b: { name?: string; description?: string; groupIds?: string[]; data?: unknown }) { await api('PUT', '/api/admin/org-assets/' + id, b); }
export async function adminDeleteOrgAsset(id: string) { await api('DELETE', '/api/admin/org-assets/' + id); }
export async function adminAudit(o: { before?: number; action?: string; q?: string; limit?: number; from?: number; to?: number } = {}) {
  const qs = new URLSearchParams({ limit: String(o.limit ?? 100), ...(o.before ? { before: String(o.before) } : {}), ...(o.action ? { action: o.action } : {}), ...(o.q ? { q: o.q } : {}), ...(o.from ? { from: String(o.from) } : {}), ...(o.to ? { to: String(o.to) } : {}) });
  return await api<{ entries: AuditEntry[]; next: number | null }>('GET', '/api/admin/audit?' + qs.toString());
}
/* backup */
/** v1.23: the browser saves the backup stream itself (any size, .json.gz); asked first, so a refusal shows in the panel */
export async function adminBackupCheck() { await api('GET', '/api/admin/backup/check'); }
export const adminBackupUrl = () => BASE + '/api/admin/backup?gz=1';
/** v1.23: the file goes up as it is (.json or .json.gz, any size) and is restored as it arrives */
export function adminRestoreFile(file: Blob, onProgress?: (sent: number, total: number) => void): Promise<{ ok: true; users: number; projects: number; versions: number }> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', BASE + '/api/admin/backup/restore');
    x.withCredentials = !!BASE;
    x.setRequestHeader('X-Requested-With', 'isodraw');
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded, e.total); };
    x.onload = () => {
      let data: Record<string, unknown> = {};
      try { data = JSON.parse(x.responseText || '{}'); } catch { /* a proxy's HTML page */ }
      if (x.status >= 200 && x.status < 300) { resolve(data as { ok: true; users: number; projects: number; versions: number }); return; }
      if (x.status === 413) { reject(new ApiError(413, t('The server or the proxy in front of it refused a file this large — see “Large backups” in docs/DEPLOY.md'), data)); return; }
      reject(new ApiError(x.status, serverText(String(data.error ?? (x.statusText || t('Server error')))), data));
    };
    x.onerror = () => reject(new ApiError(0, t('Cannot reach the server')));
    x.send(file);
  });
}
export async function adminDisable(id: string, disabled: boolean) { await api('POST', `/api/admin/users/${id}/disable`, { disabled }); }
export async function adminJobs() { return await api<{ backup: BackupRun | null; ldap: LdapSyncRun | null; alerts: AlertStateRow[]; secrets: SecretsReport; backupDir: string }>('GET', '/api/admin/jobs'); }
export async function adminRunBackup() { return await api<BackupRun>('POST', '/api/admin/backups/run', {}); }
export async function adminListBackups() { return await api<{ ok: boolean; where?: string; items: { name: string; size: number; at: number }[]; error?: string }>('GET', '/api/admin/backups'); }
export async function adminVerifyBackup(name: string) { return await api<{ ok: boolean; users?: number; projects?: number; versions?: number; size?: number; error?: string }>('POST', '/api/admin/backups/verify', { name }); }
export const adminBackupFileUrl = (name: string) => BASE + '/api/admin/backups/file/' + encodeURIComponent(name);
export async function adminLdapSync(dryRun: boolean) { return await api<LdapSyncRun>('POST', '/api/admin/ldap/sync', { dryRun }); }
export async function adminTestAlert() { return await api<{ ok: boolean; errors: string[] }>('POST', '/api/admin/alerts/test', {}); }
export async function adminAlertCheck() { return await api<{ now: Record<string, string | null>; states: AlertStateRow[] }>('GET', '/api/admin/alerts/check'); }
/** Try the directory with these (possibly unsaved) settings; with a user name (and password) also look the person up. */
export async function adminLdapTest(ldap: LdapSettings, username?: string, password?: string) { return await api<LdapCheck>('POST', '/api/admin/ldap/test', { ldap, username, password }); }
export async function adminGetSettings() { return await api<{ settings: AdminSettings; defaults: AdminSettings; env: AdminEnv }>('GET', '/api/admin/settings'); }
export async function adminSaveSettings(settings: AdminSettings) { return (await api<{ settings: AdminSettings }>('PUT', '/api/admin/settings', { settings })).settings; }
export async function adminGetUserSettings(id: string) { return await api<UserOverridesInfo>('GET', `/api/admin/users/${id}/settings`); }
export async function adminSaveUserSettings(id: string, overrides: UserOverrides) { return await api<{ overrides: UserOverrides; effective: Record<string, boolean> }>('PUT', `/api/admin/users/${id}/settings`, { overrides }); }
export async function adminDeleteUser(id: string, transferTo?: string) { return await api<{ ok: true; transferred?: number }>('DELETE', `/api/admin/users/${id}` + (transferTo ? '?transferTo=' + encodeURIComponent(transferTo) : '')); }
export async function adminProjects(o: { q?: string; owner?: string; trash?: '1' | '0'; sort?: 'updated' | 'size' | 'name'; limit?: number; offset?: number }) {
  return await api<{ rows: AdminProject[]; total: number }>('GET', '/api/admin/projects' + qs(o));
}
export async function adminTransferProject(id: string, toUserId: string, keepOldAs: 'view' | 'edit' | null) { await api('POST', `/api/admin/projects/${id}/transfer`, { toUserId, keepOldAs }); }
export async function adminRestoreProject(id: string) { await api('POST', `/api/admin/projects/${id}/restore`, {}); }
export async function adminTrashProject(id: string) { await api('POST', `/api/admin/projects/${id}/trash`, {}); }
export async function adminPurgeProject(id: string) { await api('DELETE', `/api/admin/projects/${id}`); }
export async function adminShares(o: { q?: string; expired?: '1' | '0'; by?: string; limit?: number; offset?: number }) {
  return await api<{ rows: AdminShare[]; total: number }>('GET', '/api/admin/shares' + qs(o));
}
export async function adminRevokeShares(b: { ids?: string[]; expired?: boolean; createdBy?: string }) { return await api<{ ok: true; revoked: number }>('POST', '/api/admin/shares/revoke', b); }
/* people */
export async function adminCreateUser(b: { email: string; name?: string; password?: string; invite?: boolean; role?: UserRole; groupId?: string; mustChangePassword?: boolean }) {
  return await api<{ user: CloudUser; link?: string; mailed: boolean }>('POST', '/api/admin/users', b);
}
export async function adminImportUsers(rows: { email: string; name?: string; group?: string }[], createGroups: boolean) {
  return (await api<{ results: ImportResult[] }>('POST', '/api/admin/users/import', { rows, createGroups, invite: true })).results;
}
export async function adminBulk(ids: string[], action: BulkAction, groupId?: string) { return (await api<{ ok: true; done: number }>('POST', '/api/admin/users/bulk', { ids, action, groupId })).done; }
export async function adminSessions(userId: string) { return (await api<{ sessions: AdminSession[] }>('GET', `/api/admin/users/${userId}/sessions`)).sessions; }
export async function adminEndSession(userId: string, sid: string) { await api('DELETE', `/api/admin/users/${userId}/sessions/${sid}`); }
export async function adminEndAllSessions(userId: string) { await api('POST', `/api/admin/users/${userId}/sessions/end-all`, {}); }
export async function adminEffective(userId: string) { return await api<AdminEffective>('GET', `/api/admin/users/${userId}/effective`); }
export async function adminAi() { return await api<{ configured: boolean; provider: string | null; envModel: string | null; monthStart: number; summary: AiUsageSummary[]; recent: AiUsageRow[] }>('GET', '/api/admin/ai'); }
export async function adminSettingsHistory() { return (await api<{ history: SettingsHistoryEntry[] }>('GET', '/api/admin/settings/history')).history; }
export async function adminSettingsHistoryEntry(id: number) { return (await api<{ entry: SettingsHistoryEntry }>('GET', `/api/admin/settings/history/${id}`)).entry; }
export async function adminRestoreSettings(id: number) { return (await api<{ settings: AdminSettings }>('POST', `/api/admin/settings/history/${id}/restore`, {})).settings; }
/* audit export */
export async function adminAuditCsv(o: { action?: string; q?: string; from?: number; to?: number }): Promise<Blob> {
  const res = await fetch(BASE + '/api/admin/audit.csv' + qs(o), { credentials: BASE ? 'include' : 'same-origin', headers: { 'X-Requested-With': 'isodraw' } });
  if (!res.ok) { const j = await res.json().catch(() => null) as { error?: string } | null; throw new Error(j?.error || `Export failed (${res.status})`); }
  return await res.blob();
}
export async function adminHealth() { return await api<AdminHealth>('GET', '/api/admin/health'); }
export async function adminInstances() { return (await api<{ instances: InstanceInfo[] }>('GET', '/api/admin/instances')).instances; }
export async function adminRooms() { return await api<{ rooms: LiveRoom[]; lockedRooms: { projectId: string; name: string }[] }>('GET', '/api/admin/rooms'); }
export async function adminRoomLock(projectId: string, locked: boolean) { await api('POST', `/api/admin/rooms/${encodeURIComponent(projectId)}/lock`, { locked }); }
export async function adminRoomAction(projectId: string, action: 'save' | 'close') { await api('POST', `/api/admin/rooms/${encodeURIComponent(projectId)}/${action}`, {}); }
export async function adminStorage() { return await api<{ stats: AdminStats; tables: TableSize[] }>('GET', '/api/admin/storage'); }
export async function adminStorageSummary() { return await api<{ stats: AdminStats; tableCount: number; tableBytes: number }>('GET', '/api/admin/storage/summary'); }
export type StorageTablePage = { rows: TableSize[]; total: number; offset: number; revision: string; nextOffset: number | null };
export async function adminStorageTables(offset = 0, revision?: string) { return await api<StorageTablePage>('GET', '/api/admin/storage/tables' + qs({ offset, limit: 10, revision })); }
export async function adminSignins(hours = 24) { return await api<{ hours: number; failedByAccount: SigninGroup[]; failedByAddress: SigninGroup[]; failed: number; signedIn: number; people: number }>('GET', '/api/admin/signins?hours=' + hours); }
export const adminUserExport = (id: string) => fileFrom(`/api/admin/users/${encodeURIComponent(id)}/export`);
export async function adminBroadcast(b: BroadcastInput) { return await api<{ ok?: boolean; people: number; emailing?: number; mail: string; sample?: string[] }>('POST', '/api/admin/broadcast', b); }
export async function adminTokens() { return (await api<{ tokens: ApiToken[] }>('GET', '/api/admin/tokens')).tokens; }
export async function adminCreateToken(b: { name: string; scope: TokenScope; expiresInDays?: number }) { return await api<ApiToken & { token: string }>('POST', '/api/admin/tokens', b); }
export async function adminRevokeToken(id: string) { await api('DELETE', '/api/admin/tokens/' + id); }
export async function adminWebhooks() { return await api<{ webhooks: Webhook[]; categories: string[] }>('GET', '/api/admin/webhooks'); }
export async function adminCreateWebhook(b: { name: string; url: string; events: string[]; enabled?: boolean }) { return await api<Webhook & { secret: string }>('POST', '/api/admin/webhooks', b); }
export async function adminUpdateWebhook(id: string, b: { name?: string; url?: string; events?: string[]; enabled?: boolean; rotateSecret?: boolean }) { return await api<Webhook & { secret?: string }>('PUT', '/api/admin/webhooks/' + id, b); }
export async function adminDeleteWebhook(id: string) { await api('DELETE', '/api/admin/webhooks/' + id); }
export async function adminTestWebhook(id: string) { return await api<{ ok: boolean; status: number | null; error: string | null }>('POST', `/api/admin/webhooks/${id}/test`, {}); }
export async function adminIntegrations() { return await api<{ siem: SiemStatus; scimUrl: string; categories: string[] }>('GET', '/api/admin/integrations'); }
export async function adminSiemTest(siem: AdminSettings['integrations']['siem']) { return await api<{ ok: boolean; error?: string }>('POST', '/api/admin/integrations/siem/test', { siem }); }
/** v1.22 — Admin → Projects → Look (admins and support): the project as its owner sees it, read-only.
 *  It is never stored in this browser nor synced; "Back to my project" returns to what was open. */
export async function inspectProject(id: string) {
  const p = await adminProjectContent(id);
  const doc = await withPictures(migrate(p.data).doc); doc.id = id; doc.name = p.name;
  const was = ed().inspecting, cur = ed().doc;
  if (!was) { try { await saveProject(cur); } catch { /* the autosave has it */ } }
  ed().setDoc(doc);
  useEditor.setState({ readOnly: true, inspecting: { name: p.name, owner: p.owner ? `${p.owner.name} (${p.owner.email})` : '?', backTo: was ? was.backTo : cur.id } });
}
export async function adminTestMail(to?: string) { return await api<{ ok: boolean; kind: string; ms?: number; error?: string }>('POST', '/api/admin/mail/test', to ? { to } : {}); }
export async function adminSsoCheck(issuer: string) {
  return await api<{ ok: boolean; issuer?: string; authorization?: string; token?: string; keys?: number; error?: string }>('POST', '/api/admin/sso/check', { issuer });
}