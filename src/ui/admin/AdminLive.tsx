/** v1.22 — Admin → System status: every API server (heartbeats through the shared cache), every live
 *  room with who is in it (save now / close), what the database holds; Admin → Security: failed
 *  sign-ins grouped by account and by address. */
import { Loading } from '../Loading';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAdminPolling } from './useAdminPolling';
import { useAdminTopic, useAdminRevision } from './useAdminLive';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { fmtAgo, fmtBytes, useLock } from './shared';

const dur = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };

const fetchInstances = async () => ({ instances: await C.adminInstances() });
const fetchRooms = C.adminRooms;
const fetchSignins24 = () => C.adminSignins(24);

export function ServersAndRooms({ scope }: { scope: C.AdminScope }) {
  const instanceSample = useAdminTopic('instances', fetchInstances), roomSample = useAdminTopic('rooms', fetchRooms);
  const inst = instanceSample.data?.instances, rooms = roomSample.data?.rooms;
  const lockedRooms = roomSample.data?.lockedRooms ?? [];
  const lockedIds = new Set(lockedRooms.map(r => r.projectId));
  const err = instanceSample.error || roomSample.error;
  const [busy, setBusy] = useState(''), [note, setNote] = useState(''), [actionErr, setActionErr] = useState('');
  const noteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(noteTimer.current), []);
  const lock = useLock();
  const act = (r: C.LiveRoom, action: 'save' | 'close') => lock(async () => {
    setBusy(r.projectId + action); setActionErr(''); setNote(''); clearTimeout(noteTimer.current);
    try { await C.adminRoomAction(r.projectId, action); setNote(action === 'save' ? t('“{name}” saved', { name: r.name }) : t('“{name}” closed — the editors reconnect', { name: r.name })); clearTimeout(noteTimer.current); noteTimer.current = setTimeout(() => setNote(''), 3500); }
    catch (e) { setActionErr((e as Error).message); } finally { setBusy(''); }
  });
  const toggleRoom = (id: string, locked: boolean) => lock(async () => { setBusy(id + 'lock'); setActionErr(''); try { await C.adminRoomLock(id, locked); setNote(locked ? t('Room locked — read only') : t('Room enabled')); clearTimeout(noteTimer.current); noteTimer.current = setTimeout(() => setNote(''), 3500); } catch (e) { setActionErr((e as Error).message); } finally { setBusy(''); } });
  const now = Date.now();
  return <>
    <h4 className="sub-h"><Icon name="server" size={14} /> {t('Servers')}{inst && <span className="muted small"> · {inst.length}</span>}</h4>
    {err && <p className="err small" role="alert">{err}</p>}
    {inst && <div className="admin-stats live-metrics">
      <div className="admin-stat"><span>{t('Servers')}</span><b>{inst.length}</b><small>{inst.filter(x => now - x.at <= 25000).length} {t('active')}</small></div>
      <div className="admin-stat"><span>{t('Process RSS')}</span><b>{fmtBytes(inst.reduce((n,x) => n+x.rss,0))}</b><small>{t('All API processes')}</small></div>
      <div className="admin-stat"><span>{t('Process CPU')}</span><b>{inst.every(x => x.cpuPercent != null) && inst.length ? `${inst.reduce((n,x) => n+(x.cpuPercent ?? 0),0).toFixed(1)}%` : '—'}</b><small>{t('100% = one CPU core')}</small></div>
      <div className="admin-stat"><span>{t('Heap used')}</span><b>{fmtBytes(inst.reduce((n,x) => n+x.heapUsed,0))}</b></div>
      <div className="admin-stat"><span>{t('HTTP requests')}</span><b>{inst.reduce((n,x) => n+x.requests,0).toLocaleString()}</b><small>{t('Since process start')}</small></div>
      <div className="admin-stat"><span>{t('HTTP 5xx')}</span><b>{inst.reduce((n,x) => n+x.errors5xx,0).toLocaleString()}</b></div>
      <div className="admin-stat"><span>{t('Presence connections')}</span><b>{inst.some(x => x.presence) ? inst.reduce((n,x) => n+(x.presence?.connections ?? 0),0) : '—'}</b></div>
      <div className="admin-stat"><span>{t('Live rooms')}</span><b>{rooms?.length ?? '—'}</b></div>
      <div className="admin-stat"><span>{t('Live tabs')}</span><b>{rooms ? rooms.reduce((n,x) => n+x.tabs,0) : '—'}</b></div>
      <div className="admin-stat"><span>{t('HTTP 5xx rate')}</span><b>{inst.reduce((n,x) => n+x.requests,0) ? `${(100*inst.reduce((n,x) => n+x.errors5xx,0)/inst.reduce((n,x) => n+x.requests,0)).toFixed(2)}%` : '—'}</b></div>
      <div className="admin-stat"><span>{t('Unsaved rooms')}</span><b>{rooms?.filter(x => x.unsaved).length ?? '—'}</b></div>
    </div>}
    {inst && <div className="atable-wrap"><table className="atable compact system-server-table">
      <thead><tr><th>{t('Server')} / {t('Version')}</th><th>{t('Up for')} / {t('Seen')}</th><th className="rt">{t('Memory')} / CPU</th><th className="rt">{t('Requests')}</th><th className="rt">{t('Live rooms')}</th></tr></thead>
      <tbody>{inst.map((x) => <tr key={x.id} className={now - x.at > 25000 ? 'dim' : ''}>
        <td><b>{x.host}</b><div className="muted small">pid {x.pid} · v{x.version}</div><div className="muted small">Node {x.node}</div></td>
        <td>{dur(now - x.startedAt)}<div className="muted small">{fmtAgo(x.at)}</div></td>
        <td className="rt">{fmtBytes(x.rss)}<div className="muted small">Heap {fmtBytes(x.heapUsed)}{x.heapTotal != null ? ` / ${fmtBytes(x.heapTotal)}` : ''}</div><div title={t('Process CPU, 100% = one CPU core')}>CPU {x.cpuPercent == null ? '—' : `${x.cpuPercent.toFixed(1)}%`}</div></td>
        <td className="rt">{x.requests}{x.errors5xx ? <div className="err-text small">{t('{n} errors', { n: x.errors5xx })}</div> : null}</td>
        <td className="rt">{x.rooms} · {x.editors} {t('tabs')}</td>
      </tr>)}</tbody>
    </table></div>}
    {inst && inst.length === 1 && <p className="muted small">{t('One server. With several servers behind a load balancer and a shared Redis, each one shows up here.')}</p>}
    <div className="admin-live-heading">
      <h4 className="sub-h"><Icon name="users" size={14} /> {t('Live rooms')}{rooms && <span className="muted small"> · {rooms.length}</span>}</h4>
      <div className="admin-live-feedback" aria-live="polite">{actionErr ? <span className="live-notice error" role="alert" title={actionErr}><Icon name="alert" size={14} /><span>{actionErr}</span></span> : note ? <span className="live-notice success" role="status" title={note}><Icon name="check" size={14} /><span>{note}</span></span> : null}</div>
    </div>

    {rooms && !rooms.length && <p className="muted small">{t('Nobody is editing live right now.')}</p>}
    {rooms && rooms.length > 0 && <div className="atable-wrap room-table-wrap"><table className="atable compact system-room-table">
      <colgroup><col /><col /><col /><col /><col className="room-actions-col" /></colgroup>
      <thead><tr><th>{t('Project')}</th><th>{t('Who is in it')}</th><th>{t('State')}</th><th>{t('Server')}</th><th className="rt room-actions-heading">{t('Actions')}</th></tr></thead>
      <tbody>{rooms.map((r) => <tr key={r.instance.id + r.projectId}>
        <td><b>{r.name}</b>{lockedIds.has(r.projectId) && <span className="tagchip warn">{t('Locked')}</span>}<div className="muted small">v{r.version}</div></td>
        <td>{r.people.map((p) => <span key={p.userId} className="tagchip" title={p.email}>{p.name}{p.tabs > 1 ? ` ×${p.tabs}` : ''}{p.canEdit ? '' : ' · ' + t('view')}</span>)}</td>
        <td>{r.unsaved ? <span className="tagchip warn">{t('changes not saved yet')}{r.changedSince ? ' · ' + fmtAgo(r.changedSince) : ''}</span> : <span className="tagchip ok">{t('saved')}</span>}</td>
        <td className="muted small">{r.instance.host}<div>{r.tabs} tabs · {r.logRows} log rows</div></td>
        <td className="rt room-actions"><div className="room-action-set">
          {scope !== 'auditor' && <button type="button" className="btn xs room-action" disabled={busy !== ''} aria-label={t('Save now')} onClick={() => void act(r, 'save')} title={t('Save now')}>{busy === r.projectId + 'save' ? '…' : <Icon name="roomSave" size={15} />}</button>}
          {scope === 'admin' && <button type="button" className={'btn xs room-action' + (lockedIds.has(r.projectId) ? ' room-locked-action' : '')} disabled={busy !== ''} aria-label={lockedIds.has(r.projectId) ? t('Enable') : t('Lock room')} title={lockedIds.has(r.projectId) ? t('Enable') : t('Lock room')} onClick={() => void toggleRoom(r.projectId, !lockedIds.has(r.projectId))}><Icon name={lockedIds.has(r.projectId) ? "unlock" : "lock"} size={15} /></button>}
          {scope === 'admin' && <button type="button" className="btn xs room-action" disabled={busy !== ''} aria-label={t('Close')} onClick={() => void act(r, 'close')} title={t('Close')}>{busy === r.projectId + 'close' ? '…' : <Icon name="close" size={15} />}</button>}
        </div></td>
      </tr>)}</tbody>
    </table></div>}
    {lockedRooms.length > 0 && <><h4 className="sub-h">{t('Locked rooms')} · {lockedRooms.length}</h4><div className="atable-wrap"><table className="atable compact"><thead><tr><th>{t('Project')}</th><th>{t('State')}</th><th /></tr></thead><tbody>{lockedRooms.map(r => <tr key={r.projectId}><td><b>{r.name}</b></td><td><span className="tagchip warn">{t('Locked')}</span></td><td className="rt">{scope === 'admin' && <button type="button" className="btn xs" disabled={busy !== ''} onClick={() => void toggleRoom(r.projectId, false)}>{t('Enable')}</button>}</td></tr>)}</tbody></table></div></>}
  </>;
}

export function StorageTables() {
  const { data: d, error: err } = useAdminTopic('storage', C.adminStorageSummary, true, 120000);
  if (!d) return err ? <p className="err">{err}</p> : <Loading />;
  const s = d.stats, total = Math.max(1, s.bytes);
  const parts: [string, number, string][] = [[t('Projects'), s.projectBytes ?? 0, 'p'], [t('Pictures'), s.blobBytes ?? 0, 'b'], [t('Version history'), s.versionBytes ?? 0, 'v']];
  return <>
    {err && <p className="err small" role="alert">{err}</p>}
    <h4 className="sub-h"><Icon name="database" size={14} /> {t('Storage')} <span className="muted small">· {fmtBytes(s.bytes)}</span></h4>
    <div className="admin-stats live-metrics">
      <div className="admin-stat"><span>{t('Projects')}</span><b>{s.projects.toLocaleString()}</b></div>
      <div className="admin-stat"><span>{t('Users')}</span><b>{s.users.toLocaleString()}</b></div>
      <div className="admin-stat"><span>{t('Sessions')}</span><b>{s.sessions.toLocaleString()}</b></div>
      <div className="admin-stat"><span>{t('Table storage')}</span><b>{fmtBytes(d.tableBytes)}</b><small>{d.tableCount} {t('tables')}</small></div>
    </div>
    <div className="stack-bar" role="img" aria-label={parts.map(([l, n]) => `${l} ${fmtBytes(n)}`).join(', ')}>
      {parts.map(([l, n, k]) => n > 0 && <span key={k} className={'sb-' + k} style={{ width: `${Math.max(1, (n / total) * 100)}%` }} title={`${l}: ${fmtBytes(n)}`} />)}
    </div>
    <div className="stack-legend">{parts.map(([l, n, k]) => <span key={k}><i className={'sb-' + k} /> {l} <b>{fmtBytes(n)}</b></span>)}</div>
    <LazyStorageTableList count={d.tableCount} />
  </>;
}

/** The expensive list is opt-in. Pages replace each other, bounding DOM and network payload. */
function LazyStorageTableList({ count }: { count: number }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<C.StorageTablePage | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const pending = useRef(false), generation = useRef(0);
  useEffect(() => () => { generation.current++; pending.current = false; }, []);
  const load = async (offset: number, revision?: string) => {
    if (pending.current) return;
    pending.current = true; const id = ++generation.current;
    setBusy(true); setError('');
    try { const result = await C.adminStorageTables(offset, revision); if (id === generation.current) setPage(result); }
    catch (e) { if (id === generation.current) setError((e as Error).message); }
    finally { if (id === generation.current) { pending.current = false; setBusy(false); } }
  };
  const toggle = () => {
    if (open) { setOpen(false); generation.current++; pending.current = false; setBusy(false); setPage(null); setError(''); }
    else { setOpen(true); void load(0); }
  };
  return <section className="storage-table-list">
    <div className="storage-table-heading"><h4 className="sub-h">{t('Database tables')} <span className="muted small">· {count}</span></h4>
      <button type="button" className="btn sm" aria-expanded={open} aria-controls="storage-table-pages" onClick={toggle}>{open ? t('Hide tables') : t('Show tables')}</button></div>
    {open && <div id="storage-table-pages" aria-busy={busy}>
      {error && <p className="err small" role="alert">{error}</p>}
      {!page && busy && <Loading />}
      {page && <div className="atable-wrap storage-table-wrap"><table className="atable compact">
        <thead><tr><th>{t('Table')}</th><th className="rt" title={t('PostgreSQL planner estimate; may lag until ANALYZE')}>{t('Rows (est.)')}</th><th className="rt">{t('Size on disk')}</th></tr></thead>
        <tbody>{page.rows.map((x) => <tr key={x.name}><td className="mono">{x.name}</td><td className="rt">{x.rows.toLocaleString()}</td><td className="rt">{fmtBytes(x.bytes)}</td></tr>)}</tbody>
      </table>{!page.rows.length && <p className="muted small storage-empty">{t('No tables')}</p>}</div>}
      <div className="storage-page-actions">
        <span className="muted small" aria-live="polite">{page ? `${page.rows.length ? page.offset + 1 : 0}–${page.offset + page.rows.length} / ${page.total}` : ''}</span>
        <button type="button" className="btn xs" disabled={busy || !page?.offset} onClick={() => page && void load(Math.max(0, page.offset - 10), page.revision)}>{t('Previous')}</button>
        <button type="button" className="btn xs" disabled={busy || !page || page.nextOffset === null} onClick={() => page && page.nextOffset !== null && void load(page.nextOffset, page.revision)}>{t('Next')}</button>
        <button type="button" className="btn xs" disabled={busy} onClick={() => void load(0)}>{t('Refresh')}</button>
      </div>
    </div>}
  </section>;
}

/** Failed sign-ins: which accounts are being tried, from which addresses. */
export function SigninAttempts({ compact = false, onOpenAudit }: { compact?: boolean; onOpenAudit?(): void }) {
  const [hours, setHours] = useState(24);
  const authRevision = useAdminRevision('signins');
  const fetchSignins = useCallback(() => C.adminSignins(hours), [hours, authRevision]);
  const live = useAdminTopic('signins', fetchSignins24, compact);
  const manual = useAdminPolling(fetchSignins, !compact, null);
  const { data: d, error: err } = compact ? live : manual;
  if (err && !d) return <p className="err small">{err}</p>;
  if (!d) return <Loading />;
  const hot = d.failedByAccount.filter((x) => x.n >= 5);
  const list = (rows: C.SigninGroup[], label: string) => <div className="atable-wrap"><table className="atable compact">
    <thead><tr><th>{label}</th><th className="rt">{t('Failed')}</th><th className="rt">{t('Last')}</th></tr></thead>
    <tbody>{rows.slice(0, compact ? 5 : 20).map((x) => <tr key={x.key} className={x.n >= 5 ? 'hot' : ''}><td className="mono small">{x.key}</td><td className="rt">{x.n}</td><td className="rt">{fmtAgo(x.last)}</td></tr>)}</tbody>
  </table></div>;
  return <div className="signins">
    {err && <p className="err small" role="alert">{err}</p>}
    <div className="acts">
      <span className="small"><b>{d.failed}</b> {t('failed sign-ins')} · <b>{d.signedIn}</b> {t('successful, by {n} people', { n: d.people })}</span>
      <span className="grow" />
      {!compact && <Select value={String(hours)} aria-label={t('Period')} onChange={(e) => setHours(Number(e.target.value))}>
        <option value="1">{t('Last hour')}</option><option value="24">{t('Last 24 hours')}</option><option value="168">{t('Last 7 days')}</option><option value="720">{t('Last 30 days')}</option></Select>}
      {onOpenAudit && <button type="button" className="link small" onClick={onOpenAudit}>{t('See all in the Audit log')}</button>}
    </div>
    {hot.length > 0 && <p className="warn-box small" role="alert"><Icon name="alert" size={14} /> {t('{n} account(s) had 5 or more failed sign-ins — someone may be guessing passwords. Each account is limited to 10 tries in 15 minutes.', { n: hot.length })}</p>}
    {!d.failed ? <p className="muted small">{t('No failed sign-ins in this period.')}</p> : <div className={compact ? '' : 'two-col'}>
      {list(d.failedByAccount, t('Account tried'))}
      {!compact && list(d.failedByAddress, t('From address'))}
    </div>}
  </div>;
}
