import { Loading } from '../Loading';
import { useSearchResults } from './AdminLazy';
import { useAdminRevision, useAdminReload } from './useAdminLive';
import { useEscapeLayer } from '../escape';
/** Admin → Users (v1.22): one page at a time from the server — no limit on how many people there are —
 *  with filters that show their counts (locked, guests, no two-factor, inactive, never signed in,
 *  staff, must change password), a group filter, sorting, the last activity of each person, a CSV
 *  export of exactly what is filtered, and the bulk actions on top. */
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { AddPeople, BulkBar, ROLE_LABEL } from './AdminPeople';
import { UserEditor } from './AdminUsers';
import { downloadBlob, fmtAgo, fmtBytes, fmtDate, useLock } from './shared';
import { confirmAction } from './confirm';
import { PopMenu, type PopItem } from '../PopMenu';

/** v1.28 (A3): the less common row actions live behind one "⋯" button */
function RowMenu({ label, items, busy, disabled }: { label: string; items: PopItem[]; busy?: boolean; disabled?: boolean }) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  return <>
    <button type="button" className="ib xs row-more" data-menu-toggle="" disabled={disabled} aria-haspopup="menu" aria-expanded={!!menu} aria-label={label} title={label}
      onClick={(e) => setMenu(menu ? null : e.currentTarget)}>{busy ? '…' : <Icon name="more" size={14} />}</button>
    {menu && <PopMenu anchor={menu} label={label} onClose={() => setMenu(null)} items={items} />}
  </>;
}

const PAGE = 25;
// v1.28 (A7): the list opens on registered accounts — guest accounts (one per browser) have their own
// chip, and "Everyone" includes them. Chips with nothing in them are hidden unless selected.
const STATUSES: { id: C.UserStatus; label: string; hint?: string }[] = [
  { id: 'accounts', label: 'Accounts', hint: 'Everyone except guest accounts' },
  { id: 'active', label: 'Active' },
  { id: 'locked', label: 'Locked' },
  { id: 'inactive', label: 'Inactive', hint: 'No activity for {n} days' },
  { id: 'never', label: 'Never signed in', hint: 'Invited or created, but no sign-in yet' },
  { id: 'no2fa', label: 'No two-factor' },
  { id: 'mustChange', label: 'Must change password' },
  { id: 'staff', label: 'Staff', hint: 'Admins, auditors and support' },
  { id: 'guests', label: 'Guests' },
  { id: 'all', label: 'Everyone', hint: 'Accounts and guests' },
];
const ALWAYS = new Set<C.UserStatus>(['accounts', 'all']);
const SORTS: [C.UserSort, string][] = [['created', 'Newest first'], ['name', 'Name A→Z'], ['lastSeen', 'Last active'], ['storage', 'Most storage'], ['projects', 'Most projects']];

export function UserList({ scope, meId, onChanged, initialStatus }: { scope: C.AdminScope; meId?: string; onChanged(): void; initialStatus?: C.UserStatus }) {
  const liveUsers = useAdminRevision('users','groups','sessions');
  const liveGroups = useAdminRevision('groups');
  const [q, setQ] = useState(''), [status, setStatus] = useState<C.UserStatus>(initialStatus ?? 'accounts'), [group, setGroup] = useState(''), [sort, setSort] = useState<C.UserSort>('created');
  const [offset, setOffset] = useState(0);
  const resultRef = useSearchResults(JSON.stringify([q, status, group, sort, offset]));
  const [data, setData] = useState<Awaited<ReturnType<typeof C.adminUserPage>> | null>(null);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(''), [csv, setCsv] = useState(false);
  const [openUser, setOpenUser] = useState<string | null>(null);
  const [detailUser, setDetailUser] = useState<C.AdminUser | null>(null);
  useEscapeLayer(!!openUser, () => setOpenUser(null), 15);
  const [adding, setAdding] = useState<null | 'one' | 'csv'>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set()), [bulkNote, setBulkNote] = useState('');
  const [groups, setGroups] = useState<C.AdminGroupSummary[]>([]);
  const req = useRef(0);
  const admin = scope === 'admin', canHelp = scope !== 'auditor', canBulk = scope === 'admin' || scope === 'support';
  useEffect(() => { if (scope !== 'manager') C.adminGroups().then(setGroups).catch(() => setGroups([])); }, [scope, liveGroups]);
  const load = async () => {
    const id = ++req.current;
    try {
      const r = await C.adminUserPage({ q: q.trim() || undefined, status, group: group || undefined, sort, limit: PAGE, offset });
      if (id === req.current) { setData(r); setErr(''); }
    } catch (e) { if (id === req.current) setErr((e as Error).message); }
  };
  useEffect(() => { const h = setTimeout(() => void load(), q ? 220 : 0); return () => { clearTimeout(h); req.current++; }; }, [q, status, group, sort, offset]); // eslint-disable-line react-hooks/exhaustive-deps
  useAdminReload(liveUsers, load);
  useEffect(() => { setOffset(0); setPicked(new Set()); }, [q, status, group, sort]);
  const loadDetail = async () => {
    if (!openUser) return;
    try { const user = await C.adminUserSummary(openUser); setDetailUser(current => current?.id === user.id ? user : current); }
    catch (e) { if (e instanceof C.ApiError && (e.status === 403 || e.status === 404)) setOpenUser(current => current === openUser ? null : current); }
  };
  useAdminReload(liveUsers, loadDetail, !!openUser);
  const refresh = () => { void load(); void loadDetail(); onChanged(); };
  const lock = useLock();
  const toggleLock = (u: C.AdminUser) => lock(async () => {
    if (!u.disabled && !(await confirmAction(t('Lock {name}?', { name: u.name }), t('They are signed out on every device at once and cannot sign in until the account is enabled again. Their projects are kept.'), t('Lock account'), true))) return;
    setBusy(u.id); setErr('');
    try { await C.adminDisable(u.id, !u.disabled); refresh(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  const exportCsv = () => lock(async () => {
    setCsv(true); setErr('');
    try { downloadBlob(await C.adminUsersCsv({ q: q.trim() || undefined, status, group: group || undefined, sort }), `users-${status}-${new Date().toISOString().slice(0, 10)}.csv`); }
    catch (e) { setErr((e as Error).message); } finally { setCsv(false); }
  });
  const rows = data?.users ?? [];
  const managed = detailUser?.id === openUser ? detailUser : undefined;
  const selectable = rows.filter((u) => u.id !== meId && !u.staff);
  const count = (s: C.UserStatus) => data?.counts?.[s];
  const total = data?.total ?? 0;
  /** staff accounts are looked after by the .env admins; managers only see their members */
  const manageable = (u: C.AdminUser) => u.id !== meId && !u.envAdmin && !(u.staff && scope !== 'admin');

  if (managed) return <div className="asec admin-user-detail">
    <div className="admin-user-detail-head"><button type="button" className="btn sm" onClick={() => setOpenUser(null)}>← {t('Back to users')}</button><div><h3>{t('Manage user')} · {managed.name}</h3><span className="muted small">{managed.email}</span></div><span className="grow" />{canHelp && manageable(managed) && <button type="button" className="btn sm" disabled={!!busy} onClick={() => void toggleLock(managed)}>{managed.disabled ? t('Enable') : t('Lock')}</button>}</div>
    <UserEditor key={managed.id} user={managed} scope={scope} onChanged={refresh} onDeleted={() => { setOpenUser(null); refresh(); }} />
  </div>;
  return (
    <div className="asec admin-user-list">
      <h3>{scope === 'manager' ? t('People in my groups') : t('Users')}</h3>
      <div className="acts users-tools">
        <input className="admin-search inline" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search by name or email…')} aria-label={t('Search users')} />
        {groups.length > 0 && <Select value={group} aria-label={t('Group')} onChange={(e) => setGroup(e.target.value)}>
          <option value="">{t('All groups')}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.members})</option>)}</Select>}
        <Select value={sort} aria-label={t('Sort by')} onChange={(e) => setSort(e.target.value as C.UserSort)}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}</Select>
        <span className="grow" />
        {scope !== 'manager' && <button type="button" className="btn sm" disabled={csv || !total} onClick={() => void exportCsv()} title={t('The people shown, as a CSV file for Excel')}><Icon name="download" size={13} /> {csv ? '…' : t('Export CSV')}</button>}
        {admin && <>
          <button type="button" className={'btn sm' + (adding === 'one' ? ' primary' : '')} onClick={() => setAdding(adding === 'one' ? null : 'one')}><Icon name="plus" size={13} /> {t('Add person')}</button>
          <button type="button" className={'btn sm' + (adding === 'csv' ? ' primary' : '')} onClick={() => setAdding(adding === 'csv' ? null : 'csv')}><Icon name="upload" size={13} /> {t('Import CSV')}</button>
        </>}
      </div>
      {/* v1.28 (A7): one row of fixed height — the filters, or (once people are ticked) what to do with them */}
      <div className={'users-filter-row' + (picked.size && canBulk ? ' picking' : '')}>
        {picked.size > 0 && canBulk
          ? <div className="people-bar on"><BulkBar ids={[...picked]} groupsToo={admin} onClear={() => setPicked(new Set())} onDone={(m) => { setBulkNote(m); setTimeout(() => setBulkNote(''), 2600); setPicked(new Set()); refresh(); }} /></div>
          : scope !== 'manager' && <div className="chips status-chips" role="tablist" aria-label={t('Show')}>
            {STATUSES.filter((s) => ALWAYS.has(s.id) || status === s.id || !data || (count(s.id) ?? 0) > 0).map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={status === s.id} className={'chip' + (status === s.id ? ' on' : '') + (s.id === 'locked' || s.id === 'mustChange' ? ' warn' : '')}
                title={s.hint ? t(s.hint, { n: data?.inactiveDays ?? 90 }) : undefined} onClick={() => setStatus(s.id)}>
                {t(s.label)}<span className="chip-n">{count(s.id) ?? '—'}</span>
              </button>
            ))}
          </div>}
        {bulkNote && <span className="ok-note small" role="status" title={bulkNote}>{bulkNote}</span>}
      </div>
      {adding && <AddPeople mode={adding} onClose={() => setAdding(null)} onDone={refresh} />}
      {err && <p className="err" role="alert">{err}</p>}
      <div ref={resultRef} className="atable-wrap admin-user-table-wrap admin-search-results" aria-busy={!data && !err}><table className="atable admin-user-table"><thead><tr>
          {canBulk && <th className="chk" scope="col"><input type="checkbox" className="pcheck" aria-label={t('Select everyone shown')} disabled={!selectable.length} checked={selectable.length > 0 && selectable.every((u) => picked.has(u.id))} ref={el => { if (el) el.indeterminate = selectable.some(u => picked.has(u.id)) && !selectable.every(u => picked.has(u.id)); }}
            onChange={(e) => setPicked(e.target.checked ? new Set(selectable.map((u) => u.id)) : new Set())} /></th>}
          <th scope="col">{t('Account')}</th><th scope="col">{t('Role & security')}</th><th scope="col">{t('Status')}</th><th scope="col" className="rt">{t('Projects')}</th><th scope="col" className="rt">{t('Storage')}</th><th scope="col">{t('Last active')}</th><th scope="col">{t('Actions')}</th>
        </tr></thead><tbody>
          {rows.map(u => <tr key={u.id} className={picked.has(u.id) ? 'open' : ''}>
            {canBulk && <td className="chk c-chk"><input type="checkbox" className="pcheck" aria-label={t('Select {name}', { name: u.name })} disabled={u.id === meId || !!u.staff} checked={picked.has(u.id)} onChange={e => setPicked(o => { const n = new Set(o); if (e.target.checked) n.add(u.id); else n.delete(u.id); return n; })} /></td>}
            <td className="c-acc"><b title={`${t('joined')} ${fmtDate(u.createdAt)}`}>{u.name}</b><div className="muted small" title={u.email}>{u.email}</div></td>
            <td className="c-role"><div className="admin-user-tags"><span className={'tagchip role-' + (u.staff ?? 'user')}>{u.guest ? t('guest') : t(ROLE_LABEL[u.staff ?? 'user'])}{u.envAdmin ? ' · .env' : ''}</span>{u.twoFactor && <span className="tagchip ok">2FA</span>}{u.mustChangePassword && <span className="tagchip warn">{t('temporary password')}</span>}{(u.groups ?? []).map(g => <span key={g} className="tagchip">{g}</span>)}</div></td>
            <td className="c-status"><span className={'tagchip ' + (u.disabled ? 'warn' : 'ok')}>{u.disabled ? t('Locked') : t('Active')}</span></td>
            <td className="rt c-proj" data-label={t('Projects')}>{u.projects}</td><td className="rt c-size" data-label={t('Storage')}>{fmtBytes(u.bytes)}</td><td className="c-seen" title={u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString() : undefined}>{u.lastSeenAt ? fmtAgo(u.lastSeenAt) : t('never signed in')}</td>
            <td className="sticky-acts c-act"><div className="admin-user-actions">{(manageable(u) || (scope === 'auditor' && u.id !== meId)) && <button type="button" className="btn sm" onClick={() => { setDetailUser(u); setOpenUser(u.id); document.querySelector('.admin-content')?.scrollTo({ top: 0 }); }}>{scope === 'auditor' ? t('Details') : t('Manage')}</button>}
              {canHelp && manageable(u) && <RowMenu label={t('More actions for {name}', { name: u.name })} busy={busy === u.id} disabled={!!busy}
                items={[{ label: u.disabled ? t('Enable') : t('Lock'), icon: u.disabled ? 'unlock' : 'lock', danger: !u.disabled, run: () => void toggleLock(u) }]} />}</div></td>
          </tr>)}
          {!rows.length && <tr><td colSpan={canBulk ? 8 : 7} className="admin-search-empty">{!data && !err ? <Loading inline /> : !data ? err : t('No matches.')}</td></tr>}
        </tbody></table></div>
      <div className="acts pager admin-search-pager">
        <span className="muted small">{total > PAGE ? t('{a}–{b} of {n}', { a: offset + 1, b: Math.min(total, offset + rows.length), n: total }) : t('{n} people', { n: total })}</span>
        <span className="grow" />
        <button type="button" className="btn sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>{t('Previous')}</button>
        <button type="button" className="btn sm" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>{t('Next')}</button>
      </div>
      <p className="muted small">{scope === 'auditor' ? t('You can look at everything here; changes are up to an administrator.')
        : t('Lock signs the user out and blocks their next sign-in; their projects are kept. Manage opens per-user features, limits, devices, password and deletion. Tick people to lock, sign out or group many at once.')}</p>
    </div>
  );
}
