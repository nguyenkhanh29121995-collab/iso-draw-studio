import { Loading } from '../Loading';
import { useAdminRevision } from './useAdminLive';
/** Admin → Users extras: add or invite people, import a CSV list, bulk actions on a selection,
 *  a person's signed-in devices, "view as this person" and deleting with a hand-over of projects. */
import { useEffect, useMemo, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { TREE, browserOf, fmtAgo, fmtBytes, fmtDateTime, useLock } from './shared';
import { PersonSelect } from './AdminProjects';
import { GLOBAL_ONLY } from './AdminUsers';

import { peopleFromCsv } from '../../core/adminText';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const ROLES: C.UserRole[] = ['user', 'support', 'auditor', 'admin'];
export const ROLE_LABEL: Record<C.UserRole, string> = { user: 'User', admin: 'Admin', auditor: 'Auditor', support: 'Support' };
export const ROLE_HINT: Record<C.UserRole, string> = {
  user: 'Draws and shares; no Admin panel.',
  support: 'Helps people: lock, sign out, passwords, two-factor, devices, looking at a diagram. No settings.',
  auditor: 'Sees the whole Admin panel and the audit log, changes nothing.',
  admin: 'Everything in the Admin panel.',
};

/* ---------------------------------------------------------------- add / import */
export function AddPeople({ mode, onClose, onDone }: { mode: 'one' | 'csv'; onClose(): void; onDone(): void }) {
  const [groups, setGroups] = useState<C.AdminGroupSummary[]>([]);
  const groupsRevision = useAdminRevision('groups');
  useEffect(() => { C.adminGroups().then(setGroups).catch(() => setGroups([])); }, [groupsRevision]);
  return (
    <div className="au add-people">
      <div className="prow"><b><Icon name={mode === 'one' ? 'plus' : 'upload'} size={15} /> {mode === 'one' ? t('Add a person') : t('Import people from a CSV file')}</b><span className="grow" /><button type="button" className="ib" aria-label={t('Close')} onClick={onClose}><Icon name="close" size={15} /></button></div>
      <div className="au-body">{mode === 'one' ? <AddOne groups={groups} onDone={onDone} /> : <ImportCsv groups={groups} onDone={onDone} />}</div>
    </div>
  );
}

function AddOne({ groups, onDone }: { groups: C.AdminGroupSummary[]; onDone(): void }) {
  const [email, setEmail] = useState(''), [name, setName] = useState(''), [how, setHow] = useState<'invite' | 'password'>('invite'), [pw, setPw] = useState('');
  const [role, setRole] = useState<C.UserRole>('user'), [groupId, setGroupId] = useState(''), [temp, setTemp] = useState(true);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [done, setDone] = useState<{ email: string; link?: string; mailed: boolean } | null>(null);
  const lock = useLock();
  const ok = EMAIL.test(email.trim()) && (how === 'invite' || pw.length >= 8);
  const submit = () => lock(async () => {
    setBusy(true); setErr('');
    try {
      const r = await C.adminCreateUser({ email: email.trim(), name: name.trim() || undefined, ...(how === 'password' ? { password: pw, invite: false, mustChangePassword: temp } : { invite: true }), role, groupId: groupId || undefined });
      setDone({ email: r.user.email ?? email, link: r.link, mailed: r.mailed }); setEmail(''); setName(''); setPw(''); onDone();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  });
  return <>
    <div className="asub-body inner">
      <label className="afield"><span>{t('Email')}</span><input type="email" value={email} autoComplete="off" placeholder="name@company.com" onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="afield"><span>{t('Name')}</span><input value={name} maxLength={60} placeholder={t('optional')} onChange={(e) => setName(e.target.value)} /></label>
      <div className="afield"><span>{t('First sign-in')}</span>
        <div className="seg" role="radiogroup" aria-label={t('First sign-in')}>
          <button type="button" className={how === 'invite' ? 'on' : ''} onClick={() => setHow('invite')}>{t('Invitation link')}</button>
          <button type="button" className={how === 'password' ? 'on' : ''} onClick={() => setHow('password')}>{t('Set a password')}</button>
        </div>
        <small className="muted">{how === 'invite' ? t('They choose their own password from a link valid for 7 days.') : temp ? t('Tell them the password; they must choose their own at the first sign-in.') : t('Tell them the password; they can change it in Account.')}</small>
      </div>
      {how === 'password' && <label className="afield"><span>{t('Password')}</span><input type="password" value={pw} autoComplete="new-password" placeholder={t('At least 8 characters')} onChange={(e) => setPw(e.target.value)} />
        <span className="au-feat"><input type="checkbox" className="pcheck" checked={temp} onChange={(e) => setTemp(e.target.checked)} /><span>{t('Temporary: ask for a new password at the first sign-in')}</span></span></label>}
      <label className="afield"><span>{t('Role')}</span>
        <Select value={role} aria-label={t('Role')} onChange={(e) => setRole(e.target.value as C.UserRole)}>{ROLES.map((r) => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}</Select>
        <small className="muted">{t(ROLE_HINT[role])}</small></label>
      <label className="afield"><span>{t('Group')}</span>
        <Select value={groupId} aria-label={t('Group')} onChange={(e) => setGroupId(e.target.value)}><option value="">{t('— none —')}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select></label>
    </div>
    <div className="acts">
      <button type="button" className="btn sm primary" disabled={!ok || busy} onClick={() => void submit()}>{busy ? '…' : how === 'invite' ? t('Create and invite') : t('Create account')}</button>
    </div>
    {err && <p className="err" role="alert">{err}</p>}
    {done && <div className="ok-box" role="status">
      <p><Icon name="check" size={14} /> {done.mailed ? t('Invitation emailed to {email}.', { email: done.email }) : done.link ? t('Account created for {email}. No email server is set — send them this link yourself (valid 7 days):', { email: done.email }) : t('Account created for {email}.', { email: done.email })}</p>
      {done.link && <div className="acts"><input className="admin-search inline mono" readOnly value={done.link} onFocus={(e) => e.target.select()} /><button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(done.link!)}><Icon name="copy" size={13} /> {t('Copy')}</button></div>}
    </div>}
  </>;
}

function ImportCsv({ groups, onDone }: { groups: C.AdminGroupSummary[]; onDone(): void }) {
  const [text, setText] = useState(''), [createGroups, setCreateGroups] = useState(false);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [results, setResults] = useState<C.ImportResult[] | null>(null);
  const people = useMemo(() => peopleFromCsv(text), [text]);
  const bad = people.filter((p) => !EMAIL.test(p.email)).length;
  const unknownGroups = [...new Set(people.map((p) => p.group).filter((g): g is string => !!g && !groups.some((x) => x.name.toLowerCase() === g.toLowerCase())))];
  const lock = useLock();
  const run = () => lock(async () => {
    setBusy(true); setErr('');
    try { setResults(await C.adminImportUsers(people, createGroups)); onDone(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  });
  const links = (results ?? []).filter((r) => r.link);
  return <>
    <p className="muted small">{t('One person per line: email, name, group. A header row (email, name, group) may name the columns in any order. Existing accounts are left as they are (and still put in the group). New people get an invitation link.')}</p>
    <div className="acts">
      <label className="btn sm"><Icon name="upload" size={13} /> {t('Choose a .csv file…')}<input type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); e.target.value = ''; }} /></label>
      <span className="muted small">{t('or paste below')}</span>
    </div>
    <textarea className="csv-box mono" rows={6} value={text} spellCheck={false} placeholder={'email,name,group\nlan@bank.vn,Nguyễn Lan,LOS\nminh@bank.vn,Trần Minh,Risk'} onChange={(e) => { setText(e.target.value); setResults(null); }} />
    {people.length > 0 && !results && <>
      <p className="small">{t('{n} people found', { n: people.length })}{bad ? ' · ' + t('{n} with an invalid email (skipped by the server)', { n: bad }) : ''}</p>
      <div className="atable-wrap"><table className="atable compact">
        <thead><tr><th>{t('Email')}</th><th>{t('Name')}</th><th>{t('Group')}</th></tr></thead>
        <tbody>{people.slice(0, 8).map((p, i) => <tr key={i} className={EMAIL.test(p.email) ? '' : 'dim'}><td>{p.email}</td><td>{p.name ?? '—'}</td><td>{p.group ?? '—'}</td></tr>)}</tbody>
      </table>{people.length > 8 && <p className="muted small audit-empty">{t('… and {n} more', { n: people.length - 8 })}</p>}</div>
      {unknownGroups.length > 0 && <label className="au-feat"><input type="checkbox" className="pcheck" checked={createGroups} onChange={(e) => setCreateGroups(e.target.checked)} />
        <span>{t('Create the missing groups: {names}', { names: unknownGroups.join(', ') })}</span></label>}
      <div className="acts"><button type="button" className="btn sm primary" disabled={busy || people.length === 0} onClick={() => void run()}>{busy ? '…' : t('Import {n} people', { n: people.length })}</button></div>
    </>}
    {err && <p className="err" role="alert">{err}</p>}
    {results && <>
      <p className="ok-note"><Icon name="check" size={14} /> {t('{a} invited · {b} already had an account · {c} failed', { a: results.filter((r) => r.status === 'invited' || r.status === 'created').length, b: results.filter((r) => r.status === 'exists').length, c: results.filter((r) => r.status === 'error').length })}</p>
      <div className="atable-wrap"><table className="atable compact">
        <thead><tr><th>{t('Email')}</th><th>{t('Result')}</th><th>{t('Group')}</th></tr></thead>
        <tbody>{results.map((r, i) => <tr key={i} className={r.status === 'error' ? 'dim' : ''}><td>{r.email}</td>
          <td>{r.status === 'error' ? <span className="err-text">{r.error}</span> : t(({ invited: 'invited', created: 'created', exists: 'already had an account' } as Record<string, string>)[r.status])}</td><td>{r.group ?? '—'}</td></tr>)}</tbody>
      </table></div>
      {links.length > 0 && <>
        <p className="muted small">{t('No email server is set: send these invitation links yourself (valid 7 days).')}</p>
        <button type="button" className="btn sm" onClick={() => void navigator.clipboard?.writeText(links.map((r) => `${r.email}\t${r.link}`).join('\n'))}><Icon name="copy" size={13} /> {t('Copy {n} links', { n: links.length })}</button>
      </>}
    </>}
  </>;
}

/* ---------------------------------------------------------------- bulk actions */
export function BulkBar({ ids, onClear, onDone, groupsToo = true }: { ids: string[]; onClear(): void; onDone(msg: string): void; groupsToo?: boolean }) {
  const [groups, setGroups] = useState<C.AdminGroupSummary[]>([]);
  const [groupId, setGroupId] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const groupsRevision = useAdminRevision('groups');
  useEffect(() => { if (groupsToo) C.adminGroups().then(setGroups).catch(() => setGroups([])); }, [groupsToo, groupsRevision]);
  const lock = useLock();
  const run = (action: C.BulkAction) => lock(async () => {
    if (!ids.length) return;
    setBusy(true); setErr('');
    try {
      const n = await C.adminBulk(ids, action, groupId || undefined);
      onDone({ lock: t('{n} locked', { n }), unlock: t('{n} unlocked', { n }), signOut: t('{n} signed out everywhere', { n }), addToGroup: t('{n} added to the group', { n }), removeFromGroup: t('{n} removed from the group', { n }) }[action]);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  });
  return (
    <div className="bulk-bar" role="toolbar" aria-label={t('Bulk actions')}>
      <b>{t('{n} selected', { n: ids.length })}</b>
      <button type="button" className="btn xs" disabled={busy || !ids.length} onClick={() => void run('lock')}><Icon name="lock" size={12} /> {t('Lock')}</button>
      <button type="button" className="btn xs" disabled={busy || !ids.length} onClick={() => void run('unlock')}><Icon name="unlock" size={12} /> {t('Enable')}</button>
      <button type="button" className="btn xs" disabled={busy || !ids.length} onClick={() => void run('signOut')}>{t('Sign out everywhere')}</button>
      {groupsToo && <>
        <span className="bulk-sep" />
        <Select value={groupId} aria-label={t('Group')} onChange={(e) => setGroupId(e.target.value)}><option value="">{t('— group —')}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
        <button type="button" className="btn xs" disabled={busy || !ids.length || !groupId} onClick={() => void run('addToGroup')}>{t('Add to group')}</button>
        <button type="button" className="btn xs" disabled={busy || !ids.length || !groupId} onClick={() => void run('removeFromGroup')}>{t('Remove from group')}</button>
      </>}
      <span className="grow" />
      {err && <span className="err small">{err}</span>}
      <button type="button" className="btn xs" disabled={!ids.length || busy} onClick={onClear}>{t('Clear selection')}</button>
    </div>
  );
}

/* ---------------------------------------------------------------- sessions */
export function UserSessions({ userId }: { userId: string }) {
  const [rows, setRows] = useState<C.AdminSession[] | null>(null);
  const [err, setErr] = useState(''), [busy, setBusy] = useState('');
  const revision = useAdminRevision('sessions','users');
  const load = () => C.adminSessions(userId).then(setRows).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [userId, revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const lock = useLock();
  const end = (sid: string | null) => lock(async () => {
    setBusy(sid ?? 'all'); setErr('');
    try { if (sid) await C.adminEndSession(userId, sid); else await C.adminEndAllSessions(userId); await load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  return <>
    <h5>{t('Signed-in devices')}</h5>
    {err && <p className="err small">{err}</p>}
    {!rows ? <Loading /> : !rows.length ? <p className="muted small">{t('Not signed in anywhere.')}</p> : <>
      <div className="sess-list">
        {rows.map((s) => (
          <div key={s.id} className="sess-row">
            <span className="sess-main"><b>{browserOf(s.userAgent)}{s.current && <span className="tagchip ok">{t('you, here')}</span>}</b>
              <span className="muted small">{s.ip ?? '—'} · {t('last active')} {fmtAgo(s.lastSeenAt ?? s.createdAt)}{s.createdAt ? ' · ' + t('signed in') + ' ' + fmtDateTime(s.createdAt) : ''}</span></span>
            <button type="button" className="btn xs" disabled={busy !== '' || s.current} onClick={() => void end(s.id)}>{busy === s.id ? '…' : t('Sign out')}</button>
          </div>
        ))}
      </div>
      {rows.length > 1 && <button type="button" className="btn sm" disabled={busy !== ''} onClick={() => void end(null)}>{busy === 'all' ? '…' : t('Sign out of all {n} devices', { n: rows.length })}</button>}
    </>}
  </>;
}

/* ---------------------------------------------------------------- view as user */
export function ViewAs({ userId, onClose }: { userId: string; onClose(): void }) {
  const [e, setE] = useState<C.AdminEffective | null>(null), [err, setErr] = useState('');
  const revision = useAdminRevision('users','groups','sessions','projects','ai','settings');
  useEffect(() => { C.adminEffective(userId).then(setE).catch((x: Error) => setErr(x.message)); }, [userId, revision]);
  if (err) return <p className="err">{err}</p>;
  if (!e) return <Loading />;
  const lim = (v: number, unit = '') => (v > 0 ? v + unit : t('unlimited'));
  const offCount = TREE.reduce((a, g) => a + g.children.filter((ch) => !GLOBAL_ONLY.has(ch.key) && e.features[ch.key] === false).length, 0);
  return (
    <div className="view-as" role="region" aria-label={t('What this person gets')}>
      <div className="view-as-head"><b><Icon name="eye" size={15} /> {t('What {name} gets', { name: e.user.name })}</b><span className="grow" /><button type="button" className="btn xs" onClick={onClose}>{t('Close')}</button></div>
      <div className="hgrid three">
        <div className="hcard"><span className="muted small">{t('Projects')}</span><b>{e.usage.projects} / {lim(e.limits.maxProjects)}</b></div>
        <div className="hcard"><span className="muted small">{t('Storage')}</span><b>{fmtBytes(e.usage.bytes)} / {lim(e.limits.maxStorageMB, ' MB')}</b></div>
        <div className="hcard"><span className="muted small">{t('AI this month')}</span><b>{e.usage.aiThisMonth} / {lim(e.limits.aiPerMonth)}</b><span className="muted small">{t('{n} per hour', { n: e.limits.aiPerHour })}</span></div>
      </div>
      <p className="muted small">{e.disabled ? t('Locked') + ' · ' : ''}{t('Groups')}: {e.groups.length ? e.groups.map((g) => g.name + (g.isManager ? ' ★' : '')).join(', ') : '—'} · {t('{n} signed-in devices', { n: e.sessions })} · {t('{n} features off', { n: offCount })}</p>
      <div className="au-feats">
        {TREE.map((g) => (
          <div key={g.key} className="au-fgroup">
            <b className="muted small">{t(g.label)}</b>
            {g.children.map((ch) => {
              const on = e.features[ch.key] !== false;
              return <span key={ch.key} className={'va-feat' + (on ? ' on' : '')}><Icon name={on ? 'check' : 'minus'} size={12} /> {t(ch.label)}</span>;
            })}
          </div>
        ))}
      </div>
      <p className="muted small">{t('Shapes and templates follow the same switches you see in their sections; open Manage to change them for this person.')}</p>
    </div>
  );
}

/* ---------------------------------------------------------------- delete with hand-over */
export function DeleteUser({ user, users, onDeleted, onCancel }: { user: C.AdminUser; users: C.AdminUser[]; onDeleted(): void; onCancel(): void }) {
  const [to, setTo] = useState(''), [mode, setMode] = useState<'transfer' | 'delete'>(user.projects > 0 ? 'transfer' : 'delete');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const lock = useLock();
  const run = () => lock(async () => {
    setBusy(true); setErr('');
    try { await C.adminDeleteUser(user.id, mode === 'transfer' ? to : undefined); onDeleted(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  });
  return (
    <div className="restore-confirm">
      {user.projects > 0 ? <>
        <p>{t('{name} owns {n} project(s). What happens to them?', { name: user.name, n: user.projects })}</p>
        <label className="au-feat"><input type="radio" name={'del-' + user.id} checked={mode === 'transfer'} onChange={() => setMode('transfer')} /><span>{t('Give them to')}</span></label>
        {mode === 'transfer' && <div className="acts"><PersonSelect users={users} value={to} exclude={user.id} onChange={setTo} label={t('New owner')} /></div>}
        <label className="au-feat"><input type="radio" name={'del-' + user.id} checked={mode === 'delete'} onChange={() => setMode('delete')} /><span>{t('Delete them too')}</span></label>
      </> : <p>{t('Deletes the account of {name}. This cannot be undone.', { name: user.name })}</p>}
      {err && <p className="err small">{err}</p>}
      <div className="acts">
        <button type="button" className="btn sm danger" disabled={busy || (mode === 'transfer' && user.projects > 0 && !to)} onClick={() => void run()}>{busy ? '…' : mode === 'transfer' && user.projects > 0 ? t('Hand over projects and delete') : t('Delete for good')}</button>
        <button type="button" className="btn sm" onClick={onCancel}>{t('Cancel')}</button>
      </div>
    </div>
  );
}
