/** Full-screen admin panel in the app's paper style: server stats, user
 *  management, and the whole feature TREE (groups with a master switch and a
 *  switch per capability), all stored in the server database. */
import { Loading } from './Loading';
import { SectionFilter } from './admin/SectionFilter';
import { AlertsSettings, AutoBackups, SecurityExtras } from './admin/AdminOps';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import * as C from '../state/cloudAdmin';
import { loadServerConfig } from '../state/config';
import { useEditor } from '../state/store';
import { close } from './modal';
import { Chevron, Icon } from './Icon';
import { Select } from './Select';
import { ShapesSection } from './AdminShapes';
import { TemplatesSection } from './AdminTemplates';
import { fmtBytes, TREE, useLock } from './admin/shared';
import { SubSec } from './admin/AdminUsers';
import { AuditSection, RecentClientErrors } from './admin/AdminAudit';
import { HealthSection, MaintenanceSection, QuickMaintenance } from './admin/AdminSystem';
import { GitHostsSettings } from './admin/AdminSso';
import { ServersAndRooms, SigninAttempts, StorageTables } from './admin/AdminLive';
import { BrandingFields } from './admin/AdminBranding';
import { SharingRules } from './admin/AdminSharing';
import { startAdminMasonry } from './admin/masonry';
import { useEscapeLayer } from './escape';
import { AdminLiveContext, useAdminSample, useAdminStream } from './admin/useAdminLive';
import { ConfirmHost, askChoice } from './admin/confirm';
import { PopMenu } from './PopMenu';

const GroupsSection = lazy(() => import('./admin/AdminGroups').then(m => ({ default: m.GroupsSection })));
const BackupSection = lazy(() => import('./admin/AdminBackup').then(m => ({ default: m.BackupSection })));
const OrgAssetsSection = lazy(() => import('./admin/AdminOrg').then(m => ({ default: m.OrgAssetsSection })));
const ProjectsSection = lazy(() => import('./admin/AdminProjects').then(m => ({ default: m.ProjectsSection })));
const AiSection = lazy(() => import('./admin/AdminAi').then(m => ({ default: m.AiSection })));
const ConnectorsSection = lazy(() => import('./admin/AdminConnectors').then(m => ({ default: m.ConnectorsSection })));
const UserList = lazy(() => import('./admin/AdminUserList').then(m => ({ default: m.UserList })));
const IntegrationsSection = lazy(() => import('./admin/AdminIntegrations').then(m => ({ default: m.IntegrationsSection })));
const BroadcastSection = lazy(() => import('./admin/AdminBroadcast').then(m => ({ default: m.BroadcastSection })));

type Section = 'overview' | 'system' | 'users' | 'groups' | 'broadcast' | 'projects' | 'features' | 'shapes' | 'templates' | 'org' | 'limits' | 'ai' | 'appearance' | 'security' | 'connectors' | 'maintenance' | 'audit' | 'integrations' | 'backup';
type Cat = 'status' | 'people' | 'content' | 'security' | 'ops';
/** the sections, grouped; `who` = which roles see it (admins see everything); `kw` = what the search
 *  box also finds it by (settings inside it, in English — matched in the person's language too) */
const SECTIONS: { id: Section; label: string; icon: string; cat: Cat; who?: C.AdminScope[]; kw?: string[] }[] = [
  { id: 'overview', label: 'Overview', icon: 'grid', cat: 'status', who: ['auditor', 'support'], kw: ['Storage', 'Accounts', 'Server environment', 'Recent browser errors'] },
  { id: 'system', label: 'System status', icon: 'pulse', cat: 'status', who: ['auditor', 'support'], kw: ['Servers', 'Live rooms', 'Database', 'Cache', 'Memory', 'Activity', 'Table'] },
  { id: 'users', label: 'Users', icon: 'users', cat: 'people', who: ['auditor', 'support', 'manager'], kw: ['Add person', 'Import CSV', 'Lock', 'Password', 'Two-factor', 'Role', 'Inactive', 'Export CSV', 'Download their data', 'Signed-in devices'] },
  { id: 'groups', label: 'Groups', icon: 'groupIcon', cat: 'people', who: ['auditor'], kw: ['Group manager', 'Members'] },
  { id: 'broadcast', label: 'Messages to people', icon: 'megaphone', cat: 'people', kw: ['E-mail', 'Notifications', 'Announcement'] },
  { id: 'projects', label: 'Projects & sharing', icon: 'folder', cat: 'content', who: ['auditor', 'support'], kw: ['Share links', 'Transfer', 'Trash', 'Revoke', 'Look'] },
  { id: 'features', label: 'Features', icon: 'settings', cat: 'content', who: ['auditor'], kw: TREE.flatMap((g) => [g.label, ...g.children.map((c) => c.label)]) },
  { id: 'shapes', label: 'Shapes & shape groups', icon: 'square', cat: 'content', who: ['auditor'] },
  { id: 'templates', label: 'Built-in templates', icon: 'grid', cat: 'content', who: ['auditor'] },
  { id: 'org', label: 'Templates & libraries', icon: 'layers', cat: 'content', who: ['auditor'], kw: ['Publish'] },
  { id: 'limits', label: 'Limits', icon: 'ruler', cat: 'content', who: ['auditor'], kw: ['Max projects per account', 'Storage per account (MB)', 'Max pages per project', 'Trash retention (days)', 'Session length (days)', 'Keep audit log for (days)', 'Warn people at (% of their storage)'] },
  { id: 'ai', label: 'AI usage & limits', icon: 'spark', cat: 'content', who: ['auditor'], kw: ['Model', 'This month'] },
  { id: 'security', label: 'Security', icon: 'shield', cat: 'security', who: ['auditor'], kw: ['Password rules', 'Two-factor authentication', 'Sign out when idle', 'Admin panel addresses', 'Embedding in other sites', 'Sign-in attempts', 'Failed sign-ins', 'Secrets at rest', 'Email domains allowed to sign up (comma-separated; empty = any)'] },
  { id: 'connectors', label: 'Sign-in & connectors', icon: 'key', cat: 'security', who: ['auditor'], kw: ['LDAP', 'SAML 2.0', 'Keycloak', 'OpenID Connect', 'Google', 'GitHub', 'Facebook', 'Active Directory'] },
  { id: 'audit', label: 'Audit log', icon: 'file', cat: 'security', who: ['auditor', 'support'], kw: ['Settings history', 'Activity', 'Browser errors'] },
  { id: 'appearance', label: 'Appearance & banner', icon: 'brush', cat: 'ops', who: ['auditor'], kw: ['App name', 'Logo', 'Browser tab icon', 'Main button colour', 'Announcement banner', 'Terms of use (https://…)', 'Privacy notice (https://…)', 'Language', 'Theme'] },
  { id: 'maintenance', label: 'Maintenance & email', icon: 'wrench', cat: 'ops', who: ['auditor'], kw: ['Maintenance mode', 'Test email', 'Alerts', 'Send alerts'] },
  { id: 'integrations', label: 'Integrations', icon: 'plug', cat: 'ops', who: ['auditor'], kw: ['API tokens', 'Webhooks', 'SIEM (audit log copy)', 'SCIM provisioning', 'Syslog'] },
  { id: 'backup', label: 'Backup & restore', icon: 'download', cat: 'ops', kw: ['Automatic backups', 'S3', 'Download a backup', 'Restore from a backup'] },
];
const CATS: [Cat, string][] = [['status', 'At a glance'], ['people', 'People & groups'], ['content', 'Content & features'], ['security', 'Security & sign-in'], ['ops', 'Operations']];
/** v1.28 (A5): 12 entries instead of 19 — related sections share one entry and become tabs inside it */
type NavId = 'overview' | 'users' | 'groups' | 'broadcast' | 'projects' | 'features' | 'library' | 'limits' | 'security' | 'audit' | 'appearance' | 'operations';
const NAV: { id: NavId; label: string; icon: string; cat: Cat; sections: Section[] }[] = [
  { id: 'overview', label: 'Overview', icon: 'grid', cat: 'status', sections: ['overview', 'system'] },
  { id: 'users', label: 'Users', icon: 'users', cat: 'people', sections: ['users'] },
  { id: 'groups', label: 'Groups', icon: 'groupIcon', cat: 'people', sections: ['groups'] },
  { id: 'broadcast', label: 'Messages to people', icon: 'megaphone', cat: 'people', sections: ['broadcast'] },
  { id: 'projects', label: 'Projects & sharing', icon: 'folder', cat: 'content', sections: ['projects'] },
  { id: 'features', label: 'Features', icon: 'settings', cat: 'content', sections: ['features'] },
  { id: 'library', label: 'Shapes & templates', icon: 'square', cat: 'content', sections: ['shapes', 'templates', 'org'] },
  { id: 'limits', label: 'Limits & AI', icon: 'ruler', cat: 'content', sections: ['limits', 'ai'] },
  { id: 'security', label: 'Security settings', icon: 'shield', cat: 'security', sections: ['security', 'connectors'] },
  { id: 'audit', label: 'Audit log', icon: 'file', cat: 'security', sections: ['audit'] },
  { id: 'appearance', label: 'Appearance & banner', icon: 'brush', cat: 'ops', sections: ['appearance'] },
  { id: 'operations', label: 'Maintenance & backup', icon: 'wrench', cat: 'ops', sections: ['maintenance', 'integrations', 'backup'] },
];
/** the tab name of a section inside its entry (shorter than the section title) */
const SUB_LABEL: Partial<Record<Section, string>> = {
  overview: 'At a glance', system: 'System status', shapes: 'Shapes & shape groups', templates: 'Built-in templates', org: 'Templates & libraries',
  limits: 'Limits', ai: 'AI usage & limits', security: 'Security', connectors: 'Sign-in & connectors',
  maintenance: 'Maintenance & email', integrations: 'Integrations', backup: 'Backup & restore',
};
const navOf = (x: Section) => NAV.find((n) => n.sections.includes(x)) ?? NAV[0];
/** which part of the settings form each section edits (v1.28 / A1: "unsaved" dots in the menu) */
const KEY_SECTION: Record<string, Section> = {
  branding: 'appearance', defaults: 'appearance', features: 'features', sharing: 'features', shapes: 'shapes', templates: 'templates',
  limits: 'limits', ai: 'ai', security: 'security', gitHosts: 'security', saml: 'connectors', oauth: 'connectors', ldap: 'connectors', sso: 'connectors',
  maintenance: 'maintenance', alerts: 'maintenance', integrations: 'integrations', backup: 'backup',
};
/** an unsaved draft survives closing the panel by accident (until the server's settings change) */
let draftStash: { saved: string; form: C.AdminSettings } | null = null;
/** "Bảo mật" and "bao mat" find the same thing */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
/** sections that are part of the settings form (read-only for auditors) */
/** sections with no list search of their own (v1.34) */
const SECTION_FILTER = new Set<Section>(['overview', 'system', 'broadcast', 'features', 'org', 'limits', 'ai', 'security', 'connectors', 'appearance', 'maintenance', 'integrations', 'backup']);
const FORM_SECTIONS = new Set<Section>(['features', 'shapes', 'templates', 'org', 'groups', 'limits', 'ai', 'appearance', 'security', 'connectors', 'maintenance']);
const visibleTo = (s: (typeof SECTIONS)[number], scope: C.AdminScope | null) => scope === 'admin' || (!!scope && !!s.who?.includes(scope));


export function AdminDialog() {
  const workspace = useRef<HTMLDivElement>(null);
  const [customizing, setCustomizing] = useState(false);
  useEscapeLayer(customizing, () => setCustomizing(false), 35);
  // opening the panel reads everything fresh; inside it, reads are reused until something changes
  useState(() => { C.clearAdminCache(); return 0; });
  const [section, setSectionState] = useState<Section>(() => (localStorage.getItem('isodraw.admin.section') as Section | null) ?? 'overview');
  const setSection = (x: Section) => { setCustomizing(false); setSectionState(x); try { localStorage.setItem('isodraw.admin.section', x); } catch { /* private */ } };
  const [scope, setScope] = useState<C.AdminScope | null>(null);
  const [find, setFind] = useState('');
  const [need2fa, setNeed2fa] = useState(false);
  const [users, setUsers] = useState<C.AdminUser[] | null>(null);
  const [directoryEpoch, setDirectoryEpoch] = useState(0);
  const directoryChanged = () => setDirectoryEpoch(n => n + 1);
  const [env, setEnv] = useState<C.AdminEnv | null>(null);
  const [saved, setSaved] = useState<C.AdminSettings | null>(null);
  const [form, setForm] = useState<C.AdminSettings | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [savedTick, setSavedTick] = useState(false);
  // v1.28 (A8): the overview's numbers open the matching filtered list
  const [userFilter, setUserFilter] = useState<{ status: C.UserStatus; n: number } | null>(null);
  const [projectTrash, setProjectTrash] = useState<{ trash: '0' | '1'; n: number } | null>(null);
  const [headMenu, setHeadMenu] = useState<HTMLElement | null>(null);
  const [restoredDraft, setRestoredDraft] = useState(false);
  const [envHelp, setEnvHelp] = useState<string | null>(null);
  const [no2fa, setNo2fa] = useState<number | null>(null);
  const discarding = useRef(false);
  const [auditFilter, setAuditFilter] = useState('');
  const meId = C.useCloud((c) => c.user?.id);
  useEffect(() => workspace.current ? startAdminMasonry(workspace.current, meId) : undefined, [meId]);
  const live = useAdminStream(scope && scope !== 'manager' ? section === 'overview' ? 'changes,stats,signins,clientErrors' : section === 'system' ? 'changes,health,instances,rooms,storage' : section === 'security' ? 'changes,signins' : 'changes' : '', meId);
  const overview = useAdminSample(live, 'stats', C.adminStats, !!scope && scope !== 'manager' && section === 'overview');
  const stats = overview.data?.stats;
  const meEmail = C.useCloud((c) => c.user?.email ?? '');
  const secRoot = useRef<HTMLFieldSetElement>(null);
  const [secQ, setSecQ] = useState('');
  useEffect(() => { setSecQ(''); }, [section]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try { const v = JSON.parse(localStorage.getItem('isodraw.admin.collapsed') || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
  });
  useEffect(() => { try { localStorage.setItem('isodraw.admin.collapsed', JSON.stringify(collapsed)); } catch { /* private browsing */ } }, [collapsed]);

  const load = async () => {
    try {
      const u = await C.adminScope();
      setScope(u.scope); directoryChanged();
      if (u.scope === 'manager') { setSection('users'); return; }
      // a section this role does not see (the last one opened by an admin on this browser, say)
      const cur = SECTIONS.find((x) => x.id === section);
      if (!cur || !visibleTo(cur, u.scope)) setSection('overview');
      const cfgR = await C.adminGetSettings();
      setEnv(cfgR.env);
      setSaved(cfgR.settings);
      // v1.28 (A1): changes left unsaved when the panel was closed come back (only if nobody changed the
      // settings on the server since)
      if (draftStash && draftStash.saved === JSON.stringify(cfgR.settings) && u.scope === 'admin') { setForm(draftStash.form); setRestoredDraft(true); }
      else setForm(structuredClone(cfgR.settings));
      draftStash = null;
    } catch (e) {
      const m = (e as Error).message;
      if (/two-factor/i.test(String((e as C.ApiError).body?.error ?? m))) setNeed2fa(true); else setErr(m);
    }
  };
  useEffect(() => { void load(); }, []);
  // The project filters need the directory; other screens load it only inside the relevant editor.
  useEffect(() => {
    if (!scope || section !== 'projects' || !SECTIONS.some(s => s.id === section && visibleTo(s, scope))) return;
    let active = true;
    C.adminUsersScoped().then(r => { if (active) setUsers(r.users); }).catch(e => { if (active) setErr((e as Error).message); });
    return () => { active = false; };
  }, [section, scope, directoryEpoch, live.revisions.users, live.revisions.groups]);

  const dirty = useMemo(() => !!form && JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);
  // Keep a remote settings update from overwriting an unsaved draft. Clean forms follow the server.
  const settingsBaseline = useRef({ saved, form, busy });
  settingsBaseline.current = { saved, form, busy };
  const [remoteSettings, setRemoteSettings] = useState(false);
  useEffect(() => {
    if (!scope || scope === 'manager' || !live.revisions.settings) return;
    let active = true;
    C.adminGetSettings().then(r => {
      if (!active) return;
      const current = settingsBaseline.current;
      if (JSON.stringify(r.settings) === JSON.stringify(current.saved)) return;
      if (current.busy || !current.saved || JSON.stringify(current.form) !== JSON.stringify(current.saved)) { setRemoteSettings(true); return; }
      setSaved(r.settings); setForm(structuredClone(r.settings)); setEnv(r.env); setRemoteSettings(false);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [scope, live.revisions.settings]);
  const patch = (fn: (f: C.AdminSettings) => void) => setForm((f) => { if (!f) return f; const n = structuredClone(f); fn(n); return n; });

  const lock = useLock();
  const saveNow = async (): Promise<boolean> => {
    if (!form) return false;
    setBusy('save'); setErr('');
    try {
      const clean = await C.adminSaveSettings(form);
      setSaved(clean); setForm(structuredClone(clean)); setRemoteSettings(false); setSavedTick(true); setRestoredDraft(false);
      setTimeout(() => setSavedTick(false), 2500);
      void loadServerConfig(); // the open app picks the changes up immediately
      return true;
    } catch (e) { setErr((e as Error).message); return false; } finally { setBusy(null); }
  };
  const save = () => lock(async () => { await saveNow(); });

  /** auditors see every setting but change none */
  const readOnly = scope === 'auditor';
  const canEdit = scope === 'admin';
  const sections = SECTIONS.filter((s) => visibleTo(s, scope));
  const found = useMemo(() => {
    const q = fold(find.trim());
    if (!q) return null;
    return sections.filter((s) => [s.label, ...(s.kw ?? [])].some((k) => fold(t(k)).includes(q) || fold(k).includes(q)));
  }, [find, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  // v1.28 (A1): closing with unsaved changes asks first (the × button and Escape); a reload warns too
  const unsaved = dirty && canEdit;
  const requestClose = async () => {
    if (!unsaved) { close(); return; }
    const pick = await askChoice(t('Save your changes?'), t('Some settings were changed but not saved yet.'), [
      { id: 'save', label: t('Save and close'), tone: 'primary' }, { id: 'discard', label: t('Discard changes'), tone: 'danger' }, { id: 'cancel', label: t('Keep editing') }]);
    if (pick === 'save') { if (await saveNow()) close(); }
    else if (pick === 'discard') { discarding.current = true; close(); }
  };
  useEscapeLayer(unsaved, () => void requestClose(), 5);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [unsaved]);
  const stashRef = useRef<{ unsaved: boolean; saved: C.AdminSettings | null; form: C.AdminSettings | null }>({ unsaved: false, saved: null, form: null });
  stashRef.current = { unsaved, saved, form };
  useEffect(() => () => {
    const x = stashRef.current;
    draftStash = x.unsaved && !discarding.current && x.saved && x.form ? { saved: JSON.stringify(x.saved), form: x.form } : null;
  }, []);
  const dirtySections = useMemo(() => {
    const out = new Set<Section>();
    if (!form || !saved || !dirty) return out;
    for (const k of Object.keys(form) as (keyof C.AdminSettings)[]) if (JSON.stringify(form[k]) !== JSON.stringify(saved[k])) { const sec = KEY_SECTION[k]; if (sec) out.add(sec); }
    return out;
  }, [form, saved, dirty]);
  // v1.28 (A8): how many accounts have no two-factor, for the overview's to-do list
  useEffect(() => {
    if (section !== 'overview' || !scope || scope === 'manager') return;
    let on = true;
    C.adminUserPage({ status: 'no2fa', limit: 1, offset: 0 }).then((r) => { if (on) setNo2fa(r.counts?.no2fa ?? null); }).catch(() => undefined);
    return () => { on = false; };
  }, [section, scope, live.revisions.users]);
  const go = (x: Section) => { setSection(x); setFind(''); workspace.current?.scrollTo({ top: 0 }); };
  const openUsers = (status: C.UserStatus) => { setUserFilter((f) => ({ status, n: (f?.n ?? 0) + 1 })); go('users'); };
  const openProjects = (trash: '0' | '1') => { setProjectTrash((f) => ({ trash, n: (f?.n ?? 0) + 1 })); go('projects'); };
  const me2fa = C.useCloud((c) => !!c.user?.twoFactor);
  const nav = navOf(section);
  const navVisible = NAV.filter((n) => n.sections.some((x) => sections.some((v) => v.id === x)));
  const subTabs = nav.sections.filter((x) => sections.some((v) => v.id === x));
  const canArrange = () => (workspace.current?.querySelectorAll('[data-admin-key]').length ?? 0) > 1;

  const envOk = (kind?: 'ai' | 'smtp' | 'oauth') =>
    !kind || !env ? true : kind === 'ai' ? env.aiConfigured : kind === 'smtp' ? env.smtpConfigured : env.oauthConfigured.length > 0;

  return (
    <AdminLiveContext.Provider value={live}><div className="admin-page" role="dialog" aria-modal="true" aria-label={t('Admin panel')}>
      <header className="admin-top">
        <b><Icon name="settings" size={17} /> {scope === 'manager' ? t('Manage my groups') : t('Admin panel')}</b>
        {scope && scope !== 'admin' && scope !== 'manager' && <span className={'tagchip role-' + scope}>{scope === 'auditor' ? t('Auditor — read-only') : t('Support')}</span>}
        {scope && scope !== 'manager' && <span className={'overview-live' + (live.status === 'live' ? '' : live.status === 'denied' ? ' error' : ' pending')} title="Admin data stream · SSE"><i aria-hidden="true" />{live.status === 'live' ? t('Live') : live.status === 'fallback' ? t('Reconnecting…') : live.status === 'denied' ? t('Access denied') : t('Connecting…')}</span>}
        {env?.publicUrl && <span className="muted small hide-sm">{env.publicUrl}</span>}
        <span className="grow" />
        {scope === 'admin' && saved && <QuickMaintenance saved={saved} onSaved={(x) => { setSaved(x); setForm((f) => (f ? { ...f, maintenance: x.maintenance } : f)); void loadServerConfig(); }} />}
        {err && <span className="err" role="alert">{err}</span>}
        {savedTick && !dirty && <span className="ok-note" role="status"><Icon name="check" size={14} /> {t('Saved')}</span>}
        {dirty && canEdit && <>
          <button type="button" className="btn sm" onClick={() => setForm(structuredClone(saved))}>{t('Discard changes')}</button>
          <button type="button" className="btn sm primary" disabled={busy === 'save'} onClick={() => void save()}>{busy === 'save' ? '…' : t('Save changes')}</button>
        </>}
        {scope && scope !== 'manager' && <button type="button" className={'ib admin-head-more' + (customizing ? ' on' : '')} data-menu-toggle="" aria-haspopup="menu" aria-expanded={!!headMenu} aria-label={t('Layout options')} title={t('Layout options')}
          onClick={(e) => setHeadMenu(headMenu ? null : e.currentTarget)}><Icon name="layout" size={16} /></button>}
        {headMenu && <PopMenu anchor={headMenu} label={t('Layout options')} onClose={() => setHeadMenu(null)} items={[
          { label: t('Customize layout'), icon: 'layout', checked: customizing, disabled: !customizing && !canArrange(), hint: canArrange() ? t('Drag cards to rearrange. Alt + arrow keys also work.') : t('This page has no cards to rearrange'), run: () => setCustomizing((v) => !v) },
          { label: t('Reset layout'), icon: 'replay', disabled: !canArrange(), run: () => workspace.current?.dispatchEvent(new Event('admin-layout-reset')) },
        ]} />}
        <button type="button" className="ib" aria-label={t('Close')} onClick={() => void requestClose()}><Icon name="close" size={16} /></button>
      </header>
      <div className="admin-body">
        <nav className="admin-nav" aria-label={t('Admin sections')}>
          {scope !== 'manager' && <div className="admin-find">
            <Icon name="search" size={14} />
            <input value={find} placeholder={t('Find a setting…')} aria-label={t('Find a setting')} onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && found?.[0]) { setSection(found[0].id); setFind(''); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFind(''); e.currentTarget.blur(); } }} />
            {find && <button type="button" className="ib" aria-label={t('Clear')} onClick={() => setFind('')}><Icon name="close" size={13} /></button>}
          </div>}
          {scope && scope !== 'manager' && <Select className="admin-nav-select" aria-label={t('Admin section')} value={section}
            onChange={(e) => go(e.target.value as Section)}>
            {CATS.map(([cat, label]) => { const list = navVisible.filter((n) => n.cat === cat); return list.length ? <optgroup key={cat} label={t(label)}>
              {list.flatMap((n) => { const subs = n.sections.filter((x) => sections.some((v) => v.id === x)); return subs.map((x) => <option key={x} value={x}>{subs.length > 1 ? `${t(n.label)} › ${t(SUB_LABEL[x] ?? x)}` : t(n.label)}{dirtySections.has(x) ? ' •' : ''}</option>); })}
            </optgroup> : null; })}
          </Select>}
          {found ? <>
            {found.map((x) => { const n = navOf(x.id); return (
              <button key={x.id} type="button" className={section === x.id ? 'on' : ''} onClick={() => go(x.id)}>
                <Icon name={x.icon} size={15} /> {n.sections.length > 1 ? <>{t(n.label)} › {t(SUB_LABEL[x.id] ?? x.label)}</> : t(x.label)}
              </button>
            ); })}
            {!found.length && <p className="muted small nav-none">{t('Nothing matches.')}</p>}
          </> : CATS.map(([cat, label]) => {
            const list = navVisible.filter((n) => n.cat === cat);
            if (!list.length) return null;
            return <div key={cat} className="nav-cat">
              {scope !== 'manager' && <span className="nav-cat-h">{t(label)}</span>}
              {list.map((n) => { const on = n.id === nav.id, first = n.sections.find((x) => sections.some((v) => v.id === x))!, changed = n.sections.some((x) => dirtySections.has(x));
                return <button key={n.id} type="button" className={on ? 'on' : ''} aria-current={on ? 'page' : undefined} onClick={() => go(on ? section : first)}>
                  <Icon name={n.icon} size={15} /> {t(n.id === 'users' && scope === 'manager' ? 'People in my groups' : n.label)}
                  {changed && <span className="nav-dirty" title={t('Unsaved changes')} aria-label={t('Unsaved changes')} />}
                </button>; })}
            </div>;
          })}
        </nav>
        <div ref={workspace} className={'admin-content admin-section-' + section + (readOnly ? ' ro' : '') + (customizing ? ' admin-layout-edit' : '')}>
          {scope && subTabs.length > 1 && <div className="admin-subtabs" role="tablist" aria-label={t(nav.label)}>
            {subTabs.map((x) => <button key={x} type="button" role="tab" aria-selected={section === x} className={section === x ? 'on' : ''} onClick={() => go(x)}>
              {t(SUB_LABEL[x] ?? x)}{dirtySections.has(x) && <span className="nav-dirty" title={t('Unsaved changes')} aria-label={t('Unsaved changes')} />}</button>)}
          </div>}
          {/* v1.34: every section without a list search of its own gets one */}
          {scope && SECTION_FILTER.has(section) && <SectionFilter key={section} root={secRoot} value={secQ} onChange={setSecQ}
            placeholder={section === 'features' ? t('Search features, e.g. simulation, timeline…') : undefined} />}
          {customizing && <div className="admin-layout-banner" role="status"><Icon name="layout" size={14} /> {t('Drag cards to rearrange. Alt + arrow keys also work.')}
            <span className="grow" />
            <button type="button" className="btn xs" onClick={() => workspace.current?.dispatchEvent(new Event('admin-layout-reset'))}>{t('Reset layout')}</button>
            <button type="button" className="btn xs primary" onClick={() => setCustomizing(false)}>{t('Done')}</button></div>}
          {restoredDraft && dirty && <p className="warn-note small" role="status">{t('Your unsaved changes from before were kept.')} <button type="button" className="btn xs" onClick={() => { setForm(structuredClone(saved)); setRestoredDraft(false); }}>{t('Discard them')}</button></p>}
          {readOnly && FORM_SECTIONS.has(section) && <p className="ro-note" role="note"><Icon name="eye" size={14} /> {t('Read-only: auditors see every setting, an administrator changes them.')}</p>}
          <fieldset ref={secRoot} className="ro-fieldset" disabled={readOnly && FORM_SECTIONS.has(section) && section !== 'connectors'}>
          {remoteSettings && <p className="warn-note small" role="status">{t('Settings changed on the server. Your draft has been kept.')} <button type="button" className="btn xs" disabled={!!busy} onClick={() => { if (dirty && !window.confirm(t('Discard your unsaved changes?'))) return; void C.adminGetSettings().then(r => { setSaved(r.settings); setForm(structuredClone(r.settings)); setEnv(r.env); setRemoteSettings(false); }).catch(e => setErr((e as Error).message)); }}>{t('Refresh')}</button></p>}
          <Suspense fallback={<Loading rows={4} />}>
          {scope === null && !need2fa && !err && <Loading rows={4} />}
          {need2fa && <div className="asec">
            <h3>{t('Two-factor authentication required')}</h3>
            <p className="muted">{t('This server requires admins to use two-factor authentication. Turn it on in the Account dialog, then open the Admin panel again.')}</p>
            <button type="button" className="btn primary" onClick={() => useEditor.getState().set({ dialog: 'account' })}>{t('Open Account')}</button>
          </div>}
          {section === 'overview' && scope && scope !== 'manager' && <div className="asec">
            <div className="admin-overview-heading">
              <h3>{t('Overview')}</h3>
              <span className={'overview-live' + (overview.error ? ' error' : overview.status === 'live' ? '' : ' pending')} title={overview.error || 'Server-sent events · REST fallback'}>
                <i aria-hidden="true" />{overview.error ? t('Refresh failed') : overview.status === 'live' ? t('Live') : overview.status === 'fallback' ? 'Fallback' : t('Loading…')}
              </span>
              {overview.at > 0 && <span className="muted small overview-checked">{t('Checked at {time}', { time: new Date(overview.at).toLocaleTimeString() })}</span>}
            </div>
            {overview.error && <p className="err small" role="alert">{overview.error}</p>}
            {!stats && !overview.error && <Loading />}
            {/* v1.28 (A8): each number opens the list behind it */}
            {stats && <div className="admin-stats">
              {([[t('Accounts'), stats.users, () => openUsers('accounts')], [t('Guests'), stats.guests, () => openUsers('guests')], [t('Projects'), stats.projects, () => openProjects('0')],
                [t('Trashed'), stats.trashed, () => openProjects('1')], [t('Sessions'), stats.sessions, null], [t('Storage'), fmtBytes(stats.bytes), () => go('system')]] as const).map(([k, v, open]) => open
                ? <button key={k} type="button" className="admin-stat link-stat" onClick={open} title={t('Open the list')}><b>{v}</b><span className="muted small">{k} <Icon name="chevronRight" size={12} /></span></button>
                : <div key={k} className="admin-stat"><b>{v}</b><span className="muted small">{k}</span></div>)}
            </div>}
            {stats?.projectBytes !== undefined && <p className="muted small">{t('Storage')}: {t('projects')} {fmtBytes(stats.projectBytes)} · {t('pictures')} {fmtBytes(stats.blobBytes ?? 0)} · {t('version history')} {fmtBytes(stats.versionBytes ?? 0)}</p>}
            {(() => {
              const todo: { key: string; text: string; action?: [string, () => void]; env?: string }[] = [];
              if (env && !env.smtpConfigured) todo.push({ key: 'smtp', text: t('Email is not set up: password resets and invitations are only printed to the server log.'), env: 'SMTP_URL=smtp://user:pass@smtp.example.com:587' });
              if (no2fa) todo.push({ key: 'no2fa', text: t('{n} account(s) have no two-factor authentication.', { n: no2fa }), action: [t('Show them'), () => openUsers('no2fa')] });
              if (!me2fa) todo.push({ key: 'me2fa', text: t('Your own account has no two-factor authentication.'), action: [t('Open Account'), () => useEditor.getState().set({ dialog: 'account' })] });
              if (form && canEdit && !form.security.require2faForAdmins) todo.push({ key: 'req2fa', text: t('Admins are not required to use two-factor authentication.'), action: [t('Open Security'), () => go('security')] });
              if (form && canEdit && !form.backup?.enabled) todo.push({ key: 'backup', text: t('Automatic backups are off.'), action: [t('Open Backup'), () => go('backup')] });
              return <section className="admin-todo" aria-label={t('Needs attention')}>
                <h4 className="sub-h"><Icon name="alert" size={14} /> {t('Needs attention')}{todo.length > 0 && <span className="chip-n">{todo.length}</span>}</h4>
                {todo.length ? <ul>{todo.map((x) => <li key={x.key}><span>{x.text}</span>
                  {x.action && <button type="button" className="btn xs" onClick={x.action[1]}>{x.action[0]}</button>}
                  {x.env && <button type="button" className="btn xs" aria-expanded={envHelp === x.key} onClick={() => setEnvHelp(envHelp === x.key ? null : x.key)}>{t('How to enable')}</button>}
                  {x.env && envHelp === x.key && <div className="env-hint muted small"><code>{x.env}</code> — {t('in .env, then restart the server (see docs/DEPLOY.md)')}</div>}</li>)}</ul>
                  : <p className="ok-note small"><Icon name="check" size={14} /> {t('Nothing needs attention.')}</p>}
              </section>;
            })()}
            <div className="admin-overview-grid"><section className="admin-dashboard-card" data-admin-key="signins"><h4 className="sub-h"><Icon name="shield" size={14} /> {t('Sign-ins in the last 24 hours')}</h4>
            <SigninAttempts compact onOpenAudit={() => { setAuditFilter('auth.login_failed'); setSection('audit'); }} />
            </section><section className="admin-dashboard-card" data-admin-key="browser-errors"><RecentClientErrors onAll={() => { setAuditFilter('client.'); setSection('audit'); }} /></section><section className="admin-dashboard-card admin-environment" data-admin-key="environment"><h4 className="sub-h">{t('Server environment')}</h4>
            {env && <div className="admin-env">
              {([
                [env.smtpConfigured, 'SMTP', env.smtpConfigured ? t('emails are sent') : t('reset/invite links are printed to the server log'), null],
                [env.aiConfigured, 'AI', env.aiConfigured ? t('API key configured') : t('set AI_API_KEY in .env to enable'), scope === 'admin' || scope === 'auditor' ? () => go('ai') : null],
                [env.oauthConfigured.length > 0, 'OAuth', env.oauthConfigured.length ? env.oauthConfigured.join(', ') : t('no providers configured in .env'), scope === 'admin' || scope === 'auditor' ? () => go('connectors') : null],
                [!!form?.sso.enabled && !!form.sso.issuer && !!form.sso.clientId, 'SSO', form?.sso.enabled && form.sso.issuer ? `${form.sso.name} · ${form.sso.issuer.replace(/^https?:\/\//, '').split('/')[0]}` : t('company sign-in is off (Sign-in & connectors)'), scope === 'admin' || scope === 'auditor' ? () => go('connectors') : null],
                [env.metricsToken, t('Metrics token'), '/api/metrics', null],
              ] as const).map(([ok, name, note, open]) => (
                <div key={name} className={'env-row' + (ok ? ' ok' : '')}><span className="env-dot" aria-hidden="true" /><b>{name}</b><span className="muted small">{note}</span>
                  {open && <button type="button" className="btn xs env-open" onClick={open}>{t('Configure')}</button>}</div>
              ))}
            </div>}
            {env && <p className="muted small">{t('Admins')}: {env.admins.join(', ')} — {t('set by ADMIN_EMAILS in .env')}.</p>}
            </section></div>
          </div>}

          {section === 'users' && scope && <UserList key={userFilter?.n ?? 0} initialStatus={userFilter?.status} scope={scope} meId={meId} onChanged={directoryChanged} />}

          {section === 'features' && form && <div className="asec admin-settings-grid">
            <h3>{t('Features')}</h3>
            <p className="muted small">{t('Every switch is stored in the database and applies immediately: the app hides the feature and the server blocks it. A group\'s master switch overrides everything inside it.')}</p>
            <div className="ag-grid">
            {TREE.map((g) => {
              const group = form.features[g.key] as unknown as Record<string, boolean>;
              const on = group.enabled;
              const active = g.children.filter((ch) => group[ch.key]).length;
              return (
                <section key={g.key} data-admin-key={g.key} className={'ag' + (on ? '' : ' off') + (!secQ && collapsed[g.key] ? ' collapsed' : '')}>
                  <header className="ag-head">
                    <label className="pswitch">
                      <input type="checkbox" checked={on} onChange={(e) => patch((n) => { (n.features[g.key] as unknown as Record<string, boolean>).enabled = e.target.checked; })} />
                      <span className="knob" aria-hidden="true" />
                    </label>
                    <button type="button" className="ag-title" onClick={() => setCollapsed((cc) => ({ ...cc, [g.key]: !cc[g.key] }))} aria-expanded={!collapsed[g.key]}>
                      <b>{t(g.label)}</b><span className="muted small">{t(g.hint)}</span>
                    </button>
                    <span className="ag-count muted small">{active}/{g.children.length} {t('on')}</span>
                    <button type="button" className="ag-chev" aria-label={collapsed[g.key] ? t('Expand group') : t('Collapse group')} onClick={() => setCollapsed((cc) => ({ ...cc, [g.key]: !cc[g.key] }))}><Chevron open={!collapsed[g.key]} size={16} /></button>
                  </header>
                  {(!collapsed[g.key] || !!secQ) && <div className="ag-kids">
                    {g.children.map((ch) => (
                      <label key={ch.key} className={'ag-kid' + (envOk(ch.env) ? '' : ' needs-env')}>
                        <input type="checkbox" className="pcheck" disabled={!on} checked={group[ch.key]}
                          onChange={(e) => patch((n) => { (n.features[g.key] as unknown as Record<string, boolean>)[ch.key] = e.target.checked; })} />
                        <span className="ag-kid-main">
                          <b>{t(ch.label)}</b>
                          <small className="muted">{t(ch.hint)}{!envOk(ch.env) && <> — <em>{t('not configured in .env yet')}</em></>}</small>
                        </span>
                      </label>
                    ))}
                  </div>}
                </section>
              );
            })}
            </div>
            <SharingRules form={form} patch={patch} />
          </div>}

          {section === 'org' && (scope === 'admin' || scope === 'auditor') && <OrgAssetsSection />}

          {section === 'system' && scope && scope !== 'manager' && <>
            <HealthSection>
              <section className="admin-dashboard-card" data-admin-key="servers-rooms"><ServersAndRooms scope={scope} /></section>
              <section className="admin-dashboard-card" data-admin-key="storage"><StorageTables /></section>
            </HealthSection>
          </>}
          {section === 'projects' && scope && scope !== 'manager' && <ProjectsSection key={projectTrash?.n ?? 0} initialTrash={projectTrash?.trash} users={users ?? []} scope={scope} />}
          {section === 'ai' && form && <AiSection form={form} patch={patch} />}
          {section === 'connectors' && form && <ConnectorsSection form={form} patch={patch} env={env} readOnly={readOnly} />}
          {section === 'maintenance' && form && <div className="asec admin-settings-grid">
            <h3>{t('Maintenance & email')}</h3>
            <MaintenanceSection form={form} patch={patch} meEmail={meEmail} />
            <AlertsSettings form={form} patch={patch} dirty={dirty} />
          </div>}

          {section === 'shapes' && form && <ShapesSection shapes={form.shapes ?? { enabled: true, off: [] }}
            patch={(fn) => patch((n) => { n.shapes ??= { enabled: true, off: [] }; fn(n.shapes); })} />}

          {section === 'templates' && form && <TemplatesSection templates={form.templates ?? { enabled: true, off: [] }}
            featureOn={form.features.editing.enabled && form.features.editing.templates}
            turnFeatureOn={() => patch((n) => { n.features.editing.enabled = true; n.features.editing.templates = true; })}
            patch={(fn) => patch((n) => { n.templates ??= { enabled: true, off: [] }; fn(n.templates); })} />}

          {section === 'limits' && form && <div className="asec admin-settings-grid">
            <h3>{t('Limits')}</h3>
            <SubSec title={t('Projects & storage')} hint={t('How much each account may create.')}>
              <label className="afield"><span>{t('Max projects per account')}</span>
                <input type="number" min={0} max={100000} value={form.limits.maxProjectsPerUser} onChange={(e) => patch((n) => { n.limits.maxProjectsPerUser = +e.target.value || 0; })} />
                <small className="muted">{t('0 = unlimited')}</small></label>
              <label className="afield"><span>{t('Storage per account (MB)')}</span>
                <input type="number" min={0} max={1000000} value={form.limits.maxStorageMBPerUser} onChange={(e) => patch((n) => { n.limits.maxStorageMBPerUser = +e.target.value || 0; })} />
                <small className="muted">{t('0 = unlimited')}</small></label>
              <label className="afield"><span>{t('Max pages per project')}</span>
                <input type="number" min={1} max={500} value={form.limits.maxPagesPerProject} onChange={(e) => patch((n) => { n.limits.maxPagesPerProject = +e.target.value || 1; })} />
                <small className="muted"> </small></label>
            </SubSec>
            <SubSec title={t('Versions & trash')} hint={t('What the server keeps over time.')}>
              <label className="afield"><span>{t('Version snapshots kept per project')}</span>
                <input type="number" min={1} max={10000} value={form.limits.versionsKeep} onChange={(e) => patch((n) => { n.limits.versionsKeep = +e.target.value || 1; })} />
                <small className="muted"> </small></label>
              <label className="afield"><span>{t('Automatic snapshot every (minutes)')}</span>
                <input type="number" min={0} max={1440} value={form.limits.autoSnapshotMinutes} onChange={(e) => patch((n) => { n.limits.autoSnapshotMinutes = +e.target.value || 0; })} />
                <small className="muted">{t('0 = off')}</small></label>
              <label className="afield"><span>{t('Trash retention (days)')}</span>
                <input type="number" min={1} max={3650} value={form.limits.trashRetentionDays} onChange={(e) => patch((n) => { n.limits.trashRetentionDays = +e.target.value || 1; })} />
                <small className="muted">{t('Trashed projects older than this are removed for good.')}</small></label>
              <label className="ag-kid solo-flat span2">
                <input type="checkbox" className="pcheck" checked={form.limits.versionsThin !== false} onChange={(e) => patch((n) => { n.limits.versionsThin = e.target.checked; })} />
                <span className="ag-kid-main"><b>{t('Thin out old automatic versions')}</b><small className="muted">{t('Every automatic version of the last 24 hours is kept, then the last one of each day for 30 days, then the last one of each week. Versions someone named are always kept. Saves most of the space history takes.')}</small></span>
              </label>
            </SubSec>
            <SubSec title={t('Sharing & sessions')} hint={t('Links, sign-ins and guests.')}>
              <label className="afield"><span>{t('Longest share-link expiry (days)')}</span>
                <input type="number" min={0} max={3650} value={form.limits.shareLinkMaxDays} onChange={(e) => patch((n) => { n.limits.shareLinkMaxDays = +e.target.value || 0; })} />
                <small className="muted">{t('0 = links may be permanent')}</small></label>
              <label className="afield"><span>{t('Max share links per project')}</span>
                <input type="number" min={0} max={1000} value={form.limits.maxShareLinksPerProject} onChange={(e) => patch((n) => { n.limits.maxShareLinksPerProject = +e.target.value || 0; })} />
                <small className="muted">{t('0 = unlimited')}</small></label>
              <label className="afield"><span>{t('Session length (days)')}</span>
                <input type="number" min={1} max={365} value={form.limits.sessionDays} onChange={(e) => patch((n) => { n.limits.sessionDays = +e.target.value || 1; })} />
                <small className="muted">{t('Applies to sign-ins from now on.')}</small></label>
              <label className="afield"><span>{t('Remove idle guest accounts after (days)')}</span>
                <input type="number" min={0} max={3650} value={form.limits.guestRetentionDays} onChange={(e) => patch((n) => { n.limits.guestRetentionDays = +e.target.value || 0; })} />
                <small className="muted">{t('0 = keep forever. Guests with no remaining session are removed together with their projects.')}</small></label>
              <label className="afield"><span>{t('Keep audit log for (days)')}</span>
                <input type="number" min={0} max={3650} value={form.limits.auditRetentionDays ?? 365} onChange={(e) => patch((n) => { n.limits.auditRetentionDays = +e.target.value || 0; })} />
                <small className="muted">{t('Older entries are deleted by the hourly cleanup. 0 = keep forever.')}</small></label>
            </SubSec>
            <SubSec title={t('Inactivity & storage warning')} hint={t('When someone counts as inactive, and when they hear that their storage is filling up.')}>
              <label className="afield"><span>{t('Inactive after (days without activity)')}</span>
                <input type="number" min={7} max={3650} value={form.limits.inactiveDays ?? 90} onChange={(e) => patch((n) => { n.limits.inactiveDays = +e.target.value || 90; })} />
                <small className="muted">{t('The “Inactive” filter in Users.')}</small></label>
              <label className="afield"><span>{t('Warn people at (% of their storage)')}</span>
                <input type="number" min={0} max={99} value={form.limits.storageWarnPercent ?? 80} onChange={(e) => patch((n) => { n.limits.storageWarnPercent = Math.max(0, Math.min(99, +e.target.value || 0)); })} />
                <small className="muted">{t('A notification (and an e-mail when the server sends mail), at most once a week. Only for people with a storage limit. 0 = never.')}</small></label>
            </SubSec>
          </div>}

          {section === 'appearance' && form && <div className="asec admin-settings-grid">
            <h3>{t('Appearance & banner')}</h3>
            <SubSec title={t('Branding')} hint={t('Shown in the top bar and the browser tab.')}>
              <label className="afield"><span>{t('App name')}</span>
                <input value={form.branding.appName} maxLength={60} onChange={(e) => patch((n) => { n.branding.appName = e.target.value; })} /></label>
            </SubSec>
            <BrandingFields form={form} patch={patch} />
            <SubSec title={t('Announcement banner')} hint={t('A bar every user sees under the top bar; empty hides it.')}>
              <label className="afield span2"><span>{t('Message')}</span>
                <textarea rows={2} maxLength={300} value={form.branding.announcement} onChange={(e) => patch((n) => { n.branding.announcement = e.target.value; })} /></label>
              <label className="afield"><span>{t('Banner link (optional, https://…)')}</span>
                <input value={form.branding.announcementLink} placeholder="https://…" onChange={(e) => patch((n) => { n.branding.announcementLink = e.target.value; })} /></label>
              <label className="ag-kid solo-flat span2">
                <input type="checkbox" className="pcheck" checked={form.branding.announcementDismissible !== false} onChange={(e) => patch((n) => { n.branding.announcementDismissible = e.target.checked; })} />
                <span className="ag-kid-main"><b>{t('People may close the banner')}</b><small className="muted">{t('A closed banner stays closed (also after F5) until you change its text. Turn this off for notices everyone must keep seeing — for maintenance, use the Maintenance switch at the top instead.')}</small></span>
              </label>
              <div className="afield"><span>{t('Banner tone')}</span>
                <div className="seg" role="radiogroup" aria-label={t('Banner tone')}>
                  {(['info', 'warn'] as const).map((v) => (
                    <button key={v} type="button" className={form.branding.announcementTone === v ? 'on' : ''} onClick={() => patch((n) => { n.branding.announcementTone = v; })}>{v === 'info' ? t('Info') : t('Warning')}</button>
                  ))}
                </div>
              </div>
            </SubSec>
            <SubSec title={t('Defaults for new users')} hint={t('Users who already picked a language or theme keep their own choice.')}>
              <label className="afield"><span>{t('Language')}</span>
                <Select value={form.defaults.language} aria-label={t('Language')} onChange={(e) => patch((n) => { n.defaults.language = e.target.value as 'auto' | 'en' | 'vi'; })}>
                  <option value="auto">{t('Browser language')}</option><option value="en">English</option><option value="vi">Tiếng Việt</option>
                </Select></label>
              <label className="afield"><span>{t('Theme')}</span>
                <Select value={form.defaults.theme} aria-label={t('Theme')} onChange={(e) => patch((n) => { n.defaults.theme = e.target.value as 'auto' | 'paper' | 'dark' | 'contrast'; })}>
                  <option value="auto">{t('System / unset')}</option><option value="paper">{t('Paper')}</option><option value="dark">{t('Dark')}</option><option value="contrast">{t('High contrast')}</option>
                </Select></label>
              <label className="afield"><span>{t('3D art style')}</span>
                <Select value={form.defaults.artStyle} aria-label={t('3D art style')} onChange={(e) => patch((n) => { n.defaults.artStyle = e.target.value as 'auto' | 'paper' | 'anime'; })}>
                  <option value="auto">{t('System / unset')}</option><option value="paper">{t('Paper')}</option><option value="anime">Anime</option>
                </Select></label>
              <label className="afield"><span>{t('Grid')}</span>
                <Select value={form.defaults.grid} aria-label={t('Grid')} onChange={(e) => patch((n) => { n.defaults.grid = e.target.value as 'auto' | 'on' | 'off'; })}>
                  <option value="auto">{t('System / unset')}</option><option value="on">{t('On')}</option><option value="off">{t('Off')}</option>
                </Select></label>
              <label className="afield"><span>{t('Snap to grid')}</span>
                <Select value={form.defaults.snap} aria-label={t('Snap to grid')} onChange={(e) => patch((n) => { n.defaults.snap = e.target.value as 'auto' | 'on' | 'off'; })}>
                  <option value="auto">{t('System / unset')}</option><option value="on">{t('On')}</option><option value="off">{t('Off')}</option>
                </Select></label>
            </SubSec>
          </div>}

          {section === 'security' && form && <div className="asec admin-settings-grid">
            <h3>{t('Security')}</h3>
            <p className="muted small">{t('Keycloak / SSO, Google, GitHub and LDAP are set up in Sign-in & connectors.')} <button type="button" className="link small" onClick={() => setSection('connectors')}>{t('Open')}</button></p>
            <SubSec title={t('Sign-in attempts')} hint={t('Failed sign-ins by account and by address — a sign of someone guessing passwords.')} grid={false}>
              <SigninAttempts onOpenAudit={() => { setAuditFilter('auth.login_failed'); setSection('audit'); }} />
            </SubSec>
            <SubSec title={t('Sharing')} hint={t('Checks before content leaves the workspace.')} grid={false}>
              <label className="ag-kid solo-flat">
                <input type="checkbox" className="pcheck" checked={form.security.requireVerifiedEmailForShare} onChange={(e) => patch((n) => { n.security.requireVerifiedEmailForShare = e.target.checked; })} />
                <span className="ag-kid-main"><b>{t('Require a verified email before sharing')}</b><small className="muted">{t('Only enforced when the server can send mail (SMTP_URL).')}</small></span>
              </label>
            </SubSec>
            <SubSec title={t('Sign-up & sign-in')} hint={t('Who may register, and brute-force protection.')}>
              <label className="afield span2"><span>{t('Email domains allowed to sign up (comma-separated; empty = any)')}</span>
                <input value={form.security.allowedEmailDomains} placeholder="company.com, partner.vn" onChange={(e) => patch((n) => { n.security.allowedEmailDomains = e.target.value; })} /></label>
              <label className="afield"><span>{t('Auth attempts per IP per 15 minutes')}</span>
                <input type="number" min={5} max={10000} value={form.security.authRateLimitPer15m} onChange={(e) => patch((n) => { n.security.authRateLimitPer15m = +e.target.value || 5; })} /></label>
            </SubSec>
            <SubSec title={t('Two-factor authentication')} hint={t('Codes from an authenticator app on top of the password.')} grid={false}>
              <label className="ag-kid solo-flat">
                <input type="checkbox" className="pcheck" checked={form.security.require2faForAdmins} onChange={(e) => patch((n) => { n.security.require2faForAdmins = e.target.checked; })} />
                <span className="ag-kid-main"><b>{t('Require two-factor for admins')}</b><small className="muted">{t('Admins without two-factor are sent to the Account dialog to turn it on before they can use this panel. Turn yours on first.')}</small></span>
              </label>
            </SubSec>
            <SecurityExtras form={form} patch={patch} env={env} />
            <SubSec title={t('Embedding in other sites')} hint={t('View links can be shown inside Confluence, an intranet page… with an <iframe>.')} grid={false}>
              <label className="ag-kid solo-flat">
                <input type="checkbox" className="pcheck" checked={form.security.allowEmbedding ?? true} onChange={(e) => patch((n) => { n.security.allowEmbedding = e.target.checked; })} />
                <span className="ag-kid-main"><b>{t('Allow embedding view links')}</b><small className="muted">{t('Only links that end in “&embed=1” can be framed; the rest of the app never can. The embed is always read-only.')}</small></span>
              </label>
              <label className="afield span2"><span>{t('Sites allowed to embed (space-separated origins; empty = any site)')}</span>
                <input value={form.security.embedOrigins ?? ''} disabled={form.security.allowEmbedding === false} placeholder="https://wiki.company.com https://intranet.company.vn"
                  onChange={(e) => patch((n) => { n.security.embedOrigins = e.target.value; })} /></label>
            </SubSec>
            <GitHostsSettings form={form} patch={patch} />
            <SubSec title={t('From the server environment')} hint={t('Set in .env — see docs/DEPLOY.md.')} grid={false}>
              <p className="muted small env-note">{t('Session cookies & HTTPS (COOKIE_SECURE, TRUST_PROXY) · CSP (DISABLE_CSP) · metrics token (METRICS_TOKEN) · CORS origins (ALLOWED_ORIGINS) · admin list (ADMIN_EMAILS).')}</p>
            </SubSec>
          </div>}

          {section === 'groups' && (scope === 'admin' || scope === 'auditor') && <GroupsSection onChanged={directoryChanged} />}
          {section === 'audit' && scope && scope !== 'manager' && <AuditSection key={auditFilter} initialAction={auditFilter}
            onRestored={canEdit ? (x) => { setSaved(x); setForm(structuredClone(x)); void loadServerConfig(); } : undefined} />}
          {section === 'integrations' && form && (scope === 'admin' || scope === 'auditor') && <IntegrationsSection form={form} patch={patch} readOnly={readOnly} dirty={dirty} />}
          {section === 'broadcast' && scope === 'admin' && <BroadcastSection smtp={!!env?.smtpConfigured} />}
          {section === 'backup' && scope === 'admin' && <div className="asec admin-settings-grid">
            <h3>{t('Backup & restore')}</h3>
            {form && <AutoBackups form={form} patch={patch} env={env} dirty={dirty} />}
            <BackupSection onRestored={() => { void load(); }} />
          </div>}
          </Suspense></fieldset>
        </div>
      </div>
      <ConfirmHost />
    </div></AdminLiveContext.Provider>
  );
}
