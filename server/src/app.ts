import { AdminChanges, ADMIN_DOMAINS, watchAdminWrites, type AdminDomain } from './adminChanges.js';
import type { Bus } from './bus.js';
import { matchesSession, sessionDenial, type SessionDenial } from './sessionSecurity.js';
import { AdminMonitor, sharedSample, type MonitorFrame } from './adminMonitor.js';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { samlClient, samlUser, type SamlUser } from './saml.js';
import { createOps } from './ops.js';
import { registerAdminJobs } from './routes/adminJobs.js';
import { secretBox, withSecrets } from './secrets.js';
import { createEventSink, withAuditTap, type EventSink } from './events.js';
import { buildPersonalExport, fileSafe } from './personal.js';
import { listInstances, startInstanceBeat } from './instances.js';
import { registerAdminMore } from './routes/adminMore.js';
import { registerIntegrations } from './routes/integrations.js';
import { registerScim } from './routes/scim.js';
import { EMAIL_RE, hashPassword, newId, newToken, passwordProblem, sha256, verifyPassword } from './auth.js';
import { authorizeUrl, fetchProfile, isOAuthProvider, type OAuthClient, type OAuthProviderName } from './oauth.js';
import * as oidc from './oidc.js';
import { LdapAuthError, ldapAuthenticate, type LdapUser } from './ldap.js';
import { createMailer, type Mailer } from './mail.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerOrgRoutes } from './routes/org.js';
import { registerAdminOps } from './routes/adminOps.js';
import { readFileSync } from 'node:fs';
import { addedDisallowed, shapeChecker } from './shapeRules.js';
import { accessMode, applyAllOverrides, DEFAULT_SETTINGS, flattenFeatures, ldapReady, samlReady, maintenanceActive, mergeSettings, publicConfig, resolveLimit, sanitizeUserOverrides, shapeLayers, templateLayers, type AppSettings, type UserOverrides } from './settings.js';
import type { StaffRole } from './routes/admin.js';
import { newTotpSecret, otpauthUri, verifyTotp } from './totp.js';
import { generateMermaid, reviseDbml, type AiConfig } from './ai.js';
import type { Cache } from './cache/types.js';
import { HttpError, parseCookies, readBody, Reply, Router, send, sendStream, Streamed, type Ctx } from './http.js';
import { ROLE_RANK, type ProjectRow, type Role, type Store, type UserRole } from './store/types.js';
import { atLeast, changedLockedPages, effectiveRole, keepLockedPages, lockedPagesFor, scopeOf } from './access.js';
import { registerSharing } from './routes/sharing.js';
import { registerMcp } from './routes/mcp.js';
import { createMcpService, ToolError, type McpEvent } from './mcp/service.js';
import { createPage as createMcpPage } from './mcp/nodeFactory.js';
import type { Collab } from './collab.js';
import { BLOB_KEY, blobKey, externalizeDoc, isImageDataUrl, mimeOf, type NewBlob } from './blobs.js';
import type { Json } from './ymodel.js';

export interface AppConfig {
  /** origins allowed to call the API cross-site with credentials (the Vite dev server, a CDN…) */
  allowedOrigins: string[];
  cookieSecure: boolean;
  sessionDays: number;
  maxBodyBytes: number;
  /** a snapshot is kept automatically when the last one is older than this */
  autoVersionMinutes: number;
  keepVersions: number;
  trashDays: number;
  publicUrl: string;
  /** behind a reverse proxy: take the client IP from X-Forwarded-For */
  trustProxy?: boolean;
  staticDir?: string;
  now?: () => number;
  /** configured OAuth sign-in providers (google/facebook/github) */
  oauth?: Partial<Record<OAuthProviderName, OAuthClient>>;
  /** SMTP_URL; without it mail is printed to the server log */
  smtpUrl?: string;
  mailFrom?: string;
  /** emails with access to /api/admin */
  adminEmails?: string[];
  /** AI diagram generation (key never reaches the browser) */
  ai?: AiConfig;
  /** BACKUP_DIR: folder backups are written under it (Admin → Backup → Automatic backups) */
  backupDir?: string;
  /** ADMIN_IPS_OFF=1: ignore Admin → Security → admin addresses (recovery after a lock-out) */
  adminIpsOff?: boolean;
  /** SECRETS_KEY: seals the secrets typed into the Admin panel (AES-256-GCM) */
  secretsKey?: string;
  /** token that unlocks GET /api/metrics for scrapers (admins always may) */
  metricsToken?: string;
  /** live presence numbers, wired up by main.ts after the socket server exists */
  /** set by createApp: effective feature check for other modules (presence). */
  featureOn?: (key: string, userId?: string) => Promise<boolean>;
  presenceStats?: () => { rooms: number; connections: number };
  /** Browser sockets and SSE share durable session validation. */
  sessionCheck?: (hash: string) => Promise<{ userId?: string; why?: SessionDenial }>;
  revokePresence?: (match: { userId?: string; sh?: string }, why: string) => void;
  /** live co-editing rooms (Yjs), wired up by main.ts; absent = REST saves only */
  collab?: Collab;
  adminBus?: Bus;
  /** maintenance window open right now (sync: live editing checks it on every update) */
  maintenanceNow?: () => boolean;
  isAdminAccount?: (u: { email: string; role?: UserRole }) => boolean;
  /** v1.24, set by createApp: a person's role in a project and the pages they may not change (live sockets) */
  dropPresenceProject?: (projectId: string) => void;
  /** v1.38, set by the presence server: sends Claude Desktop (MCP) activity to the people concerned, and tells which
   *  blocks other people have selected or are dragging in a project right now (id → their name) */
  mcpEmit?: (e: McpEvent) => void;
  mcpBusy?: (projectId: string, userId: string) => Map<string, string>;
  projectAccess?: (projectId: string, userId: string) => Promise<{ role: Role | null; lockedPages: string[] } | null>;
  /** disable the Content-Security-Policy header if it gets in your way */
  disableCsp?: boolean;
}
export const defaultConfig = (over: Partial<AppConfig> = {}): AppConfig => ({
  allowedOrigins: [], cookieSecure: false, sessionDays: 30, maxBodyBytes: 15 * 1024 * 1024, autoVersionMinutes: 10, keepVersions: 100, trashDays: 30, publicUrl: '', ...over
});

const COOKIE = 'isodraw_sid';
const TTL = { session: 600, project: 3600, list: 300 };
/** requests that still work during maintenance */
/** the web app's version (its build writes precache.json), else the server package's */
function appVersion(staticDir?: string): string {
  // the build's own stamp, else the app's package.json (development), else the server's
  for (const f of [staticDir && join(staticDir, 'precache.json'), new URL('../../package.json', import.meta.url), new URL('../package.json', import.meta.url)]) {
    if (!f) continue;
    try { const v = (JSON.parse(readFileSync(f, 'utf8')) as { version?: unknown }).version; if (typeof v === 'string') return v; } catch { /* next */ }
  }
  return 'dev';
}
const MAINTENANCE_OPEN = /^\/api\/(auth\/(login|logout|login\/2fa|oauth|oidc|ldap|saml|activity)|client-errors|admin\/)/;
/** v1.22: what a person who must choose a new password may still call */
const MUST_CHANGE_OPEN = /^\/api\/(auth\/|config$|health$|client-errors$|branding\/|me\/prefs$)/;

export function createApp(baseStore: Store, cache: Cache, cfg: AppConfig, projectChanged: (project: string, version: number, change?: { by: string; byId: string; label: string; at: number }) => void = () => undefined) {
  const now = cfg.now ?? (() => Date.now());
  const r = new Router();
  // secrets typed into the Admin panel are sealed in the database (SECRETS_KEY), clear in memory;
  // every audit entry also goes to the webhooks and the SIEM (v1.22)
  const box = secretBox(cfg.secretsKey);
  let sink: EventSink | null = null;
  const store = withAuditTap(withSecrets(baseStore, box), (e) => sink?.emit(e));
  let opsRef: ReturnType<typeof createOps> | null = null;
  void store.sealExisting().then((n) => { if (n) console.log(`[secrets] sealed ${n} stored secret(s) with SECRETS_KEY`); }).catch(() => undefined);

  /* ------------------------------------------------------------ helpers */
  const json = async <T>(c: Ctx): Promise<T> => { try { return (await c.body<T>()) ?? ({} as T); } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, 'Invalid JSON'); } };
  const need = (c: Ctx) => { if (!c.userId) throw new HttpError(401, 'Sign in required'); return c.userId; };
  /** `method` (how they signed in) is written to the audit log; a guest's automatic session has none */
  const setSession = async (c: Ctx, userId: string, guestFrom?: string | null, method?: string) => {
    // signing in from a guest session: the guest's projects move to the account (they were made on
    // this computer by this person) and the empty guest account goes away
    const target = await store.getUserById(userId);
    if (!target || target.disabled || (!envAdmin(target.email) && await store.isGroupLockedForUser(userId))) throw new HttpError(403, 'This account is locked — contact an administrator', { code: 'account_locked' });
    if (isGuestEmail(target.email) && accessMode(await settings()) === 'account') throw new HttpError(403, 'Sign in required', { code: 'authentication_required' });
    const prev = guestFrom ?? c.userId;
    if (prev && prev !== userId) await claimGuest(c, prev, userId).catch((e) => console.error('[auth] guest hand-over', (e as Error).message));
    const days = (await settings()).limits.sessionDays || cfg.sessionDays;
    const token = newToken(), expires = now() + days * 86400e3;
    await store.createSession({ tokenHash: sha256(token), userId, expiresAt: expires, createdAt: now(), ip: c.ip ?? null, userAgent: typeof c.req.headers['user-agent'] === 'string' ? c.req.headers['user-agent'] : null });
    c.res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${cfg.cookieSecure ? '; Secure' : ''}`);
    if (method) {
      const u = await store.getUserById(userId);
      if (u?.mustChangePassword) await cache.set('mcp:' + u.id, '1', 90 * 86400);
      if (u) await audit(c, method === 'register' ? 'auth.register' : 'auth.login', u.email, { method }, { id: u.id, email: u.email });
    }
  };
  const isGuestEmail = (e: string) => e.endsWith('@guest.invalid');
  async function claimGuest(c: Ctx, guestId: string, userId: string) {
    const g = await store.getUserById(guestId);
    if (!g || g.disabled || !isGuestEmail(g.email)) return;
    const owned = [...await store.listProjects(g.id, false), ...await store.listProjects(g.id, true)].filter((p) => p.ownerId === g.id);
    const ids = owned.length ? await store.transferOwnedProjects(g.id, userId) : [];
    await cache.del('list:' + g.id, 'list:' + userId, ...ids.map((id) => 'proj:' + id));
    await store.deleteUser(g.id).catch(() => undefined);
    if (ids.length) await audit(c, 'auth.guest_claimed', null, { projects: ids.length, to: userId });
  }
  const admins = (cfg.adminEmails ?? []).map((e) => e.toLowerCase());
  /* --------------------------------------------------- app settings (DB) */
  let settingsAt = 0;
  let settingsCached: AppSettings = DEFAULT_SETTINGS;
  const settings = async (): Promise<AppSettings> => {
    if (now() - settingsAt > 5000) {
      try { settingsCached = mergeSettings(await store.getSettings()); } catch { /* keep last known */ }
      settingsAt = now();
    }
    return settingsCached;
  };
  const featureOff = (msg: string) => new HttpError(403, msg);
  /** Effective flat feature map (child AND its group's master switch). */
  const flags = async () => flattenFeatures((await settings()).features);
  /** Per-user overrides, cached a few seconds per user. */
  const overrideCache = new Map<string, { at: number; v: { personal: UserOverrides | null; groups: UserOverrides[] } }>();
  /** Personal overrides + every group's overrides for one user, cached a few seconds. */
  const userOverrides = async (userId: string): Promise<{ personal: UserOverrides | null; groups: UserOverrides[] }> => {
    const hit = overrideCache.get(userId);
    if (hit && now() - hit.at < 5000) return hit.v;
    let v: { personal: UserOverrides | null; groups: UserOverrides[] } = { personal: null, groups: [] };
    try {
      const raw = await store.getUserSettings(userId);
      const groups = await store.groupsForUser(userId);
      v = { personal: raw ? sanitizeUserOverrides(raw) : null, groups: groups.map((g) => sanitizeUserOverrides(g.group.data)) };
    } catch { /* inherit */ }
    overrideCache.set(userId, { at: now(), v });
    if (overrideCache.size > 2000) overrideCache.clear();
    return v;
  };
  /* Cross-instance invalidation: when several API instances share one Redis, a change made on one
   * (settings, a user's or a group's overrides) is broadcast so the others drop their copies at once
   * instead of serving stale config for up to 5 s. */
  const instance = randomUUID();
  /* Live config push (Server-Sent Events on /api/events): every open tab re-reads /api/config the
   * moment an admin changes something — announcement banner, feature switches, a user's or a
   * group's overrides — without a reload. Works across instances through the same pub/sub. */
  /** open event streams → the signed-in user behind each (for personal events: notifications) */
  const eventStreams = new Map<ServerResponse, { uid?: string; sh?: string; suspended?: boolean }>();
  const adminStreams = new Map<ServerResponse, { uid: string; sh: string; close: () => void }>();
  let adminStreamCount = 0;
  /** Realtime admin changes beyond settings: "you were signed out" (whole account or one device)
   *  and "these projects changed hands / went to the trash" — every instance through pub/sub. */
  type LiveEvent = { kind: 'signedOut'; userId?: string; sh?: string; why: 'admin' | 'locked' | 'idle' | 'revoked' | 'policy' } | { kind: 'projects'; ids: string[]; shares?: boolean; roomLocked?: boolean } | { kind: 'accountState'; userId: string; disabled: boolean };
  const sessionMessage = (kind: 'signedOut' | 'enabled', why?: SessionDenial | 'admin') => `event: session\ndata: ${JSON.stringify({ kind, why })}\n\n`;
  const pushLive = (m: LiveEvent) => {
    if (m.kind === 'signedOut') {
      for (const who of adminStreams.values()) if (matchesSession(m, who)) who.close();
      cfg.revokePresence?.(m, m.why);
      if (m.userId) cfg.collab?.dropUser(m.userId);
      const msg = `event: session\ndata: ${JSON.stringify({ kind: 'signedOut', why: m.why })}\n\n`;
      for (const [out, who] of eventStreams) if (matchesSession(m, who)) { try { out.end(msg); } catch { out.destroy(); } eventStreams.delete(out); }
    } else if (m.kind === 'accountState') {
      if (m.disabled) {
        for (const who of adminStreams.values()) if (matchesSession(m, who)) who.close();
        cfg.revokePresence?.(m, 'suspended');
        cfg.collab?.dropUser(m.userId);
      }
      // The suspended stream carries ONLY session/heartbeat events. It cannot authenticate REST/WS.
      for (const [out, who] of eventStreams) if (matchesSession(m, who)) {
        if (m.disabled) who.suspended = true;
        try { if (!out.write(sessionMessage(m.disabled ? 'signedOut' : 'enabled', m.disabled ? 'suspended' : undefined))) { eventStreams.delete(out); out.destroy(); } } catch { eventStreams.delete(out); out.destroy(); }
      }
    } else {
      for (const id of m.ids) { cfg.dropPresenceProject?.(id); cfg.collab?.dropProject(id); }
      const msg = `event: projects\ndata: ${JSON.stringify({ ids: m.ids.slice(0, 500), shares: !!m.shares, roomLocked: m.roomLocked })}\n\n`;
      for (const [out, who] of eventStreams) if (!who.suspended) { try { out.write(msg); } catch { eventStreams.delete(out); } }
    }
  };
  const live = (m: LiveEvent) => { pushLive(m); const raw = JSON.stringify({ ...m, from: instance }); if (cfg.adminBus) cfg.adminBus.publish('account_project_state', raw); else void cache.publish('live', raw).catch(() => undefined); };
  const receiveLive = (raw: string) => { try { const m = JSON.parse(raw) as LiveEvent & { from: string }; if (m.from !== instance) pushLive(m); } catch { /* ignore */ } };
  if (cfg.adminBus) cfg.adminBus.subscribe('account_project_state', receiveLive); else void cache.subscribe('live', receiveLive).catch(() => undefined);
  const pushConfig = (m: { kind: 'settings' } | { kind: 'users'; ids: string[] }) => {
    const msg = `event: config\ndata: ${JSON.stringify(m.kind === 'settings' ? { kind: 'settings' } : { kind: 'users', ids: m.ids.slice(0, 500) })}\n\n`;
    const targets = m.kind === 'users' ? new Set(m.ids) : null;
    for (const [out, who] of eventStreams) {
      if (who.suspended || (targets && (!who.uid || !targets.has(who.uid)))) continue;
      try { if (out.writableLength > 256 * 1024 || !out.write(msg)) { eventStreams.delete(out); out.destroy(); } } catch { eventStreams.delete(out); out.destroy(); }
    }
  };
  /** "you have new notifications" to every open tab of these users (this instance; others via pub/sub) */
  const pushNotify = (ids: string[]) => {
    const want = new Set(ids);
    for (const [out, who] of eventStreams) if (!who.suspended && who.uid && want.has(who.uid)) { try { out.write('event: notify\ndata: {}\n\n'); } catch { eventStreams.delete(out); } }
  };
  const notifyUsers = (ids: string[]) => { pushNotify(ids); void cache.publish('notify', JSON.stringify({ ids, from: instance })).catch(() => undefined); };
  void cache.subscribe('notify', (raw) => { try { const m = JSON.parse(raw) as { ids: string[]; from: string }; if (m.from !== instance && Array.isArray(m.ids)) pushNotify(m.ids); } catch { /* ignore */ } }).catch(() => undefined);
  let checkingEvents = false;
  const eventPing = setInterval(() => {
    if (checkingEvents) return;
    checkingEvents = true;
    void (async () => {
      const checks = new Map<string, ReturnType<typeof checkSession>>();
      for (const [out, who] of eventStreams) {
        try {
          if (who.uid && who.sh) {
            let check = checks.get(who.sh);
            if (!check) { check = checkSession(who.sh); checks.set(who.sh, check); }
            const result = await check;
            if (result.suspendedId === who.uid) {
              if (!who.suspended) { who.suspended = true; out.write(sessionMessage('signedOut', 'suspended')); }
            } else if (result.userId !== who.uid) {
              out.end(sessionMessage('signedOut', result.why ?? 'revoked')); eventStreams.delete(out); continue;
            } else if (who.suspended) {
              // DB confirms the same unexpired session is active again, even if Pub/Sub was missed.
              out.write(sessionMessage('enabled')); // retry until the client reopens an authenticated stream
            }
          }
          if (out.writableLength > 256 * 1024 || !out.write('event: heartbeat\ndata: {}\n\n')) { eventStreams.delete(out); out.destroy(); }
        } catch { eventStreams.delete(out); out.destroy(); }
      }
    })().finally(() => { checkingEvents = false; });
  }, 25_000);
  eventPing.unref?.();
  /** 'restore': a backup replaced the database — live rooms everywhere hold the old documents */
  type Bust = { kind: 'settings' } | { kind: 'users'; ids: string[] } | { kind: 'restore' };
  const dropLocal = (m: Bust) => {
    // Reconnect immediately to recheck authorization after a role or settings change.
    for (const who of adminStreams.values()) if (m.kind !== 'users' || m.ids.includes(who.uid)) who.close();
    if (m.kind === 'restore') cfg.collab?.dropAll();
    if (m.kind !== 'users') { settingsAt = 0; overrideCache.clear(); void settings(); }
    // v1.24: group membership decides access to team projects and group shares: live sockets reconnect and check again
    else for (const id of m.ids) { overrideCache.delete(id); cfg.collab?.dropUser(id); }
    pushConfig(m.kind === 'restore' ? { kind: 'settings' } : m);
  };
  const bust = (m: Bust) => {
    if (m.kind === 'users' && m.ids.length) void cache.del(...m.ids.map((id) => 'list:' + id));
    dropLocal(m);
    void cache.publish('config', JSON.stringify({ ...m, from: instance }));
  };
  void cache.subscribe('config', (raw) => {
    try {
      const m = JSON.parse(raw) as { from: string; kind: 'settings' | 'users' | 'restore'; ids?: string[] };
      if (m.from !== instance) dropLocal(m.kind === 'users' ? { kind: 'users', ids: m.ids ?? [] } : { kind: m.kind === 'restore' ? 'restore' : 'settings' });
    } catch { /* ignore malformed */ }
  }).catch(() => undefined);
  /** Effective flags for one signed-in user: global AND their groups AND their own off-list. */
  const flagsFor = async (userId: string | undefined) => {
    const g = await flags();
    if (!userId) return g;
    const o = await userOverrides(userId);
    return applyAllOverrides(g, o.groups, o.personal);
  };
  /** Effective limit: personal > most generous group > global. */
  const limitFor = async (userId: string, key: 'maxProjects' | 'maxStorageMB' | 'aiPerMonth'): Promise<number> => {
    const o = await userOverrides(userId);
    const st = await settings();
    const globalValue = key === 'maxProjects' ? st.limits.maxProjectsPerUser : key === 'aiPerMonth' ? st.ai.perMonth : st.limits.maxStorageMBPerUser;
    return resolveLimit(globalValue, o.groups.map((g) => g.limits[key]), o.personal?.limits?.[key]);
  };
  cfg.featureOn = async (key, userId) => (await flagsFor(userId))[key] !== false;
  /** Images pulled out of a saved document go to the blob table (once per content). */
  const keepBlobs = async (blobs: NewBlob[], by: string | null) => {
    for (const b of blobs) await store.putBlob({ key: b.key, mime: b.mime, size: b.data.length, data: b.data, createdBy: by, createdAt: now() });
  };
  /** v1.22: tell people before they run out of storage — once they pass the admin's warning level
   *  (default 80 %), a notification (and an e-mail when the server sends mail), again a week later at
   *  most. Checked after saves, at most every 10 minutes per person. */
  const quotaWatch = async (uid: string) => {
    try {
      if (await cache.get('qchk:' + uid)) return;
      await cache.set('qchk:' + uid, '1', 600);
      const pct = (await settings()).limits.storageWarnPercent;
      const maxMB = await limitFor(uid, 'maxStorageMB');
      if (!pct || maxMB <= 0) return;
      const used = (await store.userUsage(uid)).bytes, share = used / (maxMB * 1e6);
      if (share * 100 < pct) return;
      const level = share >= 1 ? 'full' : 'warn';
      if ((await cache.get('qwarn:' + uid)) === level) return;
      await cache.set('qwarn:' + uid, level, 7 * 86400);
      const u = await store.getUserById(uid);
      if (!u || isGuestEmail(u.email)) return;
      const data = { percent: Math.min(100, Math.round(share * 100)), usedMB: Math.round(used / 1e5) / 10, limitMB: maxMB, from: (await settings()).branding.appName };
      await store.addNotifications([{ id: newId('nt_'), userId: uid, kind: 'quota', data, createdAt: now(), readAt: null }]);
      notifyUsers([uid]);
      if (mailer.kind === 'smtp') void mailer.send(u.email, `${data.from}: ${data.percent}% of your storage is used`,
        `Hi ${u.name},\n\nYour projects and pictures use ${data.usedMB} MB of the ${maxMB} MB you have (${data.percent}%).\n${level === 'full' ? 'New projects and pictures cannot be saved until you make room.' : 'When it is full, new projects and pictures cannot be saved.'}\nEmpty the trash or delete old projects, or ask an administrator for more space.\n`).catch(() => undefined);
    } catch (e) { console.error('[quota]', (e as Error).message); }
  };

  /** Admins: everyone in ADMIN_EMAILS plus accounts given the 'admin' role in the Admin panel. */
  const envAdmin = (email: string) => admins.includes(email.toLowerCase());
  /** v1.22: staff roles in the Admin panel — admin (everything), auditor (read-only), support (helps people) */
  const staffRole = (u: { email: string; role?: UserRole }): StaffRole | null =>
    envAdmin(u.email) ? 'admin' : u.role === 'admin' || u.role === 'auditor' || u.role === 'support' ? u.role : null;
  const isAdminUser = (u: { email: string; role?: UserRole }) => staffRole(u) === 'admin';
  const publicUser = (u: { id: string; email: string; name: string; verifiedAt?: number | null; role?: UserRole; totpEnabled?: boolean; mustChangePassword?: boolean }) => ({
    id: u.id, email: u.email, name: u.name, guest: isGuestEmail(u.email),
    verified: isGuestEmail(u.email) ? true : !!u.verifiedAt,
    admin: isAdminUser(u),
    staff: staffRole(u),
    twoFactor: !!u.totpEnabled,
    ...(u.mustChangePassword ? { mustChangePassword: true } : {}),
  });
  /** Append one line to the audit log; never lets logging break the action. `actor` overrides the
   *  signed-in account (a sign-in is done by the person signing in; a failed one by nobody). */
  const audit = async (c: Ctx, action: string, target: string | null, detail?: unknown, actor?: { id: string; email: string } | null) => {
    try {
      const who = actor !== undefined ? actor : c.userId ? await store.getUserById(c.userId) : null;
      // done with an API token: say which one
      const d = c.token ? { ...(detail && typeof detail === 'object' && !Array.isArray(detail) ? detail as Record<string, unknown> : detail === undefined ? {} : { value: detail }), via: 'token:' + c.token.name } : detail;
      await store.addAudit({ at: now(), actorId: who?.id ?? null, actorEmail: who?.email ?? null, action, target, detail: d, ip: c.ip });
    } catch (e) { console.error('[audit] failed', (e as Error).message); }
  };
  const failedSignIn = (c: Ctx, who: string | null, reason: string) => audit(c, 'auth.login_failed', who ? who.slice(0, 200).toLowerCase() : null, { reason }, null);
  const rateLimit = async (key: string, max: number, windowSec: number) => {
    const n = await cache.incr('rl:' + key, windowSec);
    if (n > max) throw new HttpError(429, 'Too many attempts — try again in a few minutes', { retryAfter: windowSec });
  };

  /** Sign a user out on every device NOW: the database rows and their cached copies (a cached
   *  session would otherwise keep a locked or deleted account working for up to TTL.session). A
   *  request that read the session just before the delete may write it back to the cache, so the
   *  keys are dropped once more a moment later. */
  const signOutEverywhere = async (userId: string, why: 'admin' | 'locked' = 'admin') => {
    const hashes = await store.deleteSessionsForUser(userId);
    const keys = hashes.map((h) => 'sess:' + h);
    // Reason is optional UI metadata; absence never restores a deleted session.
    // open tabs and live sockets of this account learn it now, not on their next request
    live({ kind: 'signedOut', userId, why });
    await Promise.all(hashes.map((h) => cache.set('revoked:' + h, why, 86400).catch(() => undefined)));
    if (!keys.length) return;
    await cache.del(...keys);
    setTimeout(() => { void cache.del(...keys); }, 2000).unref?.();
  };
  const publishAccountState = async (userId: string) => { const u = await store.getUserById(userId); if (u) live({ kind: 'accountState', userId, disabled: !!u.disabled || (!envAdmin(u.email) && await store.isGroupLockedForUser(userId)) }); };
  const accountStateChanged = (userId: string, disabled: boolean) => { if (disabled) live({ kind: 'accountState', userId, disabled }); else void publishAccountState(userId).catch(() => undefined); };
  // Group membership changes also occur in directory sync and SCIM. Re-evaluate affected
  // users instead of overwriting their personal lock flags or another group's lock.
  const groupStateChanged = async (ids: string[]) => { for (const id of new Set(ids)) await publishAccountState(id).catch(() => undefined); };
  /** project row via cache-aside (keyed by id; invalidated on every write) */
  const loadProject = async (id: string): Promise<ProjectRow | null> => {
    const hit = await cache.get('proj:' + id);
    if (hit) return JSON.parse(hit) as ProjectRow;
    const p = await store.getProject(id);
    if (p) await cache.set('proj:' + id, JSON.stringify(p), TTL.project);
    return p;
  };
  /** v1.24: owner, team project (group), people and groups added; "manage" counts as edit while
   *  the admin has the Manage role switched off */
  const roleOf = async (p: ProjectRow, userId?: string, ignoreRoomLock = false): Promise<Role | null> => {
    if (!userId) return null;
    const locked = !ignoreRoomLock && await store.isRoomLocked(p.id);
    if (p.ownerId === userId) return locked ? 'view' : 'owner';
    // the Manage role follows this person's switches (global, their groups, their own)
    const role = effectiveRole(p, userId, await store.accessFacts(p.id, userId), (await flagsFor(userId)).projectManagers !== false);
    return role && locked ? 'view' : role;
  };
  const access = async (c: Ctx, min: Role) => {
    const p = await loadProject(c.params.id);
    if (!p) throw new HttpError(404, 'Project not found');
    const role = await roleOf(p, c.userId);
    // 404 rather than 403 so ids do not leak to strangers
    if (!role) throw new HttpError(c.userId ? 404 : 401, c.userId ? 'Project not found' : 'Sign in required');
    if (ROLE_RANK[role] < ROLE_RANK[min] && await store.isRoomLocked(p.id)) throw new HttpError(403, 'This room is locked by an administrator', { code: 'room_locked' });
    if (ROLE_RANK[role] < ROLE_RANK[min]) throw new HttpError(403, min === 'owner' ? 'Only the owner can do this' : min === 'manage' ? 'Only the owner and the managers of this project can do this' : 'You have view-only access');
    if (p.deletedAt !== null && min !== 'owner') throw new HttpError(410, 'Project is in the trash');
    return { p, role };
  };
  /** v1.24: the pages of this project this person may not change (page locks; none for owners, managers, viewers) */
  const lockedFor = async (p: { id: string }, userId: string, role: Role | null): Promise<string[]> => {
    if (!atLeast(role, 'edit') || atLeast(role, 'manage') || (await flags()).pageLocks === false) return [];
    const locks = await store.listPageLocks(p.id);
    if (!locks.length) return [];
    const groups = new Set((await store.groupsForUser(userId)).map((g) => g.group.id));
    return lockedPagesFor(locks, userId, groups, role);
  };
  /** list caches of everyone who reaches the project: owner, people, groups added, its team */
  const invalidate = async (p: { id: string; ownerId: string; groupId?: string | null }) => {
    const people = new Set<string>([p.ownerId, ...(await store.listMembers(p.id)).map((m) => m.userId)]);
    const groups = new Set((await store.listProjectGroups(p.id)).map((g) => g.groupId));
    if (p.groupId) groups.add(p.groupId);
    for (const g of groups) for (const m of await store.groupMembers(g)) people.add(m.userId);
    await cache.del('proj:' + p.id, ...[...people].map((u) => 'list:' + u));
  };
  const validDoc = (data: unknown): { pages: number } => {
    if (!data || typeof data !== 'object' || !Array.isArray((data as { pages?: unknown }).pages)) throw new HttpError(422, 'data must be a diagram document with a pages array');
    const pages = (data as { pages: unknown[] }).pages.length;
    if (pages < 1 || pages > 500) throw new HttpError(422, 'A project needs 1–500 pages');
    return { pages };
  };
  const cleanName = (n: unknown, fallback = 'Untitled diagram') => (typeof n === 'string' && n.trim() ? n.trim().slice(0, 120) : fallback);
  const snapshot = async (p: ProjectRow, data: unknown, version: number, label: string | null, authorId: string) => {
    const st = await settings();
    if (!flattenFeatures(st.features).versions) return;
    await store.createVersion({ id: newId('v_'), projectId: p.id, version, label, data, authorId, createdAt: now() });
    // v1.23: older automatic versions are thinned first, then the cap applies to what is left
    if (st.limits.versionsThin) await store.thinVersions({ now: now(), projectId: p.id });
    await store.pruneVersions(p.id, Math.min(st.limits.versionsKeep, cfg.keepVersions > 0 ? Math.max(cfg.keepVersions, st.limits.versionsKeep) : st.limits.versionsKeep));
  };

  /* ------------------------------------------------------------ health */
  r.get('/api/health', async () => ({ ok: true, db: await store.ping(), cache: await cache.ping(), time: new Date(now()).toISOString() }));
  /** Effective app configuration every client reads at boot. */
  r.get('/api/config', async (c) => {
    const s = await settings();
    const pub = publicConfig(s, now());
    const ov = c.userId ? await userOverrides(c.userId) : null;
    const feats = ov ? applyAllOverrides(pub.features, ov.groups, ov.personal) : pub.features;
    return { ...pub, features: { ...feats, diagramGeneration: feats.diagramGeneration && !!cfg.ai?.apiKey, invites: feats.invites && !!cfg.smtpUrl },
      // the client resolves each library shape: global switches, then the group layer, then the user's own
      shapes: { ...pub.shapes, layers: ov ? shapeLayers(ov.groups, ov.personal) : [] },
      templates: { ...pub.templates, layers: ov ? templateLayers(ov.groups, ov.personal) : [] },
      // organisation templates / libraries changed when this stamp changes (the list itself: /api/org/assets)
      orgAt: c.userId ? (await cache.get('org:stamp')) ?? '0' : '0',
      // sign-in buttons the dialog may show (configured in the Admin panel or .env)
      providers: await oauthProviders() };
  });

  /** v1.22 — the logo and the browser-tab icon set in Admin → Appearance. Cached for good: the address
   *  /api/config hands out carries a stamp that changes with the picture. An SVG is sandboxed. */
  const brandingImage = async (c: Ctx, which: 'logo' | 'favicon') => {
    const v = (await settings()).branding[which];
    const m = /^data:(image\/[a-z+]+);base64,(.+)$/.exec(v);
    if (!m) throw new HttpError(404, 'Not found');
    return new Reply(200, Buffer.from(m[2], 'base64'), { 'Content-Type': m[1], 'Cache-Control': c.query.has('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin' });
  };
  r.get('/api/branding/logo', (c) => brandingImage(c, 'logo'));
  r.get('/api/branding/favicon', (c) => brandingImage(c, 'favicon'));

  /** Refuse a save that adds blocks whose shape the admin switched off for this user (422 + list). */
  const checkShapes = async (uid: string, prev: unknown, next: unknown) => {
    const st = await settings(), ov = await userOverrides(uid);
    const allowed = shapeChecker({ enabled: st.shapes.enabled, off: st.shapes.off, layers: shapeLayers(ov.groups, ov.personal) });
    const bad = addedDisallowed(prev as Parameters<typeof addedDisallowed>[0], next as Parameters<typeof addedDisallowed>[1], allowed);
    if (bad.length) throw new HttpError(422, 'Some shapes in this diagram are turned off by the administrator', { code: 'shapes_disabled', shapes: bad.slice(0, 50) });
  };

  /* ------------------------------------------------------------ live co-editing (Yjs rooms) */
  cfg.collab?.configure({
    async persisted(id, version, data, editorId) {
      const p = await store.getProject(id);
      if (!p) return;
      await invalidate(p);
      const st = await settings(), fl = flattenFeatures(st.features);
      const mins = st.limits.autoSnapshotMinutes > 0 ? st.limits.autoSnapshotMinutes : cfg.autoVersionMinutes;
      if (fl.autoSnapshots && st.limits.autoSnapshotMinutes > 0) {
        const last = await store.lastVersionAt(id);
        if (!last || now() - last > mins * 60e3) await snapshot(p, data, version, null, editorId ?? p.ownerId);
      }
      projectChanged(id, version);
    },
    /** the same rules a REST save meets: shapes switched off for this user become a plain shape,
     *  and pages above the server's limit are not added. Called only for updates that ADD blocks
     *  or pages (the room tells which), so ordinary edits cost nothing here. */
    async policy(uid, added) {
      const st = await settings();
      let replaceTypes: Record<string, string> | undefined, dropPages: string[] | undefined, notice: string | undefined, vars: Record<string, number> | undefined;
      const shapes = added.nodes.filter((n) => n.kind === 'shape' && typeof n.type === 'string');
      if (shapes.length) {
        const ov = await userOverrides(uid);
        const allowed = shapeChecker({ enabled: st.shapes.enabled, off: st.shapes.off, layers: shapeLayers(ov.groups, ov.personal) });
        const fallback = ['rounded', 'rect', 'process'].find(allowed);
        const bad = shapes.filter((n) => !allowed(n.type as string));
        if (fallback && bad.length) {
          replaceTypes = Object.fromEntries(bad.map((n) => [n.id, fallback]));
          notice = 'Some shapes are turned off by the administrator — the new blocks became a plain shape';
        }
      }
      const max = st.limits.maxPagesPerProject;
      if (added.newPages.length && added.pageCount > max) {
        dropPages = added.newPages.slice(Math.max(0, added.newPages.length - (added.pageCount - max)));
        notice = 'This server allows at most {n} pages per project';
        vars = { n: max };
      }
      return replaceTypes || dropPages ? { replaceTypes, dropPages, notice, vars } : null;
    }
  });

  /* ------------------------------------------------------------ client errors */
  /** Browser-side errors (window.onerror / unhandled promise rejections) land in the audit log as
   *  'client.error', so admins see what breaks for people without screenshots. Throttled per IP and
   *  de-duplicated: the same message from the same place is logged once per 10 minutes. */
  const seenErrors = new Map<string, number>();
  r.post('/api/client-errors', async (c) => {
    await rateLimit('clienterr:' + c.ip, 30, 600);
    opsRef?.countError('c');
    const b = await json<{ message?: unknown; stack?: unknown; source?: unknown; line?: unknown; col?: unknown; url?: unknown; kind?: unknown; version?: unknown; ua?: unknown }>(c);
    const str = (v: unknown, n: number) => typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, n) : undefined;
    const message = str(b.message, 500);
    if (!message) throw new HttpError(400, 'message required');
    // never keep secrets that ended up in a URL (share tokens, reset / verify links)
    const scrub = (u?: string) => u?.replace(/([?&](share|reset|verify|token|code|state)=)[^&#\s]+/gi, '$1…');
    const source = scrub(str(b.source, 300)), url = scrub(str(b.url, 300));
    const key = message + '|' + (source ?? '') + '|' + (typeof b.line === 'number' ? b.line : '');
    const t = now(), last = seenErrors.get(key);
    if (last && t - last < 10 * 60_000) return { ok: true, duplicate: true };
    seenErrors.set(key, t);
    if (seenErrors.size > 2000) for (const [k, at] of seenErrors) if (t - at > 10 * 60_000) seenErrors.delete(k);
    await audit(c, 'client.error', message.slice(0, 160), {
      kind: str(b.kind, 30) ?? 'error', message, stack: scrub(str(b.stack, 3000)), source,
      line: typeof b.line === 'number' ? b.line : undefined, col: typeof b.col === 'number' ? b.col : undefined,
      url, version: str(b.version, 30), ua: str(b.ua, 200) ?? str(c.req.headers['user-agent'] as string | undefined, 200),
    });
    return { ok: true };
  });

  /* ------------------------------------------------------------ auth */
  /** Sign-up domain allow-list (Admin → Security). Empty list = every domain. */
  const domainAllowed = async (email: string) => {
    const allow = (await settings()).security.allowedEmailDomains;
    if (!allow) return true;
    const dom = email.split('@')[1] ?? '';
    return allow.split(',').map((d) => d.trim().replace(/^@/, '').toLowerCase()).filter(Boolean).includes(dom);
  };
  r.post('/api/auth/register', async (c) => {
    await rateLimit('auth:' + c.ip, (await settings()).security.authRateLimitPer15m, 900);
    if (!(await flags()).signup) throw featureOff('Sign-up is disabled by the administrator');
    { const st = await settings(); if (companyOnly(st)) throw new HttpError(403, `Sign in with ${ssoReady(st) && st.sso.enforce ? st.sso.name : st.ldap.name} — accounts come from the company directory`, { code: 'sso_only' }); }
    const b = await json<{ email?: string; password?: string; name?: string }>(c);
    const email = String(b.email ?? '').trim().toLowerCase();
    if (!(await domainAllowed(email))) throw new HttpError(403, 'Sign-ups are limited to approved email domains on this server');
    if (!EMAIL_RE.test(email)) throw new HttpError(422, 'Enter a valid email address', { field: 'email' });
    const pwErr = passwordProblem(b.password, (await settings()).security.password); if (pwErr) throw new HttpError(422, pwErr, { field: 'password' });
    const name = cleanName(b.name, email.split('@')[0]).slice(0, 60);
    if (await store.getUserByEmail(email)) throw new HttpError(409, 'An account with this email already exists', { field: 'email' });
    const current = c.userId ? await store.getUserById(c.userId) : null;
    if (current && isGuestEmail(current.email)) {
      // upgrade the guest account in place: all its projects, members and shares stay
      const patch = { email, name, passwordHash: await hashPassword(b.password!) };
      try { await store.updateUser(current.id, patch); } catch (e) { if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'An account with this email already exists', { field: 'email' }); throw e; }
      const verifiedAt = mailer.kind === 'console' ? now() : null;
      await store.setUserFlags(current.id, { verifiedAt });
      await audit(c, 'auth.register', email, { method: 'guest-upgrade' }, { id: current.id, email });
      if (!verifiedAt) { try { await sendVerification(c, current.id, email, name); } catch (e) { console.error('[mail]', (e as Error).message); } }
      return new Reply(201, { user: publicUser({ ...current, ...patch, verifiedAt }), verification: verifiedAt ? 'auto' : 'sent' });
    }
    const user = { id: newId('u_'), email, name, passwordHash: await hashPassword(b.password!), createdAt: now(), verifiedAt: mailer.kind === 'console' ? now() : null };
    try { await store.createUser(user); } catch (e) { if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'An account with this email already exists', { field: 'email' }); throw e; }
    if (user.verifiedAt) await store.setUserFlags(user.id, { verifiedAt: user.verifiedAt });
    else { try { await sendVerification(c, user.id, email, name); } catch (e) { console.error('[mail]', (e as Error).message); } }
    await setSession(c, user.id, undefined, 'register');
    return new Reply(201, { user: publicUser(user), verification: user.verifiedAt ? 'auto' : 'sent' });
  });
  const mailer: Mailer = createMailer(cfg.smtpUrl, cfg.mailFrom ?? 'Iso Draw Studio <no-reply@isodraw.local>');
  const appOrigin = (c: Ctx) => {
    const proto = cfg.trustProxy && typeof c.req.headers['x-forwarded-proto'] === 'string' ? c.req.headers['x-forwarded-proto'] : undefined;
    return cfg.publicUrl || `${proto ?? 'http'}://${c.req.headers.host ?? 'localhost'}`;
  };
  const sendVerification = async (c: Ctx, userId: string, email: string, name: string) => {
    if (!(await flags()).emailVerification) return;
    const token = newToken();
    await cache.set('verify:' + sha256(token), userId, 86400);
    await mailer.send(email, 'Verify your Iso Draw Studio email',
      `Hi ${name},\n\nConfirm this address to unlock sharing:\n\n${appOrigin(c)}/?verify=${token}\n\nThe link works for 24 hours.`);
  };
  r.post('/api/auth/verify', async (c) => {
    const b = await json<{ token?: string }>(c);
    await rateLimit('verify:' + c.ip, 20, 900);
    const key = 'verify:' + sha256(String(b.token ?? ''));
    const uid = b.token ? await cache.get(key) : null;
    const u = uid ? await store.getUserById(uid) : null;
    if (!u) throw new HttpError(400, 'This verification link is invalid or has expired');
    await cache.del(key);
    await store.setUserFlags(u.id, { verifiedAt: now() });
    return { user: publicUser({ ...u, verifiedAt: now() }) };
  });
  r.post('/api/auth/verify/resend', async (c) => {
    if (!(await flags()).emailVerification) throw featureOff('Email verification is disabled by the administrator');
    const uid = need(c);
    await rateLimit('verify-send:' + c.ip, 5, 900);
    const u = await store.getUserById(uid);
    if (!u || isGuestEmail(u.email)) throw new HttpError(400, 'Create an account first');
    if (u.verifiedAt) return { ok: true, already: true };
    try { await sendVerification(c, u.id, u.email, u.name); } catch { throw new HttpError(502, 'Could not send the email — ask the server admin to check SMTP_URL'); }
    return { ok: true, delivery: mailer.kind };
  });

  r.post('/api/auth/forgot', async (c) => {
    if (!(await flags()).passwordReset) throw featureOff('Password reset is disabled by the administrator');
    const b = await json<{ email?: string }>(c);
    const email = String(b.email ?? '').trim().toLowerCase();
    await rateLimit('forgot:' + c.ip, 5, 900);
    if (EMAIL_RE.test(email)) {
      const user = await store.getUserByEmail(email);
      await audit(c, 'auth.password_reset_request', email, { account: !!user && !isGuestEmail(user.email) }, null);
      if (user && !isGuestEmail(user.email)) {
        const token = newToken();
        await cache.set('pwreset:' + sha256(token), user.id, 1800);
        const link = `${appOrigin(c)}/?reset=${token}`;
        try {
          await mailer.send(user.email, 'Reset your Iso Draw Studio password',
            `Hi ${user.name},\n\nSomeone (hopefully you) asked to reset the password for this account.\nOpen this link within 30 minutes to choose a new password:\n\n${link}\n\nIf you didn't ask for this, you can ignore this message.`);
        } catch (e) { console.error('[mail] send failed:', (e as Error).message); throw new HttpError(502, 'Could not send the reset email — ask the server admin to check SMTP_URL'); }
      }
    }
    // same answer whether or not the account exists
    return { ok: true, delivery: mailer.kind };
  });
  r.post('/api/auth/reset', async (c) => {
    if (!(await flags()).passwordReset) throw featureOff('Password reset is disabled by the administrator');
    const b = await json<{ token?: string; password?: string }>(c);
    await rateLimit('reset:' + c.ip, 10, 900);
    const problem = passwordProblem(b.password ?? '', (await settings()).security.password);
    if (problem) throw new HttpError(400, problem, { field: 'password' });
    const token = String(b.token ?? '');
    const key = 'pwreset:' + sha256(token);
    const uid = token ? await cache.get(key) : null;
    const user = uid ? await store.getUserById(uid) : null;
    if (!user) throw new HttpError(400, 'This reset link is invalid or has expired — request a new one');
    await cache.del(key);
    await store.updateUser(user.id, { email: user.email, name: user.name, passwordHash: await hashPassword(b.password!) });
    if (user.mustChangePassword) { await store.setMustChangePassword(user.id, false); await cache.del('mcp:' + user.id); }
    await signOutEverywhere(user.id);
    await audit(c, 'auth.password_reset', user.email, undefined, { id: user.id, email: user.email });
    await setSession(c, user.id, undefined, 'reset-link');
    return { user: publicUser({ ...user, mustChangePassword: false }) };
  });
  r.post('/api/auth/password', async (c) => {
    const uid = need(c);
    const forced = !!(await store.getUserById(uid))?.mustChangePassword;
    if (!forced && !(await flagsFor(c.userId)).passwordChange) throw featureOff('Password change is disabled by the administrator');
    const b = await json<{ current?: string; next?: string }>(c);
    await rateLimit('passwd:' + c.ip, 10, 900);
    const problem = passwordProblem(b.next ?? '', (await settings()).security.password);
    if (problem) throw new HttpError(400, problem, { field: 'next' });
    const user = await store.getUserById(uid);
    if (!user) throw new HttpError(401, 'Sign in again');
    if (isGuestEmail(user.email)) throw new HttpError(400, 'Create an account first — guests have no password');
    if (!(await verifyPassword(b.current ?? '', user.passwordHash))) throw new HttpError(403, 'Current password is wrong', { field: 'current' });
    if (forced && b.current === b.next) throw new HttpError(400, 'Choose a password different from the one you were given', { field: 'next' });
    await store.updateUser(user.id, { email: user.email, name: user.name, passwordHash: await hashPassword(b.next!) });
    if (forced) { await store.setMustChangePassword(user.id, false); await cache.del('mcp:' + user.id); }
    await audit(c, 'auth.password_change', user.email, forced ? { required: true } : undefined);
    return { ok: true, user: publicUser({ ...user, mustChangePassword: false }) };
  });

  /** anonymous device account: lets every browser sync to the database without registering */
  r.post('/api/auth/guest', async (c) => {
    await rateLimit('guest:' + c.ip, 30, 900);
    if (c.userId) { const u = await store.getUserById(c.userId); if (u && !u.disabled) return { user: publicUser(u) }; }
    if (c.cookies[COOKIE]) throw new HttpError(401, 'This session is no longer valid — sign in again', { code: 'session_revoked' });
    if (accessMode(await settings()) === 'account' || !(await flags()).guests) throw featureOff('Guest accounts are disabled by the administrator — sign in instead');
    const id = newId('u_');
    const user = { id, email: (id.toLowerCase().replace(/[^a-z0-9]/g, '') || 'g' + Date.now()) + '@guest.invalid', name: 'Guest', passwordHash: await hashPassword(newToken()), createdAt: now() };
    try { await store.createUser(user); } catch { throw new HttpError(503, 'Could not create a guest session — try again'); }
    await setSession(c, user.id);
    return new Reply(201, { user: publicUser(user) });
  });
  /* --------------------------------------------------- OAuth sign-in */
  const OAUTH_COOKIE = 'isodraw_oauth';
  /** The keys a provider signs in with: set in the Admin panel, else from .env; switched off in the panel = none. */
  const oauthClient = async (provider: OAuthProviderName): Promise<OAuthClient | null> => {
    const st = (await settings()).oauth[provider], env = cfg.oauth?.[provider];
    if (!st.enabled) return null;
    if (st.clientId && st.clientSecret) return { ...env, clientId: st.clientId, clientSecret: st.clientSecret };
    return env?.clientId ? env : null;
  };
  const oauthProviders = async (): Promise<OAuthProviderName[]> => {
    if (!(await flags()).oauth) return [];
    const out: OAuthProviderName[] = [];
    for (const p of ['google', 'github', 'facebook'] as const) if ((await oauthClient(p))?.clientId) out.push(p);
    return out;
  };
  const oauthRedirect = (c: Ctx, provider: string) => {
    const proto = cfg.trustProxy && typeof c.req.headers['x-forwarded-proto'] === 'string' ? c.req.headers['x-forwarded-proto'] : undefined;
    const origin = cfg.publicUrl || `${proto ?? 'http'}://${c.req.headers.host ?? 'localhost'}`;
    return `${origin}/api/auth/oauth/${provider}/callback`;
  };
  r.get('/api/auth/providers', async () => ({ providers: await oauthProviders() }));
  r.get('/api/auth/oauth/:provider', async (c) => {
    const provider = c.params.provider;
    if (!isOAuthProvider(provider)) throw new HttpError(404, 'This sign-in provider is not configured');
    const client = await oauthClient(provider);
    if (!client?.clientId) throw new HttpError(404, 'This sign-in provider is not configured');
    if (!(await flags()).oauth) throw featureOff('Sign-in with Google/GitHub/Microsoft is disabled by the administrator');
    await rateLimit('auth:' + c.ip, (await settings()).security.authRateLimitPer15m, 900);
    const state = newToken(16);
    c.res.setHeader('Set-Cookie', `${OAUTH_COOKIE}=${provider}.${state}; Path=/api/auth/oauth; HttpOnly; SameSite=Lax; Max-Age=600${cfg.cookieSecure ? '; Secure' : ''}`);
    return new Reply(302, undefined, { Location: authorizeUrl(provider, client, oauthRedirect(c, provider), state) });
  });
  r.get('/api/auth/oauth/:provider/callback', async (c) => {
    const back = (q: string) => new Reply(302, undefined, { Location: '/' + q, 'Set-Cookie': `${OAUTH_COOKIE}=; Path=/api/auth/oauth; HttpOnly; SameSite=Lax; Max-Age=0${cfg.cookieSecure ? '; Secure' : ''}` });
    const provider = c.params.provider;
    if (!isOAuthProvider(provider)) throw new HttpError(404, 'This sign-in provider is not configured');
    const client = await oauthClient(provider);
    if (!client?.clientId) return back('?oauth=failed');
    if (!(await flags()).oauth) return back('?oauth=disabled');
    await rateLimit('auth:' + c.ip, (await settings()).security.authRateLimitPer15m, 900);
    const url = new URL(c.req.url ?? '/', 'http://localhost');
    const code = url.searchParams.get('code'), state = url.searchParams.get('state');
    const expected = c.cookies[OAUTH_COOKIE];
    if (!code || !state || expected !== `${provider}.${state}`) return back('?oauth=failed');
    let profile;
    try { profile = await fetchProfile(provider, client, oauthRedirect(c, provider), code); } catch { return back('?oauth=failed'); }
    if (!profile.subject) return back('?oauth=failed');
    // 1) known identity → sign straight in
    const known = await store.getIdentityUser(provider, profile.subject);
    let userId = known;
    const email = profile.email && profile.emailVerified ? profile.email.toLowerCase() : null;
    if (!userId && email) {
      // 2) a verified email that matches an existing account → link and sign in
      const byEmail = await store.getUserByEmail(email);
      if (byEmail) userId = byEmail.id;
    }
    if (!userId) {
      // creating an account through a provider is a sign-up: same switch and domain rules as the form
      if (!(await flags()).signup) return back('?oauth=signup-disabled');
      if (email && !(await domainAllowed(email))) return back('?oauth=domain');
      const current = c.userId ? await store.getUserById(c.userId) : null;
      const name = cleanName(profile.name, 'User').slice(0, 60);
      const address = email ?? `${provider}-${profile.subject}@guest.invalid`;
      if (current && isGuestEmail(current.email)) {
        // 3) browsing as a guest → upgrade that account in place (projects stay)
        try { await store.updateUser(current.id, { email: address, name, passwordHash: await hashPassword(newToken()) }); userId = current.id; }
        catch { return back('?oauth=failed'); }
      } else {
        // 4) brand-new account
        const user = { id: newId('u_'), email: address, name, passwordHash: await hashPassword(newToken()), createdAt: now() };
        try { await store.createUser(user); } catch { return back('?oauth=failed'); }
        userId = user.id;
      }
    }
    const target = await store.getUserById(userId);
    if (target?.disabled) { await failedSignIn(c, target.email, 'locked'); return back('?oauth=failed'); }
    if (email && target && !target.verifiedAt) await store.setUserFlags(userId, { verifiedAt: now() }); // the provider verified this address
    await store.linkIdentity(provider, profile.subject, userId, now());
    if (target?.totpEnabled && target.totpSecret) {
      const ticket = newToken();
      await cache.set('2fa:' + sha256(ticket), userId, 300);
      const clear = `${OAUTH_COOKIE}=; Path=/api/auth/oauth; HttpOnly; SameSite=Lax; Max-Age=0${cfg.cookieSecure ? '; Secure' : ''}`;
      return new Reply(302, undefined, { Location: '/?twofa=' + encodeURIComponent(ticket), 'Set-Cookie': clear });
    }
    await setSession(c, userId, undefined, provider);
    // setSession set its cookie; append the state-cookie clear alongside it
    const prev = c.res.getHeader('Set-Cookie');
    const clear = `${OAUTH_COOKIE}=; Path=/api/auth/oauth; HttpOnly; SameSite=Lax; Max-Age=0${cfg.cookieSecure ? '; Secure' : ''}`;
    c.res.setHeader('Set-Cookie', ([] as string[]).concat(prev as string | string[] ?? []).concat(clear));
    return new Reply(302, undefined, { Location: '/?oauth=ok' });
  });
  /** Groups from a company directory (SSO claims or LDAP groups): a mapped value, or a value equal to an
   *  app group's name, puts the person in that group; with sync on, mapped groups they are no longer
   *  listed in are left. */
  const applyDirectoryGroups = async (userId: string, claimed: string[], groupMap: { claim: string; groupId: string }[], sync: boolean, tag: string) => {
    try {
      const groups = await store.listGroups();
      const have = new Set(claimed.map((x) => x.toLowerCase()));
      const wanted = new Set<string>(), mapped = new Set(groupMap.map((m) => m.groupId));
      for (const m of groupMap) if (have.has(m.claim.toLowerCase())) wanted.add(m.groupId);
      for (const g of groups) if (have.has(g.name.toLowerCase())) { wanted.add(g.id); mapped.add(g.id); }
      let changed = false;
      for (const g of groups) {
        if (!wanted.has(g.id) && !(sync && mapped.has(g.id))) continue;
        const members = await store.groupMembers(g.id);
        const inIt = members.some((m) => m.userId === userId);
        if (wanted.has(g.id) && !inIt) { await store.setGroupMembers(g.id, [...members.map((m) => ({ userId: m.userId, isManager: m.isManager })), { userId, isManager: false }]); changed = true; }
        else if (!wanted.has(g.id) && inIt && sync) { await store.setGroupMembers(g.id, members.filter((m) => m.userId !== userId).map((m) => ({ userId: m.userId, isManager: m.isManager }))); changed = true; }
      }
      if (changed) bust({ kind: 'users', ids: [userId] });
    } catch (e) { console.error(`[${tag}] groups`, (e as Error).message); }
  };

  /* ------------------------------------------- company sign-in (OpenID Connect) */
  const OIDC_COOKIE = 'isodraw_oidc';
  const oidcRedirect = (c: Ctx) => `${cfg.publicUrl || appOrigin(c)}/api/auth/oidc/callback`;
  const ssoReady = (st: AppSettings) => st.sso.enabled && !!st.sso.issuer && !!st.sso.clientId;
  /** company sign-in only: local passwords (and sign-up) are for admins alone */
  const companyOnly = (st: AppSettings) => (ssoReady(st) && st.sso.enforce) || (ldapReady(st) && st.ldap.enforce) || (samlReady(st) && st.saml.enforce);
  r.get('/api/auth/oidc/start', async (c) => {
    const st = await settings();
    if (!ssoReady(st)) throw new HttpError(404, 'Company sign-in is not configured');
    await rateLimit('auth:' + c.ip, st.security.authRateLimitPer15m, 900);
    let d;
    try { d = await oidc.discover(st.sso.issuer, now()); } catch (e) { console.error('[sso] discovery', (e as Error).message); return new Reply(302, undefined, { Location: '/?oauth=sso-unreachable' }); }
    const state = newToken(18), nonce = newToken(18), verifier = newToken(32);
    await cache.set('oidc:' + sha256(state), JSON.stringify({ nonce, verifier }), 600);
    c.res.setHeader('Set-Cookie', `${OIDC_COOKIE}=${state}; Path=/api/auth/oidc; HttpOnly; SameSite=Lax; Max-Age=600${cfg.cookieSecure ? '; Secure' : ''}`);
    return new Reply(302, undefined, { Location: oidc.authorizeUrl(d, st.sso, oidcRedirect(c), state, nonce, verifier) });
  });
  r.get('/api/auth/oidc/callback', async (c) => {
    const clear = `${OIDC_COOKIE}=; Path=/api/auth/oidc; HttpOnly; SameSite=Lax; Max-Age=0${cfg.cookieSecure ? '; Secure' : ''}`;
    const back = (q: string) => new Reply(302, undefined, { Location: '/' + q, 'Set-Cookie': clear });
    const st = await settings();
    if (!ssoReady(st)) return back('?oauth=sso-disabled');
    await rateLimit('auth:' + c.ip, st.security.authRateLimitPer15m, 900);
    const code = c.query.get('code'), state = c.query.get('state');
    if (c.query.get('error')) return back('?oauth=sso-failed');
    if (!code || !state || c.cookies[OIDC_COOKIE] !== state) return back('?oauth=sso-failed');
    const key = 'oidc:' + sha256(state);
    const saved = await cache.get(key);
    await cache.del(key);
    if (!saved) return back('?oauth=sso-failed');
    const { nonce, verifier } = JSON.parse(saved) as { nonce: string; verifier: string };
    let claims: oidc.OidcClaims;
    try {
      const d = await oidc.discover(st.sso.issuer, now());
      claims = oidc.claimsOf(await oidc.exchangeCode(d, st.sso, code, oidcRedirect(c), verifier, nonce, now()), st.sso.groupsClaim);
    } catch (e) { console.error('[sso] sign-in failed', (e as Error).message); await failedSignIn(c, null, 'oidc: ' + (e as Error).message.slice(0, 120)); return back('?oauth=sso-failed'); }
    if (!claims.sub) return back('?oauth=sso-failed');
    const subject = claims.iss + '|' + claims.sub;
    let userId = await store.getIdentityUser('oidc', subject);
    const email = claims.email && claims.emailVerified ? claims.email : null;
    if (!userId && email) userId = (await store.getUserByEmail(email))?.id ?? null;
    if (!userId) {
      if (!email) return back('?oauth=sso-noemail');
      if (!st.sso.autoCreate && !(await flags()).signup) return back('?oauth=signup-disabled');
      if (!(await domainAllowed(email))) return back('?oauth=domain');
      const user = { id: newId('u_'), email, name: cleanName(claims.name, 'User').slice(0, 60), passwordHash: await hashPassword(newToken()), createdAt: now() };
      try { await store.createUser(user); } catch { return back('?oauth=sso-failed'); }
      await store.setUserFlags(user.id, { verifiedAt: now() });
      userId = user.id;
    }
    const target = await store.getUserById(userId);
    if (!target || target.disabled) { await failedSignIn(c, target?.email ?? email, 'locked'); return back('?oauth=failed'); }
    if (email && !target.verifiedAt) await store.setUserFlags(userId, { verifiedAt: now() });
    await store.linkIdentity('oidc', subject, userId, now());
    await applyDirectoryGroups(userId, claims.groups, st.sso.groupMap, st.sso.syncGroups, 'sso');
    if (target.totpEnabled && target.totpSecret) {
      const ticket = newToken();
      await cache.set('2fa:' + sha256(ticket), userId, 300);
      return new Reply(302, undefined, { Location: '/?twofa=' + encodeURIComponent(ticket), 'Set-Cookie': clear });
    }
    await setSession(c, userId, undefined, 'oidc');
    const prev = c.res.getHeader('Set-Cookie');
    c.res.setHeader('Set-Cookie', ([] as string[]).concat(prev as string | string[] ?? []).concat(clear));
    return new Reply(302, undefined, { Location: '/?oauth=ok' });
  });
  /* ------------------------------------------- SAML 2.0 */
  const samlOrigin = (c: Ctx) => cfg.publicUrl || appOrigin(c);
  r.get('/api/auth/saml/metadata', async (c) => {
    const st = await settings();
    if (!st.saml.enabled) throw new HttpError(404, 'SAML sign-in is not configured');
    const xml = samlClient({ ...st.saml, idpCert: st.saml.idpCert || 'MIIB' + 'A'.repeat(100) }, samlOrigin(c), cache).generateServiceProviderMetadata(null, null);
    return new Reply(200, xml, { 'Content-Type': 'application/samlmetadata+xml; charset=utf-8' });
  });
  r.get('/api/auth/saml/start', async (c) => {
    const st = await settings();
    if (!samlReady(st)) return new Reply(302, undefined, { Location: '/?oauth=sso-disabled' });
    await rateLimit('auth:' + c.ip, st.security.authRateLimitPer15m, 900);
    // the response comes back as a cross-site POST without our cookie: remember who was signed in
    // (a guest whose projects should follow) under a one-time RelayState
    let relay = '';
    if (c.userId) { relay = newToken(18); await cache.set('samlrelay:' + sha256(relay), c.userId, 900); }
    try { return new Reply(302, undefined, { Location: await samlClient(st.saml, samlOrigin(c), cache).getAuthorizeUrlAsync(relay, undefined, {}) }); }
    catch (e) { console.error('[saml] start', (e as Error).message); return new Reply(302, undefined, { Location: '/?oauth=sso-failed' }); }
  });
  r.post('/api/auth/saml/acs', async (c) => {
    const back = (q: string) => new Reply(303, undefined, { Location: '/' + q });
    const st = await settings();
    if (!samlReady(st)) return back('?oauth=sso-disabled');
    await rateLimit('auth:' + c.ip, st.security.authRateLimitPer15m, 900);
    const form = new URLSearchParams(await (c.text?.() ?? Promise.resolve('')));
    const response = form.get('SAMLResponse');
    if (!response) return back('?oauth=sso-failed');
    const relay = form.get('RelayState');
    let guestFrom: string | null = null;
    if (relay) { const k = 'samlrelay:' + sha256(relay); guestFrom = await cache.get(k); await cache.del(k); }
    let who: SamlUser;
    try {
      const { profile } = await samlClient(st.saml, samlOrigin(c), cache).validatePostResponseAsync({ SAMLResponse: response });
      if (!profile) return back('?oauth=sso-failed');
      who = samlUser(profile, st.saml);
    } catch (e) { console.error('[saml] sign-in refused:', (e as Error).message); await failedSignIn(c, null, 'saml: ' + (e as Error).message.slice(0, 120)); return back('?oauth=sso-failed'); }
    let userId = await store.getIdentityUser('saml', who.subject);
    if (!userId && who.email) userId = (await store.getUserByEmail(who.email))?.id ?? null;
    if (!userId) {
      if (!who.email) return back('?oauth=sso-noemail');
      if (!st.saml.autoCreate && !(await flags()).signup) return back('?oauth=signup-disabled');
      if (!(await domainAllowed(who.email))) return back('?oauth=domain');
      const user = { id: newId('u_'), email: who.email, name: cleanName(who.name ?? undefined, 'User').slice(0, 60), passwordHash: await hashPassword(newToken()), createdAt: now() };
      try { await store.createUser(user); } catch { return back('?oauth=sso-failed'); }
      await store.setUserFlags(user.id, { verifiedAt: now() });
      userId = user.id;
    }
    const target = await store.getUserById(userId);
    if (!target || target.disabled) { await failedSignIn(c, target?.email ?? who.email, 'locked'); return back('?oauth=failed'); }
    if (who.email && !target.verifiedAt) await store.setUserFlags(userId, { verifiedAt: now() });
    await store.linkIdentity('saml', who.subject, userId, now());
    await applyDirectoryGroups(userId, who.groups, st.saml.groupMap, st.saml.syncGroups, 'saml');
    if (target.totpEnabled && target.totpSecret) {
      const ticket = newToken();
      await cache.set('2fa:' + sha256(ticket), userId, 300);
      return back('?twofa=' + encodeURIComponent(ticket));
    }
    await setSession(c, userId, guestFrom, 'saml');
    return back('?oauth=ok');
  });
  /* ------------------------------------------- LDAP / Active Directory */
  r.post('/api/auth/ldap', async (c) => {
    const st = await settings();
    if (!ldapReady(st)) throw new HttpError(404, 'Directory sign-in is not configured');
    await rateLimit('auth:' + c.ip, st.security.authRateLimitPer15m, 900);
    const b = await json<{ username?: string; password?: string }>(c);
    const username = String(b.username ?? '').trim().slice(0, 200), password = String(b.password ?? '').slice(0, 1000);
    if (!username || !password) throw new HttpError(422, 'Enter your user name and password');
    let who: LdapUser;
    try { who = await ldapAuthenticate(st.ldap, username, password); }
    catch (e) {
      if (e instanceof LdapAuthError) { await failedSignIn(c, username, 'ldap-password'); throw new HttpError(401, 'Wrong user name or password'); }
      console.error('[ldap] sign-in', (e as Error).message);
      throw new HttpError(502, 'The company directory cannot be reached right now — try again in a moment');
    }
    const subject = who.dn.toLowerCase();
    let userId = await store.getIdentityUser('ldap', subject);
    if (!userId && who.email) userId = (await store.getUserByEmail(who.email))?.id ?? null;
    if (!userId) {
      if (!who.email) throw new HttpError(422, 'Your directory account has no e-mail address — ask the administrator to set the e-mail attribute or domain');
      if (!st.ldap.autoCreate && !(await flags()).signup) throw new HttpError(403, 'Your account has not been created on this server yet — ask an administrator');
      if (!(await domainAllowed(who.email))) throw new HttpError(403, 'Sign-ups are limited to approved e-mail domains on this server');
      const user = { id: newId('u_'), email: who.email, name: cleanName(who.name, 'User').slice(0, 60), passwordHash: await hashPassword(newToken()), createdAt: now() };
      await store.createUser(user);
      await store.setUserFlags(user.id, { verifiedAt: now() });
      userId = user.id;
    }
    const u = await store.getUserById(userId);
    if (!u || u.disabled) { await failedSignIn(c, u?.email ?? username, 'locked'); throw new HttpError(403, 'This account is locked — contact an administrator'); }
    if (who.email && !u.verifiedAt) await store.setUserFlags(userId, { verifiedAt: now() });
    await store.linkIdentity('ldap', subject, userId, now());
    await applyDirectoryGroups(userId, who.groups, st.ldap.groupMap, st.ldap.syncGroups, 'ldap');
    if (u.totpEnabled && u.totpSecret) {
      const ticket = newToken();
      await cache.set('2fa:' + sha256(ticket), u.id, 300);
      return { twoFactor: true, ticket };
    }
    await setSession(c, userId, undefined, 'ldap');
    return { user: publicUser((await store.getUserById(userId))!) };
  });
  /** company sign-in enforced: passwords only for admins (their way in if the directory is down) */
  const passwordBlocked = async (email: string) => {
    const st = await settings();
    if (!companyOnly(st)) return false;
    const u = await store.getUserByEmail(email);
    return !u || !isAdminUser(u);
  };
  r.post('/api/auth/login', async (c) => {
    await rateLimit('auth:' + c.ip, (await settings()).security.authRateLimitPer15m, 900);
    const b = await json<{ email?: string; password?: string }>(c);
    const email = String(b.email ?? '').trim().toLowerCase();
    if (await passwordBlocked(email)) { const st = await settings(); throw new HttpError(403, `Sign in with ${ssoReady(st) && st.sso.enforce ? st.sso.name : st.ldap.name} — passwords are turned off on this server`, { code: 'sso_only' }); }
    await rateLimit('login:' + sha256(email), 10, 900);
    const u = email ? await store.getUserByEmail(email) : null;
    // same message and similar timing whether or not the email exists
    const ok = u ? await verifyPassword(String(b.password ?? ''), u.passwordHash) : (await hashPassword('timing-dummy-1'), false);
    if (!u || !ok) { if (EMAIL_RE.test(email)) await failedSignIn(c, email, u ? 'password' : 'unknown-account'); throw new HttpError(401, 'Email or password is incorrect'); }
    if (u.disabled) { await failedSignIn(c, email, 'locked'); throw new HttpError(403, 'This account has been disabled by an administrator'); }
    if (u.totpEnabled && u.totpSecret) {
      // first factor passed: hand back a short-lived ticket; the session starts after the code
      const ticket = newToken();
      await cache.set('2fa:' + sha256(ticket), u.id, 300);
      return { twoFactor: true, ticket };
    }
    await setSession(c, u.id, undefined, 'password');
    return { user: publicUser(u) };
  });
  /** Second step of a 2FA sign-in (password or OAuth first). */
  r.post('/api/auth/login/2fa', async (c) => {
    await rateLimit('auth:' + c.ip, (await settings()).security.authRateLimitPer15m, 900);
    const b = await json<{ ticket?: string; code?: string }>(c);
    const key = '2fa:' + sha256(String(b.ticket ?? ''));
    const uid = await cache.get(key);
    if (!uid) throw new HttpError(401, 'This sign-in step expired — enter your password again');
    await rateLimit('2fa:' + uid, 8, 900);
    const u = await store.getUserById(uid);
    if (!u || u.disabled || !u.totpSecret) throw new HttpError(401, 'Sign in again');
    if (!verifyTotp(u.totpSecret, String(b.code ?? ''), now())) { await failedSignIn(c, u.email, 'two-factor code'); throw new HttpError(401, 'That code is not right — check the time on your phone and try again', { field: 'code' }); }
    await cache.del(key);
    await setSession(c, u.id, undefined, 'password+2fa');
    return { user: publicUser(u) };
  });
  /* ------------------------------------------------- two-factor (TOTP) */
  r.post('/api/auth/2fa/setup', async (c) => {
    const u = await store.getUserById(need(c));
    if (!u) throw new HttpError(401, 'Sign in required');
    if (isGuestEmail(u.email)) throw new HttpError(400, 'Create an account first — guests cannot use two-factor authentication');
    if (u.totpEnabled) throw new HttpError(400, 'Two-factor authentication is already on');
    const secret = newTotpSecret();
    await store.setTotp(u.id, secret, false);
    const issuer = (await settings()).branding.appName || 'Iso Draw Studio';
    return { secret, otpauth: otpauthUri(secret, u.email, issuer) };
  });
  r.post('/api/auth/2fa/enable', async (c) => {
    const u = await store.getUserById(need(c));
    if (!u || !u.totpSecret) throw new HttpError(400, 'Start the setup first');
    const b = await json<{ code?: string }>(c);
    if (!verifyTotp(u.totpSecret, String(b.code ?? ''), now())) throw new HttpError(422, 'That code is not right — check the time on your phone and try again', { field: 'code' });
    await store.setTotp(u.id, u.totpSecret, true);
    await audit(c, 'auth.2fa_enable', u.email);
    return { ok: true, user: publicUser({ ...u, totpEnabled: true }) };
  });
  r.post('/api/auth/2fa/disable', async (c) => {
    const u = await store.getUserById(need(c));
    if (!u) throw new HttpError(401, 'Sign in required');
    const b = await json<{ code?: string }>(c);
    if (u.totpEnabled && (!u.totpSecret || !verifyTotp(u.totpSecret, String(b.code ?? ''), now()))) throw new HttpError(422, 'Enter a current code from your authenticator app to turn it off', { field: 'code' });
    await store.setTotp(u.id, null, false);
    await audit(c, 'auth.2fa_disable', u.email);
    return { ok: true, user: publicUser({ ...u, totpEnabled: false }) };
  });

  /* ------------------------------------------- per-account UI preferences */
  r.get('/api/me/prefs', async (c) => ({ prefs: await store.getUserPrefs(need(c)) }));
  r.put('/api/me/prefs', async (c) => {
    const uid = need(c);
    const b = await json<{ prefs?: unknown }>(c);
    if (!b.prefs || typeof b.prefs !== 'object' || Array.isArray(b.prefs)) throw new HttpError(422, 'prefs must be an object');
    if (JSON.stringify(b.prefs).length > 64_000) throw new HttpError(413, 'Preferences are too large');
    await store.saveUserPrefs(uid, b.prefs, now());
    return { ok: true };
  });
  /** v1.22 — my own data, as one JSON file (Account → Download my data) */
  r.get('/api/me/export', async (c) => {
    const uid = need(c);
    await rateLimit('meexport:' + uid, 5, 3600);
    const u = await store.getUserById(uid);
    if (!u || isGuestEmail(u.email)) throw new HttpError(400, 'Create an account first');
    await cfg.collab?.flushAll();
    const out = await buildPersonalExport(store, uid, now(), { appName: (await settings()).branding.appName, requestedBy: u.email });
    await audit(c, 'user.export_self', u.email);
    return new Reply(200, JSON.stringify(out, null, 1), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="my-data-${fileSafe(u.email)}-${new Date(now()).toISOString().slice(0, 10)}.json"` });
  });
  r.post('/api/auth/logout', async (c) => {
    const t = c.cookies[COOKIE];
    if (t && c.userId) { const u = await store.getUserById(c.userId); if (u && !isGuestEmail(u.email)) await audit(c, 'auth.logout', u.email); }
    if (t && !c.userId) throw new HttpError(401, 'This session is no longer valid — sign in again', { code: 'session_revoked' });
    if (t) { const h = sha256(t); await store.deleteSession(h); await cache.del('sess:' + h); live({ kind: 'signedOut', sh: h, why: 'revoked' }); }
    c.res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${cfg.cookieSecure ? '; Secure' : ''}`);
    return { ok: true };
  });
  /** The client says the person is working (mouse / keyboard): keeps an idle sign-out from firing. */
  r.post('/api/auth/activity', async (c) => ({ ok: true, signedIn: !!c.userId }));
  r.get('/api/auth/me', async (c) => {
    const u = await store.getUserById(need(c));
    if (!u || u.disabled) throw new HttpError(401, 'Sign in required');
    const manager = (await store.groupsForUser(u.id)).some((g) => g.isManager);
    return { user: { ...publicUser(u), manager } };
  });

  /* ------------------------------------------------------------ projects */
  r.get('/api/projects', async (c) => {
    const uid = need(c);
    const trashed = c.query.get('trash') === '1';
    if (!trashed) { const hit = await cache.get('list:' + uid); if (hit) return { projects: JSON.parse(hit), cached: true }; }
    const managers = (await flagsFor(uid)).projectManagers !== false;
    const list = [];
    for (const x of await store.listProjects(uid, trashed)) {
      const granted = effectiveRole(x, uid, x.facts, managers);
      const role = granted && x.roomLocked && !trashed ? 'view' : granted;
      if (!role || (trashed && role !== 'owner')) continue;
      list.push({ id: x.id, name: x.name, pages: x.pages, version: x.version, updatedAt: x.updatedAt, ownerId: x.ownerId, ownerName: x.ownerName, deletedAt: x.deletedAt,
        role, scope: scopeOf(x, uid), groupId: x.groupId ?? null, groupName: x.groupName ?? null });
    }
    if (!trashed) await cache.set('list:' + uid, JSON.stringify(list), TTL.list);
    return { projects: list };
  });
  r.post('/api/projects', async (c) => {
    const uid = need(c);
    const b = await json<{ id?: string; name?: string; data?: unknown; groupId?: string | null; groupRole?: string }>(c);
    // v1.24: a project for a group (team project) — the switch, membership and the "who makes team projects" rule
    const team = b.groupId ? await sharing.teamAllowed(uid, b.groupId) : null;
    validDoc(b.data);
    const ext = externalizeDoc(b.data);
    b.data = ext.doc;
    const { pages } = validDoc(b.data);
    { const st = await settings(); if (pages > st.limits.maxPagesPerProject) throw new HttpError(422, `This server allows at most ${st.limits.maxPagesPerProject} pages per project`); }
    const id = typeof b.id === 'string' && /^[\w-]{4,64}$/.test(b.id) ? b.id : newId('p_');
    const existing = await store.getProject(id);
    if (existing) throw new HttpError(409, 'A project with this id already exists', { id, ownerIsYou: existing.ownerId === uid });
    await checkShapes(uid, null, b.data);
    { const maxP = await limitFor(uid, 'maxProjects');
      const maxMB = await limitFor(uid, 'maxStorageMB');
      if (maxP > 0 || maxMB > 0) {
        const usage = await store.userUsage(uid);
        if (maxP > 0 && usage.projects >= maxP) throw new HttpError(403, `Project limit reached (${maxP} per account) — ask an administrator or delete an old project`);
        if (maxMB > 0 && usage.bytes >= maxMB * 1e6) throw new HttpError(403, `Storage limit reached (${maxMB} MB) — ask an administrator or delete an old project`);
      } }
    await keepBlobs(ext.blobs, uid);
    const t = now();
    const groupRole: 'view' | 'edit' = b.groupRole === 'view' ? 'view' : b.groupRole === 'edit' ? 'edit' : (await settings()).sharing.teamDefaultRole;
    const p: ProjectRow = { id, ownerId: uid, name: cleanName(b.name), data: b.data, pages, version: 1, createdAt: t, updatedAt: t, updatedBy: uid, deletedAt: null, groupId: team?.id ?? null, groupRole };
    await store.createProject(p);
    await snapshot(p, b.data, 1, 'Created', uid);
    await invalidate(p);
    { const owner = await store.getUserById(uid); if (owner && !isGuestEmail(owner.email)) await audit(c, 'project.create', p.name, { project: id, ...(team ? { group: team.name, groupRole } : {}) }); }
    void quotaWatch(uid);
    return new Reply(201, { id, version: 1, updatedAt: t, groupId: team?.id ?? null, groupName: team?.name ?? null, role: 'owner' });
  });
  type Presence = { userId: string; name: string; pageId: string; x?: number; y?: number; expiresAt: number };
  const presence = new Map<string, Map<string, Presence>>();
  r.post('/api/projects/:id/presence', async (c) => {
    const userId = need(c);
    const { p } = await access(c, 'view');
    const body = await json<{ client?: string; pageId?: string; x?: number; y?: number }>(c);
    if (typeof body.client !== 'string' || !/^[\w-]{8,64}$/.test(body.client)
      || typeof body.pageId !== 'string' || body.pageId.length > 128) throw new HttpError(422, 'Invalid presence update');
    const timestamp = now();
    for (const [id, sessions] of presence) {
      for (const [key, peer] of sessions) if (peer.expiresAt <= timestamp) sessions.delete(key);
      if (!sessions.size) presence.delete(id);
    }
    const user = await store.getUserById(userId);
    const sessions = presence.get(p.id) ?? new Map<string, Presence>();
    const session = userId + ':' + body.client;
    if (sessions.size < 200 || sessions.has(session)) {
      const cursor = typeof body.x === 'number' && typeof body.y === 'number' && Number.isFinite(body.x) && Number.isFinite(body.y) ? { x: body.x, y: body.y } : {};
      sessions.set(session, { userId, name: user?.name ?? 'Collaborator', pageId: body.pageId, ...cursor, expiresAt: timestamp + 12000 });
      presence.set(p.id, sessions);
    }
    return { version: p.version, peers: [...sessions].filter(([key]) => key !== session).map(([key, peer]) => ({ ...peer, key })) };
  });
  /** REST readers get what the live editors see: changes still in a live room or in the appended log
   *  are compacted into the JSON first */
  const fresh = async (p: ProjectRow): Promise<ProjectRow> => {
    if (!cfg.collab || !(await cfg.collab.flush(p.id))) return p;
    await invalidate(p);
    return (await store.getProject(p.id)) ?? p;
  };
  /** v1.15 — the project as its Yjs state (binary): a browser that opens it live downloads it once,
   *  and the live sync afterwards only sends what changed since. */
  r.get('/api/projects/:id/state', async (c) => {
    const uid = need(c);
    const { p, role } = await access(c, 'view');
    if (!cfg.collab || (cfg.featureOn && !(await cfg.featureOn('coEditing', uid)))) throw new HttpError(404, 'Live editing is not available');
    const s = await cfg.collab.stateFor(p.id);
    return new Reply(200, Buffer.from(s.state), {
      'Content-Type': 'application/octet-stream', 'X-Isodraw-Version': String(s.version), 'X-Isodraw-Gen': s.gen,
      'X-Isodraw-Role': role, 'X-Isodraw-Name': encodeURIComponent(p.name),
      // v1.24: pages this person may not change (page locks)
      'X-Isodraw-Locked': encodeURIComponent(JSON.stringify(await lockedFor(p, uid, role))),
      'X-Isodraw-Room-Locked': String(await store.isRoomLocked(p.id))
    });
  });

  /* ------------------------------------------------------------ pictures (blobs) */
  /** Upload a picture once; documents refer to it by key (SHA-256 of the data URL, checked here). */
  r.put('/api/blobs/:key', async (c) => {
    const uid = need(c);
    await rateLimit('blob:' + uid, 600, 3600);
    const key = c.params.key;
    if (!BLOB_KEY.test(key)) throw new HttpError(422, 'Invalid picture key');
    const b = await json<{ dataUrl?: unknown }>(c);
    if (!isImageDataUrl(b.dataUrl)) throw new HttpError(422, 'Not an embedded picture');
    if (blobKey(b.dataUrl) !== key) throw new HttpError(422, 'The picture does not match its key');
    if (!(await store.missingBlobs([key])).length) return { key, stored: false };
    const maxMB = await limitFor(uid, 'maxStorageMB');
    if (maxMB > 0 && (await store.userUsage(uid)).bytes + b.dataUrl.length > maxMB * 1e6)
      throw new HttpError(403, `Storage limit reached (${maxMB} MB) — ask an administrator or delete an old project`);
    await store.putBlob({ key, mime: mimeOf(b.dataUrl), size: b.dataUrl.length, data: b.dataUrl, createdBy: uid, createdAt: now() });
    void quotaWatch(uid);
    return new Reply(201, { key, stored: true });
  });
  r.post('/api/blobs/missing', async (c) => {
    need(c);
    const b = await json<{ keys?: unknown }>(c);
    const keys = Array.isArray(b.keys) ? [...new Set(b.keys.filter((k): k is string => typeof k === 'string' && BLOB_KEY.test(k)))].slice(0, 500) : [];
    return { missing: await store.missingBlobs(keys) };
  });
  /** Anyone holding the key may read the picture (it is unguessable): share links and embeds work. */
  r.get('/api/blobs/:key', async (c) => {
    const key = c.params.key;
    if (!BLOB_KEY.test(key)) throw new HttpError(404, 'Not found');
    if (!c.userId && (accessMode(await settings()) === 'account' || c.cookies[COOKIE])) throw new HttpError(401, 'Sign in required');
    const cacheHeaders = { 'Cache-Control': accessMode(await settings()) === 'account' ? 'private, no-store' : 'public, max-age=31536000, immutable', ETag: `"${key}"` };
    if (c.req.headers['if-none-match'] === `"${key}"`) return new Reply(304, undefined, cacheHeaders);
    const blob = await store.getBlob(key);
    if (!blob) throw new HttpError(404, 'Not found');
    return new Reply(200, blob.data, { 'Content-Type': 'text/plain; charset=utf-8', ...cacheHeaders });
  });
  r.get('/api/projects/:id', async (c) => {
    const { p: stale, role } = await access(c, 'view');
    const p = await fresh(stale);
    const etag = `"v${p.version}"`;
    if (c.req.headers['if-none-match'] === etag) return new Reply(304, undefined, { ETag: etag, 'Cache-Control': 'private, no-cache' });
    const lockedPages = c.userId ? await lockedFor(p, c.userId, role) : [];
    return new Reply(200, { id: p.id, name: p.name, data: p.data, version: p.version, updatedAt: p.updatedAt, role, ownerId: p.ownerId, groupId: p.groupId ?? null, lockedPages, roomLocked: await store.isRoomLocked(p.id) }, { ETag: etag, 'Cache-Control': 'private, no-cache' });
  });
  r.put('/api/projects/:id', async (c) => {
    const uid = need(c);
    await rateLimit('write:' + uid, 600, 60);
    const { p, role } = await access(c, 'edit');
    const b = await json<{ name?: string; data?: unknown; baseVersion?: number; label?: string; activity?: string }>(c);
    const ext = externalizeDoc(b.data ?? p.data);
    const data = ext.doc;
    const { pages } = validDoc(data);
    // v1.24: page locks — compared with the version the writer started from: what THEY changed counts
    { const locked = await lockedFor(p, uid, role);
      if (locked.length && b.data !== undefined) {
        if (typeof b.baseVersion !== 'number') throw new HttpError(422, 'baseVersion is required');
        const base = typeof b.baseVersion === 'number' ? (cfg.collab ? await cfg.collab.savedJson(p.id, b.baseVersion) : undefined) ?? (b.baseVersion === p.version ? p.data : undefined) : undefined;
        if (base === undefined) throw new HttpError(409, 'This project was changed elsewhere', { currentVersion: p.version });
        const changed = changedLockedPages(base, data, locked);
        if (changed.length) throw new HttpError(403, 'This page is locked — only the people the owner chose can edit it', { pages: changed });
      } }
    { const st = await settings(); if (pages > st.limits.maxPagesPerProject) throw new HttpError(422, `This server allows at most ${st.limits.maxPagesPerProject} pages per project`); }
    if (typeof b.baseVersion !== 'number') throw new HttpError(422, 'baseVersion is required');
    if (b.data !== undefined) await checkShapes(uid, p.data, data);
    await keepBlobs(ext.blobs, uid);
    let res: { ok: true; version: number; updatedAt: number } | { ok: false; currentVersion: number };
    // someone has this project open live: fold this save into the room (only the changes made since
    // `baseVersion`, so the live editors keep theirs), the room writes the database
    if (await store.isRoomLocked(p.id)) throw new HttpError(403, 'This room is locked by an administrator', { code: 'room_locked' });
    const live = cfg.collab ? await cfg.collab.applyJson(p.id, { ...(data as Record<string, Json>), name: cleanName(b.name, p.name) } as Json, uid, b.baseVersion) : null;
    if (live) res = 'conflict' in live ? { ok: false, currentVersion: live.conflict } : { ok: true, version: live.version, updatedAt: now() };
    else res = await store.updateProject(p.id, b.baseVersion, { name: cleanName(b.name, p.name), data, pages, updatedBy: uid }, now());
    if (!res.ok) {
      await cache.del('proj:' + p.id);
      throw new HttpError(409, 'This project was changed elsewhere', { currentVersion: res.currentVersion });
    }
    const last = await store.lastVersionAt(p.id);
    { const st = await settings(); const fl = flattenFeatures(st.features);
      const mins = st.limits.autoSnapshotMinutes > 0 ? st.limits.autoSnapshotMinutes : cfg.autoVersionMinutes;
      const auto = fl.autoSnapshots && st.limits.autoSnapshotMinutes > 0;
      if (b.label || (auto && (!last || now() - last > mins * 60e3))) await snapshot(p, data, res.version, b.label ? String(b.label).slice(0, 120) : null, uid);
    }
    await invalidate(p);
    const actor = await store.getUserById(uid);
    const activity = typeof b.activity === 'string' && b.activity.trim() ? b.activity.trim().slice(0, 120) : (b.label ? String(b.label).slice(0, 120) : 'Edited the diagram');
    projectChanged(p.id, res.version, { by: actor?.name ?? 'Someone', byId: uid, label: activity, at: now() });
    void quotaWatch(p.ownerId);
    return { version: res.version, updatedAt: res.updatedAt };
  });
  r.delete('/api/projects/:id', async (c) => {
    if (!(await flagsFor(c.userId)).trash) throw featureOff('Moving projects to the trash is disabled by the administrator');
    const { p } = await access(c, 'owner');
    if (p.deletedAt === null) { await store.setDeleted(p.id, now()); await audit(c, 'project.trash', p.name, { project: p.id }); }
    await invalidate(p);
    return { ok: true, trashedUntil: now() + cfg.trashDays * 86400e3 };
  });
  r.post('/api/projects/:id/restore', async (c) => {
    const { p } = await access(c, 'owner');
    await store.setDeleted(p.id, null); await invalidate(p);
    if (p.deletedAt !== null) await audit(c, 'project.restore', p.name, { project: p.id });
    return { ok: true };
  });
  r.delete('/api/projects/:id/purge', async (c) => {
    const { p } = await access(c, 'owner');
    if (p.deletedAt === null) throw new HttpError(409, 'Move the project to the trash first');
    await invalidate(p); await store.purgeProject(p.id);
    await audit(c, 'project.purge', p.name, { project: p.id });
    return { ok: true };
  });
  /** v1.22: an export from the editor (PNG, PDF, SVG, draw.io, JSON, SQL …) is written to the audit
   *  log — the file itself is made in the browser, so the browser reports it. */
  r.post('/api/projects/:id/export-log', async (c) => {
    const uid = need(c);
    const { p } = await access(c, 'view');
    await rateLimit('exportlog:' + uid, 300, 3600);
    const b = await json<{ format?: unknown; file?: unknown }>(c);
    const format = typeof b.format === 'string' ? b.format.toLowerCase().replace(/[^a-z0-9.+-]/g, '').slice(0, 20) : '';
    const file = typeof b.file === 'string' ? b.file.replace(/[\u0000-\u001f]/g, '').slice(0, 160) : '';
    if (!format) throw new HttpError(422, 'format is required');
    await audit(c, 'project.export', p.name, { project: p.id, format, file });
    return { ok: true };
  });

  /* ------------------------------------------------------------ versions */
  /** a page of the version list, newest first (?limit=30&offset=0); without parameters the newest 200 */
  r.get('/api/projects/:id/versions', async (c) => {
    const { p } = await access(c, 'view');
    const paged = c.query.has('limit') || c.query.has('offset');
    const limit = paged ? Math.max(1, Math.min(200, Number(c.query.get('limit')) || 30)) : 200;
    const offset = Math.max(0, Math.floor(Number(c.query.get('offset')) || 0));
    const rows = await store.listVersions(p.id, limit + 1, offset);
    return { versions: rows.slice(0, limit), next: rows.length > limit ? offset + limit : null };
  });
  r.post('/api/projects/:id/versions', async (c) => {
    if (!(await flagsFor(c.userId)).versions) throw featureOff('Version history is disabled by the administrator');
    const uid = need(c); const { p: stale } = await access(c, 'edit');
    const p = await fresh(stale);
    const b = await json<{ label?: string }>(c);
    await snapshot(p, p.data, p.version, String(b.label ?? '').trim().slice(0, 120) || 'Saved version', uid);
    return new Reply(201, { ok: true });
  });
  r.get('/api/projects/:id/versions/:vid', async (c) => {
    const { p } = await access(c, 'view');
    const v = await store.getVersion(p.id, c.params.vid); if (!v) throw new HttpError(404, 'Version not found');
    return v;
  });
  r.post('/api/projects/:id/versions/:vid/restore', async (c) => {
    if (!(await flagsFor(c.userId)).versions) throw featureOff('Version history is disabled by the administrator');
    const uid = need(c); const { p, role } = await access(c, 'edit');
    const v = await store.getVersion(p.id, c.params.vid); if (!v) throw new HttpError(404, 'Version not found');
    validDoc(v.data);
    // versions saved before 1.15 still embed their pictures
    const ext = externalizeDoc(v.data);
    await keepBlobs(ext.blobs, null);
    v.data = ext.doc;
    // v1.24: someone with locked pages restores only the pages they may edit
    { const locked = await lockedFor(p, uid, role);
      if (locked.length) v.data = keepLockedPages((await fresh(p)).data, v.data as Json, new Set(locked)); }
    const { pages } = validDoc(v.data);
    // live room: everyone sees the restored diagram at once (the room saves it)
    const live = cfg.collab ? await cfg.collab.applyJson(p.id, { ...(v.data as Record<string, Json>), name: p.name } as Json, uid) : null;
    const res = live && 'version' in live ? { ok: true as const, version: live.version, updatedAt: now() }
      : live ? { ok: false as const, currentVersion: live.conflict }
        : await store.updateProject(p.id, p.version, { name: p.name, data: v.data, pages, updatedBy: uid }, now());
    if (!res.ok) throw new HttpError(409, 'This project was changed elsewhere', { currentVersion: res.currentVersion });
    await snapshot(p, v.data, res.version, `Restored version from ${new Date(v.createdAt).toISOString().slice(0, 16).replace('T', ' ')}`, uid);
    await invalidate(p);
    const restorer = await store.getUserById(uid);
    projectChanged(p.id, res.version, { by: restorer?.name ?? 'Someone', byId: uid, label: 'Restored an older version', at: now() });
    return { version: res.version, data: v.data };
  });

  /* ------------------------------------------------------------ sharing */
  r.get('/api/projects/:id/shares', async (c) => {
    const { p } = await access(c, 'manage');
    const base = cfg.publicUrl || `${c.req.headers['x-forwarded-proto'] ?? 'http'}://${c.req.headers.host}`;
    return { shares: (await store.listShares(p.id)).map((s) => ({ ...s, url: `${base}/?share=${s.token}` })), members: await store.listMembers(p.id) };
  });
  r.post('/api/projects/:id/shares', async (c) => {
    const uid = need(c); const { p } = await access(c, 'manage');
    const st = await settings();
    const fl = await flagsFor(uid);
    if (!fl.shareLinks) throw featureOff('Share links are disabled by the administrator');
    if (cfg.smtpUrl && st.security.requireVerifiedEmailForShare && fl.emailVerification) {
      const sharer = await store.getUserById(uid);
      if (sharer && !isGuestEmail(sharer.email) && !sharer.verifiedAt)
        throw new HttpError(403, 'Verify your email first — check your inbox or resend the verification mail from the Account dialog');
    }
    const b = await json<{ role?: string; expiresInDays?: number }>(c);
    const role = b.role === 'edit' && fl.shareEditLinks ? 'edit' : 'view';
    if (st.limits.maxShareLinksPerProject > 0) {
      const existingLinks = await store.listShares(p.id);
      if (existingLinks.length >= st.limits.maxShareLinksPerProject)
        throw new HttpError(403, `This project already has ${existingLinks.length} share links (limit ${st.limits.maxShareLinksPerProject}) — revoke one first`);
    }
    const maxDays = st.limits.shareLinkMaxDays > 0 ? Math.min(365, st.limits.shareLinkMaxDays) : 365;
    let days = typeof b.expiresInDays === 'number' && b.expiresInDays > 0 ? Math.min(maxDays, b.expiresInDays) : null;
    if (days === null && st.limits.shareLinkMaxDays > 0) days = maxDays; // permanent links not allowed
    const s = { id: newId('s_'), projectId: p.id, token: newToken(24), role, createdBy: uid, expiresAt: days ? now() + days * 86400e3 : null, createdAt: now() } as const;
    await store.createShare(s);
    await audit(c, 'share.create', p.name, { project: p.id, role, expiresAt: s.expiresAt ? new Date(s.expiresAt).toISOString() : null });
    const base = cfg.publicUrl || `${c.req.headers['x-forwarded-proto'] ?? 'http'}://${c.req.headers.host}`;
    return new Reply(201, { ...s, url: `${base}/?share=${s.token}` });
  });
  /** Email invite: creates a share link and mails it to the recipient. */
  r.post('/api/projects/:id/invite', async (c) => {
    const uid = need(c); const { p } = await access(c, 'manage');
    { const fl = await flagsFor(uid);
      if (!fl.invites || !fl.shareLinks) throw featureOff('Email invites are disabled by the administrator'); }
    const sender = await store.getUserById(uid);
    if (!sender) throw new HttpError(401, 'Sign in again');
    if (cfg.smtpUrl && (await settings()).security.requireVerifiedEmailForShare && (await flags()).emailVerification && !isGuestEmail(sender.email) && !sender.verifiedAt)
      throw new HttpError(403, 'Verify your email first — check your inbox or resend the verification mail from the Account dialog');
    const b = await json<{ email?: string; role?: string; message?: string }>(c);
    const email = String(b.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address', { field: 'email' });
    await rateLimit('invite:' + uid, 20, 3600);
    const role = b.role === 'edit' ? 'edit' : 'view';
    const share = { id: newId('s_'), projectId: p.id, token: newToken(24), role, createdBy: uid, expiresAt: now() + 30 * 86400e3, createdAt: now() } as const;
    await store.createShare(share);
    const base = cfg.publicUrl || `${c.req.headers['x-forwarded-proto'] ?? 'http'}://${c.req.headers.host}`;
    const url = `${base}/?share=${share.token}`;
    const note = typeof b.message === 'string' && b.message.trim() ? `\n\n"${b.message.trim().slice(0, 500)}"\n` : '\n';
    try {
      await mailer.send(email, `${sender.name} shared "${p.name}" with you`,
        `${sender.name} (${isGuestEmail(sender.email) ? 'guest' : sender.email}) invited you to ${role === 'edit' ? 'edit' : 'view'} the diagram "${p.name}" in Iso Draw Studio.${note}\nOpen it here (link valid for 30 days):\n\n${url}\n`);
    } catch (e) {
      await store.deleteShare(p.id, share.id).catch(() => undefined);
      console.error('[mail] invite failed:', (e as Error).message);
      throw new HttpError(502, 'Could not send the invite email — ask the server admin to check SMTP_URL');
    }
    await audit(c, 'share.invite', email, { project: p.id, name: p.name, role });
    return new Reply(201, { ok: true, url, role, delivery: mailer.kind });
  });
  r.delete('/api/projects/:id/shares/:sid', async (c) => {
    const { p } = await access(c, 'manage');
    if (!(await store.deleteShare(p.id, c.params.sid))) throw new HttpError(404, 'Link not found');
    await audit(c, 'share.revoke', p.name, { project: p.id, links: 1 });
    return { ok: true };
  });
  /* v1.38: Claude Desktop (MCP) working on diagrams, watched live (mcp/service.ts, routes/mcp.ts) */
  const mcpEnabled = async (userId: string) => !!cfg.collab && (await flagsFor(userId)).mcp !== false;
  const mcp = createMcpService({
    store, now, collab: cfg.collab!,
    emit: (e) => cfg.mcpEmit?.(e),
    roleOf: async (projectId, userId) => { const p = await loadProject(projectId); return p && p.deletedAt === null ? roleOf(p, userId) : null; },
    lockedPages: async (projectId, userId, role) => lockedFor({ id: projectId }, userId, role),
    shapeAllowed: async (userId) => {
      const st = await settings(), ov = await userOverrides(userId);
      return shapeChecker({ enabled: st.shapes.enabled, off: st.shapes.off, layers: shapeLayers(ov.groups, ov.personal) });
    },
    busyIds: (projectId, userId) => cfg.mcpBusy?.(projectId, userId) ?? new Map(),
    snapshot: async (projectId, userId, label) => {
      const p = await loadProject(projectId);
      if (!p || !cfg.collab || !flattenFeatures((await settings()).features).versions) return null;
      const id = newId('v_');
      await store.createVersion({ id, projectId, version: p.version, label, data: await cfg.collab.read(projectId), authorId: userId, createdAt: now() });
      return id;
    },
    versionData: async (projectId, versionId) => ((await store.getVersion(projectId, versionId))?.data ?? null) as never,
    projectName: async (projectId) => (await loadProject(projectId))?.name ?? null,
    listProjects: async (userId) => {
      const out: { id: string; name: string; updatedAt: number; role: string }[] = [];
      // v1.39.3: the role from the list itself, as GET /api/projects does — it loaded every project (200 reads)
      const managers = (await flagsFor(userId)).projectManagers !== false;
      for (const p of (await store.listProjects(userId, false)).slice(0, 200)) {
        const granted = effectiveRole(p, userId, p.facts, managers);
        const role = granted && p.roomLocked ? 'view' : granted;
        if (role) out.push({ id: p.id, name: p.name, updatedAt: p.updatedAt, role });
      }
      return out;
    },
    // v1.39.3: create_project — the same rules as POST /api/projects (account limits, first version)
    createProject: async (userId, name, pageName) => {
      const maxP = await limitFor(userId, 'maxProjects');
      if (maxP > 0 && (await store.userUsage(userId)).projects >= maxP) throw new ToolError(`Project limit reached (${maxP} per account) — ask the person to delete an old project`, 'forbidden');
      const id = 'd-' + randomUUID();
      const page = createMcpPage(pageName);
      const data = { id, name: cleanName(name), pages: [page], assets: {} };
      const { pages } = validDoc(data);
      const t = now();
      const p: ProjectRow = { id, ownerId: userId, name: cleanName(name), data, pages, version: 1, createdAt: t, updatedAt: t, updatedBy: userId, deletedAt: null, groupId: null, groupRole: (await settings()).sharing.teamDefaultRole };
      await store.createProject(p);
      await snapshot(p, data, 1, 'Created', userId);
      await invalidate(p);
      void quotaWatch(userId);
      return { projectId: id, pageId: String(page.id), name: p.name };
    },
    enabled: async () => !!cfg.collab
  });
  registerMcp({ r, mcp, json, rateLimit, enabled: mcpEnabled,
    need: async (c) => { const u = await store.getUserById(need(c)); if (!u) throw new HttpError(401, 'Sign in required'); return u; },
    mcpUser: async (c) => {
      if (!c.mcpTokenId || !c.userId) throw new HttpError(401, 'Use a personal MCP token (Authorization: Bearer imcp_…)', { code: 'bad_token' });
      const u = await store.getUserById(c.userId);
      if (!u || !(await mcpEnabled(u.id))) throw new HttpError(403, 'Claude Desktop (MCP) is turned off by the administrator', { code: 'disabled' });
      return u;
    } });
  // retention: a month of activity
  const mcpPrune = setInterval(() => { void store.pruneMcpActions(now() - 30 * 86400e3).catch(() => undefined); }, 6 * 3600e3); mcpPrune.unref?.();

  /* v1.24: people, groups, team projects, page locks (routes/sharing.ts) */
  const sharing = registerSharing({ r, store, cache, now, json, need, access, flagsFor, flags, settings, audit, rateLimit, mailer, appOrigin,
    isGuestEmail, isAdminUser, featureOff, invalidate, notifyUsers, roleOf,
    accessChanged: (ids) => live({ kind: 'projects', ids, shares: true }) });

  /** Open a share link. View links work signed out; signing in adds the project to "Shared with me". */
  r.get('/api/share/:token', async (c) => {
    if (!c.userId && accessMode(await settings()) === 'account') throw new HttpError(401, 'Sign in required', { code: 'authentication_required' });
    if (!c.userId && c.cookies[COOKIE]) throw new HttpError(401, 'This session is no longer valid — sign in again', { code: 'session_revoked' });
    await rateLimit('share:' + c.ip, 120, 60);
    const s = await store.getShareByToken(c.params.token);
    if (!s) throw new HttpError(404, 'This link does not exist or was revoked');
    // switching share links off also stops links that were already handed out
    { const fl = await flags();
      if (!fl.shareLinks || (s.role === 'edit' && !fl.shareEditLinks)) throw featureOff('Share links are disabled by the administrator'); }
    if (s.expiresAt !== null && s.expiresAt < now()) throw new HttpError(410, 'This link has expired');
    const found = await loadProject(s.projectId);
    if (!found || found.deletedAt !== null) throw new HttpError(404, 'This project is no longer available');
    // ?lite=1: a signed-in browser that will download the live state (/state) needs no JSON copy
    const lite = c.query.get('lite') === '1' && !!c.userId;
    const p = lite ? found : await fresh(found);
    const locked = await store.isRoomLocked(p.id);
    let role: Role = s.role;
    if (c.userId) {
      // v1.24: someone who already has as much (owner, team, a group, a manager) keeps what they have
      const own = await roleOf(p, c.userId, true);
      if (!own || ROLE_RANK[own] < ROLE_RANK[s.role]) { await store.addMember(p.id, c.userId, s.role); await cache.del('list:' + c.userId); }
      role = (await roleOf(p, c.userId)) ?? s.role;
    }
    return { id: p.id, name: p.name, ...(lite ? {} : { data: p.data }), version: p.version, updatedAt: p.updatedAt, role: c.userId && !locked ? role : 'view', linkRole: locked ? 'view' : s.role, roomLocked: locked, signedIn: !!c.userId };
  });

  /* ------------------------------------------------------------ static frontend (optional) */
  const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon', '.map': 'application/json' };
  /* ------------------------------------------------------------- metrics */
  const metrics = { startedAt: Date.now(), requests: 0, errors: 0, totalMs: 0 };
  r.get('/api/metrics', async (c) => {
    const token = typeof c.req.headers['x-metrics-token'] === 'string' ? c.req.headers['x-metrics-token']
      : new URL(c.req.url ?? '/', 'http://x').searchParams.get('token');
    let allowed = !!cfg.metricsToken && token === cfg.metricsToken;
    if (!allowed && c.userId) {
      const u = await store.getUserById(c.userId);
      allowed = !!u && isAdminUser(u);
    }
    if (!allowed) throw new HttpError(403, 'Metrics need an admin session or the METRICS_TOKEN header');
    const stats = await store.adminStats();
    const presence = cfg.presenceStats?.() ?? { rooms: 0, connections: 0 };
    const mem = process.memoryUsage();
    const body = {
      uptimeSec: Math.round((Date.now() - metrics.startedAt) / 1000),
      requests: metrics.requests, errors5xx: metrics.errors,
      avgResponseMs: metrics.requests ? Math.round(metrics.totalMs / metrics.requests) : 0,
      presence, liveRooms: cfg.collab?.stats() ?? { rooms: 0, editors: 0 }, users: stats.users, guests: stats.guests, projects: stats.projects,
      dataBytes: stats.bytes, sessions: stats.sessions, rssBytes: mem.rss, heapUsedBytes: mem.heapUsed
    };
    const wantsProm = new URL(c.req.url ?? '/', 'http://x').searchParams.get('format') === 'prometheus';
    if (!wantsProm) return body;
    const flat: Record<string, number> = {
      isodraw_uptime_seconds: body.uptimeSec, isodraw_requests_total: body.requests, isodraw_errors_5xx_total: body.errors5xx,
      isodraw_response_ms_avg: body.avgResponseMs, isodraw_presence_connections: presence.connections, isodraw_presence_rooms: presence.rooms,
      isodraw_live_rooms: body.liveRooms.rooms, isodraw_live_editors: body.liveRooms.editors,
      isodraw_users: body.users, isodraw_guests: body.guests, isodraw_projects: body.projects,
      isodraw_data_bytes: body.dataBytes, isodraw_sessions: body.sessions, isodraw_rss_bytes: body.rssBytes
    };
    return new Reply(200, Object.entries(flat).map(([k, v]) => `# TYPE ${k} gauge\n${k} ${v}`).join('\n') + '\n', { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
  });

  /* ------------------------------------------------------------------ AI */
  /** One AI request of this person: the admin's hourly and monthly limits, the admin's model, and a
   *  usage row (tokens) written when it ends. */
  const aiFor = async (uid: string, kind: string) => {
    const st = await settings();
    await rateLimit('ai:' + uid, st.ai.perHour, 3600);
    const cap = await limitFor(uid, 'aiPerMonth');
    const t = new Date(now()), monthStart = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1);
    if (cap > 0 && await store.aiRequestsSince(uid, monthStart) >= cap)
      throw new HttpError(429, `You have used this month's ${cap} AI requests — ask an administrator for more`, { code: 'ai_quota', limit: cap });
    let usage = { model: st.ai.model || cfg.ai!.model || '', input: 0, output: 0 };
    const aiCfg: AiConfig = { ...cfg.ai!, ...(st.ai.model ? { model: st.ai.model } : {}), onUsage: (u) => { usage = u; } };
    return { cfg: aiCfg, done: async (ok: boolean) => { try { await store.addAiUsage({ userId: uid, at: now(), kind, model: usage.model, inputTokens: usage.input, outputTokens: usage.output, ok }); } catch (e) { console.error('[ai] usage', (e as Error).message); } } };
  };
  r.get('/api/ai/status', async () => ({ enabled: !!cfg.ai?.apiKey && (await flags()).diagramGeneration, provider: cfg.ai?.provider }));
  r.post('/api/ai/diagram', async (c) => {
    const uid = need(c);
    if (!(await flagsFor(c.userId)).diagramGeneration) throw featureOff('AI diagram generation is disabled by the administrator');
    if (!cfg.ai?.apiKey) throw new HttpError(503, 'AI is not configured on this server — set AI_API_KEY (and optionally AI_PROVIDER/AI_MODEL) in .env');
    const ai = await aiFor(uid, 'diagram');
    const b = await json<{ prompt?: string }>(c);
    const prompt = String(b.prompt ?? '').trim();
    if (prompt.length < 4) throw new HttpError(400, 'Describe the diagram in a sentence or two', { field: 'prompt' });
    if (prompt.length > 2000) throw new HttpError(400, 'Keep the description under 2000 characters', { field: 'prompt' });
    try {
      const mermaid = await generateMermaid(ai.cfg, prompt);
      await ai.done(true);
      return { mermaid };
    } catch (e) { await ai.done(false); throw new HttpError(502, (e as Error).message); }
  });
  // database pages: the schema revised by the model ("add audit columns to every table")
  r.post('/api/ai/dbml', async (c) => {
    const uid = need(c);
    if (!(await flagsFor(c.userId)).schemaAssistant) throw featureOff('The schema assistant is disabled by the administrator');
    if (!cfg.ai?.apiKey) throw new HttpError(503, 'AI is not configured on this server — set AI_API_KEY (and optionally AI_PROVIDER/AI_MODEL) in .env');
    const ai = await aiFor(uid, 'schema');
    const b = await json<{ prompt?: string; dbml?: string }>(c);
    const prompt = String(b.prompt ?? '').trim(), dbml = String(b.dbml ?? '');
    if (prompt.length < 4) throw new HttpError(400, 'Describe the change in a sentence or two', { field: 'prompt' });
    if (prompt.length > 2000) throw new HttpError(400, 'Keep the request under 2000 characters', { field: 'prompt' });
    if (dbml.length > 120_000) throw new HttpError(413, 'The schema is too large for the assistant (120 000 characters at most)', { field: 'dbml' });
    try {
      const out = await reviseDbml(ai.cfg, prompt, dbml);
      await ai.done(true);
      return { dbml: out };
    } catch (e) { await ai.done(false); throw new HttpError(502, (e as Error).message); }
  });

  /* --------------------------------------------------------------- admin */
  const monitor = new AdminMonitor();
  const changes = new AdminChanges(domains => {
    const message = JSON.stringify({ from: instance, domains });
    if (cfg.adminBus) cfg.adminBus.publish('admin_changes', message);
    else void cache.publish('admin_changes', message).catch(() => undefined);
  });
  const receiveChanges = (raw: string) => { try {
    const m = JSON.parse(raw) as { from: string; domains: AdminDomain[] };
    if (m.from !== instance && Array.isArray(m.domains)) changes.receive(m.domains.filter(d => ADMIN_DOMAINS.includes(d)));
  } catch { /* malformed bus message */ } };
  if (cfg.adminBus) {
    cfg.adminBus.subscribe('admin_changes', receiveChanges);
    cfg.adminBus.onReconnect(() => changes.receive([...ADMIN_DOMAINS]));
  } else void cache.subscribe('admin_changes', receiveChanges).catch(() => undefined);
  watchAdminWrites(baseStore, domains => changes.enqueue(domains));
  const setMembers = baseStore.setGroupMembers.bind(baseStore), deleteGroup = baseStore.deleteGroup.bind(baseStore);
  baseStore.setGroupMembers = async (id, members) => {
    const locked = (await baseStore.getGroup(id))?.locked;
    const before = locked ? await baseStore.groupMembers(id) : [];
    await setMembers(id, members);
    if (locked || (await baseStore.getGroup(id))?.locked) await groupStateChanged([...before.map(m => m.userId), ...members.map(m => m.userId)]).catch(() => undefined);
  };
  baseStore.deleteGroup = async id => {
    const before = (await baseStore.getGroup(id))?.locked ? await baseStore.groupMembers(id) : [];
    await deleteGroup(id);
    if (before.length) await groupStateChanged(before.map(m => m.userId)).catch(() => undefined);
  };
  const monitorStats = sharedSample(() => store.adminStats(), 3000);
  changes.subscribe(domains => {
    if (domains.includes('stats')) monitor.refreshSoon('stats');
    if (domains.includes('rooms')) monitor.refreshSoon('rooms');
    if (domains.includes('signins')) monitor.refreshSoon('signins');
    if (domains.includes('clientErrors')) monitor.refreshSoon('clientErrors');
  });
  const { needAdmin } = registerAdminRoutes({ monitor, stats: monitorStats, r, store, cache, cfg, now, json, need, isGuestEmail, admins, settings, flags, instance, pushConfig, bust, envAdmin, isAdminUser, staffRole, audit, publicUser, signOutEverywhere, accountStateChanged, groupStateChanged, invalidate,
    accessChanged: (ids) => live({ kind: 'projects', ids, shares: true }),
    setSettings: (s) => { settingsCached = s; settingsAt = now(); } });
  registerAdminOps({ monitor, stats: monitorStats, r, store, cache, cfg, now, json, needAdmin, audit, settings, bust, publicUser, isAdminUser, staffRole, invalidate, signOutEverywhere, accountStateChanged, userOverrides, limitFor, mailer, appOrigin, live,
    setSettings: (s) => { settingsCached = s; settingsAt = now(); },
    cacheKind: cache.kind ?? 'memory', version: appVersion(cfg.staticDir), startedAt: now(), secrets: () => store.secretsReport() });
  // live editing asks these on every update (no awaiting there)
  cfg.maintenanceNow = () => maintenanceActive(settingsCached.maintenance, now());
  cfg.isAdminAccount = isAdminUser;
  cfg.projectAccess = async (projectId, userId) => {
    const p = await store.getProject(projectId);
    if (!p || p.deletedAt !== null) return null;
    const role = await roleOf(p, userId);
    return { role, lockedPages: await lockedFor(p, userId, role) };
  };
  // background jobs: automatic backups, LDAP clean-up, alerts (Admin → Backup / Sign-in / Alerts)
  const ops = createOps({ store, cache, mailer, settings, now, backupDir: cfg.backupDir ?? 'backups', flush: async () => { await cfg.collab?.flushAll(); },
    signOutEverywhere, isEnvAdmin: envAdmin, appName: async () => (await settings()).branding.appName, publicUrl: cfg.publicUrl });
  opsRef = ops;
  registerAdminJobs({ r, ops, json, needAdmin, audit, secrets: () => store.secretsReport(), backupDir: cfg.backupDir ?? 'backups' });
  /* v1.22: webhooks + SIEM, server registry, live rooms, broadcasts, data exports, integrations, SCIM */
  sink = createEventSink({ store, box, now, settings });
  const beat = startInstanceBeat({ cache, id: instance, version: appVersion(cfg.staticDir), startedAt: now(), now, collab: () => cfg.collab, presence: () => cfg.presenceStats?.(),
    counters: () => ({ requests: metrics.requests, errors5xx: metrics.errors }) });
  registerAdminMore({ monitor, stats: monitorStats, r, store, cache, cfg, now, json, needAdmin, audit, settings, publicUser, mailer, appOrigin, notifyUsers, rateLimit, isGuestEmail, fresh,
    instances: () => listInstances(cache, beat.now()), invalidate, accessChanged: (ids, roomLocked) => live({ kind: 'projects', ids, shares: true, roomLocked }), dbKind: cfg.collab ? 'live' : 'rest' });
  registerIntegrations({ r, store, cache, now, json, needAdmin, audit, settings, sink: sink!, box, publicUrl: cfg.publicUrl, appOrigin });
  registerScim({ r, store, cache, now, json, audit, settings, isGuestEmail, signOutEverywhere, bust, envAdmin, staffRole });
  registerOrgRoutes({ r, store, now, json, need, needAdmin, access, audit, rateLimit, mailer, appOrigin, notifyUsers,
    isAdmin: async (id) => { const u = await store.getUserById(id); return !!u && isAdminUser(u); },
    // every open tab re-reads /api/config, sees the new orgAt stamp and reloads the list
    orgChanged: () => { void cache.set('org:stamp', String(now()), 365 * 86400).then(() => bust({ kind: 'settings' })); },
    maxAssetBytes: Math.min(cfg.maxBodyBytes, 8 * 1024 * 1024) });

  async function serveStatic(c: Ctx): Promise<boolean> {
    if (!cfg.staticDir || (c.method !== 'GET' && c.method !== 'HEAD')) return false;
    const root = resolve(cfg.staticDir);
    let file = resolve(join(root, normalize(decodeURIComponent(c.path))));
    if (!file.startsWith(root)) return false;
    let st = await stat(file).catch(() => null);
    if (!st || st.isDirectory()) { file = join(root, 'index.html'); st = await stat(file).catch(() => null); }
    if (!st) return false;
    const immutable = /\/assets\//.test(file);
    c.res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    if (c.method === 'HEAD') { c.res.end(); return true; }
    createReadStream(file).pipe(c.res);
    return true;
  }

  /** A session is never authenticated by a cached user ID. One indexed join checks account and expiry. */
  async function checkSession(h: string): Promise<{ userId?: string; suspendedId?: string; why?: SessionDenial }> {
    const row = await store.getSessionIdentity(h);
    const suspended = !!row && (row.disabled || (!!row.groupLocked && !envAdmin(row.email)));
    let why = sessionDenial(row, accessMode(await settings()), now(), !!row && envAdmin(row.email));
    if (why === 'revoked') {
      const reason = await cache.get('revoked:' + h).catch(() => null);
      if (reason === 'locked' || reason === 'idle') why = reason;
    }
    if (!row || (why && why !== 'locked') || row.expiresAt <= now()) return { why: why ?? 'revoked' };
    const idle = (await settings()).security.idleMinutes;
    if (idle > 0) {
      const seen = Number(await cache.get('seen:' + h)) || 0;
      if (seen && now() - seen > idle * 60e3) {
        await store.deleteSession(h); await cache.del('sess:' + h, 'seen:' + h);
        await cache.set('revoked:' + h, 'idle', 86400);
        live({ kind: 'signedOut', sh: h, why: 'idle' });
        return { why: 'idle' };
      }
    }
    if (suspended) return { why: 'suspended', suspendedId: row.userId };
    if (row.mustChangePassword && !(await cache.get('mcp:' + row.userId))) await cache.set('mcp:' + row.userId, '1', 90 * 86400);
    return { userId: row.userId };
  }
  cfg.sessionCheck = checkSession;
  async function sessionUserId(tok: string | undefined, c?: Ctx): Promise<string | undefined> {
    if (!tok) return undefined;
    const h = sha256(tok), result = await checkSession(h);
    if (!result.userId) {
      // Keep the stale cookie until successful authentication: deleting it here would permit auto-guest.
      if (c) c.res.setHeader('X-Isodraw-Signed-Out', result.why ?? 'revoked');
      return undefined;
    }
    if (c) {
      const idle = (await settings()).security.idleMinutes;
      if (idle > 0) {
        const seen = Number(await cache.get('seen:' + h)) || 0;
        if ((!seen || (c.method !== 'GET' && c.method !== 'HEAD')) && now() - seen > 20_000)
          await cache.set('seen:' + h, String(now()), Math.max(idle * 60 * 3, 86400));
      }
      if (!(await cache.get('touch:' + h))) { await cache.set('touch:' + h, '1', TTL.session); void store.touchSession(h, now()).catch(() => undefined); }
    }
    return result.userId;
  }

  /** v1.22 — an API token (Authorization: Bearer idt_…): who made it and what it may do. Cached a
   *  minute; revoking it drops the cached copy. The account behind it must still be staff. */
  async function tokenAuth(raw: string, c: Ctx): Promise<boolean> {
    const h = sha256(raw);
    let t: { id: string; name: string; scope: 'read' | 'admin' | 'scim'; createdBy: string | null; expiresAt: number | null; revokedAt: number | null } | null = null;
    const hit = await cache.get('tok:' + h);
    if (hit) t = JSON.parse(hit);
    else {
      const row = await store.getApiTokenByHash(h);
      if (row) { t = { id: row.id, name: row.name, scope: row.scope, createdBy: row.createdBy, expiresAt: row.expiresAt, revokedAt: row.revokedAt }; await cache.set('tok:' + h, JSON.stringify(t), 60); }
    }
    if (!t || t.revokedAt || !t.createdBy || (t.expiresAt && t.expiresAt <= now())) return false;
    const owner = await store.getUserById(t.createdBy);
    if (!owner || owner.disabled || !staffRole(owner) || (!envAdmin(owner.email) && await store.isGroupLockedForUser(owner.id))) return false;
    c.userId = owner.id; c.token = { id: t.id, name: t.name, scope: t.scope };
    if (!(await cache.get('toktouch:' + t.id))) { await cache.set('toktouch:' + t.id, '1', 60); void store.touchApiToken(t.id, now(), c.ip).catch(() => undefined); }
    return true;
  }

  /* ------------------------------------------------------------ dispatcher */
  const logRequests = process.env.LOG_REQUESTS !== 'false';
  const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https: ws: wss:; worker-src 'self' blob:; base-uri 'self'; form-action 'self'";
  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const startedAt = Date.now();
    // Embedded viewer (<iframe src="/?share=…&embed=1">): the app page may be framed by the sites the
    // admin allows (Security → Embedding); everything else stays unframeable.
    let frameAncestors = "'none'";
    if (!url.pathname.startsWith('/api/') && url.searchParams.get('embed') === '1' && url.searchParams.has('share')) {
      const sec = (await settings()).security;
      if (sec.allowEmbedding) frameAncestors = sec.embedOrigins || '*';
    }
    if (frameAncestors === "'none'") res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', frameAncestors === "'none'" ? 'same-origin' : 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (!cfg.disableCsp && !url.pathname.startsWith('/api/')) res.setHeader('Content-Security-Policy', CSP + '; frame-ancestors ' + frameAncestors);
    const origin = req.headers.origin;
    const corsOk = !!origin && cfg.allowedOrigins.includes(origin);
    if (corsOk) { res.setHeader('Access-Control-Allow-Origin', origin!); res.setHeader('Access-Control-Allow-Credentials', 'true'); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Expose-Headers', 'X-Isodraw-Version, X-Isodraw-Gen, X-Isodraw-Role, X-Isodraw-Name, X-Isodraw-Signed-Out, X-Isodraw-Locked, X-Isodraw-Room-Locked'); }
    if (req.method === 'OPTIONS') {
      if (corsOk) { res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With, If-None-Match'); res.setHeader('Access-Control-Max-Age', '600'); }
      return send(res, corsOk ? 204 : 403);
    }
    const c: Ctx = {
      req, res, method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, params: {},
      ip: (cfg.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '') || req.socket.remoteAddress || '?',
      cookies: parseCookies(req.headers.cookie),
      body: async <T>() => { const raw = await readBody(req, cfg.maxBodyBytes); return (raw ? JSON.parse(raw) : {}) as T; },
      text: () => readBody(req, cfg.maxBodyBytes)
    };
    const streaming = c.path === '/api/events' || c.path === '/api/admin/live';
    if (url.pathname.startsWith('/api/')) res.once('finish', () => {
      if (streaming && res.statusCode === 200) return; 
      metrics.requests += 1; metrics.totalMs += Date.now() - startedAt;
      if (res.statusCode >= 500) { metrics.errors += 1; opsRef?.countError('s'); }
      if (logRequests) console.log(`[api] ${req.method} ${url.pathname} → ${res.statusCode} ${Date.now() - startedAt}ms${c.userId ? ' user=' + c.userId : ''} ip=${c.ip}`);
    });
    // live config events: a long-lived text/event-stream; nothing personal is sent, so no sign-in needed
    if (c.method === 'GET' && c.path === '/api/events') {
      if (eventStreams.size >= 20_000) return send(res, 503, { error: 'Too many listeners' });
      const tok = c.cookies[COOKIE];
      const result: Awaited<ReturnType<typeof checkSession>> = tok ? await checkSession(sha256(tok)).catch(() => ({})) : {};
      const uid = result.userId ?? result.suspendedId;
      if (res.destroyed) return;
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      if (tok && !uid && !result.why) { res.end(); return; }
      if (tok && !uid) { res.end(sessionMessage('signedOut', result.why ?? 'revoked')); return; }
      res.write('retry: 5000\n\nevent: heartbeat\ndata: {}\n\n');
      eventStreams.set(res, { uid, sh: tok ? sha256(tok) : undefined, suspended: !!result.suspendedId });
      if (result.suspendedId) res.write(sessionMessage('signedOut', 'suspended'));
      else if (uid) res.write(sessionMessage('enabled')); // reconnect snapshot; client ignores if not suspended
      res.on('close', () => eventStreams.delete(res));
      if (res.destroyed) eventStreams.delete(res);
      else { metrics.requests++; metrics.totalMs += Date.now() - startedAt; }
      return;
    }
    try {
      if (!c.path.startsWith('/api/')) { if (await serveStatic(c)) return; return send(res, 404, { error: 'Not found' }); }
      // v1.22: API tokens (scripts, SCIM, monitoring) — no cookie, so no CSRF to guard against; only
      // the Admin API, SCIM and metrics accept them
      const bearer = /^Bearer\s+(idt_[A-Za-z0-9_-]{20,100})\s*$/.exec(String(req.headers.authorization ?? ''))?.[1];
      const mcpBearer = /^Bearer\s+(imcp_[A-Za-z0-9_-]{30,100})\s*$/.exec(String(req.headers.authorization ?? ''))?.[1];
      if (mcpBearer) {
        // v1.38: a personal MCP token (Claude Desktop) reaches the MCP server's own routes only
        if (!/^\/api\/mcp\/(session(\/[^/]+\/(ping|end))?|call)$/.test(c.path)) throw new HttpError(403, 'An MCP token works for the MCP routes only');
        const who = await mcp.tokenUser(mcpBearer);
        if (!who) throw new HttpError(401, 'This MCP token is unknown or revoked — make a new one in Iso Draw Studio (Account → Claude Desktop)', { code: 'bad_token' });
        if (await cache.get('mcp:' + who.user.id)) throw new HttpError(403, 'Choose a new password first — an administrator set a temporary one', { code: 'must_change_password' });
        c.userId = who.user.id; c.mcpTokenId = who.token.id;
        const ct = String(req.headers['content-type'] ?? '');
        if (c.method !== 'GET' && req.headers['content-length'] !== '0' && ct && !ct.startsWith('application/json')) throw new HttpError(415, 'Use application/json');
      } else if (bearer) {
        const scim = c.path.startsWith('/api/scim/');
        if (!(scim || c.path.startsWith('/api/admin/') || c.path === '/api/metrics')) throw new HttpError(403, 'API tokens work for /api/admin, /api/scim and /api/metrics only');
        if (!(await tokenAuth(bearer, c))) throw new HttpError(401, 'This API token is unknown, expired or revoked', { code: 'bad_token' });
        if (scim !== (c.token!.scope === 'scim')) throw new HttpError(403, scim ? 'Use a SCIM token for provisioning' : 'A SCIM token works for /api/scim only', { code: 'token_scope' });
        const ct = String(req.headers['content-type'] ?? '');
        const rawOk = c.path === '/api/admin/backup/restore' && /^application\/(octet-stream|gzip|x-gzip)\b/.test(ct); // v1.23: a backup file as it is
        if (c.method !== 'GET' && c.method !== 'HEAD' && req.headers['content-length'] !== '0' && ct && !/^application\/(scim\+)?json/.test(ct) && !rawOk) throw new HttpError(415, 'Use application/json');
      } else {
        // CSRF: state-changing calls must carry the custom header (cross-site forms cannot) and, when present, an allowed Origin
        // the SAML ACS is a form the identity provider's page posts here (cross-site by design): it is
        // protected by the signed response it carries and by InResponseTo, not by these checks
        if (c.method !== 'GET' && c.method !== 'HEAD' && c.path !== '/api/auth/saml/acs') {
          if (req.headers['x-requested-with'] !== 'isodraw') throw new HttpError(403, 'Missing X-Requested-With header');
          const host = req.headers.host;
          if (origin && !corsOk && new URL(origin).host !== host) throw new HttpError(403, 'Origin not allowed');
          const ct = String(req.headers['content-type'] ?? '');
          // a backup file is uploaded as it is (the custom header above already rules out cross-site forms)
          const rawOk = c.path === '/api/admin/backup/restore' && /^application\/(octet-stream|gzip|x-gzip)\b/.test(ct);
          if (req.headers['content-length'] !== '0' && ct && !ct.startsWith('application/json') && !rawOk) throw new HttpError(415, 'Use application/json');
        }
        // session (cache → DB)
        c.userId = await sessionUserId(c.cookies[COOKIE], c);
        // Guest-disabled / account mode and revoked cookies are enforced even on anonymous share routes.
        if (!c.userId && c.cookies[COOKIE] && !/^\/api\/(auth\/|config$|health$|branding\/|client-errors$)/.test(c.path))
          throw new HttpError(401, 'This session is no longer valid — sign in again', { code: 'session_revoked' });
        // an admin gave this person a temporary password: nothing else until they choose their own
        if (c.userId && !MUST_CHANGE_OPEN.test(c.path) && (await cache.get('mcp:' + c.userId)))
          throw new HttpError(403, 'Choose a new password first — an administrator set a temporary one', { code: 'must_change_password' });
      }
      // Dedicated, read-only admin stream. It uses the same authentication/role/IP/2FA rules as REST.
      if (c.method === 'GET' && c.path === '/api/admin/live') {
        if (c.token) throw new HttpError(403, 'Use a browser session for live monitoring');
        if (origin && !corsOk && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Origin not allowed');
        await needAdmin(c);
        const tok = c.cookies[COOKIE];
        if (!tok) throw new HttpError(401, 'Sign in required');
        const sh = sha256(tok);
        const topics = [...new Set((c.query.get('topics') ?? '').split(',').filter(Boolean))];
        if (!topics.length || topics.length > 6 || topics.some(t => t !== 'changes' && !monitor.has(t))) throw new HttpError(400, 'Unknown monitoring topics');
        if (adminStreamCount >= 500) throw new HttpError(503, 'Too many monitoring listeners');
        // Revalidate directly against the durable session and current permissions, not a stale session cache.
        const authorize = async () => {
          const session = await checkSession(sh);
          if (session.userId !== c.userId) throw new Error('Session ended');
          const user = await needAdmin(c);
          if (user.mustChangePassword) throw new Error('Password change required');
          const idle = (await settings()).security.idleMinutes;
          if (idle > 0) { const seen = Number(await cache.get('seen:' + sh)); if (seen && now() - seen > idle * 60000) throw new Error('Session idle'); }
        };
        await authorize();
        if (res.destroyed) return;
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
        metrics.requests++; metrics.totalMs += Date.now() - startedAt;
        adminStreamCount++;
        let closed = false, checking = false, checkedAt = Date.now();
        const unsub: (() => void)[] = [];
        const latest = new Map<string, MonitorFrame>();
        const changedDomains = new Set<AdminDomain>();
        const close = () => { if (closed) return; closed = true; adminStreamCount--; clearInterval(timer); for (const off of unsub) off(); adminStreams.delete(res); if (!res.destroyed) res.end(); };
        const write = (msg: string) => { if (closed) return; try { if (res.writableLength > 512 * 1024 || !res.write(msg)) { close(); res.destroy(); } } catch { close(); res.destroy(); } };
        const flush = async () => {
          if (closed || checking) return;
          checking = true;
          try {
            if (Date.now() - checkedAt >= 10000) { await authorize(); checkedAt = Date.now(); }
            if (closed) return;
            for (const frame of latest.values()) write('event: sample\ndata: ' + JSON.stringify(frame) + '\n\n');
            latest.clear();
            if (changedDomains.size) {
              const domains = [...changedDomains]; changedDomains.clear();
              write('event: change\ndata: ' + JSON.stringify({ domains }) + '\n\n');
            }
          } catch { write('event: denied\ndata: {}\n\n'); close(); }
          finally { checking = false; }
        };
        const timer = setInterval(() => { void flush(); write('event: heartbeat\ndata: {}\n\n'); }, 10000); timer.unref?.();
        adminStreams.set(res, { uid: c.userId!, sh, close });
        res.on('close', close);
        write('retry: 5000\n\nevent: heartbeat\ndata: {}\n\n');
        for (const topic of topics) {
          if (closed) break;
          const off = topic === 'changes' ? changes.subscribe(domains => { for (const d of domains) changedDomains.add(d); void flush(); }) : monitor.subscribe(topic, frame => { latest.set(topic, frame); void flush(); });
          if (closed) off(); else unsub.push(off);
        }
        // A reconnect has no replay guarantee: invalidate all visible reads once.
        if (topics.includes('changes')) { for (const d of ADMIN_DOMAINS) changedDomains.add(d); void flush(); }
        return;
      }
      const m = r.match(c.method, c.path);
      if (!m) throw new HttpError(404, 'Not found');
      if (m === 'method') throw new HttpError(405, 'Method not allowed');
      c.params = m.params;
      // maintenance: everyone can look, only admins can change things (and anyone can sign in / out)
      if (c.method !== 'GET' && c.method !== 'HEAD' && maintenanceActive((await settings()).maintenance, now()) && !MAINTENANCE_OPEN.test(c.path)) {
        const u = c.userId ? await store.getUserById(c.userId) : null;
        if (!u || !isAdminUser(u)) throw new HttpError(503, (await settings()).maintenance.message || 'Maintenance in progress — changes are paused for a moment', { code: 'maintenance' });
      }
      const out = await m.h(c);
      if (out instanceof Streamed) {
        // headers are out once the first byte is: a failure later can only cut the response short
        try { await sendStream(res, out); } catch (e) { if (!res.destroyed && (e as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('[api] stream', c.path, (e as Error).message); res.destroy(); }
        return;
      }
      if (out instanceof Reply) send(res, out.status, out.body, out.headers);
      else send(res, 200, out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) return send(res, e.status, { error: e.message, ...e.extra }, e.status === 429 ? { 'Retry-After': String(e.extra.retryAfter ?? 60) } : {});
      if (e instanceof SyntaxError) return send(res, 400, { error: 'Invalid JSON' });
      console.error('[api]', c.method, c.path, e);
      send(res, 500, { error: 'Server error' });
    }
  };
}
