import { Loading } from '../Loading';
import { useAdminRevision } from './useAdminLive';
/** v1.21 admin panels: password rules, idle sign-out, admin addresses and secrets at rest (Security);
 *  SAML and the LDAP clean-up (Sign-in & connectors); automatic backups (Backup); alerts
 *  (Maintenance & e-mail). Everything is part of the settings form and works once it is saved. */
import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { SubSec } from './AdminUsers';
import { GroupMapEditor } from './AdminSso';
import { Copyable, Secret, Status } from './AdminConnectors';
import { fmtAgo, useLock } from './shared';

type Patch = (fn: (n: C.AdminSettings) => void) => void;
const fmtSize = (n: number) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const Check = ({ checked, onChange, title, hint, disabled }: { checked: boolean; onChange(v: boolean): void; title: string; hint?: string; disabled?: boolean }) =>
  <label className="ag-kid solo-flat"><input type="checkbox" className="pcheck" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span className="ag-kid-main"><b>{title}</b>{hint && <small className="muted">{hint}</small>}</span></label>;

/* ================================================================== Security */
export function SecurityExtras({ form, patch, env }: { form: C.AdminSettings; patch: Patch; env: C.AdminEnv | null }) {
  const sec = form.security, pw = sec.password ?? { minLength: 8, mixedCase: false, digit: true, symbol: false };
  const [secrets, setSecrets] = useState<C.SecretsReport | null>(null);
  const revision = useAdminRevision('settings','jobs');
  useEffect(() => { C.adminJobs().then((j) => setSecrets(j.secrets)).catch(() => setSecrets(null)); }, [revision]);
  const myIp = env?.yourIp ?? '';
  const list = (sec.adminIps ?? '').split(/[\s,;]+/).filter(Boolean);
  const meIn = !list.length || list.some((x) => ipMatch(x, myIp));
  return <>
    <SubSec title={t('Password rules')} hint={t('For new passwords: sign-up, change, reset and passwords an admin sets. Existing passwords keep working.')}>
      <label className="afield"><span>{t('Shortest password (characters)')}</span>
        <input type="number" min={8} max={128} value={pw.minLength} onChange={(e) => patch((n) => { n.security.password = { ...pw, minLength: Math.max(8, Math.min(128, +e.target.value || 8)) }; })} /></label>
      <div className="afield span2 pw-rules">
        <Check checked={pw.digit} onChange={(v) => patch((n) => { n.security.password = { ...pw, digit: v }; })} title={t('A number')} />
        <Check checked={pw.mixedCase} onChange={(v) => patch((n) => { n.security.password = { ...pw, mixedCase: v }; })} title={t('Upper-case and lower-case letters')} />
        <Check checked={pw.symbol} onChange={(v) => patch((n) => { n.security.password = { ...pw, symbol: v }; })} title={t('A symbol such as ! # @')} />
      </div>
      <p className="muted small span2">{t('Always: at least one letter, at most 200 characters.')} {t('Example that passes')}: <code>{example(pw)}</code></p>
    </SubSec>
    <SubSec title={t('Application access')} hint={t('Control who can enter the editor. Account locks always revoke active sessions.')}>
      <label className="afield span2"><span>{t('Access mode')}</span>
        <Select value={sec.accessMode ?? 'guest'} onChange={(e) => patch((n) => { n.security.accessMode = e.target.value as 'public' | 'guest' | 'account'; })}>
          <option value="public">{t('Public access (local editing allowed)')}</option>
          <option value="guest">{t('Guest session required')}</option>
          <option value="account">{t('Authentication required (no guests)')}</option>
        </Select></label>
      <p className="muted small span2">{t('For internal deployments, require authentication to prevent new anonymous sessions. Disabling guest accounts or enforcing company sign-in also requires authentication.')}</p>
    </SubSec>
    <SubSec title={t('Sign out when idle')} hint={t('Ends a session after this long without anyone using it (typing, clicking, saving). Background refreshes do not count.')}>
      <label className="afield"><span>{t('Minutes without activity (0 = off)')}</span>
        <input type="number" min={0} max={10080} value={sec.idleMinutes ?? 0} onChange={(e) => patch((n) => { n.security.idleMinutes = Math.max(0, Math.min(10080, Math.round(+e.target.value || 0))); })} /></label>
      <div className="acts span2">{[0, 15, 30, 60, 240].map((m) => <button key={m} type="button" className={'btn xs' + ((sec.idleMinutes ?? 0) === m ? ' primary' : '')} onClick={() => patch((n) => { n.security.idleMinutes = m; })}>{m ? t('{n} min', { n: m }) : t('Off')}</button>)}</div>
    </SubSec>
    <SubSec title={t('Admin panel addresses')} hint={t('Only these networks may open the Admin panel. Everyone else keeps using the app normally.')} grid={false}>
      <label className="afield span2"><span>{t('IP addresses or ranges (CIDR), space-separated; empty = from anywhere')}</span>
        <textarea rows={2} value={sec.adminIps ?? ''} spellCheck={false} placeholder="10.0.0.0/8 192.168.1.0/24 203.0.113.7" onChange={(e) => patch((n) => { n.security.adminIps = e.target.value; })} /></label>
      <p className={'small ' + (meIn ? 'muted' : 'err')}>{t('Your address as the server sees it')}: <code>{myIp || '?'}</code>
        {!meIn && <> — {t('not in the list: saving would lock you out, so the server refuses it.')} <button type="button" className="btn xs" onClick={() => patch((n) => { n.security.adminIps = [...list, myIp].join(' '); })}>{t('Add my address')}</button></>}</p>
      <p className="muted small">{t('Behind a reverse proxy set TRUST_PROXY=true so the real address is used. Locked out? Start the server with ADMIN_IPS_OFF=1.')}
        {env?.adminIpsOff && <b className="err"> {t('ADMIN_IPS_OFF is set: the list is ignored right now.')}</b>}</p>
    </SubSec>
    <SubSec title={t('Secrets at rest')} hint={t('Client secrets, the LDAP service password, the S3 secret key and the alert webhook typed into this panel.')} grid={false}>
      {!secrets ? <Loading /> : secrets.enabled
        ? <p className="ok-note small"><Icon name="lock" size={14} /> {t('Encrypted in the database with SECRETS_KEY (AES-256-GCM); backups only hold the encrypted form.')}</p>
        : <p className="warn-note small"><Icon name="info" size={14} /> {t('Stored as plain text: set SECRETS_KEY on the server (32 random bytes, e.g. openssl rand -hex 32) and restart — existing secrets are encrypted at the next start.')}</p>}
      {!!secrets?.unreadable.length && <p className="err small">{t('These could not be decrypted — SECRETS_KEY changed? Type them again:')} {secrets.unreadable.join(', ')}</p>}
    </SubSec>
  </>;
}
function example(p: C.PasswordPolicy) {
  let s = 'Lan' + (p.mixedCase ? 'Anh' : 'anh') + (p.digit ? '2026' : 'xyz') + (p.symbol ? '!' : '');
  while (s.length < p.minLength) s += p.digit ? '7' : 'k';
  return s;
}
/** browser-side copy of the server's range check, only to warn before saving */
function ipMatch(range: string, ip: string): boolean {
  const [base, bitsRaw] = range.split('/');
  const v4 = (x: string) => { const m = x.replace(/^::ffff:/i, '').split('.').map(Number); return m.length === 4 && m.every((n) => n >= 0 && n <= 255) ? m : null; };
  const a = v4(base ?? ''), b = v4(ip);
  if (a && b) {
    const bits = bitsRaw === undefined ? 32 : +bitsRaw;
    const num = (q: number[]) => ((q[0] << 24) >>> 0) + (q[1] << 16) + (q[2] << 8) + q[3];
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((num(a) & mask) >>> 0) === ((num(b) & mask) >>> 0);
  }
  return range === ip;
}

/* ================================================================== SAML */
export function SamlSettings({ form, patch, origin }: { form: C.AdminSettings; patch: Patch; origin: string }) {
  const s = form.saml, set = (fn: (x: C.SamlSettings) => void) => patch((n) => fn(n.saml));
  const [groups, setGroups] = useState<C.AdminGroupSummary[]>([]);
  const groupRevision = useAdminRevision('groups');
  useEffect(() => { C.adminGroups().then(setGroups).catch(() => setGroups([])); }, [groupRevision]);
  const ready = !!s.entryPoint && !!s.idpCert;
  const entity = s.spEntityId || `${origin}/api/auth/saml/metadata`;
  return (
    <SubSec title={t('SAML 2.0')} hint={t('ADFS, Microsoft Entra ID, Okta, Keycloak, Shibboleth… — the company page signs people in.')} grid={false}>
      <label className="ag-kid solo-flat">
        <input type="checkbox" className="pcheck" checked={s.enabled} onChange={(e) => set((x) => { x.enabled = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Sign in with {name}', { name: s.name || 'SAML' })}</b>
          <small className="muted">{ready ? t('The sign-in dialog gets a “{name}” button.', { name: s.name || 'SAML' }) : t('Paste the sign-in URL and the certificate of the identity provider first.')}</small></span>
        <Status state={!s.enabled ? 'off' : ready ? 'on' : 'incomplete'} />
      </label>
      <div className="asub-body inner">
        <label className="afield"><span>{t('Name on the button')}</span><input value={s.name} maxLength={40} onChange={(e) => set((x) => { x.name = e.target.value; })} /></label>
        <label className="afield"><span>{t('IdP sign-in URL (SSO, HTTP-Redirect)')}</span><input value={s.entryPoint} spellCheck={false} placeholder="https://adfs.company.vn/adfs/ls/" onChange={(e) => set((x) => { x.entryPoint = e.target.value; })} /></label>
        <label className="afield"><span>{t('IdP entity ID (issuer) — optional, checked when set')}</span><input value={s.idpIssuer} spellCheck={false} placeholder="http://adfs.company.vn/adfs/services/trust" onChange={(e) => set((x) => { x.idpIssuer = e.target.value; })} /></label>
        <label className="afield"><span>{t('This app’s entity ID (empty = the metadata URL)')}</span><input value={s.spEntityId} spellCheck={false} placeholder={entity} onChange={(e) => set((x) => { x.spEntityId = e.target.value; })} /></label>
        <label className="afield span2"><span>{t('IdP signing certificate (PEM or base64)')}</span>
          <textarea rows={4} className="mono" spellCheck={false} value={s.idpCert} placeholder="-----BEGIN CERTIFICATE-----" onChange={(e) => set((x) => { x.idpCert = e.target.value; })} /></label>
        <div className="afield span2"><span>{t('Give these to the identity provider')}</span>
          <small className="muted">{t('Reply URL / Assertion Consumer Service (HTTP-POST)')}</small><Copyable value={`${origin}/api/auth/saml/acs`} />
          <small className="muted">{t('Entity ID / Identifier')}</small><Copyable value={entity} />
          <small className="muted">{t('Metadata (after saving)')}</small><Copyable value={`${origin}/api/auth/saml/metadata`} /></div>
        <label className="afield"><span>{t('E-mail attribute')}</span><input value={s.emailAttr} spellCheck={false} onChange={(e) => set((x) => { x.emailAttr = e.target.value; })} /></label>
        <label className="afield"><span>{t('Name attribute')}</span><input value={s.nameAttr} spellCheck={false} onChange={(e) => set((x) => { x.nameAttr = e.target.value; })} /></label>
        <label className="afield"><span>{t('Groups attribute')}</span><input value={s.groupsAttr} spellCheck={false} onChange={(e) => set((x) => { x.groupsAttr = e.target.value; })} /></label>
        <div className="afield span2"><span>{t('Groups from SAML → groups in this app')}</span>
          <GroupMapEditor value={s.groupMap} groups={groups} placeholder="CN=Credit,OU=Groups…" onChange={(groupMap) => set((x) => { x.groupMap = groupMap; })} /></div>
      </div>
      <Check checked={s.syncGroups} onChange={(v) => set((x) => { x.syncGroups = v; })} title={t('Keep group membership in step')} hint={t('Remove people from mapped groups the assertion no longer lists.')} />
      <Check checked={s.autoCreate} onChange={(v) => set((x) => { x.autoCreate = v; })} title={t('Create accounts on first sign-in')} />
      <Check checked={s.enforce} disabled={!ready} onChange={(v) => set((x) => { x.enforce = v; })} title={t('Company sign-in only')} hint={t('Only admins may still use a password; sign-up is off.')} />
      <p className="muted small">{t('Responses must be signed (the response or the assertion) with this certificate, be addressed to this app, be recent, and answer a request this server made — each one is accepted once.')}</p>
    </SubSec>
  );
}

/* ================================================================== LDAP clean-up */
export function LdapCleanup({ form, patch }: { form: C.AdminSettings; patch: Patch }) {
  const l = form.ldap, set = (fn: (x: C.LdapSettings) => void) => patch((n) => fn(n.ldap));
  const [last, setLast] = useState<C.LdapSyncRun | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const revision = useAdminRevision('jobs');
  useEffect(() => { C.adminJobs().then((j) => setLast(j.ldap)).catch(() => undefined); }, [revision]);
  const lock = useLock();
  const run = (dryRun: boolean) => lock(async () => {
    setBusy(true); setErr('');
    try { setLast(await C.adminLdapSync(dryRun)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  });
  return (
    <SubSec title={t('People who left the directory')} hint={t('Accounts that signed in with LDAP are checked against the directory; gone or disabled → locked and signed out.')} grid={false}>
      <Check checked={l.deprovision ?? false} disabled={!l.enabled} onChange={(v) => set((x) => { x.deprovision = v; })} title={t('Lock them automatically')}
        hint={t('Never more than half of the accounts at once — a wrong base DN would make everyone look gone. Admins from ADMIN_EMAILS are never locked.')} />
      <div className="asub-body inner">
        <label className="afield"><span>{t('Check every')}</span>
          <Select value={String(l.syncHours ?? 6)} onChange={(e) => set((x) => { x.syncHours = +e.target.value; })} aria-label={t('Check every')}>
            {[1, 3, 6, 12, 24, 72, 168].map((h) => <option key={h} value={h}>{h < 24 ? t('{n} h', { n: h }) : t('{n} days', { n: h / 24 })}</option>)}
          </Select></label>
      </div>
      <div className="acts">
        <button type="button" className="btn sm" disabled={busy || !l.enabled} onClick={() => void run(true)}><Icon name="eye" size={13} /> {t('Preview (changes nothing)')}</button>
        <button type="button" className="btn sm" disabled={busy || !l.enabled} onClick={() => void run(false)}><Icon name="replay" size={13} /> {t('Check now')}</button>
        <span className="muted small">{t('Uses the saved settings.')}</span>
      </div>
      {err && <p className="err small">{err}</p>}
      {last && <div className={'job-result ' + (last.ok ? 'ok' : 'bad')}>
        <b>{last.dryRun ? t('Preview') : t('Last check')} · {fmtAgo(last.at)}</b> — {t('{n} accounts checked', { n: last.checked })}
        {last.error && <div className="err small">{last.error}</div>}
        {last.skipped && <div className="err small">{C.serverText(last.skipped)}</div>}
        {last.locked.length > 0 ? <ul className="small">{last.locked.map((x) => <li key={x.email}>{x.email} — {x.why === 'gone' ? t('no longer in the directory') : t('disabled in the directory')}{last.dryRun ? '' : ' · ' + t('locked')}</li>)}</ul>
          : last.ok && <div className="muted small">{t('Everyone is still in the directory.')}</div>}
      </div>}
    </SubSec>
  );
}

/* ================================================================== automatic backups */
export function AutoBackups({ form, patch, env, dirty }: { form: C.AdminSettings; patch: Patch; env: C.AdminEnv | null; dirty: boolean }) {
  const b = form.backup, set = (fn: (x: C.AdminSettings['backup']) => void) => patch((n) => fn(n.backup));
  const [last, setLast] = useState<C.BackupRun | null>(null);
  const [list, setList] = useState<Awaited<ReturnType<typeof C.adminListBackups>> | null>(null);
  const [busy, setBusy] = useState(''), [check, setCheck] = useState<Record<string, string>>({});
  const lock = useLock();
  const reload = () => { C.adminJobs().then((j) => setLast(j.backup)).catch(() => undefined); C.adminListBackups().then(setList).catch((e: Error) => setList({ ok: false, items: [], error: e.message })); };
  const revision = useAdminRevision('jobs');
  useEffect(reload, [revision]);
  const now = () => lock(async () => { setBusy('run'); try { setLast(await C.adminRunBackup()); C.clearAdminCache(); reload(); } finally { setBusy(''); } });
  const verify = (name: string) => lock(async () => {
    setBusy(name);
    try { const r = await C.adminVerifyBackup(name); setCheck((c) => ({ ...c, [name]: r.ok ? '✓ ' + t('{u} people, {p} projects', { u: r.users ?? 0, p: r.projects ?? 0 }) : '✗ ' + (r.error ?? '') })); } finally { setBusy(''); }
  });
  return (
    <SubSec title={t('Automatic backups')} hint={t('The same backup as “Download backup”, compressed, on a schedule — read back and checked after every run.')} grid={false}>
      <Check checked={b.enabled} onChange={(v) => set((x) => { x.enabled = v; })} title={t('Back up automatically')} />
      <div className="asub-body inner">
        <label className="afield"><span>{t('Where')}</span>
          <Select value={b.target} onChange={(e) => set((x) => { x.target = e.target.value as 'folder' | 's3'; })} aria-label={t('Where')}>
            <option value="folder">{t('A folder on the server')}</option><option value="s3">{t('S3-compatible storage (AWS S3, MinIO, Ceph…)')}</option>
          </Select></label>
        <label className="afield"><span>{t('How often')}</span>
          <Select value={String(b.everyHours)} onChange={(e) => set((x) => { x.everyHours = +e.target.value; })} aria-label={t('How often')}>
            {[1, 2, 3, 4, 6, 8, 12, 24, 48, 168].map((h) => <option key={h} value={h}>{h === 24 ? t('Every day') : h === 168 ? t('Every week') : h > 24 ? t('Every {n} days', { n: h / 24 }) : t('Every {n} h', { n: h })}</option>)}
          </Select></label>
        <label className="afield"><span>{b.everyHours >= 24 ? t('At (server time)') : t('Starting at (server time)')}</span>
          <Select value={String(b.atHour)} onChange={(e) => set((x) => { x.atHour = +e.target.value; })} aria-label={t('At (server time)')}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
          </Select></label>
        <label className="afield"><span>{t('Keep the newest')}</span>
          <input type="number" min={1} max={365} value={b.keep} onChange={(e) => set((x) => { x.keep = Math.max(1, Math.min(365, Math.round(+e.target.value || 1))); })} /></label>
        {b.target === 'folder' ? <label className="afield span2"><span>{t('Sub-folder of BACKUP_DIR ({dir})', { dir: env?.backupDir ?? 'backups' })}</span>
          <input value={b.folder} spellCheck={false} placeholder="daily" onChange={(e) => set((x) => { x.folder = e.target.value; })} />
          <small className="muted">{t('Mount BACKUP_DIR on another disk or a network share; files are readable by the server account only.')}</small></label>
          : <>
            <label className="afield"><span>{t('Endpoint (empty = AWS S3)')}</span><input value={b.s3.endpoint} spellCheck={false} placeholder="https://minio.company.vn:9000" onChange={(e) => set((x) => { x.s3.endpoint = e.target.value; })} /></label>
            <label className="afield"><span>{t('Region')}</span><input value={b.s3.region} spellCheck={false} onChange={(e) => set((x) => { x.s3.region = e.target.value; })} /></label>
            <label className="afield"><span>{t('Bucket')}</span><input value={b.s3.bucket} spellCheck={false} onChange={(e) => set((x) => { x.s3.bucket = e.target.value; })} /></label>
            <label className="afield"><span>{t('Folder in the bucket (prefix)')}</span><input value={b.s3.prefix} spellCheck={false} onChange={(e) => set((x) => { x.s3.prefix = e.target.value; })} /></label>
            <label className="afield"><span>{t('Access key')}</span><input value={b.s3.accessKey} spellCheck={false} autoComplete="off" onChange={(e) => set((x) => { x.s3.accessKey = e.target.value; })} /></label>
            <Secret value={b.s3.secretKey} label={t('Secret key')} onChange={(v) => set((x) => { x.s3.secretKey = v; })} />
            <div className="afield span2"><Check checked={b.s3.pathStyle} onChange={(v) => set((x) => { x.s3.pathStyle = v; })} title={t('Path-style addresses')} hint={t('On for MinIO and most self-hosted storage; off for AWS virtual-hosted buckets.')} /></div>
          </>}
      </div>
      <div className="acts">
        <button type="button" className="btn sm primary" disabled={!!busy || dirty} title={dirty ? t('Save the settings first') : undefined} onClick={() => void now()}><Icon name="download" size={13} /> {busy === 'run' ? t('Backing up…') : t('Back up now')}</button>
        {dirty && <span className="muted small">{t('Save the settings first — the run uses the saved ones.')}</span>}
      </div>
      {last && <div className={'job-result ' + (last.ok ? 'ok' : 'bad')}>
        <b>{last.ok ? '✓' : '✗'} {last.manual ? t('Last run (by hand)') : t('Last run')} · {fmtAgo(last.at)}</b> — {last.where}
        {last.ok ? <div className="muted small">{last.name} · {fmtSize(last.size ?? 0)} · {t('read back and checked')} · {t('{u} people, {p} projects', { u: last.counts?.users ?? 0, p: last.counts?.projects ?? 0 })}{last.removed ? ' · ' + t('{n} old removed', { n: last.removed }) : ''} · {last.ms} ms</div>
          : <div className="err small">{last.error}</div>}
      </div>}
      {list && <div className="bk-list">
        <div className="muted small">{list.ok ? `${list.items.length} ${t('backups in')} ${list.where}` : list.error}</div>
        {list.items.slice(0, 30).map((x) => <div key={x.name} className="bk-row">
          <span className="mono small">{x.name}</span><span className="muted small">{fmtSize(x.size)}</span>
          <span className="small">{check[x.name] ?? ''}</span><span className="grow" />
          <button type="button" className="btn xs" disabled={!!busy} onClick={() => void verify(x.name)}>{busy === x.name ? '…' : t('Check')}</button>
          <a className="btn xs" href={C.adminBackupFileUrl(x.name)} download><Icon name="download" size={12} /></a>
        </div>)}
      </div>}
    </SubSec>
  );
}

/* ================================================================== alerts */
export function AlertsSettings({ form, patch, dirty }: { form: C.AdminSettings; patch: Patch; dirty: boolean }) {
  const a = form.alerts, set = (fn: (x: C.AdminSettings['alerts']) => void) => patch((n) => fn(n.alerts));
  const [res, setRes] = useState<string>(''), [busy, setBusy] = useState(false);
  const [state, setState] = useState<Awaited<ReturnType<typeof C.adminAlertCheck>> | null>(null);
  const revision = useAdminRevision('jobs');
  useEffect(() => { C.adminAlertCheck().then(setState).catch(() => undefined); }, [revision]);
  const lock = useLock();
  const test = () => lock(async () => { setBusy(true); setRes(''); try { const r = await C.adminTestAlert(); setRes(r.ok ? '✓ ' + t('Sent — check the inbox / channel.') : '✗ ' + r.errors.join(' · ')); } finally { setBusy(false); } });
  const CHECK: Record<string, string> = { db_down: t('Database'), db_slow: t('Database speed'), cache_down: t('Cache (Redis)'), errors: t('Errors'), backup_failed: t('Automatic backups') };
  const LABEL: Record<string, string> = { db_down: t('Database unreachable'), db_slow: t('Database is slow'), cache_down: t('Cache (Redis) unreachable'), errors: t('Many errors'), backup_failed: t('Automatic backup failed') };
  return (
    <SubSec title={t('Alerts')} hint={t('Checked every minute; sent when a problem shows twice in a row, again after the quiet time, and once more when it is fixed.')} grid={false}>
      <Check checked={a.enabled} onChange={(v) => set((x) => { x.enabled = v; })} title={t('Send alerts')} />
      <div className="asub-body inner">
        <label className="afield span2"><span>{t('E-mail to (comma-separated)')}</span><input value={a.emails} spellCheck={false} placeholder="ops@company.vn, it@company.vn" onChange={(e) => set((x) => { x.emails = e.target.value; })} /></label>
        <Secret value={a.webhook} label={t('Teams / Slack webhook URL')} onChange={(v) => set((x) => { x.webhook = v; })} />
        <label className="afield"><span>{t('Database is slow above (ms)')}</span><input type="number" min={50} max={60000} value={a.dbSlowMs} onChange={(e) => set((x) => { x.dbSlowMs = +e.target.value || 800; })} /></label>
        <label className="afield"><span>{t('Errors per 10 minutes (browser + server)')}</span><input type="number" min={1} max={100000} value={a.errorsPer10m} onChange={(e) => set((x) => { x.errorsPer10m = +e.target.value || 30; })} /></label>
        <label className="afield"><span>{t('Quiet time between repeats (minutes)')}</span><input type="number" min={5} max={1440} value={a.cooldownMinutes} onChange={(e) => set((x) => { x.cooldownMinutes = +e.target.value || 30; })} /></label>
        <div className="afield"><Check checked={a.backupFailed} onChange={(v) => set((x) => { x.backupFailed = v; })} title={t('When an automatic backup fails')} /></div>
      </div>
      <p className="muted small">{t('Always checked: database down or slow, Redis down, a pile of errors. Teams: an Incoming Webhook or a Workflows (Power Automate) URL; Slack: an Incoming Webhook; anything that accepts {"text": …} works.')}</p>
      <div className="acts">
        <button type="button" className="btn sm" disabled={busy || dirty} title={dirty ? t('Save the settings first') : undefined} onClick={() => void test()}><Icon name="mail" size={13} /> {t('Send a test alert')}</button>
        {res && <span className={'small ' + (res.startsWith('✓') ? 'ok-note' : 'err')}>{res}</span>}
      </div>
      {state && <div className="job-result">
        <b>{t('Right now')}</b>
        <ul className="small alert-now">{Object.entries(state.now).map(([k, v]) => <li key={k} className={v ? 'bad' : 'ok'}>{v ? '✗ ' + (LABEL[k] ?? k) + ' — ' + C.serverText(v) : '✓ ' + (CHECK[k] ?? k) + ' — ' + t('normal')}</li>)}</ul>
      </div>}
    </SubSec>
  );
}
