import { useEscapeLayer } from './escape';
import { Select } from './Select';
import { EmptyState } from './EmptyState';
import { qrSvg } from '../core/qr';
import { feature, passwordHint } from '../state/config';
import { t } from '../i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as C from '../state/cloud';
import { useServerConfig } from '../state/config';
import { useEditor } from '../state/store';
import { Seg } from './controls';
import { close, Modal } from './modal';
import { Icon } from './Icon';
import { Loading } from './Loading';
import { diffVersions, type VersionChange } from '../core/versionDiff';
import { DownloadMyData, SignInNotes } from './AccountExtras';
import type { DiagramDocument } from '../core/types';

const st = () => useEditor.getState();
const when = (t: number) => new Date(t).toLocaleString();
const ago = (at: number) => { const d = Date.now() - at; return d < 60e3 ? t('just now') : d < 3600e3 ? t('{n} min ago', { n: Math.round(d / 60e3) }) : d < 86400e3 ? t('{n} h ago', { n: Math.round(d / 3600e3) }) : new Date(at).toLocaleDateString(); };

export function CloudDialog({ d }: { d: string }) {
  if (d === 'account') return <Account />;
  if (d === 'share') return <Share />;
  if (d === 'versions') return <Versions />;
  if (d === 'trash') return <Trash />;
  if (d === 'conflict') return <Conflict />;
  if (d === 'pageEditors') return <PageEditors />;
  return null;
}

/* ------------------------------------------------------------------ sign in / register */
function Account() {
  const cloud = C.useCloud();
  const [mode, setMode] = useState<'in' | 'up' | 'forgot'>(cloud.status === 'signedIn' && cloud.user?.guest ? 'up' : 'in');
  const [sent, setSent] = useState<'smtp' | 'console' | ''>('');
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [pw, setPw] = useState('');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const sso = useServerConfig((x) => x.sso), ldap = useServerConfig((x) => x.ldap), saml = useServerConfig((x) => x.saml);
  const pwHint = passwordHint(useServerConfig((x) => x.password), t);
  // company sign-in buttons: OpenID Connect (Keycloak, Entra ID…) and SAML (ADFS, Okta…)
  const company = [...(sso.enabled ? [{ id: 'oidc', name: sso.name, go: C.signInWithSso }] : []), ...(saml.enabled ? [{ id: 'saml', name: saml.name, go: C.signInWithSaml }] : [])];
  const companyBtns = company.map((x) => <button key={x.id} type="button" className="btn primary sso-btn" onClick={() => x.go()}><Icon name="key" size={16} /> {t('Sign in with {name}', { name: x.name })}</button>);
  const cfgProviders = useServerConfig((x) => x.providers), cfgLoaded = useServerConfig((x) => x.loaded);
  const [adminPw, setAdminPw] = useState(false);
  // directory (LDAP) or e-mail + password: the directory first when the server has one
  const [via, setVia] = useState<'ldap' | 'email'>('ldap');
  const [user, setUser] = useState('');
  // only the sign-in providers this server is set up for (an unconfigured button only leads to an error);
  // the list follows the Admin panel live (it comes with the server config)
  const live = cfgLoaded ? cfgProviders : cloud.providers;
  const providers = feature('oauth') ? (['google', 'facebook', 'github'] as C.OAuthProvider[]).filter((pv) => live.includes(pv)) : [];
  const companyOnly = (sso.enabled && sso.enforce) || (ldap.enabled && ldap.enforce) || (saml.enabled && saml.enforce);
  const useLdap = ldap.enabled && mode === 'in' && !adminPw && (via === 'ldap' || ldap.enforce);
  if (cloud.status === 'offline') return <Modal title={t('Account')}><p>{t('No Iso Draw Studio server is reachable, so the app runs in ')}<b>local mode</b>: projects are saved in this browser only.</p><p className="muted small">{t('To sync between devices and share links, run the server (')}<code>docker compose up</code>) and open the app from it.</p></Modal>;
  if (cloud.status === 'signedIn' && !cloud.user?.guest && !cloud.resetToken) return (
    <Modal title={t('Account')} foot={<>{(cloud.user?.admin || cloud.user?.staff || cloud.user?.manager) && <button type="button" className="btn" onClick={() => st().set({ dialog: 'admin' })}>{cloud.user?.staff ? t('Admin panel') : t('Manage my groups')}</button>}<span className="grow" /><button type="button" className="btn" onClick={() => { void C.signOut(); close(); }}>{t('Sign out')}</button></>}>
      <div className="acct"><span className="av lg">{cloud.user!.name.slice(0, 2).toUpperCase()}</span><div><b>{cloud.user!.name}{cloud.user?.staff ? ' · ' + t(STAFF_LABEL[cloud.user.staff]) : ''}</b><div className="muted">{cloud.user!.email}</div></div></div>
      {cloud.user && cloud.user.verified === false && feature('emailVerification') && <VerifyBanner />}
      <p className="muted small">{t('Projects you open or create are saved to the server automatically, with version history. They stay available offline in this browser too.')}</p>
      <ChangePassword />
      <TwoFactorSection />
      <div className="acct-data"><DownloadMyData /><span className="muted small">{t('Everything this server keeps about you, as one file.')}</span></div>
    </Modal>
  );
  if (cloud.resetToken) return <ResetPassword token={cloud.resetToken} />;
  if (cloud.twoFactorTicket) return <TwoFactorStep />;
  const guest = cloud.status === 'signedIn' && !!cloud.user?.guest;
  const go = async () => {
    setErr(''); setBusy(true);
    try {
      if (mode === 'forgot') { setSent(await C.forgotPassword(email)); }
      else if (useLdap) { if (await C.signInLdap(user, pw) === 'ok') close(); }
      else if (mode === 'in') { if (await C.signIn(email, pw) === 'ok') close(); }
      else { await C.register(name, email, pw); close(); }
    }
    catch (e) { setErr(t((e as Error).message)); } finally { setBusy(false); }
  };
  const oauth = (p: C.OAuthProvider) => {
    if (cloud.providers.includes(p)) { C.signInWith(p); return; }
    const key = p.toUpperCase();
    setErr(`${p[0].toUpperCase() + p.slice(1)} sign-in is not configured on this server yet. Add ${key}_CLIENT_ID and ${key}_CLIENT_SECRET to the .env file next to docker-compose.yml, register the redirect URI /api/auth/oauth/${p}/callback at the provider, then restart: docker compose up -d --build.`);
  };
  const ldapForm = <form onSubmit={(e) => { e.preventDefault(); void go(); }} className="authf">
    <label className="field"><span>{t(ldap.usernameLabel)}</span><input value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" autoCapitalize="off" spellCheck={false} required /></label>
    <label className="field"><span>{t('Password')}</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" required /></label>
    <p className="muted small">{t('Your {name} account. Forgot the password? Ask your IT department.', { name: ldap.name })}</p>
    {err && <p className="err" role="alert">{err}</p>}
    <button type="submit" hidden />
  </form>;
  // company sign-in only: SSO button and/or directory form; the e-mail password is for administrators
  if (companyOnly && !adminPw) return (
    <Modal title={t('Sign in')} foot={ldap.enabled ? <><span className="grow" /><button type="button" className="btn primary" disabled={busy || !user || !pw} onClick={() => void go()}>{busy ? '…' : t('Sign in')}</button></> : undefined}>
      <SignInNotes where="top" />
      <div className="sso-only">
        {companyBtns}
        {!ldap.enabled && <p className="muted small">{t('This server uses your company account. Accounts are created on your first sign-in.')}</p>}
      </div>
      {company.length > 0 && ldap.enabled && <div className="oauth-sep">{t('or with {name}', { name: ldap.name })}</div>}
      {ldap.enabled && ldapForm}
      <div className="sso-only"><button type="button" className="link small" onClick={() => { setAdminPw(true); setErr(''); }}>{t('Administrator? Sign in with a password')}</button></div>
      <SignInNotes where="bottom" />
    </Modal>
  );
  return (
    <Modal title={mode === 'in' ? t('Sign in') : mode === 'forgot' ? t('Reset password') : t('Create account')} foot={<><button type="button" className="link" style={(feature('signup') && !companyOnly) || mode !== 'in' ? undefined : { display: 'none' }} onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setErr(''); setSent(''); }}>{mode === 'in' ? t('No account? Create one') : t('Have an account? Sign in')}</button><span className="grow" /><button type="button" className="btn primary" disabled={busy || (useLdap ? !user || !pw : !email || (mode !== 'forgot' && !pw))} onClick={go}>{busy ? '…' : mode === 'in' ? t('Sign in') : mode === 'forgot' ? t('Send reset link') : t('Create account')}</button></>}>
      {mode !== 'forgot' && <SignInNotes where="top" />}
      {guest && mode !== 'forgot' && <div className="auth-note" role="note"><Icon name="eye" size={15} /><span>{mode === 'up'
        ? t('You are working as a guest: your projects are saved, but only this browser can open them. Create an account to open them from any device — everything you made carries over.')
        : t('You are working as a guest. When you sign in, the projects you made here move into your account.')}</span></div>}
      {mode !== 'forgot' && !adminPw && (company.length > 0 || providers.length > 0) && <div className="auth-quick">
        {company.length > 0 && <div className="auth-sso">
          {companyBtns}
          <small className="muted">{t('Your company account — no separate password needed.')}</small>
        </div>}
        {providers.length > 0 && <div className={'oauth-row' + (providers.length > 1 || company.length ? ' inline' : '')}>
          {providers.map((pv) => <button key={pv} type="button" className="btn oauth" onClick={() => oauth(pv)}>{PROVIDER_ICON[pv]} {providers.length > 1 || company.length ? PROVIDER_NAME[pv] : t('Continue with ' + PROVIDER_NAME[pv])}</button>)}
        </div>}
        <div className="oauth-sep">{ldap.enabled && mode === 'in' ? t('or') : t('or use email')}</div>
      </div>}
      {ldap.enabled && mode === 'in' && !adminPw && <div className="seg auth-via" role="tablist" aria-label={t('Sign in with')}>
        <button type="button" role="tab" aria-selected={via === 'ldap'} className={via === 'ldap' ? 'on' : ''} onClick={() => { setVia('ldap'); setErr(''); }}><Icon name="users" size={14} /> {ldap.name}</button>
        <button type="button" role="tab" aria-selected={via === 'email'} className={via === 'email' ? 'on' : ''} onClick={() => { setVia('email'); setErr(''); }}><Icon name="mail" size={14} /> {t('Email')}</button>
      </div>}
      {useLdap ? ldapForm : <form onSubmit={(e) => { e.preventDefault(); void go(); }} className="authf">
        {mode === 'forgot' && <p className="muted small">{t('Enter your account email — we\'ll send a link that lets you choose a new password. The link works for 30 minutes.')}</p>}
        {mode === 'up' && <label className="field"><span>{t('Name')}</span><input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} /></label>}
        <label className="field"><span>{t('Email')}</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></label>
        {mode !== 'forgot' && <label className="field"><span>{t('Password')}</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required minLength={8} /></label>}
        {mode === 'in' && feature('passwordReset') && <button type="button" className="link small" onClick={() => { setMode('forgot'); setErr(''); setSent(''); }}>{t('Forgot password?')}</button>}
        {mode === 'up' && <p className="muted small">{pwHint}</p>}
        {mode === 'forgot' && sent && <p className="muted small" role="status">{sent === 'smtp' ? t('If that email has an account, a reset link is on its way — check your inbox.') : t('This server has no SMTP configured, so the link was printed to the server log instead: run “docker compose logs app” and open the link from the newest [mail] lines.')}</p>}
        {err && <p className="err" role="alert">{err}</p>}
        <button type="submit" hidden />
      </form>}
      {mode !== 'forgot' && <SignInNotes where="bottom" />}
    </Modal>
  );
}
const STAFF_LABEL: Record<C.StaffRole, string> = { admin: 'admin', auditor: 'auditor', support: 'support' };

const PROVIDER_NAME: Record<string, string> = { google: 'Google', facebook: 'Facebook', github: 'GitHub' };
const PROVIDER_ICON: Record<string, ReactNode> = {
  google: <svg width="15" height="15" viewBox="0 0 48 48" aria-hidden="true"><path fill="#ffc107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.4 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#ff3d00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.4 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4caf50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976d2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C41 35.4 44 30.2 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>,
  facebook: <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path fill="#1877f2" d="M24 12a12 12 0 1 0-13.9 11.9v-8.4h-3V12h3V9.4c0-3 1.8-4.7 4.6-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.3l-.5 3.5h-2.8v8.4A12 12 0 0 0 24 12z"/></svg>,
  github: <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.5 7.5 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>,
};

function VerifyBanner() {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'console' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const send = async () => {
    setState('sending');
    try { const r = await C.resendVerification(); setState(r === 'console' ? 'console' : 'sent'); }
    catch (e) { setState('error'); setMsg((e as Error).message); }
  };
  return (
    <div className="verify-banner">
      <b>{t('Verify your email to unlock sharing.')}</b>
      {state === 'sent' && <p className="muted small">{t('Sent — open the link in your inbox.')}</p>}
      {state === 'console' && <p className="muted small">{t('This server has no SMTP, so the link was printed to its log (docker compose logs app).')}</p>}
      {state === 'error' && <p className="err" role="alert">{msg}</p>}
      {(state === 'idle' || state === 'error') && <button type="button" className="btn sm" onClick={send}>{t('Resend verification email')}</button>}
      {state === 'sending' && <button type="button" className="btn sm" disabled>{t('Sending…')}</button>}
    </div>
  );
}

function ResetPassword({ token }: { token: string }) {
  const [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => {
    setErr(''); setBusy(true);
    try { await C.resetPassword(token, pw); close(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('Choose a new password')} foot={<><span className="grow" /><button type="button" className="btn primary" disabled={busy || pw.length < 8} onClick={go}>{busy ? '…' : 'Set password & sign in'}</button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void go(); }} className="authf">
        <label className="field"><span>{t('New password')}</span><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required minLength={8} autoFocus /></label>
        <p className="muted small">{passwordHint(useServerConfig.getState().password, t)} {t('Other sessions of this account get signed out.')}</p>
        {err && <p className="err" role="alert">{err}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function ChangePassword() {
  const [openForm, setOpenForm] = useState(false);
  useEscapeLayer(openForm, () => setOpenForm(false), 20);
  const [cur, setCur] = useState(''), [next, setNext] = useState('');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  if (!feature('passwordChange')) return null;
  if (!openForm) return <button type="button" className="link small" onClick={() => setOpenForm(true)}>{t('Change password…')}</button>;
  return (
    <form className="authf" onSubmit={async (e) => {
      e.preventDefault(); setErr(''); setBusy(true);
      try { await C.changePassword(cur, next); setOpenForm(false); setCur(''); setNext(''); }
      catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
    }}>
      <label className="field"><span>{t('Current password')}</span><input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required /></label>
      <label className="field"><span>{t('New password')}</span><input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={8} /></label>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="acts"><button type="submit" className="btn primary sm" disabled={busy || !cur || next.length < 8}>{busy ? '…' : 'Change password'}</button><button type="button" className="btn sm" onClick={() => setOpenForm(false)}>{t('Cancel')}</button></div>
    </form>
  );
}

/* ------------------------------------------------------------------ share */
function InviteRow({ role, onSent, onErr }: { role: 'view' | 'edit'; onSent(): void; onErr(e: string): void }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'console'>('idle');
  const send = async () => {
    setState('busy'); onErr('');
    try {
      const d = await C.inviteByEmail(email.trim(), role);
      setState(d === 'console' ? 'console' : 'sent'); setEmail(''); onSent();
      setTimeout(() => setState('idle'), 4000);
    } catch (e) { setState('idle'); onErr((e as Error).message); }
  };
  return (
    <div className="acts invite-row">
      <input type="email" value={email} placeholder={t('Invite by email…')} aria-label={t('Invite by email…')}
        onChange={(e) => setEmail(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && email.includes('@') && state !== 'busy') void send(); }} />
      <button type="button" className="btn" disabled={!email.includes('@') || state === 'busy'} onClick={send}>
        {state === 'busy' ? '…' : t('Send invite')}</button>
      {state === 'sent' && <span className="muted small" role="status">{t('Invite sent — the link in the mail is valid for 30 days')}</span>}
      {state === 'console' && <span className="muted small" role="status">{t('No SMTP on this server — the invite link was printed to the server log')}</span>}
    </div>
  );
}

const initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase();
const verb = (g: C.Grant) => g === 'manage' ? t('manage') : g === 'edit' ? t('edit') : t('view');
const grantOptions = (max: C.Grant, current?: C.Grant): [C.Grant, string][] => {
  const all: C.Grant[] = ['view', 'edit', 'manage'], rank = { view: 1, edit: 2, manage: 3 };
  return all.filter((g) => rank[g] <= rank[max] || g === current).map((g) => [g, C.roleName(g)]);
};

/** Add a person (by name or email) or a whole group, with a role (v1.24). */
function AddAccess({ policy, onDone }: { policy: C.SharePolicy; onDone(): void }) {
  const [q, setQ] = useState(''), [role, setRole] = useState<C.Grant>('edit');
  const [found, setFound] = useState<Awaited<ReturnType<typeof C.shareTargets>> | null>(null);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  useEscapeLayer(open, () => { setOpen(false); (document.activeElement as HTMLElement | null)?.blur(); }, 50);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const roles = grantOptions(policy.manage ? policy.maxGrant : policy.maxGrant === 'manage' ? 'edit' : policy.maxGrant);
  const pick = roles.some(([g]) => g === role) ? role : roles[roles.length > 1 ? 1 : 0][0];
  useEffect(() => {
    const h = setTimeout(() => { C.shareTargets(q.trim()).then(setFound).catch(() => setFound(null)); }, q ? 200 : 0);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('pointerdown', down);
    return () => removeEventListener('pointerdown', down);
  }, [open]);
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q.trim()) ? q.trim() : '';
  const run = async (what: () => Promise<string>) => {
    if (busy) return;
    setBusy(true); setMsg(null); setOpen(false);
    try { const text = await what(); setQ(''); setMsg({ ok: true, text }); onDone(); }
    catch (e) { setMsg({ ok: false, text: t((e as Error).message) }); } finally { setBusy(false); }
  };
  const person = (who: { email?: string; userId?: string }) => run(async () => {
    const r = who.userId ? await C.shareWithUserId(who.userId, pick) : await C.shareWithUser(who.email!, pick);
    return t('{name} can now {what} — it is in their “Shared with me”.', { name: r.member.name, what: verb(r.member.role) });
  });
  const group = (g: { groupId: string; name: string }) => run(async () => {
    const r = await C.shareWithGroup(g.groupId, pick);
    return t('Everyone in {group} can now {what} ({n} people).', { group: r.group.name, what: verb(r.group.role), n: r.group.members });
  });
  const people = policy.people ? found?.people ?? [] : [], groups = policy.groups ? found?.groups ?? [] : [];
  const hint = policy.people && policy.groups ? t('Name, email or group…') : policy.groups ? t('Group name…') : t('Name or email of a person with an account…');
  return <>
    <div className="share-add" ref={box}>
      <div className="share-search">
        <input type="text" value={q} placeholder={hint} aria-label={t('Add people or groups')} autoComplete="off" role="combobox" aria-expanded={open} aria-controls="share-found"
          // the dialog focuses this box when it opens: the suggestions wait for a click, a key or typing
          onClick={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setMsg(null); setOpen(true); }}
          onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); e.currentTarget.blur(); } if (e.key === 'ArrowDown') setOpen(true); if (e.key === 'Enter') { e.preventDefault(); if (email && policy.people) void person({ email }); } }} />
        {open && (people.length > 0 || groups.length > 0) && <div className="share-found" id="share-found" role="listbox">
          {groups.map((g) => <button key={'g' + g.groupId} type="button" role="option" aria-selected={false} className="found" onClick={() => void group(g)}>
            <span className="avatar group"><Icon name="users" size={13} /></span><span><b>{g.name}</b><span className="muted small">{t('Group')}{g.members ? ' · ' + t('{n} member(s)', { n: g.members }) : ''}</span></span></button>)}
          {people.map((x) => <button key={'u' + x.userId} type="button" role="option" aria-selected={false} className="found" onClick={() => void person({ userId: x.userId })}>
            <span className="avatar">{initial(x.name || x.email)}</span><span><b>{x.name || x.email}</b><span className="muted small">{x.email}</span></span></button>)}
        </div>}
      </div>
      <Select className="share-role" value={pick} onChange={(e) => setRole(e.target.value as C.Grant)} aria-label={t('Role')}>{roles.map(([g, l]) => <option key={g} value={g}>{l}</option>)}</Select>
      <button type="button" className="btn primary" disabled={!email || !policy.people || busy} onClick={() => void person({ email })}>{busy ? '…' : t('Add')}</button>
    </div>
    {policy.scope === 'groups' && <p className="muted small">{t('Your administrator lets you share only with people and groups you belong to.')}</p>}
    {policy.editorsAdd && <p className="muted small">{t('As an editor you can add people; the owner and managers can change or remove them.')}</p>}
    {msg && <p className={msg.ok ? 'ok-note small' : 'err'} role="status">{msg.text}</p>}
  </>;
}

/** Move the project into a group (team project) or back to personal (owners, group managers). */
function TeamPicker({ access, onChanged, onError }: { access: C.AccessView; onChanged(): void; onError(e: string): void }) {
  const [groups, setGroups] = useState<C.MyGroup[] | null>(null);
  useEffect(() => { C.myGroups().then((r) => setGroups(r.groups)).catch(() => setGroups([])); }, []);
  const team = access.team;
  const choices = (groups ?? []).filter((g) => g.canMakeTeam || g.id === team?.groupId);
  if (!groups || (!choices.length && !team)) return null;
  const change = async (v: string) => {
    const next = v || null;
    if (!next && team && !window.confirm(t('People in {group} lose access unless they were added on their own. Continue?', { group: team.name }))) return;
    try { await C.setProjectTeam(next, team?.role ?? access.policy.teamDefaultRole); onChanged(); } catch (e) { onError(t((e as Error).message)); }
  };
  return <div className="field team-pick">
    <span>{t('Belongs to')}</span>
    <Select value={team?.groupId ?? ''} onChange={(e) => void change(e.target.value)} aria-label={t('Belongs to')}>
      <option value="">{t('Only me (personal project)')}</option>
      {team && !choices.some((g) => g.id === team.groupId) && <option value={team.groupId}>{t('Team: {name}', { name: team.name })}</option>}
      {choices.map((g) => <option key={g.id} value={g.id}>{t('Team: {name}', { name: g.name })}</option>)}
    </Select>
    <span className="muted small">{t('A team project belongs to the group: its managers own it, its members get access, and it stays when someone leaves.')}</span>
  </div>;
}

function Share() {
  const cloud = C.useCloud();
  const doc = useEditor((s) => s.doc);
  const meta = cloud.remote[doc.id];
  const me = cloud.user?.id;
  const access = cloud.access?.id === doc.id ? cloud.access : undefined;
  const [shares, setShares] = useState<C.ShareInfo[] | null>(null);
  const [role, setRole] = useState<'view' | 'edit'>('view'), [days, setDays] = useState('0');
  const [err, setErr] = useState(''), [tried, setTried] = useState(false);
  const loadLinks = () => C.listShares().then((r) => setShares(r?.shares ?? [])).catch((e) => setErr(t(e.message)));
  const reload = async () => {
    try { const a = await C.refreshAccess(doc.id); if (a?.policy.links) await loadLinks(); }
    catch (e) { setErr(t((e as Error).message)); }
    finally { setTried(true); }
  };
  useEffect(() => {
    if (cloud.status !== 'signedIn') return;
    // a project that never synced yet: put it on the server first, then it can be shared
    if (!meta) void C.syncNow().then(reload); else void reload();
  }, [cloud.status, !!meta]); // eslint-disable-line react-hooks/exhaustive-deps
  // The confirmation is on the button itself (✓ Copied, then back to Copy): a toast would sit
  // behind this dialog's backdrop.
  const [copied, setCopied] = useState('');
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  /** <iframe> code for a view link (Admin → Security → Embedding decides which sites may show it) */
  const embedCode = (raw: string) => {
    const u = new URL(shareUrlForHere(raw)); u.searchParams.set('embed', '1');
    return `<iframe src="${u.toString()}" width="100%" height="560" style="border:1px solid #d8d0bf;border-radius:10px" loading="lazy" allowfullscreen title="${doc.name.replace(/"/g, '&quot;')}"></iframe>`;
  };
  const copy = (raw: string, key: string, asIs = false) => {
    const u = asIs ? raw : shareUrlForHere(raw);
    const done = () => { setCopied(key); clearTimeout(copyTimer.current); copyTimer.current = setTimeout(() => setCopied(''), 1600); };
    // navigator.clipboard is missing on plain-http LAN addresses: fall back to a prompt to copy from
    if (!navigator.clipboard?.writeText) { window.prompt(t('Copy this link'), u); return; }
    navigator.clipboard.writeText(u).then(done).catch(() => window.prompt(t('Copy this link'), u));
  };
  const [creating, setCreating] = useState(false);
  const act = (fn: () => Promise<unknown>) => async () => { setErr(''); try { await fn(); await reload(); } catch (e) { setErr(t((e as Error).message)); } };
  if (cloud.status !== 'signedIn') return <Modal title={t('Share')}><p>{t('Sign in to share a link others can open.')}</p><div className="acts"><button type="button" className="btn primary" onClick={() => st().set({ dialog: 'account' })}>{t('Sign in')}</button></div><p className="muted small">{t('Without an account you can still export an ')}<b>{t('HTML viewer')}</b> {t('file or an image (Ctrl+E).')}</p></Modal>;
  if (!access) return <Modal title={t('Share') + ` “${doc.name}”`} wide fixed>{err ? <p className="err">{err}</p>
    : tried && !meta ? <p className="muted">{t('This project is not on the server yet — it can be shared as soon as it has been saved there.')}</p>
      : <p className="muted">{t('Loading…')}</p>}</Modal>;
  const pol = access.policy, manage = pol.manage, owner = access.role === 'owner';
  const directMember = access.members.some((m) => m.userId === me);
  const leave = async () => {
    if (!window.confirm(t('Leave “{name}”? It disappears from your list until someone shares it with you again.', { name: doc.name }))) return;
    try { await C.leaveProject(); close(); st().notify(t('You left “{name}”', { name: doc.name })); } catch (e) { setErr(t((e as Error).message)); }
  };
  return (
    <Modal title={t('Share') + ` “${doc.name}”`} wide fixed foot={!owner && directMember ? <><span className="grow" /><button type="button" className="btn danger" onClick={() => void leave()}>{t('Leave project')}</button></> : undefined}>
      {(pol.people || pol.groups) && <>
        <h4 className="sub-h">{pol.groups ? t('Add people or groups') : t('Add people')}</h4>
        <AddAccess policy={pol} onDone={() => void reload()} />
      </>}
      <h4 className="sub-h">{t('Who has access')}</h4>
      <div className="plist access-list">
        {access.owner && <div className="prow"><span className="avatar">{initial(access.owner.name)}</span>
          <div className="pmain static"><b>{access.owner.name}{access.owner.userId === me ? ' ' + t('(you)') : ''}</b><span className="muted small">{access.owner.email}</span></div>
          <span className="chip">{t('Owner')}</span></div>}
        {access.team && <div className="prow"><span className="avatar group"><Icon name="users" size={14} /></span>
          <div className="pmain static"><b>{t('Team: {name}', { name: access.team.name })}</b>
            <span className="muted small">{t('{n} member(s)', { n: access.team.members })}{access.team.managers.length ? ' · ' + t('managers own it: {names}', { names: access.team.managers.join(', ') }) : ''}</span></div>
          {owner ? <Select className="member-role" value={access.team.role} aria-label={t('Access for {name}', { name: access.team.name })} onChange={(e) => void act(() => C.setProjectTeam(access.team!.groupId, e.target.value as 'view' | 'edit'))()}>
            <option value="view">{t('Can view')}</option><option value="edit">{t('Can edit')}</option></Select>
            : <span className="chip">{C.roleName(access.team.role)}</span>}</div>}
        {access.groups.map((g) => <div key={g.groupId} className="prow"><span className="avatar group"><Icon name="users" size={14} /></span>
          <div className="pmain static"><b>{g.name}</b><span className="muted small">{t('Group')} · {t('{n} member(s)', { n: g.members })}</span></div>
          {manage ? <Select className="member-role" value={g.role} aria-label={t('Access for {name}', { name: g.name })} onChange={(e) => void act(() => C.shareWithGroup(g.groupId, e.target.value as C.Grant))()}>
            {grantOptions(pol.maxGrant, g.role).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
            : <span className="chip">{C.roleName(g.role)}</span>}
          {manage && <button type="button" className="ib danger" aria-label={t('Remove {name}', { name: g.name })} title={t('Remove')} onClick={act(() => C.removeGroupShare(g.groupId))}><Icon name="close" size={15} /></button>}</div>)}
        {access.members.map((m) => <div key={m.userId} className="prow"><span className="avatar">{initial(m.name || m.email)}</span>
          <div className="pmain static"><b>{m.name}{m.userId === me ? ' ' + t('(you)') : ''}</b><span className="muted small">{m.email}</span></div>
          {manage ? <Select className="member-role" value={m.role} aria-label={t('Access for {name}', { name: m.name })} onChange={(e) => void act(() => C.shareWithUser(m.email, e.target.value as C.Grant))()}>
            {grantOptions(pol.maxGrant, m.role).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
            : <span className="chip">{C.roleName(m.role)}</span>}
          {manage && m.userId !== me && <button type="button" className="ib danger" aria-label={t('Remove {name}', { name: m.name })} title={t('Remove')} onClick={act(() => C.removeMember(m.userId))}><Icon name="close" size={15} /></button>}</div>)}
        {!access.team && !access.groups.length && !access.members.length && <p className="muted small">{t('Only the owner so far.')}</p>}
      </div>
      {owner && pol.team && <TeamPicker access={access} onChanged={() => void reload()} onError={setErr} />}
      {access.locks.length > 0 && <>
        <h4 className="sub-h">{t('Pages with chosen editors')}</h4>
        <div className="plist">{access.locks.map((l) => {
          const page = doc.pages.find((p) => p.id === l.pageId);
          return <div key={l.pageId} className="prow"><span className="avatar"><Icon name="lock" size={13} /></span>
            <div className="pmain static"><b>{page?.name ?? l.pageId}</b><span className="muted small">{l.editors.length ? t('Only {names} (and the owner, managers) can edit', { names: l.editors.join(', ') }) : t('Only the owner and managers can edit')}</span></div>
            {pol.pageLocks && page && <button type="button" className="btn sm" onClick={() => C.openPageEditors(l.pageId)}>{t('Change')}</button>}</div>;
        })}</div>
      </>}
      {err && <p className="err" role="alert">{err}</p>}
      {pol.links && <>
        <h4 className="sub-h">{t('Links')}</h4>
        <div className="share-new">
          <Seg value={role} onChange={setRole} options={pol.editLinks ? [['view', t('Can view')], ['edit', t('Can edit')]] : [['view', t('Can view')]]} />
          <Select value={days} onChange={(e) => setDays(e.target.value)} aria-label={t('Link expiry')}><option value="0">{t('Never expires')}</option><option value="1">{t('Expires in 1 day')}</option><option value="7">{t('Expires in 7 days')}</option><option value="30">{t('Expires in 30 days')}</option></Select>
          <button type="button" className={'btn primary' + (copied === 'new' ? ' done' : '')} disabled={creating} onClick={async () => {
            if (creating) return;
            setCreating(true);
            try { const s = await C.createShare(role, Number(days) || undefined); copy(s.url, 'new'); await loadLinks(); } catch (e) { setErr(t((e as Error).message)); } finally { setCreating(false); }
          }}>{copied === 'new' ? <><Icon name="check" size={15} /> {t('Link created & copied')}</> : <><Icon name="link" size={15} /> {creating ? '…' : t('Create & copy link')}</>}</button>
        </div>
        {pol.invites && <InviteRow role={role} onSent={() => void loadLinks()} onErr={setErr} />}
        <p className="muted small">{t('View links open without an account. Edit links ask people to sign in, then the project appears in their “Shared with me”.')}</p>
        {!shares ? <p className="muted">{t('Loading…')}</p> : !shares.length ? <p className="muted small">{t('No links yet.')}</p> : (
          <div className="plist share-links">{shares.map((s) => {
            const expired = s.expiresAt !== null && s.expiresAt < Date.now();
            return <div key={s.id} className="prow"><div className="pmain static"><b>{s.role === 'edit' ? t('Can edit') : t('Can view')}{expired ? ' · ' + t('expired') : ''}</b><span className="muted small">{t('created {when}', { when: ago(s.createdAt) })}{s.expiresAt ? ' · ' + t('expires {when}', { when: when(s.expiresAt) }) : ''}</span></div>
              <button type="button" className={'btn sm copy-btn' + (copied === s.id ? ' done' : '')} onClick={() => copy(s.url, s.id)} disabled={expired} aria-live="polite">
                {copied === s.id ? <><Icon name="check" size={14} /> {t('Copied')}</> : t('Copy')}</button>
              {s.role === 'view' && <button type="button" className={'btn sm copy-btn' + (copied === 'embed:' + s.id ? ' done' : '')} disabled={expired} title={t('Copy embed code')}
                onClick={() => copy(embedCode(s.url), 'embed:' + s.id, true)}>{copied === 'embed:' + s.id ? <><Icon name="check" size={14} /> {t('Copied')}</> : <>&lt;/&gt; {t('Embed')}</>}</button>}
              <button type="button" className="ib danger" aria-label={t('Revoke link')} title={t('Revoke')} onClick={async () => { await C.revokeShare(s.id); await loadLinks(); }}><Icon name="trash" size={15} /></button></div>;
          })}</div>
        )}
      </>}
      {!pol.people && !pol.groups && !pol.links && <p className="muted small">{manage || owner ? t('Your administrator has turned sharing off for you.') : t('The owner and the managers of this project decide who can open it.')}</p>}
    </Modal>
  );
}


/** v1.24: lock one page to chosen people and groups — the others with edit access see it read-only. */
function PageEditors() {
  const cloud = C.useCloud();
  const doc = useEditor((s) => s.doc);
  const pageId = cloud.lockTarget ?? '';
  const page = doc.pages.find((p) => p.id === pageId);
  const access = cloud.access?.id === doc.id ? cloud.access : undefined;
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'all' | 'some' | null>(null);
  const [users, setUsers] = useState<Set<string>>(new Set()), [groups, setGroups] = useState<Set<string>>(new Set());
  useEffect(() => { void C.refreshAccess(doc.id).catch((e) => setErr(t((e as Error).message))); }, [doc.id]);
  const lock = access?.locks.find((l) => l.pageId === pageId);
  useEffect(() => {
    if (!access || mode !== null) return;
    setMode(lock ? 'some' : 'all'); setUsers(new Set(lock?.userIds ?? [])); setGroups(new Set(lock?.groupIds ?? []));
  }, [access, lock, mode]);
  if (!page) return <Modal title={t('Who can edit this page')}><p className="muted">{t('This page no longer exists.')}</p></Modal>;
  if (!access || mode === null) return <Modal title={t('Who can edit “{name}”', { name: page.name })}>{err ? <p className="err">{err}</p> : <p className="muted">{t('Loading…')}</p>}</Modal>;
  // people and groups who may edit the project at all; managers always edit every page
  const people = access.members.filter((m) => m.role !== 'view');
  const teams = [...(access.team && access.team.role === 'edit' ? [{ groupId: access.team.groupId, name: t('Team: {name}', { name: access.team.name }), role: 'edit' as C.Grant }] : []), ...access.groups.filter((g) => g.role !== 'view')];
  const toggle = (set: Set<string>, id: string, on: boolean) => { const next = new Set(set); if (on) next.add(id); else next.delete(id); return next; };
  const save = async () => {
    setBusy(true); setErr('');
    try {
      if (mode === 'all') { if (lock) await C.unlockPage(pageId); }
      else await C.lockPage(pageId, [...users], [...groups]);
      await C.refreshAccess(doc.id);
      close();
      st().notify(mode === 'all' ? t('Everyone with edit access can edit “{name}” again', { name: page.name }) : t('Only the chosen people can edit “{name}” now', { name: page.name }));
    } catch (e) { setErr(t((e as Error).message)); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('Who can edit “{name}”', { name: page.name })} foot={<><span className="grow" /><button type="button" className="btn" onClick={close}>{t('Cancel')}</button><button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? '…' : t('Save')}</button></>}>
      <div className="choice-list" role="radiogroup" aria-label={t('Who can edit this page')}>
        <label className="chk pick"><input type="radio" className="pradio" name="page-editors" checked={mode === 'all'} onChange={() => setMode('all')} /><span>{t('Everyone with edit access')}</span></label>
        <label className="chk pick"><input type="radio" className="pradio" name="page-editors" checked={mode === 'some'} onChange={() => setMode('some')} /><span>{t('Only the people and groups I choose')}</span></label>
      </div>
      {mode === 'some' && <>
        {teams.length > 0 && <><h4 className="sub-h">{t('Groups')}</h4>
          <div className="choice-list">{teams.map((g) => <label key={g.groupId} className="chk pick"><input type="checkbox" className="pcheck" checked={groups.has(g.groupId)} onChange={(e) => setGroups(toggle(groups, g.groupId, e.target.checked))} /><span>{g.name}</span></label>)}</div></>}
        {people.length > 0 && <><h4 className="sub-h">{t('People with edit access')}</h4>
          <div className="choice-list">{people.map((m) => <label key={m.userId} className="chk pick"><input type="checkbox" className="pcheck" checked={m.role === 'manage' || users.has(m.userId)} disabled={m.role === 'manage'} onChange={(e) => setUsers(toggle(users, m.userId, e.target.checked))} />
            <span>{m.name} <span className="muted small">{m.role === 'manage' ? t('manager — always can edit') : m.email}</span></span></label>)}</div></>}
        {!teams.length && !people.length && <p className="muted small">{t('Nobody else can edit this project yet — add editors in Share first.')}</p>}
        <p className="muted small">{t('The owner and the managers of the project can always edit every page. Everyone else with edit access sees this page read-only.')}</p>
      </>}
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}

/* ------------------------------------------------------------------ versions */
const VERSION_PAGE = 30;
function Versions() {
  const cloud = C.useCloud();
  const doc = useEditor((s) => s.doc);
  const [list, setList] = useState<C.VersionInfo[] | null>(null);
  const [label, setLabel] = useState(''), [err, setErr] = useState('');
  const [older, setOlder] = useState(''), [newer, setNewer] = useState('current');
  const [changes, setChanges] = useState<VersionChange[] | null>(null);
  // the list comes a page at a time: the next page loads when the end of the list scrolls into view
  const [next, setNext] = useState<number | null>(null), [loading, setLoading] = useState(false);
  const busy = useRef(false), req = useRef(0);
  const scroller = useRef<HTMLDivElement>(null), sentinel = useRef<HTMLDivElement>(null);
  const page = async (offset: number) => {
    if (offset && busy.current) return;
    const id = ++req.current; busy.current = true; setLoading(true);
    try {
      const r = await C.listVersionsPage(offset, VERSION_PAGE);
      if (id !== req.current) return;
      setList((old) => (offset && old ? [...old, ...r.versions.filter((v) => !old.some((o) => o.id === v.id))] : r.versions));
      setNext(r.next);
    } catch (e) { if (id === req.current) setErr((e as Error).message); }
    finally { if (id === req.current) { busy.current = false; setLoading(false); } }
  };
  const load = () => { scroller.current?.scrollTo({ top: 0 }); return page(0); };
  useEffect(() => {
    const el = sentinel.current, root = scroller.current;
    if (!el || !root || next === null || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting) && !busy.current) void page(next); }, { root: root.scrollHeight > root.clientHeight + 4 ? root : null, rootMargin: '0px 0px 240px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [next, list?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const synced = !!cloud.remote[doc.id];
  useEffect(() => { if (cloud.status === 'signedIn' && synced) void load(); }, [cloud.status, synced]); // eslint-disable-line react-hooks/exhaustive-deps
  if (cloud.status !== 'signedIn') return <Modal title={t('Version history')}><p>{t('Version history is kept on the server. Sign in to turn it on.')}</p><p className="muted small">{t('The History panel (Ctrl+Alt+H) still lets you step back through this session\'s edits.')}</p><div className="acts"><button type="button" className="btn primary" onClick={() => st().set({ dialog: 'account' })}>{t('Sign in')}</button></div></Modal>;
  const viewOnly = cloud.remote[doc.id]?.role === 'view';
  return (
    <Modal title={t('Version history')} wide>
      {!viewOnly && <div className="share-new"><input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('Name this version, e.g. Sent to client')} maxLength={120} aria-label={t('Version name')} />
        <button type="button" className="btn primary" onClick={async () => { try { await C.saveVersion(label || 'Saved version'); setLabel(''); await load(); st().notify(t('Version saved')); } catch (e) { setErr((e as Error).message); } }}>{t('Save version')}</button></div>}
      <p className="muted small">{t('A snapshot is also kept automatically every 10 minutes of editing (newest 100 are kept). Restoring creates a new version, so nothing is lost.')}</p>
      {err && <p className="err">{err}</p>}
      {list && list.length > 0 && <section className="card">
        <b>{t('Compare versions')}</b>
        <div className="acts">
          <Select aria-label={t('Older version')} value={older} onChange={(e) => setOlder(e.target.value)}><option value="">{t('Older version…')}{next !== null ? ' ' + t('(scroll the list for older ones)') : ''}</option>{list.map((v) => <option key={v.id} value={v.id}>v{v.version} · {v.label ?? when(v.createdAt)}</option>)}</Select>
          <Select aria-label={t('Newer version')} value={newer} onChange={(e) => setNewer(e.target.value)}><option value="current">{t('Current diagram')}</option>{list.map((v) => <option key={v.id} value={v.id}>v{v.version} · {v.label ?? when(v.createdAt)}</option>)}</Select>
          <button type="button" className="btn" disabled={!older || older === newer} onClick={async () => {
            try {
              setErr('');
              const read = async (id: string) => id === 'current' ? doc : (await C.previewVersion(id)).data as DiagramDocument;
              setChanges(diffVersions(await read(older), await read(newer)));
            } catch (e) { setErr((e as Error).message); }
          }}>{t('Compare')}</button>
        </div>
        {changes && <div className="version-diff" aria-live="polite">
          <p>{changes.length} change(s)</p>
          {changes.map((change, index) => <div key={index} className="version-change"><b>{change.kind.toUpperCase()}</b> · {change.page} / {change.item}{change.fields.length > 0 && <small>Fields: {change.fields.join(', ')}</small>}</div>)}
        </div>}
      </section>}
      {!list ? <Loading rows={6} /> : (
        <div className="plist ver-list" ref={scroller} aria-busy={loading}>{list.map((v, i) => (
          <div key={v.id} className="prow">
            <div className="pmain static"><b>{v.label ? t(v.label) : i === 0 ? t('Latest snapshot') : t('Auto-saved')}</b><span className="muted small">v{v.version} · {when(v.createdAt)}{v.authorName ? ' · ' + v.authorName : ''}</span></div>
            {!viewOnly && <button type="button" className="btn sm" onClick={async () => { if (!confirm(`Restore the version from ${when(v.createdAt)}? Your current state stays in the history.`)) return; try { await C.restoreVersion(v.id); close(); } catch (e) { setErr((e as Error).message); } }}>{t('Restore')}</button>}
          </div>
        ))}
          <div ref={sentinel} className="ver-foot muted small">
            {loading ? <Loading inline label={t('Loading older versions…')} /> : next !== null ? <button type="button" className="btn sm" onClick={() => void page(next)}>{t('Load older')}</button>
              : list.length ? t('{n} versions · the oldest is at the bottom', { n: list.length }) : t('No versions yet — save one above.')}
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ trash */
function Trash() {
  const [list, setList] = useState<C.CloudProject[] | null>(null), [err, setErr] = useState('');
  const load = () => C.listCloud(true).then(setList).catch((e) => setErr(e.message));
  useEffect(() => { void load(); }, []);
  return (
    <Modal title={t('Trash')}>
      <p className="muted small">{t('Deleted projects stay here for 30 days, then are removed for good.')}</p>
      {err && <p className="err">{err}</p>}
      {!list ? <p className="muted">{t('Loading…')}</p> : !list.length ? <EmptyState art="trash" title={t('The trash is empty.')} /> : (
        <div className="plist">{list.map((p) => (
          <div key={p.id} className="prow"><div className="pmain static"><b>{p.name}</b><span className="muted small">{t('deleted {when}', { when: p.deletedAt ? ago(p.deletedAt) : '' })} · {t('{n} page(s)', { n: p.pages })}</span></div>
            <button type="button" className="btn sm" onClick={async () => { await C.restoreCloud(p.id); await load(); st().notify(t('Restored')); }}>{t('Restore')}</button>
            <button type="button" className="ib danger" aria-label={t('Delete “{name}” forever', { name: p.name })} title={t('Delete forever')} onClick={async () => { if (!confirm(t('Delete “{name}” forever? This cannot be undone.', { name: p.name }))) return; await C.purgeCloud(p.id); await load(); }}><Icon name="trash" size={15} /></button>
          </div>
        ))}</div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ conflict */
function Conflict() {
  const cloud = C.useCloud();
  const [busy, setBusy] = useState(false);
  const pick = async (c: 'theirs' | 'mine') => { setBusy(true); try { await C.resolveConflict(c); close(); } catch (e) { st().notify((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title={t('Someone else changed this project')} foot={<><span className="grow" /><button type="button" className="btn" disabled={busy} onClick={() => pick('theirs')}>{t('Load their version')}</button><button type="button" className="btn primary" disabled={busy} onClick={() => pick('mine')}>{t('Keep mine')}</button></>}>
      <p>The server has version {cloud.conflict?.serverVersion} of this project, newer than the one you started from.</p>
      <ul className="tips"><li><b>{t('Load their version')}</b> replaces what you see with the server copy (your unsynced edits are discarded).</li><li><b>{t('Keep mine')}</b> saves your copy as the newest version. Theirs stays in <b>{t('Version history')}</b>, so you can restore it later.</li></ul>
    </Modal>
  );
}


/* ------------------------------------------------------------ two-factor */
/** Second sign-in step: shown after the password (or OAuth) when 2FA is on. */
function TwoFactorStep() {
  const [code, setCode] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => {
    setErr(''); setBusy(true);
    try { await C.signIn2fa(code); close(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('Two-factor authentication')} foot={<><button type="button" className="link" onClick={() => C.useCloud.setState({ twoFactorTicket: undefined })}>{t('Back')}</button><span className="grow" /><button type="button" className="btn primary" disabled={busy || code.replace(/\s/g, '').length !== 6} onClick={() => void go()}>{busy ? '…' : t('Verify')}</button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void go(); }} className="authf">
        <p className="muted small">{t('Open your authenticator app and enter the 6-digit code for this account.')}</p>
        <label className="field"><span>{t('Code')}</span>
          <input className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9 ]/g, ''))} /></label>
        {err && <p className="err" role="alert">{err}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Turn TOTP two-factor on or off from the Account dialog. */
function TwoFactorSection() {
  const cloud = C.useCloud();
  const on = !!cloud.user?.twoFactor;
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [code, setCode] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [open, setOpen] = useState(false);
  useEscapeLayer(!!setup || open, () => { setSetup(null); setOpen(false); setCode(''); }, 20);
  const run = async (fn: () => Promise<void>) => { setErr(''); setBusy(true); try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return (
    <section className="twofa">
      <h4 className="sub-h">{t('Two-factor authentication')} · <span className={on ? 'ok-note' : 'muted'}>{on ? t('On') : t('Off')}</span></h4>
      {!on && !setup && <>
        <p className="muted small">{t('Ask for a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…) every time you sign in.')}</p>
        <button type="button" className="btn sm" disabled={busy} onClick={() => void run(async () => { setSetup(await C.twoFactorSetup()); })}>{t('Set up two-factor…')}</button>
      </>}
      {!on && setup && <>
        <div className="twofa-qr" role="img" aria-label={t('QR code for your authenticator app')} dangerouslySetInnerHTML={{ __html: qrSvg(setup.otpauth, 176) }} />
        <p className="muted small">{t('Scan this QR code with your authenticator app, or enter the key by hand:')}</p>
        <ol className="muted small twofa-steps">
          <li>{t('In your authenticator app choose “Add account” → “Enter a setup key”.')}</li>
          <li>{t('Enter this key (time-based):')} <code className="twofa-key">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
            <button type="button" className="link small" onClick={() => { void navigator.clipboard?.writeText(setup.secret); }}>{t('Copy')}</button></li>
          <li>{t('Type the 6-digit code the app shows:')}</li>
        </ol>
        <div className="acts">
          <input className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123 456" value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9 ]/g, ''))} />
          <button type="button" className="btn sm primary" disabled={busy || code.replace(/\s/g, '').length !== 6} onClick={() => void run(async () => { await C.twoFactorEnable(code.replace(/\s/g, '')); setSetup(null); setCode(''); })}>{t('Turn on')}</button>
          <button type="button" className="btn sm" onClick={() => { setSetup(null); setCode(''); }}>{t('Cancel')}</button>
        </div>
        <p className="muted small"><a href={setup.otpauth}>{t('Open in an authenticator app on this device')}</a></p>
      </>}
      {on && (!open
        ? <button type="button" className="link small" onClick={() => setOpen(true)}>{t('Turn off two-factor…')}</button>
        : <div className="acts">
            <input className="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder={t('Current code')} value={code} onChange={(e) => setCode(e.target.value.replace(/[^0-9 ]/g, ''))} />
            <button type="button" className="btn sm danger" disabled={busy || code.replace(/\s/g, '').length !== 6} onClick={() => void run(async () => { await C.twoFactorDisable(code.replace(/\s/g, '')); setCode(''); setOpen(false); })}>{t('Turn off')}</button>
            <button type="button" className="btn sm" onClick={() => { setOpen(false); setCode(''); }}>{t('Cancel')}</button>
          </div>)}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}

/** Links are built by the server from PUBLIC_URL, which defaults to http://localhost:8787. A
 *  localhost link only works on the computer that runs the server; when this page is open on
 *  another address (a LAN IP, a domain), hand out that address instead. */
export function shareUrlForHere(raw: string): string {
  try {
    const u = new URL(raw, location.href);
    const local = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i.test(u.hostname);
    const hereLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname);
    if (local && !hereLocal) return location.origin + u.pathname + u.search + u.hash;
    return u.toString();
  } catch { return raw; }
}
