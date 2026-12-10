import { useAdminRevision } from './useAdminLive';
/** Admin → Sign-in & connectors: every way people can sign in, set up here and working as soon as
 *  the settings are saved — Keycloak / OpenID Connect, Google, GitHub, Facebook and LDAP / Active
 *  Directory. Secrets stay on the server (the panel only ever sees a mask). */
import { useEffect, useState, type ReactNode } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { SubSec } from './AdminUsers';
import { GroupMapEditor, SsoSettings } from './AdminSso';
import { useLock } from './shared';
import { LdapCleanup, SamlSettings } from './AdminOps';

const MASK = '••••••••';
type Provider = 'google' | 'github' | 'facebook';
const PROVIDERS: { id: Provider; name: string; hint: string; steps: string[] }[] = [
  { id: 'google', name: 'Google', hint: 'Google accounts and Google Workspace.', steps: [
    'Google Cloud console → APIs & Services → Credentials → Create credentials → OAuth client ID.',
    'Application type: Web application. Authorized redirect URI: the address below.',
    'Copy the Client ID and Client secret here, save — the button appears at once.',
    'To let only your company in, set the allowed e-mail domains in Security.'] },
  { id: 'github', name: 'GitHub', hint: 'GitHub accounts (also GitHub Enterprise users with a public e-mail).', steps: [
    'GitHub → Settings → Developer settings → OAuth Apps → New OAuth App.',
    'Homepage URL: this app’s address. Authorization callback URL: the address below.',
    'Generate a client secret, copy the Client ID and secret here, save.'] },
  { id: 'facebook', name: 'Facebook', hint: 'Facebook accounts.', steps: [
    'developers.facebook.com → My Apps → Create App → Facebook Login → Web.',
    'Valid OAuth Redirect URIs: the address below.',
    'App settings → Basic: copy the App ID and App secret here, save.'] },
];

export function Status({ state }: { state: 'on' | 'env' | 'off' | 'incomplete' }) {
  const label = { on: t('On'), env: t('On — keys from .env'), off: t('Off'), incomplete: t('Not set up yet') }[state];
  return <span className={'conn-status ' + state}>{label}</span>;
}
export function Copyable({ value }: { value: string }) {
  return <div className="acts nowrap"><input className="mono" readOnly value={value} onFocus={(e) => e.target.select()} />
    <button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(value)}><Icon name="copy" size={13} /> {t('Copy')}</button></div>;
}
export function Secret({ value, onChange, label }: { value: string; onChange(v: string): void; label: string }) {
  return <label className="afield"><span>{label}</span>
    <input type="password" value={value} autoComplete="new-password" placeholder={t('not set')} onFocus={(e) => { if (value === MASK) e.target.select(); }} onChange={(e) => onChange(e.target.value)} />
    <small className="muted">{value === MASK ? t('Stored on the server, never shown. Type a new one to replace it.') : t('Stays on the server; the panel only ever shows a mask.')}</small></label>;
}

export function ConnectorsSection({ form, patch, env, readOnly = false }: { readOnly?: boolean; form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void; env: C.AdminEnv | null }) {
  const origin = env?.publicUrl?.replace(/\/+$/, '') || location.origin;
  const oauthOn = form.features.account.enabled && form.features.account.oauth;
  const sso = form.sso, l = form.ldap;
  const ssoState = !sso.enabled ? 'off' : sso.issuer && sso.clientId ? 'on' : 'incomplete';
  const ldapState = !l.enabled ? 'off' : l.url && l.baseDn ? 'on' : 'incomplete';
  const provState = (p: Provider) => {
    const o = form.oauth[p];
    if (!o.enabled || !oauthOn) return 'off';
    if (o.clientId && o.clientSecret) return 'on';
    return env?.oauthEnv?.includes(p) ? 'env' : 'incomplete';
  };
  const [opened, setOpened] = useState<string | null>(null);
  const [visited, setVisited] = useState<string[]>([]);
  const [ldapTab, setLdapTab] = useState<'config' | 'cleanup'>('config');
  const toggle = (id: string) => { setOpened(v => v === id ? null : id); setVisited(v => v.includes(id) ? v : [...v, id]); }; 
  const tiles: [string, string, ReactNode, 'on' | 'env' | 'off' | 'incomplete'][] = [
    ['conn-sso', 'Keycloak / OIDC', <Icon key="k" name="key" size={18} />, ssoState],
    ['conn-saml', 'SAML 2.0', <Icon key="s" name="lock" size={18} />, !form.saml?.enabled ? 'off' : form.saml.entryPoint && form.saml.idpCert ? 'on' : 'incomplete'],
    ['conn-ldap', 'LDAP / Active Directory', <Icon key="u" name="users" size={18} />, ldapState],
    ...PROVIDERS.map((p) => ['conn-' + p.id, p.name, <span key={p.id} className="conn-logo">{p.name[0]}</span>, provState(p.id)] as [string, string, ReactNode, 'on' | 'env' | 'off' | 'incomplete']),
  ];
  return (
    <div className="asec admin-connectors-grid">
      <h3>{t('Sign-in & connectors')}</h3>
      <p className="muted small">{t('Set up how people sign in. Saved settings work at once — no restart, no .env changes; the sign-in dialog shows the new buttons right away.')}</p>
      {!oauthOn && <p className="au-locked-note" role="note"><Icon name="lock" size={14} /> {t('Sign-in with Google / GitHub / Facebook is switched off in Features.')}
        <button type="button" className="btn xs" disabled={readOnly} onClick={() => patch((n) => { n.features.account.enabled = true; n.features.account.oauth = true; })}>{t('Turn it on')}</button></p>}
      {tiles.map(([id,name,icon,state]) => <section key={id} id={id} data-admin-key={id} className="admin-connector-card connector-summary"><div className="connector-summary-head">{icon}<b>{name}</b><Status state={state} /><button type="button" className="btn sm" aria-expanded={opened === id} onClick={() => toggle(id)}>{opened === id ? t('Close') : t('Configure')}</button></div></section>)}
      <div className="connector-editor" data-admin-full hidden={!opened}>
        {visited.includes('conn-sso') && <fieldset className="au-fieldset" disabled={readOnly} hidden={opened !== 'conn-sso'}><SsoSettings form={form} patch={patch} env={env} /></fieldset>}
        {visited.includes('conn-saml') && <fieldset className="au-fieldset" disabled={readOnly} hidden={opened !== 'conn-saml'}><SamlSettings form={form} patch={patch} origin={origin} /></fieldset>}
        {visited.includes('conn-ldap') && <div hidden={opened !== 'conn-ldap'}><nav className="admin-user-tabs" aria-label={t('LDAP settings')}><button type="button" className={'btn sm' + (ldapTab === 'config' ? ' primary' : '')} aria-pressed={ldapTab === 'config'} onClick={() => setLdapTab('config')}>{t('LDAP configuration')}</button><button type="button" className={'btn sm' + (ldapTab === 'cleanup' ? ' primary' : '')} aria-pressed={ldapTab === 'cleanup'} onClick={() => { setLdapTab('cleanup'); setVisited(v => v.includes('ldap-cleanup') ? v : [...v, 'ldap-cleanup']); }}>{t('Directory cleanup')}</button></nav><fieldset className="au-fieldset" disabled={readOnly} hidden={ldapTab !== 'config'}><LdapSettings form={form} patch={patch} /></fieldset>{visited.includes('ldap-cleanup') && <fieldset className="au-fieldset" disabled={readOnly} hidden={ldapTab !== 'cleanup'}><LdapCleanup form={form} patch={patch} /></fieldset>}</div>}
      {PROVIDERS.filter(p => visited.includes('conn-' + p.id)).map((p) => {
        const o = form.oauth[p.id], set = (fn: (x: C.AdminSettings['oauth'][Provider]) => void) => patch((n) => fn(n.oauth[p.id]));
        const fromEnv = env?.oauthEnv?.includes(p.id);
        return (
          <fieldset className="au-fieldset" key={p.id} disabled={readOnly} hidden={opened !== 'conn-' + p.id}>
            <SubSec title={p.name} hint={t(p.hint)} grid={false}>
              <label className="ag-kid solo-flat">
                <input type="checkbox" className="pcheck" checked={o.enabled} onChange={(e) => set((x) => { x.enabled = e.target.checked; })} />
                <span className="ag-kid-main"><b>{t('Show “Continue with {name}”', { name: p.name })}</b>
                  <small className="muted">{o.clientId ? t('Uses the keys below.') : fromEnv ? t('No keys here: the keys from .env are used.') : t('Enter the keys below to make the button work.')}</small></span>
                <Status state={provState(p.id)} />
              </label>
              {/* ticked but no keys: say plainly why the sign-in dialog has no button yet */}
              {o.enabled && provState(p.id) === 'incomplete' && <p className="conn-warn" role="note"><Icon name="info" size={14} />
                {t('The “Continue with {name}” button only appears in the sign-in dialog once a Client ID and a Client secret are saved here — a button without keys could not sign anyone in. Open “How to get the keys” below.', { name: p.name })}</p>}
              <div className="asub-body inner">
                <label className="afield"><span>{p.id === 'facebook' ? t('App ID') : t('Client ID')}</span>
                  <input value={o.clientId} spellCheck={false} autoComplete="off" placeholder={fromEnv ? t('from .env') : ''} onChange={(e) => set((x) => { x.clientId = e.target.value; })} /></label>
                <Secret value={o.clientSecret} label={p.id === 'facebook' ? t('App secret') : t('Client secret')} onChange={(v) => set((x) => { x.clientSecret = v; })} />
                <div className="afield span2"><span>{t('Redirect URI to register at the provider')}</span><Copyable value={`${origin}/api/auth/oauth/${p.id}/callback`} /></div>
              </div>
              <details className="conn-steps"><summary>{t('How to get the keys')}</summary><ol>{p.steps.map((x, i) => <li key={i}>{t(x)}</li>)}</ol></details>
            </SubSec>
          </fieldset>
        );
      })}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- LDAP */
const LDAP_PRESETS: { id: string; label: string; apply(l: C.LdapSettings): void }[] = [
  { id: 'ad', label: 'Active Directory', apply: (l) => { l.name = l.name && l.name !== 'LDAP' ? l.name : 'Active Directory'; l.url ||= 'ldaps://dc01.company.vn:636'; l.userFilter = '(&(objectCategory=person)(objectClass=user)(|(sAMAccountName={username})(userPrincipalName={username})(mail={username})))'; l.emailAttr = 'mail'; l.nameAttr = 'displayName'; l.groupsAttr = 'memberOf'; l.groupBaseDn = ''; l.usernameLabel = 'Username (e.g. lan.nt)'; } },
  { id: 'openldap', label: 'OpenLDAP', apply: (l) => { l.name = l.name && l.name !== 'Active Directory' ? l.name : 'LDAP'; l.url ||= 'ldap://ldap.company.vn:389'; l.userFilter = '(&(objectClass=inetOrgPerson)(|(uid={username})(mail={username})))'; l.emailAttr = 'mail'; l.nameAttr = 'displayName'; l.groupsAttr = 'memberOf'; l.groupFilter = '(|(member={dn})(uniqueMember={dn})(memberUid={username}))'; l.usernameLabel = 'Username'; } },
];

function LdapSettings({ form, patch }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void }) {
  const l = form.ldap, set = (fn: (x: C.LdapSettings) => void) => patch((n) => fn(n.ldap));
  const [groups, setGroups] = useState<C.AdminGroupSummary[]>([]);
  const [tu, setTu] = useState(''), [tp, setTp] = useState('');
  const [res, setRes] = useState<C.LdapCheck | null>(null), [busy, setBusy] = useState(false);
  const groupRevision = useAdminRevision('groups');
  useEffect(() => { C.adminGroups().then(setGroups).catch(() => setGroups([])); }, [groupRevision]);
  const lock = useLock();
  const test = () => lock(async () => {
    setBusy(true); setRes(null);
    try { setRes(await C.adminLdapTest(l, tu.trim() || undefined, tp || undefined)); } catch (e) { setRes({ ok: false, steps: [], error: (e as Error).message }); } finally { setBusy(false); }
  });
  const ready = !!l.url && !!l.baseDn;
  const STEP: Record<string, string> = { connect: t('Connect to the server'), bind: t('Service account'), search: t('Find the person'), login: t('Check the password') };
  return (
    <SubSec title={t('LDAP / Active Directory')} hint={t('People type their company user name and password; the app checks them against the directory.')} grid={false}>
      <label className="ag-kid solo-flat">
        <input type="checkbox" className="pcheck" checked={l.enabled} onChange={(e) => set((x) => { x.enabled = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Sign in with {name}', { name: l.name || 'LDAP' })}</b>
          <small className="muted">{ready ? t('The sign-in dialog gets a “{name}” tab with user name and password.', { name: l.name || 'LDAP' }) : t('Fill in the server address and the base DN first.')}</small></span>
      </label>
      <div className="acts sso-presets"><span className="muted small">{t('Fill in for:')}</span>
        {LDAP_PRESETS.map((p) => <button key={p.id} type="button" className="btn xs" onClick={() => { set(p.apply); setRes(null); }}>{p.label}</button>)}
      </div>
      <div className="asub-body inner">
        <label className="afield"><span>{t('Name on the sign-in tab')}</span><input value={l.name} maxLength={40} onChange={(e) => set((x) => { x.name = e.target.value; })} /></label>
        <label className="afield span2"><span>{t('Server address')}</span>
          <input value={l.url} placeholder="ldaps://dc01.company.vn:636" spellCheck={false} onChange={(e) => set((x) => { x.url = e.target.value; })} />
          <small className="muted">{t('ldaps://host:636 (TLS) or ldap://host:389. Several domain controllers: put a load-balanced name here.')}</small></label>
        <label className="ag-kid solo-flat"><input type="checkbox" className="pcheck" checked={l.startTls} disabled={l.url.startsWith('ldaps://')} onChange={(e) => set((x) => { x.startTls = e.target.checked; })} />
          <span className="ag-kid-main"><b>StartTLS</b><small className="muted">{t('Encrypt an ldap:// connection before sending passwords.')}</small></span></label>
        <label className="ag-kid solo-flat"><input type="checkbox" className="pcheck" checked={l.verifyTls} onChange={(e) => set((x) => { x.verifyTls = e.target.checked; })} />
          <span className="ag-kid-main"><b>{t('Check the server certificate')}</b><small className="muted">{t('Keep on. For a company CA, give the server its certificate with NODE_EXTRA_CA_CERTS.')}</small></span></label>
        <label className="afield"><span>{t('Service account DN')}</span><input value={l.bindDn} placeholder="CN=svc-isodraw,OU=Service,DC=company,DC=vn" spellCheck={false} onChange={(e) => set((x) => { x.bindDn = e.target.value; })} />
          <small className="muted">{t('A read-only account that may search people. Empty = anonymous search.')}</small></label>
        <Secret value={l.bindPassword} label={t('Service account password')} onChange={(v) => set((x) => { x.bindPassword = v; })} />
        <label className="afield"><span>{t('Base DN (where people are)')}</span><input value={l.baseDn} placeholder="DC=company,DC=vn" spellCheck={false} onChange={(e) => set((x) => { x.baseDn = e.target.value; })} /></label>
        <label className="afield span2"><span>{t('User filter')}</span><input className="mono" value={l.userFilter} spellCheck={false} onChange={(e) => set((x) => { x.userFilter = e.target.value; })} />
          <small className="muted">{t('{username} is what the person types (made safe before use). Must match exactly one entry.')}</small></label>
        <label className="afield"><span>{t('Label of the user name field')}</span><input value={l.usernameLabel} maxLength={40} onChange={(e) => set((x) => { x.usernameLabel = e.target.value; })} /></label>
        <label className="afield"><span>{t('E-mail attribute')}</span><input value={l.emailAttr} spellCheck={false} onChange={(e) => set((x) => { x.emailAttr = e.target.value; })} /></label>
        <label className="afield"><span>{t('Name attribute')}</span><input value={l.nameAttr} spellCheck={false} onChange={(e) => set((x) => { x.nameAttr = e.target.value; })} /></label>
        <label className="afield"><span>{t('E-mail domain when the attribute is empty')}</span><input value={l.emailDomain} placeholder="company.vn" spellCheck={false} onChange={(e) => set((x) => { x.emailDomain = e.target.value; })} />
          <small className="muted">{t('user name + @domain; the account is matched by e-mail.')}</small></label>
      </div>
      <h5 className="sso-h">{t('Groups from the directory')}</h5>
      <p className="muted small">{t('Groups come from the groups attribute (memberOf) and, with a group base DN, from a search. Map a group by its name or full DN; a group named like an app group matches by itself.')}</p>
      <div className="asub-body inner">
        <label className="afield"><span>{t('Groups attribute')}</span><input value={l.groupsAttr} placeholder="memberOf" spellCheck={false} onChange={(e) => set((x) => { x.groupsAttr = e.target.value; })} /></label>
        <label className="afield"><span>{t('Group base DN (optional)')}</span><input value={l.groupBaseDn} placeholder="OU=Groups,DC=company,DC=vn" spellCheck={false} onChange={(e) => set((x) => { x.groupBaseDn = e.target.value; })} /></label>
        <label className="afield"><span>{t('Group filter')}</span><input className="mono" value={l.groupFilter} spellCheck={false} disabled={!l.groupBaseDn} onChange={(e) => set((x) => { x.groupFilter = e.target.value; })} /></label>
      </div>
      <GroupMapEditor value={l.groupMap} groups={groups} placeholder={t('directory group (name or DN)')} onChange={(next) => set((x) => { x.groupMap = next; })} />
      <label className="ag-kid solo-flat"><input type="checkbox" className="pcheck" checked={l.autoCreate} onChange={(e) => set((x) => { x.autoCreate = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Create accounts on first sign-in')}</b><small className="muted">{t('Even when sign-up is off. Off: only people who already have an account (same email) can sign in.')}</small></span></label>
      <label className="ag-kid solo-flat"><input type="checkbox" className="pcheck" checked={l.syncGroups} onChange={(e) => set((x) => { x.syncGroups = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Keep group membership in step with the directory')}</b><small className="muted">{t('Removes people from mapped app groups their directory no longer lists, at their next sign-in.')}</small></span></label>
      <label className="ag-kid solo-flat"><input type="checkbox" className="pcheck" checked={l.enforce} disabled={!ready} onChange={(e) => set((x) => { x.enforce = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Company sign-in only')}</b><small className="muted">{t('Turns off passwords and sign-up for everyone but admins (admins keep their password in case the directory is down).')}</small></span></label>
      <div className="conn-test">
        <b>{t('Test the connection')}</b>
        <span className="muted small">{t('Uses the settings on screen (saved or not). With a user name it looks the person up; with a password too it signs them in — nothing is created.')}</span>
        <div className="acts">
          <input value={tu} placeholder={t('user name (optional)')} autoComplete="off" spellCheck={false} onChange={(e) => setTu(e.target.value)} />
          <input type="password" value={tp} placeholder={t('password (optional)')} autoComplete="new-password" onChange={(e) => setTp(e.target.value)} />
          <button type="button" className="btn sm primary" disabled={busy || !ready} onClick={() => void test()}><Icon name="target" size={13} /> {busy ? '…' : t('Test')}</button>
        </div>
        {res && <div className={'conn-result' + (res.ok ? ' ok' : ' bad')} role="status">
          {res.steps.map((s, i) => <div key={i} className={'conn-step' + (s.ok ? ' ok' : ' bad')}><Icon name={s.ok ? 'check' : 'close'} size={13} /> <b>{STEP[s.step] ?? s.step}</b> <span className="muted small">{s.detail}{s.ok ? ` · ${s.ms} ms` : ''}</span></div>)}
          {res.error && <p className="err small">{t(res.error)}</p>}
          {res.user && <div className="conn-user"><div><span className="muted small">DN</span> <code>{res.user.dn}</code></div>
            <div><span className="muted small">{t('Email')}</span> {res.user.email ?? <em className="err-text">{t('none — set the e-mail attribute or domain')}</em>}</div>
            <div><span className="muted small">{t('Name')}</span> {res.user.name}</div>
            <div><span className="muted small">{t('Groups')}</span> {res.user.groups.filter((g) => !g.includes('=')).join(', ') || '—'}</div></div>}
        </div>}
      </div>
    </SubSec>
  );
}
