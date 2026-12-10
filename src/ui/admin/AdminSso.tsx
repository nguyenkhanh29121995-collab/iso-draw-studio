import { useAdminRevision } from './useAdminLive';
/** Admin → Security → Company sign-in: OpenID Connect against Microsoft Entra ID, Keycloak, Okta,
 *  Google Workspace … with the directory's groups mapped to this app's groups. */
import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { SubSec } from './AdminUsers';
import { useLock } from './shared';

const PRESETS: { id: string; name: string; issuer: string; claim: string; hint: string }[] = [
  { id: 'entra', name: 'Microsoft', issuer: 'https://login.microsoftonline.com/<tenant-id>/v2.0', claim: 'groups', hint: 'Entra ID → App registrations → New registration (Web). Token configuration → Add groups claim (security groups, as group IDs or names).' },
  { id: 'keycloak', name: 'Keycloak', issuer: 'https://sso.company.vn/realms/<realm>', claim: 'groups', hint: 'Clients → Create client (OpenID Connect, client authentication on). Client scopes → add a "Group Membership" mapper named groups (full path off).' },
  { id: 'okta', name: 'Okta', issuer: 'https://<company>.okta.com', claim: 'groups', hint: 'Applications → Create App Integration → OIDC, Web Application. Sign On → Groups claim filter.' },
  { id: 'google', name: 'Google', issuer: 'https://accounts.google.com', claim: 'groups', hint: 'Google Cloud console → Credentials → OAuth client ID (Web). Google does not send groups: map people by hand.' },
];

export function SsoSettings({ form, patch, env }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void; env: C.AdminEnv | null }) {
  const sso = form.sso;
  const [groups, setGroups] = useState<C.AdminGroupSummary[]>([]);
  const [check, setCheck] = useState<Awaited<ReturnType<typeof C.adminSsoCheck>> | null>(null), [checking, setChecking] = useState(false);
  const [hint, setHint] = useState('');
  const groupRevision = useAdminRevision('groups');
  useEffect(() => { C.adminGroups().then(setGroups).catch(() => setGroups([])); }, [groupRevision]);
  const redirect = env?.ssoRedirect ?? `${location.origin}/api/auth/oidc/callback`;
  const lock = useLock();
  const runCheck = () => lock(async () => {
    setChecking(true); setCheck(null);
    try { setCheck(await C.adminSsoCheck(sso.issuer)); } catch (e) { setCheck({ ok: false, error: (e as Error).message }); } finally { setChecking(false); }
  });
  const ready = !!sso.issuer && !!sso.clientId;
  const set = (fn: (s: C.AdminSettings['sso']) => void) => patch((n) => fn(n.sso));
  return (
    <SubSec title={t('Keycloak / OpenID Connect (SSO)')} hint={t('Keycloak, Microsoft Entra ID, Okta, Google Workspace, ADFS… — one button, the company sign-in page.')} grid={false}>
      <label className="ag-kid solo-flat">
        <input type="checkbox" className="pcheck" checked={sso.enabled} onChange={(e) => set((s) => { s.enabled = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Show “Sign in with {name}”', { name: sso.name || 'SSO' })}</b>
          <small className="muted">{ready ? t('People sign in with their company account; new people get an account on their first sign-in.') : t('Fill in the issuer and the client ID first.')}</small></span>
      </label>
      <div className="acts sso-presets"><span className="muted small">{t('Fill in for:')}</span>
        {PRESETS.map((p) => <button key={p.id} type="button" className="btn xs" onClick={() => { set((s) => { s.name = p.name; if (!s.issuer || PRESETS.some((x) => x.issuer === s.issuer)) s.issuer = p.issuer; s.groupsClaim = p.claim; }); setHint(t(p.hint)); setCheck(null); }}>{p.id === 'entra' ? 'Entra ID' : p.name}</button>)}
      </div>
      {hint && <p className="muted small sso-hint"><Icon name="help" size={13} /> {hint}</p>}
      <div className="asub-body inner">
        <label className="afield"><span>{t('Button name')}</span><input value={sso.name} maxLength={40} onChange={(e) => set((s) => { s.name = e.target.value; })} /></label>
        <label className="afield span2"><span>{t('Issuer URL')}</span>
          <input value={sso.issuer} placeholder="https://login.microsoftonline.com/<tenant-id>/v2.0" spellCheck={false} onChange={(e) => { set((s) => { s.issuer = e.target.value; }); setCheck(null); }} />
          <small className="muted">{t('The address before /.well-known/openid-configuration. Must be https.')}</small></label>
        <label className="afield"><span>{t('Client ID')}</span><input value={sso.clientId} spellCheck={false} autoComplete="off" onChange={(e) => set((s) => { s.clientId = e.target.value; })} /></label>
        <label className="afield"><span>{t('Client secret')}</span>
          <input type="password" value={sso.clientSecret} autoComplete="new-password" placeholder={t('not set')} onFocus={(e) => { if (sso.clientSecret === '••••••••') e.target.select(); }} onChange={(e) => set((s) => { s.clientSecret = e.target.value; })} />
          <small className="muted">{sso.clientSecret === '••••••••' ? t('Stored on the server, never shown. Type a new one to replace it.') : t('Stays on the server; the panel only ever shows a mask.')}</small></label>
        <label className="afield"><span>{t('Scopes')}</span><input value={sso.scopes} spellCheck={false} onChange={(e) => set((s) => { s.scopes = e.target.value; })} /></label>
        <label className="afield span2"><span>{t('Redirect URI to register at the provider')}</span>
          <div className="acts nowrap"><input className="mono" readOnly value={redirect} onFocus={(e) => e.target.select()} /><button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(redirect)}><Icon name="copy" size={13} /> {t('Copy')}</button></div>
          {!env?.ssoRedirect && <small className="muted">{t('Set PUBLIC_URL in .env when the app runs behind a proxy, so this address is right.')}</small>}</label>
      </div>
      <div className="acts">
        <button type="button" className="btn sm" disabled={!sso.issuer || checking} onClick={() => void runCheck()}><Icon name="target" size={13} /> {checking ? '…' : t('Check the provider')}</button>
        {check && (check.ok ? <span className="ok-note"><Icon name="check" size={14} /> {t('Reachable — {n} signing keys published.', { n: check.keys ?? 0 })}</span> : <span className="err small">{check.error}</span>)}
      </div>
      <h5 className="sso-h">{t('Groups from the directory')}</h5>
      <p className="muted small">{t('After each sign-in, people are put in the app groups their directory groups map to. A directory group with the same name as an app group matches by itself.')}</p>
      <div className="asub-body inner">
        <label className="afield"><span>{t('Groups claim in the ID token')}</span><input value={sso.groupsClaim} spellCheck={false} onChange={(e) => set((s) => { s.groupsClaim = e.target.value; })} />
          <small className="muted">{t('Usually “groups” (Entra ID sends group object IDs; “roles” for app roles).')}</small></label>
      </div>
      <GroupMapEditor value={sso.groupMap} groups={groups} onChange={(next) => set((x) => { x.groupMap = next; })} />
      <label className="ag-kid solo-flat">
        <input type="checkbox" className="pcheck" checked={sso.autoCreate} onChange={(e) => set((s) => { s.autoCreate = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Create accounts on first sign-in')}</b><small className="muted">{t('Even when sign-up is off. Off: only people who already have an account (same email) can sign in.')}</small></span>
      </label>
      <label className="ag-kid solo-flat">
        <input type="checkbox" className="pcheck" checked={sso.syncGroups} onChange={(e) => set((s) => { s.syncGroups = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Keep group membership in step with the directory')}</b><small className="muted">{t('Removes people from mapped app groups their directory no longer lists, at their next sign-in.')}</small></span>
      </label>
      <label className="ag-kid solo-flat">
        <input type="checkbox" className="pcheck" checked={sso.enforce} disabled={!ready} onChange={(e) => set((s) => { s.enforce = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Company sign-in only')}</b><small className="muted">{t('Turns off passwords and sign-up for everyone but admins (admins keep their password in case the directory is down).')}</small></span>
      </label>
    </SubSec>
  );
}

/** Directory group (name, ID or DN) → app group rows, shared by SSO and LDAP. */
export function GroupMapEditor({ value, groups, onChange, placeholder }: { value: { claim: string; groupId: string }[]; groups: C.AdminGroupSummary[]; onChange(next: { claim: string; groupId: string }[]): void; placeholder?: string }) {
  const edit = (i: number, patch: Partial<{ claim: string; groupId: string }>) => onChange(value.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  return (
    <div className="sso-map">
      {value.map((m, i) => (
        <div key={i} className="sso-map-row">
          <input value={m.claim} placeholder={placeholder ?? t('directory group (name or ID)')} spellCheck={false} aria-label={t('Directory group')} onChange={(e) => edit(i, { claim: e.target.value })} />
          <span aria-hidden="true">→</span>
          <Select value={m.groupId} aria-label={t('App group')} onChange={(e) => edit(i, { groupId: e.target.value })}>
            <option value="">{t('— app group —')}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
          <button type="button" className="ib" aria-label={t('Remove')} onClick={() => onChange(value.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button>
        </div>
      ))}
      <button type="button" className="btn xs" onClick={() => onChange([...value, { claim: '', groupId: '' }])}><Icon name="plus" size={12} /> {t('Add a mapping')}</button>
      {!groups.length && <span className="muted small"> {t('Create app groups in Groups first.')}</span>}
    </div>
  );
}

export function GitHostsSettings({ form, patch }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void }) {
  return (
    <SubSec title={t('Git sync')} hint={t('Where database pages may pull and push their code.')} grid={false}>
      <label className="afield"><span>{t('Allowed Git hosts (space-separated; empty = any)')}</span>
        <input value={form.security.gitHosts ?? ''} placeholder="gitlab.mybank.vn github.com" spellCheck={false} onChange={(e) => patch((n) => { n.security.gitHosts = e.target.value; })} />
        <small className="muted">{t('A host also allows its sub-domains. The browser talks to the Git host directly, so this keeps people from syncing company schemas to outside services. Turn Git sync off for some people in Features, Groups or Users.')}</small></label>
    </SubSec>
  );
}
