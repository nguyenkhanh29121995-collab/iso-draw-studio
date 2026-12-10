import { useAdminRevision } from './useAdminLive';
/** Admin → Integrations (v1.22): API tokens (scripts, monitoring, SCIM), outgoing webhooks, the SIEM
 *  connection and SCIM provisioning. Tokens and webhooks are saved at once; the SIEM and SCIM switches
 *  are part of the settings form ("Save changes"). */
import { DeferredPanel } from './AdminLazy';
import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { SubSec } from './AdminUsers';
import { fmtAgo, fmtDate, useLock } from './shared';

const CATEGORY_LABEL: Record<string, string> = {
  auth: 'Sign-in', user: 'Accounts', group: 'Groups', project: 'Projects', share: 'Sharing', settings: 'Settings', backup: 'Backups',
  org: 'Templates & libraries', token: 'API tokens', webhook: 'Webhooks', broadcast: 'Messages', room: 'Live rooms', client: 'Browser errors',
};
const SCOPE_LABEL: Record<C.TokenScope, [string, string]> = {
  read: ['Read only', 'GET on /api/admin (monitoring, reports, Power BI…)'],
  admin: ['Admin', 'Everything the Admin API can do (scripts)'],
  scim: ['SCIM', 'Provisioning from Entra ID / Okta at /api/scim/v2'],
};
const copy = (s: string) => void navigator.clipboard?.writeText(s);

export function IntegrationsSection({ form, patch, readOnly, dirty }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void; readOnly: boolean; dirty: boolean }) {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof C.adminIntegrations>> | null>(null);
  const revision = useAdminRevision('integrations');
  useEffect(() => { C.adminIntegrations().then(setInfo).catch(() => setInfo(null)); }, [revision]);
  return (
    <div className="asec admin-integrations-grid">
      <h3>{t('Integrations')}</h3>
      <p className="muted small">{t('Connect this server to other systems: scripts and monitoring with API tokens, events pushed to webhooks, the audit log copied to your SIEM, and accounts provisioned from your directory with SCIM.')}</p>
      <DeferredPanel label={t('API tokens')}><Tokens readOnly={readOnly} /></DeferredPanel>
      <DeferredPanel label={t('Webhooks')}><Webhooks readOnly={readOnly} categories={info?.categories ?? Object.keys(CATEGORY_LABEL)} /></DeferredPanel>
      <fieldset className="au-fieldset admin-integration-card" data-admin-key="siem" disabled={readOnly}>
        <Siem form={form} patch={patch} status={info?.siem ?? null} dirty={dirty} />
      </fieldset>
      <fieldset className="au-fieldset admin-integration-card" data-admin-key="scim" disabled={readOnly}>
        <DeferredPanel label="SCIM"><Scim form={form} patch={patch} url={info?.scimUrl ?? location.origin + '/api/scim/v2'} /></DeferredPanel>
      </fieldset>
    </div>
  );
}

/* ---------------------------------------------------------------- API tokens */
function Tokens({ readOnly }: { readOnly: boolean }) {
  const [list, setList] = useState<C.ApiToken[] | null>(null);
  const [name, setName] = useState(''), [scope, setScope] = useState<C.TokenScope>('read'), [days, setDays] = useState('90');
  const [made, setMade] = useState<string | null>(null), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const revision = useAdminRevision('integrations');
  const load = () => C.adminTokens().then(setList).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [revision]);
  const lock = useLock();
  const create = () => lock(async () => {
    setBusy('new'); setErr('');
    try { const r = await C.adminCreateToken({ name: name.trim(), scope, expiresInDays: Number(days) || undefined }); setMade(r.token); setName(''); await load(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  const revoke = (tk: C.ApiToken) => lock(async () => {
    if (!confirm(t('Revoke “{name}”? Whatever uses it stops working at once.', { name: tk.name }))) return;
    setBusy(tk.id); setErr('');
    try { await C.adminRevokeToken(tk.id); await load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  const live = (list ?? []).filter((x) => !x.revokedAt);
  return (
    <SubSec title={t('API tokens')} hint={t('For scripts, monitoring and SCIM. Send it as “Authorization: Bearer …”. Only its fingerprint is stored: copy it when it is shown.')} grid={false}>
      {!readOnly && <div className="acts token-new">
        <input className="admin-search inline" value={name} maxLength={60} placeholder={t('Name, e.g. Grafana or Entra ID')} aria-label={t('Token name')} onChange={(e) => setName(e.target.value)} />
        <Select value={scope} aria-label={t('Scope')} onChange={(e) => setScope(e.target.value as C.TokenScope)}>
          {(Object.keys(SCOPE_LABEL) as C.TokenScope[]).map((s) => <option key={s} value={s}>{t(SCOPE_LABEL[s][0])}</option>)}</Select>
        <Select value={days} aria-label={t('Expires')} onChange={(e) => setDays(e.target.value)}>
          <option value="30">{t('{n} days', { n: 30 })}</option><option value="90">{t('{n} days', { n: 90 })}</option><option value="365">{t('1 year')}</option><option value="0">{t('Never expires')}</option></Select>
        <button type="button" className="btn sm primary" disabled={!name.trim() || busy !== ''} onClick={() => void create()}>{busy === 'new' ? '…' : t('Create token')}</button>
      </div>}
      {!readOnly && <p className="muted small">{t(SCOPE_LABEL[scope][1])}</p>}
      {made && <div className="ok-box" role="status">
        <p><Icon name="key" size={14} /> {t('Your new token — copy it now, it is not shown again:')}</p>
        <div className="acts"><input className="admin-search inline mono" readOnly value={made} onFocus={(e) => e.target.select()} /><button type="button" className="btn sm" onClick={() => copy(made)}><Icon name="copy" size={13} /> {t('Copy')}</button>
          <button type="button" className="btn sm" onClick={() => setMade(null)}>{t('Done')}</button></div>
      </div>}
      {err && <p className="err" role="alert">{err}</p>}
      {list && !list.length && <p className="muted small">{t('No tokens yet.')}</p>}
      {list && list.length > 0 && <div className="atable-wrap"><table className="atable compact">
        <thead><tr><th>{t('Name')}</th><th>{t('Scope')}</th><th>{t('Made by')}</th><th>{t('Last used')}</th><th>{t('Expires')}</th><th /></tr></thead>
        <tbody>{list.map((tk) => <tr key={tk.id} className={tk.revokedAt || tk.expired ? 'dim' : ''}>
          <td><b>{tk.name}</b><div className="muted small mono">{tk.prefix}…</div></td>
          <td><span className={'tagchip scope-' + tk.scope}>{t(SCOPE_LABEL[tk.scope][0])}</span></td>
          <td className="small">{tk.createdBy?.name ?? '—'}<div className="muted">{fmtDate(tk.createdAt)}</div></td>
          <td className="small">{tk.lastUsedAt ? fmtAgo(tk.lastUsedAt) : t('never')}{tk.lastIp && <div className="muted mono">{tk.lastIp}</div>}</td>
          <td className="small">{tk.revokedAt ? t('revoked') : tk.expired ? t('expired') : tk.expiresAt ? fmtDate(tk.expiresAt) : t('never')}</td>
          <td className="rt">{!readOnly && !tk.revokedAt && <button type="button" className="btn xs danger" disabled={busy !== ''} onClick={() => void revoke(tk)}>{busy === tk.id ? '…' : t('Revoke')}</button>}</td>
        </tr>)}</tbody>
      </table></div>}
      {live.length > 0 && <p className="muted small">{t('Example')}: <code>curl -H "Authorization: Bearer idt_…" {location.origin}/api/admin/stats</code></p>}
    </SubSec>
  );
}

/* ---------------------------------------------------------------- webhooks */
function Webhooks({ readOnly, categories }: { readOnly: boolean; categories: string[] }) {
  const [list, setList] = useState<C.Webhook[] | null>(null);
  const [edit, setEdit] = useState<null | { id?: string; name: string; url: string; events: string[] }>(null);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [note, setNote] = useState('');
  const revision = useAdminRevision('integrations');
  const load = () => C.adminWebhooks().then((r) => setList(r.webhooks)).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [revision]);
  const lock = useLock();
  const run = (key: string, fn: () => Promise<void>) => lock(async () => { setBusy(key); setErr(''); try { await fn(); await load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); } });
  const save = () => run('save', async () => {
    if (!edit) return;
    if (edit.id) await C.adminUpdateWebhook(edit.id, { name: edit.name, url: edit.url, events: edit.events });
    else { const r = await C.adminCreateWebhook({ name: edit.name, url: edit.url, events: edit.events }); setSecret({ name: r.name, value: r.secret }); }
    setEdit(null);
  });
  const flash = (m: string) => { setNote(m); setTimeout(() => setNote(''), 3000); };
  return (
    <SubSec title={t('Webhooks')} hint={t('Each event of the chosen kinds is POSTed as JSON, signed with the webhook’s secret (header X-Isodraw-Signature: sha256=HMAC of the body).')} grid={false}>
      {!readOnly && !edit && <div className="acts"><button type="button" className="btn sm" onClick={() => setEdit({ name: '', url: 'https://', events: ['user'] })}><Icon name="plus" size={13} /> {t('Add webhook')}</button></div>}
      {edit && <div className="hook-edit">
        <div className="asub-body inner">
          <label className="afield"><span>{t('Name')}</span><input value={edit.name} maxLength={60} placeholder={t('e.g. HR system')} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          <label className="afield span2"><span>{t('Address (https://…)')}</span><input value={edit.url} placeholder="https://hooks.company.com/isodraw" onChange={(e) => setEdit({ ...edit, url: e.target.value })} /></label>
        </div>
        <div className="afield"><span>{t('Send these kinds of events')}</span>
          <div className="cat-picks">
            <label className="au-feat"><input type="checkbox" className="pcheck" checked={edit.events.includes('*')} onChange={(e) => setEdit({ ...edit, events: e.target.checked ? ['*'] : [] })} /><span><b>{t('Everything')}</b></span></label>
            {categories.map((c) => <label key={c} className="au-feat"><input type="checkbox" className="pcheck" disabled={edit.events.includes('*')} checked={edit.events.includes('*') || edit.events.includes(c)}
              onChange={(e) => setEdit({ ...edit, events: e.target.checked ? [...edit.events, c] : edit.events.filter((x) => x !== c) })} /><span>{t(CATEGORY_LABEL[c] ?? c)}</span></label>)}
          </div>
        </div>
        <div className="acts">
          <button type="button" className="btn sm primary" disabled={busy !== '' || !edit.name.trim() || !/^https?:\/\/.+/.test(edit.url) || !edit.events.length} onClick={() => void save()}>{busy === 'save' ? '…' : edit.id ? t('Save') : t('Create webhook')}</button>
          <button type="button" className="btn sm" onClick={() => setEdit(null)}>{t('Cancel')}</button>
        </div>
      </div>}
      {secret && <div className="ok-box" role="status">
        <p><Icon name="key" size={14} /> {t('Signing secret of “{name}” — give it to the receiving system now, it is not shown again:', { name: secret.name })}</p>
        <div className="acts"><input className="admin-search inline mono" readOnly value={secret.value} onFocus={(e) => e.target.select()} /><button type="button" className="btn sm" onClick={() => copy(secret.value)}><Icon name="copy" size={13} /> {t('Copy')}</button>
          <button type="button" className="btn sm" onClick={() => setSecret(null)}>{t('Done')}</button></div>
      </div>}
      {note && <p className="ok-note" role="status"><Icon name="check" size={14} /> {note}</p>}
      {err && <p className="err" role="alert">{err}</p>}
      {list && !list.length && !edit && <p className="muted small">{t('No webhooks yet.')}</p>}
      {list && list.length > 0 && <div className="hook-list">
        {list.map((w) => <div key={w.id} className={'hook-row' + (w.enabled ? '' : ' off')}>
          <div className="hook-main">
            <b>{w.name}</b> <span className="muted small mono">{w.url}</span>
            <div className="small">{w.events.includes('*') ? <span className="tagchip">{t('Everything')}</span> : w.events.map((e) => <span key={e} className="tagchip">{t(CATEGORY_LABEL[e] ?? e)}</span>)}</div>
            <div className="muted small">{w.lastAt ? <>{t('Last delivery')} {fmtAgo(w.lastAt)}: {w.lastError ? <span className="err-text">{w.lastError}</span> : <span className="ok-text">{w.lastStatus} OK</span>}</> : t('Nothing sent yet')}
              {w.failures > 0 && <> · <span className="err-text">{t('{n} failed in a row', { n: w.failures })}</span></>}</div>
          </div>
          {!readOnly && <div className="hook-acts">
            <label className="pswitch" title={w.enabled ? t('On') : t('Off')}><input type="checkbox" checked={w.enabled} disabled={busy !== ''} onChange={(e) => void run(w.id, async () => { await C.adminUpdateWebhook(w.id, { enabled: e.target.checked }); })} /><span className="knob" aria-hidden="true" /></label>
            <button type="button" className="btn xs" disabled={busy !== ''} onClick={() => void run(w.id + 't', async () => { const r = await C.adminTestWebhook(w.id); flash(r.ok ? t('Test delivered to “{name}” ({status})', { name: w.name, status: r.status ?? '' }) : t('Test failed: {error}', { error: r.error ?? '?' })); })}>{busy === w.id + 't' ? '…' : t('Send a test')}</button>
            <button type="button" className="btn xs" disabled={busy !== ''} onClick={() => setEdit({ id: w.id, name: w.name, url: w.url, events: w.events })}>{t('Edit')}</button>
            <button type="button" className="btn xs" disabled={busy !== ''} onClick={() => void run(w.id + 'r', async () => { if (!confirm(t('Make a new signing secret? The receiving system must get the new one.'))) return; const r = await C.adminUpdateWebhook(w.id, { rotateSecret: true }); if (r.secret) setSecret({ name: w.name, value: r.secret }); })}>{t('New secret')}</button>
            <button type="button" className="btn xs danger" disabled={busy !== ''} onClick={() => void run(w.id + 'd', async () => { if (confirm(t('Delete the webhook “{name}”?', { name: w.name }))) await C.adminDeleteWebhook(w.id); })}>{t('Delete')}</button>
          </div>}
        </div>)}
      </div>}
    </SubSec>
  );
}

/* ---------------------------------------------------------------- SIEM */
function Siem({ form, patch, status, dirty }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void; status: C.SiemStatus | null; dirty: boolean }) {
  const s = form.integrations.siem;
  const set = (fn: (x: C.AdminSettings['integrations']['siem']) => void) => patch((n) => fn(n.integrations.siem));
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  const lock = useLock();
  const run = () => lock(async () => {
    setBusy(true); setTest(null);
    try { const r = await C.adminSiemTest(s); setTest(r.ok ? { ok: true, text: t('A test event was sent — look for “settings.siem_test” in your SIEM.') } : { ok: false, text: r.error ?? '?' }); }
    catch (e) { setTest({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  });
  const cats = Object.keys(CATEGORY_LABEL);
  return (
    <SubSec title={t('SIEM (audit log copy)')} hint={t('Every audit entry, as it happens, to syslog (RFC 5424) or an HTTP collector such as Splunk HEC, Elastic or Graylog.')} grid={false}>
      <label className="ag-kid solo-flat">
        <input type="checkbox" className="pcheck" checked={s.enabled} onChange={(e) => set((x) => { x.enabled = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Send the audit log to a SIEM')}</b><small className="muted">{t('Saved with “Save changes”. Delivery never slows anyone down; if the SIEM is away, entries still stay in the audit log here.')}</small></span>
      </label>
      <div className="asub-body inner">
        <div className="afield"><span>{t('Send with')}</span>
          <div className="seg" role="radiogroup" aria-label={t('Send with')}>
            <button type="button" className={s.kind === 'syslog' ? 'on' : ''} onClick={() => set((x) => { x.kind = 'syslog'; })}>Syslog</button>
            <button type="button" className={s.kind === 'http' ? 'on' : ''} onClick={() => set((x) => { x.kind = 'http'; })}>HTTP (JSON)</button>
          </div></div>
        {s.kind === 'syslog' ? <>
          <label className="afield"><span>{t('Server')}</span><input value={s.host} placeholder="siem.bank.local" onChange={(e) => set((x) => { x.host = e.target.value; })} /></label>
          <label className="afield"><span>{t('Port')}</span><input type="number" min={1} max={65535} value={s.port} onChange={(e) => set((x) => { x.port = +e.target.value || 514; })} /></label>
          <label className="afield"><span>{t('Transport')}</span>
            <Select value={s.protocol} aria-label={t('Transport')} onChange={(e) => set((x) => { x.protocol = e.target.value as 'udp' | 'tcp' | 'tls'; })}>
              <option value="udp">UDP</option><option value="tcp">TCP</option><option value="tls">TLS ({t('encrypted')})</option></Select></label>
        </> : <>
          <label className="afield span2"><span>{t('Collector address')}</span><input value={s.url} placeholder="https://splunk.bank.local:8088/services/collector/event" onChange={(e) => set((x) => { x.url = e.target.value; })} /></label>
          <label className="afield span2"><span>{t('Authorization header (optional)')}</span><input value={s.authHeader} placeholder="Splunk 1234-abcd… / Bearer …" autoComplete="off" onChange={(e) => set((x) => { x.authHeader = e.target.value; })} />
            <small className="muted">{t('Stored like the other secrets (sealed with SECRETS_KEY when set).')}</small></label>
        </>}
      </div>
      <div className="afield"><span>{t('Which entries')}</span>
        <div className="cat-picks">
          <label className="au-feat"><input type="checkbox" className="pcheck" checked={!s.categories.length} onChange={(e) => set((x) => { x.categories = e.target.checked ? [] : ['auth', 'user']; })} /><span><b>{t('Everything')}</b></span></label>
          {cats.map((c) => <label key={c} className="au-feat"><input type="checkbox" className="pcheck" disabled={!s.categories.length} checked={!s.categories.length || s.categories.includes(c)}
            onChange={(e) => set((x) => { x.categories = e.target.checked ? [...x.categories, c] : x.categories.filter((y) => y !== c); })} /><span>{t(CATEGORY_LABEL[c])}</span></label>)}
        </div>
      </div>
      <div className="acts">
        <button type="button" className="btn sm" disabled={busy} onClick={() => void run()}>{busy ? '…' : t('Send a test event')}</button>
        <span className="muted small">{dirty ? t('Uses what is on screen, saved or not.') : ''}</span>
      </div>
      {test && <p className={test.ok ? 'ok-note' : 'err'} role="status">{test.ok ? <Icon name="check" size={14} /> : null} {test.text}</p>}
      {status && (status.sent > 0 || status.failed > 0) && <p className="muted small">{t('This server since it started: {sent} sent, {failed} failed', { sent: status.sent, failed: status.failed })}{status.dropped ? ' · ' + t('{n} dropped (queue full)', { n: status.dropped }) : ''}
        {status.lastError && <> · <span className="err-text">{t('last error')} {status.lastErrorAt ? fmtAgo(status.lastErrorAt) : ''}: {status.lastError}</span></>}</p>}
    </SubSec>
  );
}

/* ---------------------------------------------------------------- SCIM */
function Scim({ form, patch, url }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void; url: string }) {
  const sc = form.integrations.scim;
  const [groups, setGroups] = useState<C.AdminGroupSummary[]>([]);
  const groupsRevision = useAdminRevision('groups');
  useEffect(() => { C.adminGroups().then(setGroups).catch(() => setGroups([])); }, [groupsRevision]);
  return (
    <SubSec title={t('SCIM provisioning')} hint={t('Your directory (Microsoft Entra ID, Okta, OneLogin, Keycloak…) creates, updates and locks accounts here and keeps groups in step — people who leave lose access when HR closes their account.')} grid={false}>
      <label className="ag-kid solo-flat">
        <input type="checkbox" className="pcheck" checked={sc.enabled} onChange={(e) => patch((n) => { n.integrations.scim.enabled = e.target.checked; })} />
        <span className="ag-kid-main"><b>{t('Accept SCIM provisioning')}</b><small className="muted">{t('Needs an API token with the SCIM scope (above).')}</small></span>
      </label>
      <div className="asub-body inner">
        <div className="afield span2"><span>{t('Tenant URL / SCIM base address')}</span>
          <div className="acts"><input className="mono" readOnly value={url} onFocus={(e) => e.target.select()} /><button type="button" className="btn sm" onClick={() => copy(url)}><Icon name="copy" size={13} /> {t('Copy')}</button></div></div>
        <label className="afield"><span>{t('When the directory removes someone')}</span>
          <Select value={sc.onDelete} aria-label={t('When the directory removes someone')} onChange={(e) => patch((n) => { n.integrations.scim.onDelete = e.target.value as 'lock' | 'delete'; })}>
            <option value="lock">{t('Lock the account (projects kept)')}</option><option value="delete">{t('Delete the account and its projects')}</option></Select></label>
        <label className="afield"><span>{t('Put new accounts in')}</span>
          <Select value={sc.defaultGroupId} aria-label={t('Put new accounts in')} onChange={(e) => patch((n) => { n.integrations.scim.defaultGroupId = e.target.value; })}>
            <option value="">{t('— no group —')}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></label>
      </div>
      <p className="muted small">{t('Users: userName = e-mail, displayName, active, externalId. Groups: displayName and members. Accounts listed in ADMIN_EMAILS are never changed by provisioning.')}</p>
    </SubSec>
  );
}
