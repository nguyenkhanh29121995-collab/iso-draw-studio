import { Loading } from '../Loading';
import { useSearchResults } from './AdminLazy';
import { useAdminRevision, useAdminReload } from './useAdminLive';
import { useEscapeLayer } from '../escape';
/** Admin → Projects & sharing: every project on the server (move to another owner, trash, restore,
 *  delete for good) and every share link (find, copy, revoke one, many or all expired ones). */
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { fmtAgo, fmtBytes, fmtDate, useLock } from './shared';
import { useEditor } from '../../state/store';
import { confirmAction } from './confirm';
import { PopMenu } from '../PopMenu';

const PAGE = 50;

/** People who can own projects (no guests), A→Z. */
export function PersonSelect({ users, value, onChange, exclude, label }: { users: C.AdminUser[]; value: string; onChange(id: string): void; exclude?: string; label: string }) {
  const list = useMemo(() => users.filter((u) => !u.guest && u.id !== exclude).sort((a, b) => a.name.localeCompare(b.name)), [users, exclude]);
  return (
    <Select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('— pick a person —')}</option>
      {list.map((u) => <option key={u.id} value={u.id}>{u.name} · {u.email}{u.disabled ? ' (' + t('locked') + ')' : ''}</option>)}
    </Select>
  );
}

/** scope: admins change everything; support can look at a project; auditors only see the lists */
export function ProjectsSection({ users, scope = 'admin', initialTrash }: { users: C.AdminUser[]; scope?: C.AdminScope; initialTrash?: '0' | '1' }) {
  const [tab, setTab] = useState<'projects' | 'shares'>(() => (sessionStorage.getItem('isodraw.admin.ptab') as 'shares' | null) ?? 'projects');
  const pick = (x: 'projects' | 'shares') => { setTab(x); try { sessionStorage.setItem('isodraw.admin.ptab', x); } catch { /* private */ } };
  return (
    <div className="asec">
      <h3>{t('Projects & sharing')}</h3>
      <div className="seg" role="tablist" aria-label={t('Projects & sharing')}>
        <button type="button" role="tab" aria-selected={tab === 'projects'} className={tab === 'projects' ? 'on' : ''} onClick={() => pick('projects')}><Icon name="folder" size={14} /> {t('Projects')}</button>
        <button type="button" role="tab" aria-selected={tab === 'shares'} className={tab === 'shares' ? 'on' : ''} onClick={() => pick('shares')}><Icon name="link" size={14} /> {t('Share links')}</button>
      </div>
      {tab === 'projects' || initialTrash ? <ProjectsTab users={users} scope={scope} initialTrash={initialTrash} /> : <SharesTab users={users} readOnly={scope !== 'admin'} />}
    </div>
  );
}

/* ---------------------------------------------------------------- projects */
function ProjectsTab({ users, scope, initialTrash }: { users: C.AdminUser[]; scope: C.AdminScope; initialTrash?: '0' | '1' }) {
  const revision = useAdminRevision('projects','shares','users');
  const [q, setQ] = useState(''), [owner, setOwner] = useState(''), [trash, setTrash] = useState<'' | '0' | '1'>(initialTrash ?? '0'), [sort, setSort] = useState<'updated' | 'size' | 'name'>('updated');
  const [offset, setOffset] = useState(0);
  const resultRef = useSearchResults(JSON.stringify([q, owner, trash, sort, offset]));
  const [data, setData] = useState<{ rows: C.AdminProject[]; total: number } | null>(null);
  const [err, setErr] = useState(''), [note, setNote] = useState('');
  const [open, setOpen] = useState<{ id: string; what: 'transfer' | 'purge' } | null>(null);
  useEscapeLayer(!!open, () => setOpen(null), 20);
  const [to, setTo] = useState(''), [keep, setKeep] = useState<'' | 'view' | 'edit'>('edit');
  const [busy, setBusy] = useState('');
  const req = useRef(0);
  const lock = useLock();
  const load = async () => {
    const id = ++req.current;
    try { const r = await C.adminProjects({ q: q.trim() || undefined, owner: owner || undefined, trash: trash || undefined, sort, limit: PAGE, offset }); if (id === req.current) { setData(r); setErr(''); } }
    catch (e) { if (id === req.current) setErr((e as Error).message); }
  };
  useEffect(() => { const h = setTimeout(() => void load(), 200); return () => { clearTimeout(h); req.current++; }; }, [q, owner, trash, sort, offset]); // eslint-disable-line react-hooks/exhaustive-deps
  useAdminReload(revision, load);
  useEffect(() => { setOffset(0); }, [q, owner, trash, sort]);
  const flash = (m: string) => { setNote(m); setTimeout(() => setNote(''), 2600); };
  const act = (key: string, fn: () => Promise<void>, done: string) => lock(async () => {
    setBusy(key); setErr('');
    try { await fn(); setOpen(null); flash(done); await load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  const rows = data?.rows ?? [];
  return <>
    <div className="acts audit-filters">
      <input className="admin-search inline" value={q} placeholder={t('Search projects by name…')} aria-label={t('Search projects')} onChange={(e) => setQ(e.target.value)} />
      <PersonSelect users={users} value={owner} onChange={setOwner} label={t('Owner')} />
      <Select value={trash} aria-label={t('Status')} onChange={(e) => setTrash(e.target.value as '' | '0' | '1')}>
        <option value="0">{t('Active')}</option><option value="1">{t('In the trash')}</option><option value="">{t('All')}</option>
      </Select>
      <Select value={sort} aria-label={t('Sort by')} onChange={(e) => setSort(e.target.value as 'updated' | 'size' | 'name')}>
        <option value="updated">{t('Last edited')}</option><option value="size">{t('Largest first')}</option><option value="name">{t('Name A→Z')}</option>
      </Select>
    </div>
    {err && <p className="err" role="alert">{err}</p>}
    {note && <p className="ok-note" role="status"><Icon name="check" size={14} /> {note}</p>}
    <div ref={resultRef} className="atable-wrap admin-search-results">
      <table className="atable admin-project-table">
        <thead><tr><th>{t('Project')}</th><th>{t('Owner')}</th><th className="rt">{t('Pages')}</th><th className="rt">{t('Size')}</th><th>{t('Last edited')}</th><th className="rt">{t('People · links')}</th><th /></tr></thead>
        <tbody>
          {rows.map((p) => <ProjectRow key={p.id} p={p} open={open?.id === p.id ? open.what : null} busy={busy} scope={scope}
            onLook={() => void act(p.id, async () => { await C.inspectProject(p.id); useEditor.getState().set({ dialog: null }); }, '')}
            onOpen={(what) => { setOpen(open?.id === p.id && open.what === what ? null : { id: p.id, what }); setTo(''); setKeep('edit'); }}
            onTrash={() => void (async () => { if (await confirmAction(t('Move “{name}” to the trash?', { name: p.name }), t('The owner and the people it is shared with lose access until it is restored. Trashed projects are deleted for good after the retention period.'), t('Move to the trash'), true)) act(p.id, () => C.adminTrashProject(p.id), t('Moved to the trash')); })()}
            onRestore={() => void act(p.id, () => C.adminRestoreProject(p.id), t('Restored'))}>
            {open?.id === p.id && open.what === 'transfer' && <div className="arow-panel">
              <label className="afield"><span>{t('New owner')}</span><PersonSelect users={users} value={to} exclude={p.ownerId} onChange={setTo} label={t('New owner')} /></label>
              <label className="afield"><span>{t('The previous owner')}</span>
                <Select value={keep} aria-label={t('The previous owner')} onChange={(e) => setKeep(e.target.value as '' | 'view' | 'edit')}>
                  <option value="edit">{t('keeps edit access')}</option><option value="view">{t('keeps view access')}</option><option value="">{t('loses access')}</option>
                </Select></label>
              <div className="acts">
                <button type="button" className="btn sm primary" disabled={!to || busy !== ''} onClick={() => void act(p.id, () => C.adminTransferProject(p.id, to, keep || null), t('Ownership moved'))}>{busy === p.id ? '…' : t('Move ownership')}</button>
                <button type="button" className="btn sm" onClick={() => setOpen(null)}>{t('Cancel')}</button>
              </div>
            </div>}
            {open?.id === p.id && open.what === 'purge' && <div className="arow-panel danger">
              <span>{t('“{name}” and all its versions, comments and share links are deleted for good. This cannot be undone.', { name: p.name })}</span>
              <div className="acts">
                <button type="button" className="btn sm danger" disabled={busy !== ''} onClick={() => void act(p.id, () => C.adminPurgeProject(p.id), t('Deleted for good'))}>{busy === p.id ? '…' : t('Delete for good')}</button>
                <button type="button" className="btn sm" onClick={() => setOpen(null)}>{t('Cancel')}</button>
              </div>
            </div>}
          </ProjectRow>)}
        </tbody>
      </table>
      {data && !rows.length && <p className="muted small audit-empty">{t('No projects match.')}</p>}
      {!data && !err && <Loading rows={4} />}
    </div>
    <Pager offset={offset} total={data?.total ?? 0} onOffset={setOffset} />
  </>;
}

function ProjectRow({ p, open, busy, scope, onLook, onOpen, onTrash, onRestore, children }: { p: C.AdminProject; open: 'transfer' | 'purge' | null; busy: string; scope: C.AdminScope; onLook(): void; onOpen(w: 'transfer' | 'purge'): void; onTrash(): void; onRestore(): void; children?: React.ReactNode }) {
  // v1.28 (A3): one visible action ("Look") and the rest in "⋯", in a column pinned to the right — the
  // row no longer runs past the table; the id is a small copy button instead of two lines of UUID
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [copied, setCopied] = useState(false);
  const copyId = () => void navigator.clipboard?.writeText(p.id).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400); });
  const more = scope === 'admin' ? [
    { label: t('Transfer…'), icon: 'users', run: () => onOpen('transfer') },
    ...(p.deletedAt
      ? [{ label: t('Restore'), icon: 'replay', run: onRestore }, { label: t('Delete…'), icon: 'trash', danger: true, run: () => onOpen('purge') }]
      : [{ label: t('To trash'), icon: 'trash', danger: true, run: onTrash }]),
  ] : [];
  return <>
    <tr className={(p.deletedAt ? 'dim' : '') + (open ? ' open' : '')}>
      <td className="p-name"><div className="aproj-name"><b title={p.name}>{p.name}</b>
        <button type="button" className="id-chip" title={p.id} aria-label={t('Copy the project ID')} onClick={copyId}>{copied ? t('Copied') : 'ID'}</button></div>
        {p.groupName && <span className="tagchip team" title={t('Team project of {group}', { group: p.groupName })}><Icon name="users" size={11} /> {p.groupName}</span>}{p.deletedAt && <span className="tagchip">{t('trash')} · {fmtDate(p.deletedAt)}</span>}</td>
      <td className="p-owner">{p.ownerName}<div className="muted small">{p.ownerEmail}</div></td>
      <td className="rt p-pages" data-label={t('Pages')}>{p.pages}</td>
      <td className="rt p-size" data-label={t('Size')}>{fmtBytes(p.bytes)}</td>
      <td className="p-edited" title={new Date(p.updatedAt).toLocaleString()}>{fmtAgo(p.updatedAt)}</td>
      <td className="rt p-people" data-label={t('People · links')} title={p.groups ? t('{n} group(s) added', { n: p.groups }) : undefined}>{p.members}{p.groups ? ` + ${p.groups} ${t('grp')}` : ''} · {p.shares}</td>
      <td className="acts-cell sticky-acts p-act">
        {scope !== 'auditor' && <button type="button" className="btn xs" disabled={busy !== ''} onClick={onLook} title={t('Open it read-only to help the owner — the look is in the audit log')}><Icon name="eye" size={12} /> {t('Look')}</button>}
        {more.length > 0 && <button type="button" className="ib xs row-more" data-menu-toggle="" disabled={busy !== ''} aria-haspopup="menu" aria-expanded={!!menu} aria-label={t('More actions for {name}', { name: p.name })} title={t('More actions')}
          onClick={(e) => setMenu(menu ? null : e.currentTarget)}>{busy === p.id ? '…' : <Icon name="more" size={14} />}</button>}
        {menu && <PopMenu anchor={menu} label={t('More actions for {name}', { name: p.name })} onClose={() => setMenu(null)} items={more} />}
      </td>
    </tr>
    {open && <tr className="arow-sub"><td colSpan={7}>{children}</td></tr>}
  </>;
}

function Pager({ offset, total, onOffset }: { offset: number; total: number; onOffset(n: number): void }) {
  return (
    <div className="acts apager admin-search-pager">
      <button type="button" className="btn sm" disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - PAGE))}>‹ {t('Previous')}</button>
      <span className="muted small">{total <= PAGE ? t('{n} in total', { n: total }) : `${offset + 1}–${Math.min(total, offset + PAGE)} / ${total}`}</span>
      <button type="button" className="btn sm" disabled={offset + PAGE >= total} onClick={() => onOffset(offset + PAGE)}>{t('Next')} ›</button>
    </div>
  );
}

/* ---------------------------------------------------------------- share links */
function SharesTab({ users, readOnly }: { users: C.AdminUser[]; readOnly: boolean }) {
  const revision = useAdminRevision('shares','projects','users');
  const [q, setQ] = useState(''), [by, setBy] = useState(''), [expired, setExpired] = useState<'' | '0' | '1'>('');
  const [offset, setOffset] = useState(0);
  const resultRef = useSearchResults(JSON.stringify([q, by, expired, offset]));
  const [data, setData] = useState<{ rows: C.AdminShare[]; total: number } | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [err, setErr] = useState(''), [note, setNote] = useState<{ text: string; error: boolean } | null>(null), [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<null | 'selected' | 'expired' | 'person'>(null);
  const req = useRef(0);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);
  const flash = (text: string, error = false) => {
    clearTimeout(noticeTimer.current);
    setNote({ text, error });
    noticeTimer.current = setTimeout(() => setNote(null), error ? 5000 : 3000);
  };
  const copyLink = async (url: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(url);
      flash(t('Link copied'));
    } catch { flash(t('Could not copy link'), true); }
  };
  const lock = useLock();
  const load = async () => {
    const id = ++req.current;
    try { const r = await C.adminShares({ q: q.trim() || undefined, by: by || undefined, expired: expired || undefined, limit: PAGE, offset }); if (id === req.current) { setData(r); setErr(''); } }
    catch (e) { if (id === req.current) setErr((e as Error).message); }
  };
  useEffect(() => { const h = setTimeout(() => void load(), 200); return () => { clearTimeout(h); req.current++; }; }, [q, by, expired, offset]); // eslint-disable-line react-hooks/exhaustive-deps
  useAdminReload(revision, load);
  useEffect(() => { setOffset(0); setSel(new Set()); }, [q, by, expired]);
  const revoke = (b: Parameters<typeof C.adminRevokeShares>[0]) => lock(async () => {
    setBusy(true); setErr('');
    try { const r = await C.adminRevokeShares(b); flash(t('{n} link(s) revoked', { n: r.revoked })); setSel(new Set()); setConfirm(null); await load(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  });
  const rows = data?.rows ?? [];
  const allOn = rows.length > 0 && rows.every((r) => sel.has(r.id));
  const byName = users.find((u) => u.id === by)?.name;
  return <>
    <div className="acts audit-filters">
      <input className="admin-search inline" value={q} placeholder={t('Search by project or person…')} aria-label={t('Search share links')} onChange={(e) => setQ(e.target.value)} />
      <PersonSelect users={users} value={by} onChange={setBy} label={t('Created by')} />
      <Select value={expired} aria-label={t('Status')} onChange={(e) => setExpired(e.target.value as '' | '0' | '1')}>
        <option value="">{t('All links')}</option><option value="0">{t('Working')}</option><option value="1">{t('Expired')}</option>
      </Select>
    </div>
    <div className="acts admin-share-actions">
      {!readOnly && <>
      <button type="button" className="btn sm danger" disabled={!sel.size || busy} onClick={() => setConfirm('selected')}>{t('Revoke selected ({n})', { n: sel.size })}</button>
      <button type="button" className="btn sm" disabled={busy} onClick={() => setConfirm('expired')}>{t('Clean up expired links')}</button>
      {by && <button type="button" className="btn sm danger" disabled={busy} onClick={() => setConfirm('person')}>{t('Revoke every link by {name}', { name: byName ?? '?' })}</button>}
      </>}
      <div className="admin-share-feedback" role="status" aria-live="polite" aria-atomic="true">
        {note && <span className={'admin-action-notice' + (note.error ? ' error' : ' success')} title={note.text}><Icon name={note.error ? 'info' : 'check'} size={14} /><span>{note.text}</span></span>}
      </div>
    </div>
    {confirm && <div className="restore-confirm" role="alertdialog">
      <p>{confirm === 'selected' ? t('Revoke {n} link(s)? People who open them see “link not found”.', { n: sel.size })
        : confirm === 'expired' ? t('Delete every expired link on the server?')
        : t('Revoke every link {name} created, on every project?', { name: byName ?? '?' })}</p>
      <div className="acts">
        <button type="button" className="btn sm danger" disabled={busy} onClick={() => void revoke(confirm === 'selected' ? { ids: [...sel] } : confirm === 'expired' ? { expired: true } : { createdBy: by })}>{busy ? '…' : t('Revoke')}</button>
        <button type="button" className="btn sm" onClick={() => setConfirm(null)}>{t('Cancel')}</button>
      </div>
    </div>}
    {err && <p className="err" role="alert">{err}</p>}
    <div ref={resultRef} className="atable-wrap admin-search-results">
      <table className="atable admin-share-table">
        <thead><tr>
          <th className="chk"><input type="checkbox" className="pcheck" aria-label={t('Select all on this page')} checked={allOn} ref={el => { if (el) el.indeterminate = !allOn && rows.some(r => sel.has(r.id)); }} onChange={(e) => setSel(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
          <th>{t('Project')}</th><th>{t('Access')}</th><th>{t('Created by')}</th><th>{t('Created')}</th><th>{t('Expires')}</th><th />
        </tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id} className={s.expired || s.projectDeleted ? 'dim' : ''}>
              <td className="chk"><input type="checkbox" className="pcheck" aria-label={t('Select')} checked={sel.has(s.id)} onChange={(e) => setSel((o) => { const n = new Set(o); if (e.target.checked) n.add(s.id); else n.delete(s.id); return n; })} /></td>
              <td><b>{s.projectName}</b>{s.projectDeleted && <span className="tagchip">{t('trash')}</span>}<div className="muted small">{t('owner')}: {s.ownerName}</div></td>
              <td><span className={'tagchip' + (s.role === 'edit' ? ' warn' : '')}>{s.role === 'edit' ? t('can edit') : t('view only')}</span></td>
              <td>{s.creatorName ?? '—'}<div className="muted small">{s.creatorEmail ?? ''}</div></td>
              <td title={new Date(s.createdAt).toLocaleString()}>{fmtDate(s.createdAt)}</td>
              <td>{s.expiresAt === null ? <span className="muted">{t('never')}</span> : s.expired ? <b className="err-text">{t('expired')} {fmtDate(s.expiresAt)}</b> : fmtDate(s.expiresAt)}</td>
              <td className="acts-cell">
                <button type="button" className="btn xs" title={s.url} onClick={() => void copyLink(s.url)}><Icon name="copy" size={12} /> {t('Copy')}</button>
                {!readOnly && <button type="button" className="btn xs danger" disabled={busy} onClick={() => void revoke({ ids: [s.id] })}>{t('Revoke')}</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {data && !rows.length && <p className="muted small audit-empty">{t('No share links match.')}</p>}
      {!data && !err && <Loading rows={4} />}
    </div>
    <Pager offset={offset} total={data?.total ?? 0} onOffset={setOffset} />
  </>;
}
