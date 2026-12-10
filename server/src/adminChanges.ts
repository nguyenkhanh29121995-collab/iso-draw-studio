/** Invalidation hints, never row data. Observe successful durable writes, including the
 * shared store used by collaboration and housekeeping. Coalesce bursts before fan-out. */
import type { Store } from './store/types.js';
export const ADMIN_DOMAINS = ['users','sessions','groups','projects','shares','audit','settings','history','org','ai','integrations','jobs','stats','signins','clientErrors','rooms'] as const;
export type AdminDomain = typeof ADMIN_DOMAINS[number];
const map: Partial<Record<keyof Store, readonly AdminDomain[]>> = {
  createUser:['users','stats'], updateUser:['users','stats','projects','shares'], adminUpdateUser:['users','projects','shares'], setUserFlags:['users'], setUserRole:['users'], setTotp:['users'], setMustChangePassword:['users'], linkIdentity:['users'],
  deleteUser:['users','sessions','groups','projects','shares','stats'], purgeIdleGuests:['users','stats'],
  createSession:['sessions','users','stats'], deleteSession:['sessions','users','stats'], deleteSessionsForUser:['sessions','users','stats'], purgeExpiredSessions:['sessions','stats'],
  createProject:['projects','users','stats'], updateProject:['projects','users','stats'], setDeleted:['projects','shares','stats'], purgeProject:['projects','shares','users','stats'], purgeTrash:['projects','shares','stats'], transferProject:['projects','users','shares'], transferOwnedProjects:['projects','users','shares'],
  addMember:['projects'], setMemberRole:['projects'], removeMember:['projects'], setProjectGroup:['projects'], removeProjectGroup:['projects'], setProjectTeam:['projects'],
  createShare:['shares','projects'], deleteShare:['shares','projects'], deleteSharesByIds:['shares','projects'],
  setGroupLocked:['groups','users','sessions'], setRoomLocked:['rooms','projects'], saveGroup:['groups','users'], deleteGroup:['groups','users','projects'], setGroupMembers:['groups','users','projects'], saveUserSettings:['users'],
  addAudit:['audit'], purgeAudit:['audit'], maintainAudit:['audit'], saveSettings:['settings'], addSettingsHistory:['history'],
  saveOrgAsset:['org'], deleteOrgAsset:['org'], addAiUsage:['ai'], createApiToken:['integrations'], revokeApiToken:['integrations'], saveWebhook:['integrations'], deleteWebhook:['integrations'], recordWebhook:['integrations'],
  createVersion:['stats'], pruneVersions:['stats'], thinVersions:['stats'], putBlob:['stats'],
};
export function watchAdminWrites(store: Store, changed: (domains: readonly AdminDomain[]) => void) {
  for (const key of Object.keys(map) as (keyof Store)[]) {
    const original = store[key];
    if (typeof original !== 'function') continue;
    // Install on the shared instance so saves by Yjs and background jobs are covered too.
    Object.defineProperty(store, key, { configurable: true, writable: true, value: async function(this: Store, ...args: unknown[]) {
      const result: unknown = await Reflect.apply(original, this, args);
      if (result === false || result === 0 || (Array.isArray(result) && !result.length) || (result && typeof result === 'object' && 'ok' in result && result.ok === false)) return result;
      if (key === 'maintainAudit' && result && typeof result === 'object' && 'deleted' in result && 'droppedMonths' in result && !result.deleted && !result.droppedMonths) return result;
      let domains = map[key]!;
      if (key === 'addAudit') {
        const action = (args[0] as {action?: string})?.action ?? '';
        if (/^auth\./.test(action)) domains = [...domains,'signins'];
        if (/^client\./.test(action)) domains = [...domains,'clientErrors'];
        if (/^(backup|ldap|alert)\./.test(action)) domains = [...domains,'jobs'];
        if (/^settings\.restore|^backup\.restore/.test(action)) domains = ADMIN_DOMAINS;
      }
      try { changed(domains); } catch { /* notifications must not fail a committed write */ }
      return result;
    }});
  }
}
export class AdminChanges {
  private pending = new Set<AdminDomain>();
  private timer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<(domains: AdminDomain[]) => void>();
  constructor(private publish: (domains: AdminDomain[]) => void, private delay = 750) {}
  enqueue(domains: readonly AdminDomain[]) {
    for (const d of domains) this.pending.add(d);
    if (!this.timer) { this.timer = setTimeout(() => { this.timer = undefined; const batch = [...this.pending]; this.pending.clear(); this.receive(batch); this.publish(batch); }, this.delay); this.timer.unref?.(); }
  }
  receive(domains: AdminDomain[]) { for (const fn of this.listeners) { try { fn(domains); } catch { /* isolate */ } } }
  subscribe(fn: (domains: AdminDomain[]) => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
}
