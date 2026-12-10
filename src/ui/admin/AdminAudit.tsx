import { Loading } from '../Loading';
import { useAdminRevision, useAdminReload } from './useAdminLive';
import { mergeAuditHead } from './auditMerge';
import { useAdminTopic } from './useAdminLive';
/** Admin → Audit log (paged, filterable) and the overview's recent browser errors. */
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Chevron, Icon } from '../Icon';
import { Select } from '../Select';
import { downloadBlob, fmtAgo, useLock } from './shared';
import { DateField } from '../DateField';
import { settingsDiff } from '../../core/adminText';

/* ---------------------------------------------------------- audit log */
const AUDIT_FILTERS: [string, string][] = [['', 'All actions'], ['user.', 'Users'], ['group.', 'Groups'], ['settings.', 'Settings'], ['auth.', 'Sign-in & 2FA'], ['auth.login_failed', 'Failed sign-ins'],
  ['backup.', 'Backups'], ['project.', 'Projects'], ['project.export', 'Exports'], ['project.admin_view', 'Admin looks at projects'], ['share.', 'Share links'], ['mail.', 'Email'],
  ['token.', 'API tokens'], ['webhook.', 'Webhooks'], ['broadcast.', 'Messages'], ['room.', 'Live rooms'], ['client.', 'Browser errors']];
const AUDIT_LABEL: Record<string, string> = {
  'project.share_user': 'Shared a project with a person', 'user.lock': 'Locked account', 'user.unlock': 'Unlocked account', 'user.edit': 'Edited account', 'user.password': 'Set password',
  'user.role': 'Changed role', 'user.2fa_reset': 'Reset two-factor', 'user.delete': 'Deleted account', 'user.overrides': 'Changed personal features & limits',
  'group.create': 'Created group', 'group.update': 'Updated group', 'group.delete': 'Deleted group', 'settings.update': 'Changed settings',
  'auth.2fa_enable': 'Turned on two-factor', 'auth.2fa_disable': 'Turned off two-factor', 'backup.download': 'Downloaded backup', 'backup.restore': 'Restored backup', 'client.error': 'Browser error',
  'user.create': 'Created account', 'user.invite': 'Invited a person', 'user.import': 'Imported people', 'user.bulk_lock': 'Locked accounts (bulk)', 'user.bulk_unlock': 'Unlocked accounts (bulk)',
  'user.bulk_signOut': 'Signed people out (bulk)', 'user.bulk_addToGroup': 'Added people to a group', 'user.bulk_removeFromGroup': 'Removed people from a group', 'user.session_end': 'Ended a session',
  'user.session_end_all': 'Signed a person out everywhere', 'project.transfer_all': 'Handed over all projects of a person', 'project.transfer': 'Moved project ownership', 'project.trash': 'Moved a project to the trash',
  'project.restore': 'Restored a project', 'project.purge': 'Deleted a project for good', 'share.revoke': 'Revoked share links', 'settings.restore': 'Restored earlier settings', 'audit.export': 'Exported the audit log', 'mail.test': 'Sent a test email',
  // v1.22
  'auth.login': 'Signed in', 'auth.login_failed': 'Failed sign-in', 'auth.logout': 'Signed out', 'auth.register': 'Created an account', 'auth.password_reset_request': 'Asked for a password reset link',
  'auth.password_reset': 'Reset the password with a link', 'auth.password_change': 'Changed the password', 'auth.guest_claimed': 'Guest projects moved into the account',
  'project.create': 'Created a project', 'project.export': 'Exported a project', 'project.admin_view': 'Looked at a project (admin)', 'project.unshare_user': 'Removed a person from a project',
  'share.create': 'Created a share link', 'share.invite': 'Invited by e-mail', 'user.must_change_password': 'Asked for a new password at next sign-in', 'user.export': 'Downloaded a person\'s data',
  'user.export_self': 'Downloaded their own data', 'user.export_list': 'Exported the list of people', 'user.ldap_locked': 'Locked (left the directory)',
  'user.scim_create': 'Created by provisioning (SCIM)', 'user.scim_update': 'Updated by provisioning (SCIM)', 'user.scim_lock': 'Locked by provisioning (SCIM)', 'user.scim_unlock': 'Unlocked by provisioning (SCIM)', 'user.scim_delete': 'Deleted by provisioning (SCIM)',
  'group.scim_create': 'Group created by provisioning', 'group.scim_update': 'Group updated by provisioning', 'group.scim_delete': 'Group deleted by provisioning',
  'token.create': 'Created an API token', 'token.revoke': 'Revoked an API token', 'webhook.create': 'Added a webhook', 'webhook.update': 'Changed a webhook', 'webhook.delete': 'Deleted a webhook',
  'broadcast.send': 'Sent a message to people', 'broadcast.mail_done': 'Finished e-mailing a message', 'room.save': 'Saved a live room', 'room.close': 'Closed a live room',
  'backup.run': 'Ran a backup', 'backup.auto': 'Automatic backup', 'backup.auto_failed': 'Automatic backup failed', 'ldap.sync': 'Checked the directory', 'ldap.test': 'Tested the directory connection',
  'org.create': 'Published a template or library', 'org.update': 'Changed a template or library', 'org.delete': 'Removed a template or library',
  // v1.24 sharing inside the organisation
  'project.share_role': 'Changed a person\'s access to a project', 'project.leave': 'Left a project', 'project.share_group': 'Shared a project with a group',
  'project.share_group_role': 'Changed a group\'s access to a project', 'project.unshare_group': 'Removed a group from a project', 'project.team_set': 'Moved a project into a group',
  'project.team_role': 'Changed what a team gets in its project', 'project.team_leave': 'Took a project out of its group', 'project.page_lock': 'Chose who may edit a page',
  'project.page_unlock': 'Let every editor edit a page again',
};
// API end bounds are exclusive; include the entire chosen final second.
const rangeStart = (v: number) => v || undefined;
const rangeEnd = (v: number) => v ? Math.floor(v / 1000) * 1000 + 1000 : undefined;
/** Audit log, loaded a page at a time: the next page comes in by itself when the end of the list
 *  scrolls into view (the button stays as a fallback). The list scrolls inside its own box with a
 *  sticky header, so the dialog does not grow with every page. */
const AUDIT_PAGE = 40;
/** The newest browser errors people ran into (reported by src/state/errorReport.ts). */
const loadRecentErrors = () => C.adminAudit({ action: 'client.', limit: 5 });
export function RecentClientErrors({ onAll }: { onAll(): void }) {
  const { data, error } = useAdminTopic('clientErrors', loadRecentErrors);
  const rows = data?.entries;
  if (!rows && !error) return null;
  return <>
    <h4 className="sub-h">{t('Recent browser errors')}</h4>
    {error && <p className="err small" role="alert">{error}</p>}
    {rows && (!rows.length ? <p className="muted small">{t('No browser errors reported.')}</p> : <div className="cerr-list">
      {rows.map((e) => { const d = (e.detail ?? {}) as { message?: string; url?: string; version?: string };
        return <div key={e.id} className="cerr-row"><b>{d.message ?? e.target}</b>
          <span className="muted small">{new Date(e.at).toLocaleString()} · {e.actorEmail ?? t('signed-out visitor')}{d.url ? ' · ' + d.url : ''}{d.version ? ' · v' + d.version : ''}</span></div>; })}
    </div>)}
    <button type="button" className="btn sm" onClick={onAll}>{t('See all in the Audit log')}</button>
  </>;
}

export function AuditSection({ initialAction = '', onRestored }: { initialAction?: string; onRestored?(s: C.AdminSettings): void }) {
  const [rows, setRows] = useState<C.AuditEntry[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [action, setAction] = useState(initialAction), [q, setQ] = useState(''), [err, setErr] = useState(''), [loading, setLoading] = useState(false);
  const [from, setFrom] = useState(0), [to, setTo] = useState(0), [exporting, setExporting] = useState(false);
  const [tab, setTab] = useState<'log' | 'history'>('log');
  const [open, setOpen] = useState<number | null>(null);
  const req = useRef(0), busy = useRef(false);
  const auditRevision = useAdminRevision('audit');
  const loaded = useRef({ rows, next }); loaded.current = { rows, next };
  const scroller = useRef<HTMLDivElement>(null), sentinel = useRef<HTMLDivElement>(null);
  const fetchPage = async (before?: number, refresh = false) => {
    if (before && busy.current) return;
    const id = ++req.current; busy.current = true;
    setLoading(true); setErr('');
    try {
      const r = await C.adminAudit({ before, action, q: q.trim() || undefined, limit: AUDIT_PAGE, from: rangeStart(from), to: rangeEnd(to) });
      if (id !== req.current) return; // the filters changed meanwhile: a newer request owns the list
      if (refresh) {
        const merged = mergeAuditHead(loaded.current.rows, loaded.current.next, r.entries, r.next);
        setRows(merged.rows); setNext(merged.next);
      } else { setRows((old) => before ? [...old, ...r.entries.filter((e) => !old.some((o) => o.id === e.id))] : r.entries); setNext(r.next); }
    }
    catch (e) { if (id === req.current) setErr((e as Error).message); }
    finally { if (id === req.current) { busy.current = false; setLoading(false); } }
  };
  useEffect(() => { if (tab !== 'log') return; setNext(null); const h = setTimeout(() => { scroller.current?.scrollTo({ top: 0 }); void fetchPage(); }, 250); return () => { clearTimeout(h); req.current++; busy.current = false; }; }, [action, q, from, to, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useAdminReload(auditRevision, () => fetchPage(undefined, true), tab === 'log');
  const exportCsv = async () => {
    setExporting(true); setErr('');
    try { downloadBlob(await C.adminAuditCsv({ action: action || undefined, q: q.trim() || undefined, from: rangeStart(from), to: rangeEnd(to) }), `isodraw-audit-${new Date().toISOString().slice(0, 10)}.csv`); }
    catch (e) { setErr((e as Error).message); } finally { setExporting(false); }
  };
  // lazy load: fetch the next page when the bottom of the list comes into view
  useEffect(() => {
    const el = sentinel.current, root = scroller.current;
    if (tab !== 'log' || !el || !root || !next || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting) && !busy.current) void fetchPage(next); }, { root, rootMargin: '0px 0px 240px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [next, rows.length, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const detailText = (e: C.AuditEntry) => {
    const d = e.detail as Record<string, unknown> | undefined;
    if (!d) return '';
    if (Array.isArray(d.changed)) return (d.changed as string[]).join('\n');
    return JSON.stringify(d, null, 1);
  };
  return (
    <div className="asec">
      <h3>{t('Audit log')}</h3>
      <div className="seg" role="tablist" aria-label={t('Audit log')}>
        <button type="button" role="tab" aria-selected={tab === 'log'} className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')}>{t('Activity')}</button>
        <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>{t('Settings history')}</button>
      </div>
      {tab === 'history' ? <SettingsHistory onRestored={onRestored} /> : <>
      <div className="acts audit-filters audit-log-filters">
        <div className="audit-filter-field audit-filter-action">
          <span className="muted small">{t('Action')}</span>
          <Select value={action} onChange={(e) => setAction(e.target.value)} aria-label={t('Filter by action')}>{AUDIT_FILTERS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</Select>
        </div>
        <label className="audit-filter-field audit-filter-search">
          <span className="muted small">{t('Search')}</span>
          <input className="admin-search inline" value={q} placeholder={t('Search by person or target…')} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="audit-filter-field audit-filter-date"><span className="muted small">{t('From')}</span><DateField value={from} max={to || undefined} label={t('From')} placeholder={t('Any date')} onChange={setFrom} /></div>
        <div className="audit-filter-field audit-filter-date"><span className="muted small">{t('Until')}</span><DateField value={to} min={from || undefined} label={t('Until')} placeholder={t('Any date')} onChange={setTo} /></div>
        <button type="button" className="btn sm audit-filter-export" aria-label={t('Download CSV')} disabled={exporting} onClick={() => void exportCsv()}><Icon name="download" size={13} /> {exporting ? '…' : t('Download CSV')}</button>
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="audit-table" role="table" aria-busy={loading}>
        <div className="audit-row head" role="row"><span>{t('When')}</span><span>{t('Who')}</span><span>{t('Action')}</span><span>{t('Target')}</span><span /></div>
        <div className="audit-scroll admin-search-results" ref={scroller}>
          {rows.map((e) => (
            <div key={e.id} className={'audit-row' + (open === e.id ? ' open' : '')} role="row" onClick={() => setOpen(open === e.id ? null : e.id)}>
              <span className="muted small">{new Date(e.at).toLocaleString()}</span>
              <span>{e.actorEmail ?? '—'}</span>
              <span><b>{t(AUDIT_LABEL[e.action] ?? e.action)}</b></span>
              <span className="muted">{e.target ?? '—'}</span>
              {e.detail !== undefined && e.detail !== null ? <Chevron open={open === e.id} /> : <span />}
              {open === e.id && e.detail !== undefined && e.detail !== null && <pre className="audit-detail">{detailText(e)}{e.ip ? '\nIP: ' + e.ip : ''}</pre>}
            </div>
          ))}
          {!rows.length && !loading && <p className="muted small audit-empty">{t('Nothing logged yet.')}</p>}
          <div ref={sentinel} className="audit-foot muted small">
            {loading ? <Loading inline /> : next ? <button type="button" className="btn sm" onClick={() => void fetchPage(next)}>{t('Load older')}</button>
              : rows.length ? t('{n} entries · end of the log', { n: rows.length }) : null}
          </div>
        </div>
      </div>
      </>}
    </div>
  );
}

/* ---------------------------------------------------------- settings history */
const show = (v: string) => (v.length > 90 ? v.slice(0, 88) + '…' : v);

function SettingsHistory({ onRestored }: { onRestored?(s: C.AdminSettings): void }) {
  const [list, setList] = useState<C.SettingsHistoryEntry[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [diff, setDiff] = useState<{ path: string; from: string; to: string }[] | null>(null);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState(''), [confirm, setConfirm] = useState<number | null>(null);
  const lock = useLock();
  const revision = useAdminRevision('history','settings');
  const load = () => C.adminSettingsHistory().then(setList).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);
  useAdminReload(revision, load);
  const view = async (i: number) => {
    if (!list) return;
    const e = list[i];
    if (open === e.id) { setOpen(null); return; }
    setOpen(e.id); setDiff(null); setConfirm(null);
    try {
      const cur = await C.adminSettingsHistoryEntry(e.id);
      const prev = list[i + 1] ? await C.adminSettingsHistoryEntry(list[i + 1].id) : null;
      setDiff(prev ? settingsDiff(prev.data, cur.data) : []);
    } catch (x) { setErr((x as Error).message); }
  };
  const restore = (id: number) => lock(async () => {
    setBusy(true); setErr('');
    try { const s = await C.adminRestoreSettings(id); onRestored?.(s); setNote(t('Settings restored')); setTimeout(() => setNote(''), 2600); setConfirm(null); setOpen(null); await load(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  });
  return <>
    <p className="muted small">{t('Every save of the settings is kept (the last 200). Open one to see what it changed, or put the server back to that state.')}</p>
    {err && <p className="err" role="alert">{err}</p>}
    {note && <p className="ok-note" role="status"><Icon name="check" size={14} /> {note}</p>}
    {!list ? <Loading rows={4} /> : !list.length ? <p className="muted small">{t('No settings have been saved yet.')}</p> : (
      <div className="hist-list">
        {list.map((e, i) => (
          <div key={e.id} className={'hist-row' + (open === e.id ? ' open' : '')}>
            <button type="button" className="hist-head" aria-expanded={open === e.id} onClick={() => void view(i)}>
              <b>{new Date(e.at).toLocaleString()}</b>
              <span className="muted small">{e.byEmail ?? '—'} · {fmtAgo(e.at)}{i === 0 ? ' · ' + t('current') : ''}{i === list.length - 1 && !e.byId ? ' · ' + t('before the first change') : ''}</span>
              <span className="grow" /><Chevron open={open === e.id} />
            </button>
            {open === e.id && <div className="hist-body">
              {!diff ? <Loading /> : !diff.length ? <p className="muted small">{i === list.length - 1 ? t('The oldest saved state.') : t('No differences from the save before.')}</p> : (
                <table className="atable compact diff"><thead><tr><th>{t('Setting')}</th><th>{t('Before')}</th><th>{t('After')}</th></tr></thead>
                  <tbody>{diff.map((d) => <tr key={d.path}><td className="mono small">{d.path}</td><td className="mono small del">{show(d.from)}</td><td className="mono small add">{show(d.to)}</td></tr>)}</tbody></table>
              )}
              {i > 0 && onRestored && (confirm === e.id
                ? <div className="restore-confirm"><p>{t('Put every setting back to how it was on {time}? The current settings stay in this history.', { time: new Date(e.at).toLocaleString() })}</p>
                    <div className="acts"><button type="button" className="btn sm primary" disabled={busy} onClick={() => void restore(e.id)}>{busy ? '…' : t('Restore these settings')}</button><button type="button" className="btn sm" onClick={() => setConfirm(null)}>{t('Cancel')}</button></div></div>
                : <div className="acts"><button type="button" className="btn sm" onClick={() => setConfirm(e.id)}><Icon name="undo" size={13} /> {t('Restore this version…')}</button></div>)}
            </div>}
          </div>
        ))}
      </div>
    )}
  </>;
}
