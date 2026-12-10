/** Server-side app configuration (set by admins, stored in the server DB).
 *  Loaded once at boot from GET /api/config. `features` is the FLAT effective
 *  map the server computes from the admin's feature tree (a child is on only
 *  when its group's master switch is on too). Everything defaults to "enabled"
 *  so the app behaves normally offline / in local-only mode. */
import { create } from 'zustand';
import { api } from './cloud';
import { ALL_SHAPES_ON, shapeFilter, type ShapeRules } from '../core/shapeAccess';
import { ALL_TEMPLATES_ON, TEMPLATE_CATALOG, templateFilter, type TemplateRules } from '../core/templateAccess';

export interface FlatFeatures {
  // account
  signup: boolean; guests: boolean; oauth: boolean; passwordReset: boolean; passwordChange: boolean; emailVerification: boolean;
  // collaboration
  shareLinks: boolean; shareEditLinks: boolean; invites: boolean; presence: boolean; coEditing: boolean; comments: boolean; activityFeed: boolean;
  // v1.24 sharing inside the organisation
  shareUsers: boolean; shareUserEdit: boolean; shareGroups: boolean; projectManagers: boolean; groupProjects: boolean; pageLocks: boolean; editorsShare: boolean;
  // history
  versions: boolean; autoSnapshots: boolean; trash: boolean;
  // editing
  templates: boolean; customShapes: boolean; scratchpad: boolean; autoLayout: boolean; dataBindings: boolean; liveData: boolean;
  // presentation
  present: boolean; tour: boolean; timeline: boolean; simulation: boolean; connectorFlow: boolean; shapeEffects: boolean; videoExport: boolean;
  // ai
  diagramGeneration: boolean; schemaAssistant: boolean; mcp: boolean;
  // import/export
  importFiles: boolean; exportImages: boolean; exportHtml: boolean; exportDrawio: boolean; exportJson: boolean; gitSync: boolean;
  // inspector tabs
  styleTab: boolean; textTab: boolean; arrangeTab: boolean; dataTab: boolean; actionsTab: boolean; animateTab: boolean; componentsTab: boolean; issuesTab: boolean;
  // interface
  mode3d: boolean; minimap: boolean; rulers: boolean; commandPalette: boolean; userGuide: boolean;
}

export interface Branding { appName: string; announcement: string; announcementTone: 'info' | 'warn'; announcementLink: string; announcementDismissible?: boolean;
  /** v1.22: addresses of the logo / tab icon ('' = the built-in ones), main button colour, sign-in links and note */
  logo?: string; favicon?: string; color?: string; termsUrl?: string; privacyUrl?: string; signInNote?: string }
export interface ServerConfig {
  branding: Branding;
  features: FlatFeatures;
  defaults: { language: 'auto' | 'en' | 'vi'; theme: 'auto' | 'paper' | 'dark' | 'contrast'; artStyle: 'auto' | 'paper' | 'anime'; grid: 'auto' | 'on' | 'off'; snap: 'auto' | 'on' | 'off' };
  limits: { shareLinkMaxDays: number };
  /** v1.24: who may be added to projects, who makes team projects, the role new team projects give */
  sharing?: { scope: 'anyone' | 'groups'; teamCreators: 'members' | 'managers'; teamDefaultRole: 'view' | 'edit' };
  /** Which library shapes this user may add (global switches + group / personal layers). */
  shapes: ShapeRules;
  /** Which built-in templates this user may start from (global switches + group / personal layers). */
  templates: TemplateRules;
  /** changes whenever an admin edits the organisation templates / libraries */
  orgAt?: string;
  /** Git hosts database code may be synced with (empty = any) */
  git: { hosts: string[] };
  /** company sign-in (OpenID Connect); enforce = passwords only for admins */
  sso: { enabled: boolean; name: string; enforce: boolean };
  /** sign-in with the company directory (LDAP / Active Directory) */
  ldap: { enabled: boolean; name: string; usernameLabel: string; enforce: boolean };
  /** Google / GitHub / Facebook buttons set up on this server */
  providers: string[];
  /** SAML 2.0 company sign-in */
  saml: { enabled: boolean; name: string; enforce: boolean };
  /** the admin's rules for new passwords (shown next to password fields) */
  password: { minLength: number; mixedCase: boolean; digit: boolean; symbol: boolean };
  /** sign-out after this many idle minutes (0 = off): the client reports real activity */
  session: { idleMinutes: number; accessMode: 'public' | 'guest' | 'account' };
  /** planned or running maintenance: a banner before it starts, read-only while it runs */
  maintenance: Maintenance;
}
export interface Maintenance { enabled: boolean; message: string; startsAt: number; endsAt: number; active: boolean }

const ALL_ON = Object.fromEntries(([
  'signup', 'guests', 'oauth', 'passwordReset', 'passwordChange', 'emailVerification',
  'shareLinks', 'shareEditLinks', 'invites', 'presence', 'coEditing', 'comments', 'activityFeed',
  'shareUsers', 'shareUserEdit', 'shareGroups', 'projectManagers', 'groupProjects', 'pageLocks',
  'versions', 'autoSnapshots', 'trash',
  'templates', 'customShapes', 'scratchpad', 'autoLayout', 'dataBindings', 'liveData',
  'present', 'tour', 'timeline', 'simulation', 'connectorFlow', 'shapeEffects', 'videoExport',
  'diagramGeneration', 'schemaAssistant', 'mcp',
  'importFiles', 'exportImages', 'exportHtml', 'exportDrawio', 'exportJson', 'gitSync',
  'styleTab', 'textTab', 'arrangeTab', 'dataTab', 'actionsTab', 'animateTab', 'componentsTab', 'issuesTab',
  'mode3d', 'minimap', 'rulers', 'commandPalette', 'userGuide',
] as (keyof FlatFeatures)[]).map((k) => [k, true])) as unknown as FlatFeatures;

export const DEFAULT_CONFIG: ServerConfig = {
  branding: { appName: 'Iso Draw Studio', announcement: '', announcementTone: 'info', announcementLink: '' },
  features: ALL_ON,
  defaults: { language: 'auto', theme: 'auto', artStyle: 'auto', grid: 'auto', snap: 'auto' },
  limits: { shareLinkMaxDays: 0 },
  shapes: ALL_SHAPES_ON,
  templates: ALL_TEMPLATES_ON,
  orgAt: '0',
  git: { hosts: [] },
  sso: { enabled: false, name: '', enforce: false },
  saml: { enabled: false, name: '', enforce: false },
  password: { minLength: 8, mixedCase: false, digit: true, symbol: false },
  session: { idleMinutes: 0, accessMode: 'public' },
  ldap: { enabled: false, name: '', usernameLabel: 'Username', enforce: false },
  providers: [],
  maintenance: { enabled: false, message: '', startsAt: 0, endsAt: 0, active: false },
};
const cleanGit = (g: Partial<ServerConfig['git']> | undefined) => ({ hosts: Array.isArray(g?.hosts) ? g!.hosts.filter((h) => typeof h === 'string' && h) : [] });
const cleanPassword = (x: Partial<ServerConfig['password']> | undefined): ServerConfig['password'] => ({
  minLength: Math.max(8, Math.min(128, Number(x?.minLength) || 8)), mixedCase: x?.mixedCase === true, digit: x?.digit !== false, symbol: x?.symbol === true });
const cleanSession = (x: Partial<ServerConfig['session']> | undefined): ServerConfig['session'] => ({ idleMinutes: Math.max(0, Number(x?.idleMinutes) || 0), accessMode: x?.accessMode === 'account' || x?.accessMode === 'guest' ? x.accessMode : 'public' });
const cleanSso = (x: Partial<ServerConfig['sso']> | undefined) => ({ enabled: x?.enabled === true, name: typeof x?.name === 'string' ? x.name : '', enforce: x?.enforce === true });
const cleanLdap = (x: Partial<ServerConfig['ldap']> | undefined) => ({ enabled: x?.enabled === true, name: typeof x?.name === 'string' ? x.name : '', usernameLabel: typeof x?.usernameLabel === 'string' && x.usernameLabel ? x.usernameLabel : 'Username', enforce: x?.enforce === true });
const cleanProviders = (x: unknown) => (Array.isArray(x) ? x.filter((p): p is string => p === 'google' || p === 'github' || p === 'facebook') : []);
const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0);
const cleanMaintenance = (m: Partial<Maintenance> | undefined): Maintenance => ({ enabled: m?.enabled === true, message: typeof m?.message === 'string' ? m.message : '', startsAt: num(m?.startsAt), endsAt: num(m?.endsAt), active: m?.active === true });

const cleanRules = (r: Partial<ShapeRules> | undefined): ShapeRules => ({
  enabled: r?.enabled !== false,
  off: Array.isArray(r?.off) ? r!.off.filter((x) => typeof x === 'string') : [],
  layers: Array.isArray(r?.layers) ? r!.layers.filter((l) => l && typeof l === 'object') : [],
});

interface ConfigStore extends ServerConfig { loaded: boolean; dismissedAnnouncement: string }

/** The last config this browser saw, used for the first frame: the announcement banner and feature
 *  switches are right immediately instead of popping in (and pushing the canvas down) after the
 *  /api/config request. The fresh copy replaces it a moment later. */
const CONFIG_CACHE = 'isodraw.config.cache', DISMISSED = 'isodraw.announcement.dismissed';
function cachedConfig(): ServerConfig {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_CACHE) ?? 'null') as Partial<ServerConfig> | null;
    if (!c || typeof c !== 'object') return DEFAULT_CONFIG;
    return { branding: { ...DEFAULT_CONFIG.branding, ...c.branding }, features: { ...DEFAULT_CONFIG.features, ...c.features },
      defaults: { ...DEFAULT_CONFIG.defaults, ...c.defaults }, limits: { ...DEFAULT_CONFIG.limits, ...c.limits }, shapes: cleanRules(c.shapes), templates: cleanRules(c.templates), orgAt: typeof c.orgAt === 'string' ? c.orgAt : '0',
      git: cleanGit(c.git), sso: cleanSso(c.sso), saml: cleanSso(c.saml), password: cleanPassword(c.password), session: cleanSession(c.session),
      ldap: cleanLdap(c.ldap), providers: cleanProviders(c.providers), maintenance: { ...cleanMaintenance(c.maintenance), active: false } };
  } catch { return DEFAULT_CONFIG; }
}
const readDismissed = () => { try { return localStorage.getItem(DISMISSED) ?? ''; } catch { return ''; } };
export const useServerConfig = create<ConfigStore>(() => ({ ...cachedConfig(), loaded: false, dismissedAnnouncement: readDismissed() }));
// a dismissed banner stays dismissed after F5 (until the admin changes its text)
useServerConfig.subscribe((s, prev) => { if (s.dismissedAnnouncement !== prev.dismissedAnnouncement) { try { localStorage.setItem(DISMISSED, s.dismissedAnnouncement); } catch { /* storage unavailable */ } } });

/** Feature check for non-React code (menus built on demand, actions). */
export const feature = (k: keyof FlatFeatures): boolean => useServerConfig.getState().features[k] !== false;

/** May this user add a library shape of this type? (non-React code: actions, menus) */
let filterFor: { rules: ShapeRules; ok: (type: string) => boolean } | null = null;
export function shapeAllowed(type: string): boolean {
  const rules = useServerConfig.getState().shapes;
  if (filterFor?.rules !== rules) filterFor = { rules, ok: shapeFilter(rules) };
  return filterFor.ok(type);
}
/** React: a checker that changes when the admin changes the switches. */
export function useShapeFilter(): (type: string) => boolean {
  const rules = useServerConfig((s) => s.shapes);
  if (filterFor?.rules !== rules) filterFor = { rules, ok: shapeFilter(rules) };
  return filterFor.ok;
}

/** May this user start from this built-in template? (non-React code) */
let tplFor: { rules: TemplateRules; ok: (id: string) => boolean } | null = null;
export function templateAllowed(id: string): boolean {
  const rules = useServerConfig.getState().templates;
  if (tplFor?.rules !== rules) tplFor = { rules, ok: templateFilter(rules) };
  return useServerConfig.getState().features.templates !== false && tplFor.ok(id);
}
/** React: a checker for template ids that follows the admin's switches. */
export function useTemplateFilter(): (id: string) => boolean {
  const rules = useServerConfig((s) => s.templates);
  if (tplFor?.rules !== rules) tplFor = { rules, ok: templateFilter(rules) };
  return tplFor.ok;
}
/** Is there any template to offer (built-in ones allowed, or the organisation's own)? */
export function useAnyTemplate(orgCount = 0): boolean {
  const feat = useServerConfig((s) => s.features.templates);
  const ok = useTemplateFilter();
  return feat !== false && (orgCount > 0 || TEMPLATE_CATALOG.some((t) => ok(t.id)));
}

/** Is maintenance running now? (the server's `active` flag at load, then the clock for a planned window) */
export function maintenanceActive(m: Maintenance, now = Date.now()): boolean {
  if (!m.enabled) return false;
  if (m.startsAt && now < m.startsAt) return false;
  if (m.endsAt && now >= m.endsAt) return false;
  return true;
}

let configPending: Promise<ServerConfig | null> | undefined;
let configQueued = false;
export function loadServerConfig(): Promise<ServerConfig | null> {
  if (configPending) { configQueued = true; return configPending; }
  configPending = readServerConfig().finally(() => { configPending = undefined; if (configQueued) { configQueued = false; void loadServerConfig(); } });
  return configPending;
}
async function readServerConfig(): Promise<ServerConfig | null> {
  try {
    const c = await api<ServerConfig>('GET', '/api/config');
    const merged: ServerConfig = {
      branding: { ...DEFAULT_CONFIG.branding, ...c.branding },
      features: { ...DEFAULT_CONFIG.features, ...c.features },
      defaults: { ...DEFAULT_CONFIG.defaults, ...c.defaults },
      limits: { ...DEFAULT_CONFIG.limits, ...c.limits },
      shapes: cleanRules(c.shapes),
      templates: cleanRules(c.templates),
      orgAt: typeof c.orgAt === 'string' ? c.orgAt : '0',
      git: cleanGit(c.git),
      sso: cleanSso(c.sso),
      saml: cleanSso(c.saml),
      password: cleanPassword(c.password),
      session: cleanSession(c.session),
      ldap: cleanLdap(c.ldap),
      providers: cleanProviders(c.providers),
      maintenance: cleanMaintenance(c.maintenance),
    };
    useServerConfig.setState({ ...merged, loaded: true });
    try { localStorage.setItem(CONFIG_CACHE, JSON.stringify(merged)); } catch { /* storage unavailable */ }
    if (merged.branding.appName && merged.branding.appName !== 'Iso Draw Studio') document.title = merged.branding.appName;
    applyBranding(merged.branding);
    return merged;
  } catch { return null; }
}

/** v1.22 — the organisation's look: its browser-tab icon and its main button colour (the logo is drawn
 *  by the top bar and the sign-in dialog). Only addresses the server hands out are used. */
const SAFE_IMG = /^\/api\/branding\/(logo|favicon)\?v=[\w]+$/;
export const brandImage = (src: string | undefined) => (src && SAFE_IMG.test(src) ? (BASE_URL + src) : '');
const BASE_URL = ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_URL ?? '').replace(/\/$/, '');
export function applyBranding(b: Branding) {
  if (typeof document === 'undefined') return;
  const icon = brandImage(b.favicon);
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"][data-brand]');
  if (icon) {
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; link.dataset.brand = '1'; document.head.appendChild(link); }
    if (link.href !== new URL(icon, location.href).href) link.href = icon;
    for (const other of document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]:not([data-brand])')) other.media = 'not all';
  } else if (link) {
    link.remove();
    for (const other of document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')) other.media = '';
  }
  const css = brandColorCss(b.color);
  let tag = document.getElementById('brand-color') as HTMLStyleElement | null;
  if (css) { if (!tag) { tag = document.createElement('style'); tag.id = 'brand-color'; document.head.appendChild(tag); } if (tag.textContent !== css) tag.textContent = css; }
  else tag?.remove();
}
/** #rrggbb → the CSS that recolours the main buttons (a darker hover shade, black or white text) */
export function brandColorCss(color: string | undefined): string {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return '';
  const n = parseInt(color.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const shade = (k: number) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, '0')).join('');
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const ink = lum > 0.6 ? '#1c1b18' : '#ffffff';
  return `:root, :root[data-theme], [data-theme] { --brand: ${color} !important; --brand-2: ${shade(0.9)} !important; --lime: ${color} !important; --lime-2: ${shade(0.9)} !important; --brand-ink: ${ink} !important; }\n`
    + `[data-theme] .btn.primary, [data-theme] .cta, .admin-nav button.on { color: ${ink} !important; }`;
}

/** "At least 12 characters, with upper- and lower-case letters, a number and a symbol" */
export function passwordHint(p: ServerConfig['password'], tr: (s: string, v?: Record<string, string | number>) => string): string {
  const parts = [p.mixedCase ? tr('upper- and lower-case letters') : tr('letters'), ...(p.digit ? [tr('a number')] : []), ...(p.symbol ? [tr('a symbol')] : [])];
  return tr('At least {n} characters, with {parts}.', { n: p.minLength, parts: parts.join(', ') });
}

// the first frame already wears the organisation's colours and icon (from the last config this browser saw)
try { applyBranding(useServerConfig.getState().branding); } catch { /* no DOM */ }
