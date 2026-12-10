/** App-wide settings an admin edits in the UI; stored as one JSON row in the DB.
 *
 *  Features form a TREE: groups with a master switch (`enabled`) and child
 *  switches for every single capability. A child is effective only when its
 *  group is on too — `flattenFeatures` computes the final flat map that the
 *  server enforces and every client reads from GET /api/config.
 *
 *  Env vars stay the infrastructure layer (keys, SMTP, OAuth ids); these flags
 *  decide which features are offered. Missing keys fall back to the defaults
 *  below, so adding a setting never needs a migration. */

export interface FeatureGroups {
  /** Tài khoản & đăng nhập */
  account: {
    enabled: boolean;
    signup: boolean;          // email + password registration
    guests: boolean;          // automatic guest accounts
    oauth: boolean;           // OAuth sign-in buttons (providers need env ids)
    passwordReset: boolean;   // forgot/reset password flow
    passwordChange: boolean;  // change password from the Account dialog
    emailVerification: boolean; // send/check verification mails (off ⇒ nobody is gated on it)
  };
  /** Chia sẻ & cộng tác */
  collaboration: {
    enabled: boolean;
    shareLinks: boolean;      // view links
    shareEditLinks: boolean;  // edit-role links (off ⇒ links are forced to view)
    invites: boolean;         // email invites (needs SMTP too)
    presence: boolean;        // live cursors / who's online
    coEditing: boolean;       // live document patches between editors
    comments: boolean;        // comment pins + threads
    activityFeed: boolean;    // the activity feed panel
    /** v1.24 — sharing inside the organisation (separate from links; older settings inherit the link switches) */
    shareUsers: boolean;      // add people (accounts) to a project
    shareUserEdit: boolean;   // people / groups may be given edit (off ⇒ view only)
    shareGroups: boolean;     // add a whole group to a project
    projectManagers: boolean; // the "Manage" role (add people, links, page locks); off ⇒ managers act as editors
    groupProjects: boolean;   // projects that belong to a group (team projects)
    pageLocks: boolean;       // per-page edit locks; off ⇒ locks are not enforced
    editorsShare: boolean;    // people with edit access may add others (up to edit); off by default
  };
  /** Phiên bản & dữ liệu */
  history: {
    enabled: boolean;
    versions: boolean;        // server-side version snapshots
    autoSnapshots: boolean;   // the automatic every-N-minutes snapshot
    trash: boolean;           // moving projects to trash / restoring (off ⇒ no deleting)
  };
  /** Vẽ & chỉnh sửa */
  editing: {
    enabled: boolean;
    templates: boolean;       // template gallery
    customShapes: boolean;    // SVG shape import + draw.io libraries
    scratchpad: boolean;      // personal scratchpad library
    autoLayout: boolean;      // Layout: hierarchical/tree/radial/…
    dataBindings: boolean;    // data snapshots + bound labels
    liveData: boolean;        // live data sources (polling URLs)
  };
  /** Trình chiếu & hoạt ảnh */
  presentation: {
    enabled: boolean;
    present: boolean;         // Present mode
    tour: boolean;            // tour stops + fly-through
    timeline: boolean;        // keyframe animation timeline
    simulation: boolean;      // v1.34: step-by-step simulation (its own switch; was part of timeline)
    connectorFlow: boolean;   // animated packets on connectors
    shapeEffects: boolean;    // ambient shape effects on the canvas
    videoExport: boolean;     // WebM tour export
  };
  /** AI */
  ai: {
    enabled: boolean;
    diagramGeneration: boolean; // draft diagrams from a prompt (needs AI_API_KEY)
    mcp: boolean;               // v1.38: Claude Desktop works on diagrams through MCP (personal tokens), watched live
  };
  /** Nhập & xuất */
  importExport: {
    enabled: boolean;
    importFiles: boolean;     // .vsdx/.gliffy/.drawio/Mermaid/CSV/SQL/compose/K8s
    exportImages: boolean;    // PNG / SVG / PDF
    exportHtml: boolean;      // interactive HTML viewer
    exportDrawio: boolean;    // .drawio file
    exportJson: boolean;      // project JSON
  };
  /** Inspector (bảng định dạng bên phải) */
  inspector: {
    enabled: boolean;
    styleTab: boolean;      // Style / Page tab
    textTab: boolean;
    arrangeTab: boolean;
    dataTab: boolean;       // the whole Data tab
    actionsTab: boolean;
    animateTab: boolean;
    componentsTab: boolean;
    issuesTab: boolean;
  };
  /** Giao diện & công cụ */
  interface: {
    enabled: boolean;
    mode3d: boolean;          // the 2D/3D switch (off ⇒ 2D only)
    minimap: boolean;
    rulers: boolean;
    commandPalette: boolean;  // Ctrl+K
    userGuide: boolean;       // guide + practice
  };
}

export interface AppSettings {
  branding: {
    appName: string;
    announcement: string;     // banner for every user; empty hides it
    announcementTone: 'info' | 'warn';
    /** Optional URL the banner links to. */
    announcementLink: string;
    /** May people close the banner? (a closed banner stays closed until its text changes) */
    announcementDismissible: boolean;
    /** v1.22: logo in the top bar and the sign-in dialog, browser-tab icon (data: URLs, served by
     *  /api/branding/…), the main button colour, links shown under the sign-in form, a sign-in note */
    logo: string; favicon: string; color: string; termsUrl: string; privacyUrl: string; signInNote: string;
  };
  features: FeatureGroups;
  /** The built-in shape library. `enabled` is the master switch for every library shape; `off`
   *  lists what is switched off for everyone: 'g:<group name>' for a whole library group or
   *  's:<shape type>' for one shape. Effective globally = enabled && group not off && shape not off.
   *  Per-user / per-group overrides (UserOverrides.shapes) can turn shapes on or off on top. */
  shapes: { enabled: boolean; off: string[] };
  /** The built-in templates (Templates dialog). `enabled` is the master switch; `off` lists
   *  'c:<category>' (architecture, flowchart, general, database) or 't:<template id>'. Same
   *  resolution as shapes: global master AND category AND template, then the group / user layers
   *  (UserOverrides.templates), which may also turn a template ON for some people. The Templates
   *  feature switch (features.editing.templates) stays the ceiling: off there, nobody sees any. */
  templates: { enabled: boolean; off: string[] };
  limits: {
    maxProjectsPerUser: number; // 0 = unlimited
    versionsKeep: number;
    /** v1.23: automatic versions older than a day are thinned (newest per day for 30 days, then per week) */
    versionsThin: boolean;
    shareLinkMaxDays: number;   // 0 = permanent links allowed
    maxPagesPerProject: number; // 1..500
    autoSnapshotMinutes: number; // 0 = off
    trashRetentionDays: number; // how long trashed projects are kept
    maxStorageMBPerUser: number; // 0 = unlimited
    sessionDays: number;        // sign-in session length
    maxShareLinksPerProject: number; // 0 = unlimited
    guestRetentionDays: number; // purge guest accounts idle longer than this; 0 = keep
    auditRetentionDays: number; // delete audit-log entries older than this; 0 = keep forever
    inactiveDays: number;       // Users → "inactive": no activity for this many days
    storageWarnPercent: number; // tell people when they reach this share of their storage (0 = never)
  };
  /** AI requests: per person per hour, per person per month (0 = no monthly cap; groups / users
   *  can get their own monthly cap), and the model to use ('' = AI_MODEL / the provider default). */
  ai: { perHour: number; perMonth: number; model: string };
  /** v1.24 — sharing rules (the switches are under features.collaboration):
   *  scope: who can be added — any account here, or only people who share a group with the person
   *  sharing (and only their own groups); admins are never limited.
   *  teamCreators: who may make a project for a group (or move one into it): its members, or only its managers.
   *  teamDefaultRole: what the members of a new team project get. */
  sharing: { scope: 'anyone' | 'groups'; teamCreators: 'members' | 'managers'; teamDefaultRole: 'view' | 'edit' };
  /** Maintenance: while active, people who are not admins can look but not change anything.
   *  startsAt / endsAt (ms, 0 = now / until switched off); before startsAt a notice counts down. */
  maintenance: { enabled: boolean; message: string; startsAt: number; endsAt: number };
  /** Company sign-in (OpenID Connect: Microsoft Entra ID, Keycloak, Okta …). The client secret never
   *  leaves the server (the Admin panel sees a mask). groupMap: a value of the groups claim → an
   *  app group; a claim value equal to a group's name also matches. syncGroups removes people from
   *  mapped groups their claims no longer list. enforce: only admins may still use a password. */
  /** Google / GitHub / Facebook sign-in set up here (a provider left empty falls back to its .env
   *  keys). Switching a provider off here turns it off even when .env has keys. */
  oauth: Record<'google' | 'github' | 'facebook', { enabled: boolean; clientId: string; clientSecret: string }>;
  /** LDAP / Active Directory: the person types their directory user name and password; the server
   *  finds them with the service account (bindDn) and checks the password by binding as them. */
  ldap: { enabled: boolean; name: string; url: string; startTls: boolean; verifyTls: boolean; bindDn: string; bindPassword: string;
    baseDn: string; userFilter: string; usernameLabel: string; emailAttr: string; nameAttr: string; emailDomain: string;
    groupsAttr: string; groupBaseDn: string; groupFilter: string; groupMap: { claim: string; groupId: string }[];
    syncGroups: boolean; autoCreate: boolean; enforce: boolean;
    /** every syncHours: lock people whose directory entry is gone or disabled (AD), sign them out */
    deprovision: boolean; syncHours: number };
  sso: { enabled: boolean; name: string; issuer: string; clientId: string; clientSecret: string; scopes: string; groupsClaim: string;
    groupMap: { claim: string; groupId: string }[]; syncGroups: boolean; autoCreate: boolean; enforce: boolean };
  security: {
    /** Git hosts the database code may be synced with ('' = any): "gitlab.mybank.vn github.com" */
    gitHosts: string;
    requireVerifiedEmailForShare: boolean;
    /** Comma-separated email domains allowed to register ('' = any). */
    allowedEmailDomains: string;
    /** Auth attempts allowed per IP per 15 minutes. */
    authRateLimitPer15m: number;
    /** Admins must turn on two-factor authentication before using the Admin panel. */
    require2faForAdmins: boolean;
    /** View links may be embedded in other sites (<iframe src="…?share=…&embed=1">). */
    allowEmbedding: boolean;
    /** Space-separated origins allowed to embed ('' = any site). */
    embedOrigins: string;
    /** Sign people out after this many minutes without any request (0 = only when the session ends). */
    idleMinutes: number;
    accessMode: 'public' | 'guest' | 'account';
    /** IPs / CIDR ranges allowed to use the Admin panel ('' = anywhere): "10.0.0.0/8 203.0.113.7" */
    adminIps: string;
    /** Rules for new passwords (sign-up, change, reset, set by an admin). */
    password: { minLength: number; mixedCase: boolean; digit: boolean; symbol: boolean };
  };
  /** SAML 2.0 company sign-in (ADFS, Entra ID, Okta, Keycloak …). The IdP certificate is public; this
   *  server does not sign its requests. Attributes name the e-mail / name / groups in the assertion. */
  saml: { enabled: boolean; name: string; entryPoint: string; idpIssuer: string; idpCert: string; spEntityId: string;
    emailAttr: string; nameAttr: string; groupsAttr: string; groupMap: { claim: string; groupId: string }[];
    syncGroups: boolean; autoCreate: boolean; enforce: boolean };
  /** Automatic backups: the same dump as Admin → Backup, gzip-compressed, to a folder under BACKUP_DIR
   *  or to S3-compatible storage (AWS S3, MinIO, Ceph …). Each one is read back and checked. */
  backup: { enabled: boolean; target: 'folder' | 's3'; folder: string;
    s3: { endpoint: string; region: string; bucket: string; prefix: string; accessKey: string; secretKey: string; pathStyle: boolean };
    everyHours: number; atHour: number; keep: number };
  /** Alerts to admins by e-mail and / or a Teams / Slack webhook when the server is unwell. */
  alerts: { enabled: boolean; emails: string; webhook: string; dbSlowMs: number; errorsPer10m: number; backupFailed: boolean; cooldownMinutes: number };
  /** v1.22: every audit entry copied to a SIEM (syslog over UDP / TCP / TLS, or an HTTP collector such as
   *  Splunk HEC, Elastic, Graylog); SCIM 2.0 provisioning from Entra ID / Okta / Keycloak. */
  integrations: {
    siem: { enabled: boolean; kind: 'syslog' | 'http'; host: string; port: number; protocol: 'udp' | 'tcp' | 'tls'; url: string; authHeader: string;
      /** audit categories to send ('user', 'auth', 'project' …); empty = everything */
      categories: string[] };
    scim: { enabled: boolean; onDelete: 'lock' | 'delete'; defaultGroupId: string };
  };
  defaults: {
    language: 'auto' | 'en' | 'vi';
    theme: 'auto' | 'paper' | 'dark' | 'contrast';
    /** 3D art style for users who never picked one. */
    artStyle: 'auto' | 'paper' | 'anime';
    /** Canvas grid default for users who never changed it. */
    grid: 'auto' | 'on' | 'off';
    /** Snap-to-grid default. */
    snap: 'auto' | 'on' | 'off';
  };
}

const allOn = <T extends Record<string, boolean>>(t: T): T => t;

export const DEFAULT_SETTINGS: AppSettings = {
  branding: { appName: 'Iso Draw Studio', announcement: '', announcementTone: 'info', announcementLink: '', announcementDismissible: true,
    logo: '', favicon: '', color: '', termsUrl: '', privacyUrl: '', signInNote: '' },
  features: {
    account: allOn({ enabled: true, signup: true, guests: true, oauth: true, passwordReset: true, passwordChange: true, emailVerification: true }),
    collaboration: { ...allOn({ enabled: true, shareLinks: true, shareEditLinks: true, invites: true, presence: true, coEditing: true, comments: true, activityFeed: true,
      shareUsers: true, shareUserEdit: true, shareGroups: true, projectManagers: true, groupProjects: true, pageLocks: true }), editorsShare: false },
    history: allOn({ enabled: true, versions: true, autoSnapshots: true, trash: true }),
    editing: allOn({ enabled: true, templates: true, customShapes: true, scratchpad: true, autoLayout: true, dataBindings: true, liveData: true }),
    presentation: allOn({ enabled: true, present: true, tour: true, timeline: true, simulation: true, connectorFlow: true, shapeEffects: true, videoExport: true }),
    ai: allOn({ enabled: true, diagramGeneration: true, schemaAssistant: true, mcp: true }),
    importExport: allOn({ enabled: true, importFiles: true, exportImages: true, exportHtml: true, exportDrawio: true, exportJson: true, gitSync: true }),
    inspector: allOn({ enabled: true, styleTab: true, textTab: true, arrangeTab: true, dataTab: true, actionsTab: true, animateTab: true, componentsTab: true, issuesTab: true }),
    interface: allOn({ enabled: true, mode3d: true, minimap: true, rulers: true, commandPalette: true, userGuide: true }),
  },
  shapes: { enabled: true, off: [] },
  templates: { enabled: true, off: [] },
  ai: { perHour: 20, perMonth: 0, model: '' },
  maintenance: { enabled: false, message: '', startsAt: 0, endsAt: 0 },
  oauth: { google: { enabled: true, clientId: '', clientSecret: '' }, github: { enabled: true, clientId: '', clientSecret: '' }, facebook: { enabled: true, clientId: '', clientSecret: '' } },
  ldap: { enabled: false, name: 'Active Directory', url: '', startTls: false, verifyTls: true, bindDn: '', bindPassword: '', baseDn: '',
    userFilter: '(|(sAMAccountName={username})(uid={username})(userPrincipalName={username})(mail={username}))', usernameLabel: 'Username',
    emailAttr: 'mail', nameAttr: 'displayName', emailDomain: '', groupsAttr: 'memberOf', groupBaseDn: '', groupFilter: '(|(member={dn})(uniqueMember={dn})(memberUid={username}))',
    groupMap: [], syncGroups: false, autoCreate: true, enforce: false, deprovision: false, syncHours: 6 },
  sso: { enabled: false, name: 'Microsoft', issuer: '', clientId: '', clientSecret: '', scopes: 'openid email profile', groupsClaim: 'groups', groupMap: [], syncGroups: false, autoCreate: true, enforce: false },
  sharing: { scope: 'anyone', teamCreators: 'members', teamDefaultRole: 'edit' },
  limits: { maxProjectsPerUser: 0, versionsKeep: 100, versionsThin: true, shareLinkMaxDays: 0, maxPagesPerProject: 500, autoSnapshotMinutes: 10, trashRetentionDays: 30, maxStorageMBPerUser: 0, sessionDays: 30, maxShareLinksPerProject: 0, guestRetentionDays: 0, auditRetentionDays: 365, inactiveDays: 90, storageWarnPercent: 80 },
  security: { gitHosts: '', requireVerifiedEmailForShare: true, allowedEmailDomains: '', authRateLimitPer15m: 30, require2faForAdmins: false, allowEmbedding: true, embedOrigins: '',
    idleMinutes: 0, accessMode: 'guest', adminIps: '', password: { minLength: 8, mixedCase: false, digit: true, symbol: false } },
  saml: { enabled: false, name: 'SAML', entryPoint: '', idpIssuer: '', idpCert: '', spEntityId: '', emailAttr: 'email', nameAttr: 'displayName', groupsAttr: 'groups',
    groupMap: [], syncGroups: false, autoCreate: true, enforce: false },
  backup: { enabled: false, target: 'folder', folder: '', s3: { endpoint: '', region: 'us-east-1', bucket: '', prefix: 'isodraw/', accessKey: '', secretKey: '', pathStyle: true },
    everyHours: 24, atHour: 2, keep: 14 },
  alerts: { enabled: false, emails: '', webhook: '', dbSlowMs: 800, errorsPer10m: 30, backupFailed: true, cooldownMinutes: 30 },
  integrations: {
    siem: { enabled: false, kind: 'syslog', host: '', port: 514, protocol: 'udp', url: '', authHeader: '', categories: [] },
    scim: { enabled: false, onDelete: 'lock', defaultGroupId: '' },
  },
  defaults: { language: 'auto', theme: 'auto', artStyle: 'auto', grid: 'auto', snap: 'auto' },
};

/** The flat, effective feature map: child AND its group's master switch. */
export type FlatFeatures = {
  [G in keyof FeatureGroups]: { [K in Exclude<keyof FeatureGroups[G], 'enabled'> & string]: boolean }
}[keyof FeatureGroups];

export function flattenFeatures(f: FeatureGroups): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const g of Object.keys(f) as (keyof FeatureGroups)[]) {
    const group = f[g] as unknown as Record<string, boolean>;
    for (const k of Object.keys(group)) {
      if (k === 'enabled') continue;
      out[k] = !!group.enabled && !!group[k];
    }
  }
  return out;
}

type Dict = Record<string, unknown>;
const isObj = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);

/** Deep-merge stored values over the defaults; unknown keys are dropped. */
export function mergeSettings(stored: unknown): AppSettings {
  const walk = (def: Dict, over: unknown): Dict => {
    const out: Dict = {};
    for (const k of Object.keys(def)) {
      const d = def[k], o = isObj(over) ? over[k] : undefined;
      if (isObj(d)) out[k] = walk(d, o);
      else if (typeof o === typeof d && o !== undefined && o !== null) out[k] = o;
      else out[k] = d;
    }
    return out;
  };
  const out = walk(DEFAULT_SETTINGS as unknown as Dict, stored) as unknown as AppSettings;
  // v1.24: sharing with people used to follow the link switches — settings saved before keep that decision
  const was = isObj(stored) && isObj(stored.features) && isObj(stored.features.collaboration) ? stored.features.collaboration : null;
  if (was) for (const [key, from] of Object.entries(INHERITED)) if (!(key in was)) (out.features.collaboration as unknown as Dict)[key] = (out.features.collaboration as unknown as Dict)[from];
  return out;
}
/** v1.24 switches that take their value from an older one until an admin sets them */
const INHERITED: Record<string, string> = { shareUsers: 'shareLinks', shareUserEdit: 'shareEditLinks' };

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

/** Validate an admin's PUT body into a safe, complete settings object. */
export function sanitizeSettings(input: unknown): AppSettings {
  const s = mergeSettings(input);
  s.branding.appName = s.branding.appName.trim().slice(0, 60) || DEFAULT_SETTINGS.branding.appName;
  s.branding.announcement = s.branding.announcement.trim().slice(0, 300);
  if (s.branding.announcementTone !== 'warn') s.branding.announcementTone = 'info';
  s.branding.announcementDismissible = s.branding.announcementDismissible !== false;
  s.limits.maxProjectsPerUser = clamp(s.limits.maxProjectsPerUser, 0, 100000);
  s.limits.versionsKeep = clamp(s.limits.versionsKeep, 1, 10000);
  s.limits.versionsThin = s.limits.versionsThin !== false;
  if (s.sharing.scope !== 'groups') s.sharing.scope = 'anyone';
  if (s.sharing.teamCreators !== 'managers') s.sharing.teamCreators = 'members';
  if (s.sharing.teamDefaultRole !== 'view') s.sharing.teamDefaultRole = 'edit';
  s.limits.shareLinkMaxDays = clamp(s.limits.shareLinkMaxDays, 0, 3650);
  s.limits.maxPagesPerProject = clamp(s.limits.maxPagesPerProject, 1, 500);
  s.limits.autoSnapshotMinutes = clamp(s.limits.autoSnapshotMinutes, 0, 1440);
  s.limits.trashRetentionDays = clamp(s.limits.trashRetentionDays, 1, 3650);
  s.limits.maxStorageMBPerUser = clamp(s.limits.maxStorageMBPerUser, 0, 1000000);
  if (!['auto', 'en', 'vi'].includes(s.defaults.language)) s.defaults.language = 'auto';
  if (!['auto', 'paper', 'dark', 'contrast'].includes(s.defaults.theme)) s.defaults.theme = 'auto';
  if (!['auto', 'paper', 'anime'].includes(s.defaults.artStyle)) s.defaults.artStyle = 'auto';
  if (!['auto', 'on', 'off'].includes(s.defaults.grid)) s.defaults.grid = 'auto';
  if (!['auto', 'on', 'off'].includes(s.defaults.snap)) s.defaults.snap = 'auto';
  s.limits.sessionDays = clamp(s.limits.sessionDays, 1, 365);
  s.limits.maxShareLinksPerProject = clamp(s.limits.maxShareLinksPerProject, 0, 1000);
  s.limits.guestRetentionDays = clamp(s.limits.guestRetentionDays, 0, 3650);
  s.limits.auditRetentionDays = clamp(s.limits.auditRetentionDays, 0, 3650);
  s.security.authRateLimitPer15m = clamp(s.security.authRateLimitPer15m, 5, 10000);
  s.security.allowedEmailDomains = s.security.allowedEmailDomains.trim().toLowerCase().slice(0, 500);
  s.branding.announcementLink = /^https?:\/\//.test(s.branding.announcementLink.trim()) ? s.branding.announcementLink.trim().slice(0, 300) : '';
  s.shapes = { enabled: s.shapes.enabled !== false, off: cleanShapeKeys(s.shapes.off, false) };
  s.templates = { enabled: s.templates.enabled !== false, off: cleanTemplateKeys(s.templates.off, false) };
  s.ai.perHour = clamp(s.ai.perHour, 1, 10000);
  s.ai.perMonth = clamp(s.ai.perMonth, 0, 1000000);
  s.ai.model = String(s.ai.model ?? '').trim().replace(/[^\w.:/-]/g, '').slice(0, 100);
  s.maintenance.message = s.maintenance.message.trim().slice(0, 300);
  s.maintenance.startsAt = s.maintenance.startsAt > 0 ? Math.round(s.maintenance.startsAt) : 0;
  s.maintenance.endsAt = s.maintenance.endsAt > 0 ? Math.round(s.maintenance.endsAt) : 0;
  s.security.gitHosts = cleanHosts(s.security.gitHosts);
  s.sso.name = s.sso.name.trim().slice(0, 40) || 'SSO';
  s.sso.issuer = s.sso.issuer.trim().replace(/\/+$/, '').slice(0, 300);
  if (s.sso.issuer && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(s.sso.issuer + '/')) s.sso.issuer = '';
  s.sso.clientId = s.sso.clientId.trim().slice(0, 200);
  s.sso.clientSecret = s.sso.clientSecret.trim().slice(0, 500);
  s.sso.scopes = s.sso.scopes.split(/\s+/).filter((x) => /^[\w:.\/-]{1,80}$/.test(x)).slice(0, 20).join(' ') || 'openid email profile';
  if (!s.sso.scopes.split(' ').includes('openid')) s.sso.scopes = 'openid ' + s.sso.scopes;
  s.sso.groupsClaim = /^[\w:.\/-]{1,80}$/.test(s.sso.groupsClaim) ? s.sso.groupsClaim : 'groups';
  s.sso.groupMap = (Array.isArray(s.sso.groupMap) ? s.sso.groupMap : []).filter((m) => m && typeof m.claim === 'string' && typeof m.groupId === 'string' && m.claim.trim() && m.groupId)
    .map((m) => ({ claim: m.claim.trim().slice(0, 200), groupId: m.groupId.slice(0, 80) })).slice(0, 200);
  if (!s.sso.issuer || !s.sso.clientId) s.sso.enforce = false; // never lock everyone out
  for (const k of ['google', 'github', 'facebook'] as const) {
    const o = s.oauth[k];
    o.enabled = o.enabled !== false;
    o.clientId = String(o.clientId ?? '').trim().slice(0, 300);
    o.clientSecret = String(o.clientSecret ?? '').trim().slice(0, 500);
  }
  const l = s.ldap, attr = (v: string, d: string) => (/^[A-Za-z][\w-]{0,59}$/.test(v.trim()) ? v.trim() : d);
  l.name = l.name.trim().slice(0, 40) || 'LDAP';
  l.url = l.url.trim().replace(/\/+$/, '');
  if (l.url && !/^ldaps?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(l.url)) l.url = '';
  if (l.url.startsWith('ldaps://')) l.startTls = false;
  l.bindDn = l.bindDn.trim().slice(0, 500); l.bindPassword = l.bindPassword.slice(0, 500); l.baseDn = l.baseDn.trim().slice(0, 500);
  const filterOk = (f: string, need: RegExp) => f.length <= 600 && need.test(f) && /^\(.*\)$/.test(f) && balanced(f);
  l.userFilter = l.userFilter.trim(); if (!filterOk(l.userFilter, /\{username\}/)) l.userFilter = DEFAULT_SETTINGS.ldap.userFilter;
  l.groupFilter = l.groupFilter.trim(); if (!filterOk(l.groupFilter, /\{(dn|username)\}/)) l.groupFilter = DEFAULT_SETTINGS.ldap.groupFilter;
  l.usernameLabel = l.usernameLabel.trim().slice(0, 40) || 'Username';
  l.emailAttr = attr(l.emailAttr, 'mail'); l.nameAttr = attr(l.nameAttr, 'displayName'); l.groupsAttr = l.groupsAttr.trim() ? attr(l.groupsAttr, 'memberOf') : '';
  l.emailDomain = l.emailDomain.trim().toLowerCase().replace(/^@/, ''); if (l.emailDomain && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(l.emailDomain)) l.emailDomain = '';
  l.groupBaseDn = l.groupBaseDn.trim().slice(0, 500);
  l.groupMap = (Array.isArray(l.groupMap) ? l.groupMap : []).filter((m) => m && typeof m.claim === 'string' && typeof m.groupId === 'string' && m.claim.trim() && m.groupId)
    .map((m) => ({ claim: m.claim.trim().slice(0, 500), groupId: m.groupId.slice(0, 80) })).slice(0, 200);
  if (!ldapReady(s)) l.enforce = false; // never lock everyone out
  s.security.embedOrigins = s.security.embedOrigins.split(/[\s,]+/).map((o) => o.trim().replace(/\/+$/, '')).filter((o) => /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o)).slice(0, 30).join(' ');
  if (!['public', 'guest', 'account'].includes(s.security.accessMode)) s.security.accessMode = 'guest';
  s.security.idleMinutes = clamp(s.security.idleMinutes, 0, 7 * 24 * 60);
  s.security.adminIps = cleanIpList(s.security.adminIps);
  const pw = s.security.password;
  pw.minLength = clamp(pw.minLength, 8, 128); pw.mixedCase = !!pw.mixedCase; pw.digit = pw.digit !== false; pw.symbol = !!pw.symbol;
  l.syncHours = clamp(l.syncHours, 1, 168); l.deprovision = !!l.deprovision && ldapReady(s);
  const sm = s.saml;
  sm.name = sm.name.trim().slice(0, 40) || 'SAML';
  sm.entryPoint = sm.entryPoint.trim().slice(0, 500);
  if (sm.entryPoint && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(sm.entryPoint)) sm.entryPoint = '';
  sm.idpIssuer = sm.idpIssuer.trim().slice(0, 500);
  sm.idpCert = cleanCert(sm.idpCert);
  sm.spEntityId = sm.spEntityId.trim().slice(0, 500);
  sm.emailAttr = sm.emailAttr.trim().slice(0, 200) || 'email'; sm.nameAttr = sm.nameAttr.trim().slice(0, 200); sm.groupsAttr = sm.groupsAttr.trim().slice(0, 200);
  sm.groupMap = (Array.isArray(sm.groupMap) ? sm.groupMap : []).filter((m) => m && typeof m.claim === 'string' && typeof m.groupId === 'string' && m.claim.trim() && m.groupId)
    .map((m) => ({ claim: m.claim.trim().slice(0, 500), groupId: m.groupId.slice(0, 80) })).slice(0, 200);
  if (!samlReady(s)) sm.enforce = false; // never lock everyone out
  const b = s.backup;
  if (b.target !== 's3') b.target = 'folder';
  b.folder = b.folder.trim().replace(/[^\w.-]/g, '').replace(/^\.+/, '').slice(0, 60);
  b.s3.endpoint = b.s3.endpoint.trim().replace(/\/+$/, '');
  if (b.s3.endpoint && !/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(b.s3.endpoint)) b.s3.endpoint = '';
  b.s3.region = /^[a-z0-9-]{1,40}$/.test(b.s3.region.trim()) ? b.s3.region.trim() : 'us-east-1';
  b.s3.bucket = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(b.s3.bucket.trim()) ? b.s3.bucket.trim() : '';
  b.s3.prefix = b.s3.prefix.trim().replace(/^\/+/, '').replace(/[^\w./-]/g, '').slice(0, 120);
  if (b.s3.prefix && !b.s3.prefix.endsWith('/')) b.s3.prefix += '/';
  b.s3.accessKey = b.s3.accessKey.trim().slice(0, 200); b.s3.secretKey = b.s3.secretKey.trim().slice(0, 300); b.s3.pathStyle = b.s3.pathStyle !== false;
  b.everyHours = [1, 2, 3, 4, 6, 8, 12, 24, 48, 168].includes(b.everyHours) ? b.everyHours : 24;
  b.atHour = clamp(b.atHour, 0, 23); b.keep = clamp(b.keep, 1, 365);
  const a = s.alerts;
  a.emails = a.emails.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter((e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e)).slice(0, 20).join(', ');
  a.webhook = a.webhook.trim().slice(0, 1000); if (a.webhook && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(a.webhook)) a.webhook = '';
  a.dbSlowMs = clamp(a.dbSlowMs, 50, 60000); a.errorsPer10m = clamp(a.errorsPer10m, 1, 100000); a.cooldownMinutes = clamp(a.cooldownMinutes, 5, 1440);
  // v1.22
  const br = s.branding;
  br.logo = cleanImage(br.logo, LOGO_MAX); br.favicon = cleanImage(br.favicon, FAVICON_MAX);
  br.color = /^#[0-9a-f]{6}$/i.test(br.color.trim()) ? br.color.trim().toLowerCase() : '';
  br.termsUrl = cleanUrl(br.termsUrl); br.privacyUrl = cleanUrl(br.privacyUrl);
  br.signInNote = br.signInNote.trim().slice(0, 300);
  s.limits.inactiveDays = clamp(s.limits.inactiveDays, 7, 3650);
  s.limits.storageWarnPercent = clamp(s.limits.storageWarnPercent, 0, 99);
  const si = s.integrations.siem;
  if (si.kind !== 'http') si.kind = 'syslog';
  if (!['udp', 'tcp', 'tls'].includes(si.protocol)) si.protocol = 'udp';
  si.host = /^[A-Za-z0-9.:-]{1,253}$/.test(si.host.trim()) ? si.host.trim() : '';
  si.port = clamp(si.port, 1, 65535);
  si.url = /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(si.url.trim()) ? si.url.trim().slice(0, 500) : '';
  si.authHeader = si.authHeader.trim().slice(0, 500);
  si.categories = (Array.isArray(si.categories) ? si.categories : []).filter((c): c is string => typeof c === 'string' && /^[a-z]{2,20}$/.test(c)).slice(0, 20);
  if (si.enabled && (si.kind === 'syslog' ? !si.host : !si.url)) si.enabled = false;
  const sc = s.integrations.scim;
  if (sc.onDelete !== 'delete') sc.onDelete = 'lock';
  sc.defaultGroupId = String(sc.defaultGroupId ?? '').slice(0, 80);
  return s;
}

/** Branding pictures: a small data: URL of a PNG / JPEG / WebP / GIF / SVG, or nothing. */
export const LOGO_MAX = 160_000, FAVICON_MAX = 60_000;
export function cleanImage(v: unknown, max: number): string {
  const x = typeof v === 'string' ? v.trim() : '';
  return x.length <= max && /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/.test(x) ? x : '';
}
const cleanUrl = (v: string) => { const x = v.trim(); return /^https?:\/\/[^\s<>"']{3,}$/.test(x) ? x.slice(0, 300) : ''; };
/** a short stamp of a picture, so the browser fetches it again only when it changes */
export const imageStamp = (v: string) => { let h = 2166136261; for (let i = 0; i < v.length; i += 7) h = Math.imul(h ^ v.charCodeAt(i), 16777619); return (h >>> 0).toString(36) + v.length.toString(36); };

/* ------------------------------------------------------------- shape switches */
/** '*' (every library shape — overrides only), 'g:<library group>' or 's:<shape type>'. */
const SHAPE_KEY = /^(\*|g:[^\u0000-\u001f]{1,60}|s:[\w.:-]{1,80})$/;
export const MAX_SHAPE_KEYS = 2000;
export const isShapeKey = (k: unknown): k is string => typeof k === 'string' && SHAPE_KEY.test(k);
function cleanShapeKeys(v: unknown, allowAll: boolean): string[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<string>();
  for (const k of v) if (isShapeKey(k) && (allowAll || k !== '*') && out.size < MAX_SHAPE_KEYS) out.add(k);
  return [...out].sort();
}
/** Per-user / per-group shape switches: key → true (on) / false (off); absent = inherit. */
function cleanShapeMap(v: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  let n = 0;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (n >= MAX_SHAPE_KEYS) break;
    if (isShapeKey(k) && typeof x === 'boolean') { out[k] = x; n++; }
  }
  return out;
}

/** "https://GitLab.MyBank.vn/, github.com" → "gitlab.mybank.vn github.com" (host[:port], deduplicated) */
export function cleanHosts(v: string): string {
  const out = new Set<string>();
  for (const raw of String(v ?? '').split(/[\s,;]+/)) {
    const h = raw.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');
    if (/^[a-z0-9.-]+(:\d+)?$/.test(h) && h.includes('.') && out.size < 30) out.add(h);
  }
  return [...out].join(' ');
}
/** what the Admin panel shows instead of a stored secret */
export const SECRET_MASK = '••••••••';
/** Settings that hold secrets: the Admin panel only ever sees a mask, and a mask sent back keeps the stored value. */
export const SECRET_PATHS = ['sso.clientSecret', 'oauth.google.clientSecret', 'oauth.github.clientSecret', 'oauth.facebook.clientSecret', 'ldap.bindPassword',
  'backup.s3.secretKey', 'alerts.webhook', 'integrations.siem.authHeader'] as const;
const getPath = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Dict)[k] : undefined), o);
const setPath = (o: unknown, path: string, value: unknown) => {
  const keys = path.split('.'), last = keys.pop()!;
  let v = o as Dict | undefined;
  for (const k of keys) { if (!v || typeof v !== 'object' || !isObj(v[k])) return; v = v[k] as Dict; }
  if (v && typeof v === 'object') v[last] = value;
};
/** a copy with every secret replaced by the mask (an empty secret stays empty) */
export function maskSettings(s: AppSettings): AppSettings {
  const out = JSON.parse(JSON.stringify(s)) as AppSettings;
  for (const p of SECRET_PATHS) if (getPath(out, p)) setPath(out, p, SECRET_MASK);
  return out;
}
/** in an incoming (unsanitised) settings body: a mask or a missing secret means "keep the stored one" */
export function keepSecrets(incoming: unknown, stored: AppSettings) {
  if (!incoming || typeof incoming !== 'object') return;
  for (const p of SECRET_PATHS) {
    const parent = p.split('.').slice(0, -1).join('.');
    if (!isObj(getPath(incoming, parent))) continue;
    const v = getPath(incoming, p);
    if (v === SECRET_MASK || v === undefined) setPath(incoming, p, getPath(stored, p));
  }
}
/** LDAP can be used: switched on, with a server and a place to look for people */
export const ldapReady = (s: AppSettings) => s.ldap.enabled && !!s.ldap.url && !!s.ldap.baseDn;
/** parentheses of an LDAP filter open and close in order */
function balanced(f: string) { let d = 0; for (const ch of f.replace(/\\./g, '')) { if (ch === '(') d++; else if (ch === ')' && --d < 0) return false; } return d === 0; }

/** Is maintenance on right now (switched on, and inside its window)? */
export function maintenanceActive(m: AppSettings['maintenance'], now: number): boolean {
  return m.enabled && (!m.startsAt || now >= m.startsAt) && (!m.endsAt || now < m.endsAt);
}

/* ---------------------------------------------------------- template switches */
/** '*' (every template — overrides only), 'c:<category>' or 't:<template id>'. */
const TEMPLATE_KEY = /^(\*|c:[a-z]{1,30}|t:[\w-]{1,60})$/;
export const isTemplateKey = (k: unknown): k is string => typeof k === 'string' && TEMPLATE_KEY.test(k);
function cleanTemplateKeys(v: unknown, allowAll: boolean): string[] {
  if (!Array.isArray(v)) return [];
  const out = new Set<string>();
  for (const k of v) if (isTemplateKey(k) && (allowAll || k !== '*') && out.size < 500) out.add(k);
  return [...out].sort();
}
function cleanTemplateMap(v: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  let n = 0;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (n >= 500) break;
    if (isTemplateKey(k) && typeof x === 'boolean') { out[k] = x; n++; }
  }
  return out;
}
/** Template switches on top of the global ones: the user's groups combined (Off beats On), then the user's own. */
export function templateLayers(groups: UserOverrides[], personal: UserOverrides | null): Record<string, boolean>[] {
  const combined: Record<string, boolean> = {};
  for (const g of groups) for (const [k, v] of Object.entries(g.templates ?? {})) combined[k] = k in combined ? combined[k] && v : v;
  const out: Record<string, boolean>[] = [];
  if (Object.keys(combined).length) out.push(combined);
  if (personal && Object.keys(personal.templates ?? {}).length) out.push(personal.templates);
  return out;
}

/** The layers a client applies on top of the global shape switches, in order: first every group the
 *  user is in (combined: a group's "off" beats another group's "on"), then the user's own switches.
 *  Within a layer the most specific key wins (shape > library group > '*'). */
export function shapeLayers(groups: UserOverrides[], personal: UserOverrides | null): Record<string, boolean>[] {
  const combined: Record<string, boolean> = {};
  for (const g of groups) for (const [k, v] of Object.entries(g.shapes ?? {})) combined[k] = k in combined ? combined[k] && v : v;
  const out: Record<string, boolean>[] = [];
  if (Object.keys(combined).length) out.push(combined);
  if (personal && Object.keys(personal.shapes ?? {}).length) out.push(personal.shapes);
  return out;
}

/** Guest switch and company-only settings take precedence over the access mode. */
export function accessMode(s: AppSettings): 'public' | 'guest' | 'account' {
  if (!flattenFeatures(s.features).guests || (s.sso.enabled && s.sso.enforce && !!s.sso.issuer && !!s.sso.clientId) || (ldapReady(s) && s.ldap.enforce) || (samlReady(s) && s.saml.enforce)) return 'account';
  return s.security.accessMode === 'public' ? 'public' : s.security.accessMode === 'account' ? 'account' : 'guest';
}

/** The subset every client may read (no admin context needed): flat features. */
/** `now` is the server's clock (tests and the gate use the same one, so "active" never disagrees with it) */
export function publicConfig(s: AppSettings, now = Date.now()) {
  const { logo, favicon, ...brand } = s.branding;
  return {
    // pictures by address (with a stamp): /api/config stays small and they are cached
    branding: { ...brand, logo: logo ? '/api/branding/logo?v=' + imageStamp(logo) : '', favicon: favicon ? '/api/branding/favicon?v=' + imageStamp(favicon) : '' },
    features: flattenFeatures(s.features),
    defaults: s.defaults,
    limits: { shareLinkMaxDays: s.limits.shareLinkMaxDays },
    sharing: s.sharing,
    shapes: { enabled: s.shapes.enabled, off: s.shapes.off },
    templates: { enabled: s.templates.enabled, off: s.templates.off },
    git: { hosts: s.security.gitHosts ? s.security.gitHosts.split(' ') : [] },
    sso: { enabled: s.sso.enabled && !!s.sso.issuer && !!s.sso.clientId, name: s.sso.name, enforce: s.sso.enabled && s.sso.enforce },
    ldap: { enabled: ldapReady(s), name: s.ldap.name, usernameLabel: s.ldap.usernameLabel, enforce: ldapReady(s) && s.ldap.enforce },
    saml: { enabled: samlReady(s), name: s.saml.name, enforce: samlReady(s) && s.saml.enforce },
    password: s.security.password,
    session: { idleMinutes: s.security.idleMinutes, accessMode: accessMode(s) },
    maintenance: { ...s.maintenance, active: maintenanceActive(s.maintenance, now) },
  };
}

/* ------------------------------------------------- per-user overrides */
/** What an admin can override for one user. Features is an OFF-list: a key
 *  present and false disables that capability for this user; the global tree
 *  stays the ceiling (a globally-off feature can never be enabled per user).
 *  Limits: null/absent = inherit the global value. */
export interface UserOverrides {
  features: Record<string, boolean>;
  /** Shape library switches for this user / group: '*', 'g:<group>' or 's:<type>' → on / off.
   *  Unlike features these may also turn ON what is off globally (e.g. one team gets the AWS set). */
  shapes: Record<string, boolean>;
  /** Template switches for this user / group: '*', 'c:<category>' or 't:<id>' → on / off. */
  templates: Record<string, boolean>;
  limits: { maxProjects?: number | null; maxStorageMB?: number | null; aiPerMonth?: number | null };
  note?: string;
}

/** Switches that act before anyone is signed in (or for the whole server), so they can only be set
 *  globally — a per-user or per-group "off" for them would have no effect and is not stored. */
export const GLOBAL_ONLY_FEATURES = ['signup', 'guests', 'oauth', 'passwordReset', 'emailVerification'] as const;

export function sanitizeUserOverrides(input: unknown): UserOverrides {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const feats: Record<string, boolean> = {};
  const inFeats = (o.features && typeof o.features === 'object' ? o.features : {}) as Record<string, unknown>;
  const known = new Set(Object.keys(flattenFeatures(DEFAULT_SETTINGS.features)));
  for (const [k, v] of Object.entries(inFeats)) if (known.has(k) && v === false && !(GLOBAL_ONLY_FEATURES as readonly string[]).includes(k)) feats[k] = false;
  const lim = (o.limits && typeof o.limits === 'object' ? o.limits : {}) as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && isFinite(v) ? clamp(v, lo, hi) : null;
  const note = typeof o.note === 'string' ? o.note.trim().slice(0, 300) : undefined;
  return {
    features: feats,
    shapes: cleanShapeMap(o.shapes),
    templates: cleanTemplateMap(o.templates),
    limits: { maxProjects: num(lim.maxProjects, 0, 100000), maxStorageMB: num(lim.maxStorageMB, 0, 1000000), aiPerMonth: num(lim.aiPerMonth, 0, 1000000) },
    ...(note ? { note } : {}),
  };
}

/** Effective flat features for one user: global AND the user's off-list. */
export function applyUserOverrides(globalFlat: Record<string, boolean>, o: UserOverrides | null): Record<string, boolean> {
  if (!o || !Object.keys(o.features).length) return globalFlat;
  const out = { ...globalFlat };
  for (const k of Object.keys(o.features)) if (o.features[k] === false && k in out) out[k] = false;
  // v1.24: a group / person whose links were switched off before keeps person-sharing off too
  for (const [key, from] of Object.entries(INHERITED)) if (o.features[from] === false && o.features[key] === undefined && key in out) out[key] = false;
  return out;
}

/** Combine global flags with every group the user belongs to and the user's
 *  own overrides: any off-switch wins (global stays the ceiling). */
export function applyAllOverrides(globalFlat: Record<string, boolean>, groups: UserOverrides[], personal: UserOverrides | null): Record<string, boolean> {
  let out = globalFlat;
  for (const g of groups) out = applyUserOverrides(out, g);
  return applyUserOverrides(out, personal);
}

/** Effective limit: personal value > the most generous group value (0 = unlimited) > global. */
export function resolveLimit(globalValue: number, groupValues: (number | null | undefined)[], personal: number | null | undefined): number {
  if (typeof personal === 'number') return personal;
  const set = groupValues.filter((v): v is number => typeof v === 'number');
  if (!set.length) return globalValue;
  return set.includes(0) ? 0 : Math.max(...set);
}

/** SAML sign-in has what it needs to run. */
export const samlReady = (s: AppSettings) => !!(s.saml.enabled && s.saml.entryPoint && s.saml.idpCert);

/** A PEM or bare base64 certificate → bare base64 (no header, no spaces); '' when it is not one. */
export function cleanCert(v: string): string {
  const body = String(v ?? '').replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
  return /^[A-Za-z0-9+/]{100,}={0,2}$/.test(body) && body.length < 20000 ? body : '';
}

/** "10.0.0.0/8, 203.0.113.7  2001:db8::/32" → the valid entries, space separated. */
export function cleanIpList(v: string): string {
  return String(v ?? '').split(/[\s,;]+/).map((x) => x.trim()).filter((x) => parseCidr(x) !== null).slice(0, 100).join(' ');
}

type Cidr = { v6: boolean; bytes: number[]; bits: number };
function ipBytes(ip: string): { v6: boolean; bytes: number[] } | null {
  const v4 = ip.replace(/^::ffff:/i, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) { const b = v4.split('.').map(Number); return b.every((n) => n <= 255) ? { v6: false, bytes: b } : null; }
  if (!/^[0-9a-f:]+$/i.test(ip) || !ip.includes(':')) return null;
  const [head, tail = ''] = ip.split('::');
  if (ip.split('::').length > 2) return null;
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  if (!ip.includes('::') && h.length !== 8) return null;
  const groups = [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return { v6: true, bytes: groups.flatMap((g) => { const n = parseInt(g, 16); return [n >> 8, n & 255]; }) };
}
export function parseCidr(x: string): Cidr | null {
  const [ip, bitsRaw] = x.split('/');
  const b = ipBytes(ip ?? ''); if (!b) return null;
  const max = b.v6 ? 128 : 32;
  const bits = bitsRaw === undefined ? max : /^\d{1,3}$/.test(bitsRaw) ? Number(bitsRaw) : -1;
  return bits >= 0 && bits <= max ? { ...b, bits } : null;
}
/** Is this client IP inside one of the listed ranges? An empty list allows everyone. */
export function ipAllowed(list: string, ip: string | null | undefined): boolean {
  const entries = list.split(' ').filter(Boolean);
  if (!entries.length) return true;
  const me = ipBytes(String(ip ?? ''));
  if (!me) return false;
  return entries.some((e) => {
    const c = parseCidr(e); if (!c || c.v6 !== me.v6) return false;
    let bits = c.bits;
    for (let i = 0; i < c.bytes.length && bits > 0; i++, bits -= 8) {
      const mask = bits >= 8 ? 255 : (0xff << (8 - bits)) & 255;
      if ((c.bytes[i] & mask) !== (me.bytes[i] & mask)) return false;
    }
    return true;
  });
}
