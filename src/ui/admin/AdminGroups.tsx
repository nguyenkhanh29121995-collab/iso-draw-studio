import { Loading } from '../Loading';
import { useAdminRevision, useAdminReload } from './useAdminLive';
import { ProgressiveItems, useSearchResults } from './AdminLazy';
import { useEscapeLayer } from '../escape';
/** Admin → Groups: user groups with members, managers, group limits, features and shapes. */
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { ShapeOverrides } from '../AdminShapes';
import { TemplateOverrides } from '../AdminTemplates';
import { ALL_TEMPLATES_ON, type TemplateRules } from '../../core/templateAccess';
import { ALL_SHAPES_ON, type ShapeRules } from '../../core/shapeAccess';
import { fmtDate, useLock } from './shared';
import { FeatureMatrix } from './AdminUsers';

/* ------------------------------------------------------------- groups */
export function GroupsSection({ onChanged }: { onChanged(): void }) {
  const [list, setList] = useState<C.AdminGroupSummary[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  useEscapeLayer(!!openId, () => setOpenId(null), 15);
  const [newName, setNewName] = useState('');
  const [err, setErr] = useState('');
  const revision = useAdminRevision('groups','users');
  // A late read from before a lock must not overwrite the confirmed state.
  const listRequest = useRef(0);
  const reload = async () => {
    const request = ++listRequest.current;
    try { const next = await C.adminGroups(); if (request === listRequest.current) setList(next); }
    catch (e) { if (request === listRequest.current) setErr((e as Error).message); }
  };
  useEffect(() => { void reload(); return () => { ++listRequest.current; }; }, []);
  useAdminReload(revision, reload);
  const lock = useLock();
  const [creating, setCreating] = useState(false);
  const [locking, setLocking] = useState<string | null>(null);
  const toggleGroup = (g: C.AdminGroupSummary) => lock(async () => {
    setLocking(g.id); setErr('');
    try {
      const result = await C.adminGroupLock(g.id, !g.locked);
      ++listRequest.current;
      setList(old => old?.map(x => x.id === g.id ? { ...x, locked: result.locked } : x) ?? null);
      C.clearAdminCache();
      void reload();
    } catch (e) { setErr((e as Error).message); } finally { setLocking(null); }
  });
  const create = () => lock(async () => {
    setErr(''); setCreating(true);
    try { const g = await C.adminCreateGroup(newName); setNewName(''); await reload(); setOpenId(g.group.id); }
    catch (e) { setErr((e as Error).message); } finally { setCreating(false); }
  });
  return (
    <div className="asec">
      <h3>{t('Groups')}</h3>
      <p className="muted small">{t('Members inherit a group\'s feature switches and limits. Any group or personal off-switch wins; for limits the personal value wins, otherwise the most generous group value. Managers (★) can lock, rename and reset passwords for their members.')}</p>
      <form className="acts" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) void create(); }}>
        <input className="admin-search inline" value={newName} maxLength={60} placeholder={t('New group name, e.g. Team LOS')} onChange={(e) => setNewName(e.target.value)} />
        <button type="submit" className="btn sm primary" disabled={!newName.trim() || creating}>{creating ? '…' : t('Create group')}</button>
      </form>
      {err && <p className="err" role="alert">{err}</p>}
      {!list ? <Loading rows={4} /> : !list.length ? <p className="muted small">{t('No groups yet.')}</p> : (
        <div className="plist admin-users">
          <ProgressiveItems items={list} render={(g) => (
            <div key={g.id} data-admin-key={g.id} className={'au' + (openId === g.id ? ' open' : '')}>
              <div className="prow">
                <div className="pmain static"><b>{g.name} {g.locked && <span className="tagchip warn">{t('Locked')}</span>}</b><span className="muted small">{g.members} {t('members')} · {t('created')} {fmtDate(g.createdAt)}</span></div>
                <button type="button" className="btn sm" disabled={locking !== null} onClick={() => void toggleGroup(g)}>{g.locked ? t('Enable') : t('Lock group')}</button>
                <button type="button" className={'btn sm' + (openId === g.id ? ' primary' : '')} onClick={() => setOpenId(openId === g.id ? null : g.id)}>{openId === g.id ? t('Close') : t('Manage')}</button>
              </div>
              {openId === g.id && <GroupEditor key={g.id} id={g.id} locked={!!g.locked} lockPending={locking === g.id} onSaved={() => { void reload(); onChanged(); }} onDeleted={() => { setOpenId(null); void reload(); onChanged(); }} />}
            </div>
          )} />
        </div>
      )}
    </div>
  );
}

export function GroupEditor({ id, locked, lockPending, onSaved, onDeleted }: { id: string; locked: boolean; lockPending: boolean; onSaved(): void; onDeleted(): void }) {
  const [detail, setDetail] = useState<C.AdminGroupDetail | null>(null);
  // Keep the previous directory mounted on realtime invalidation. Only first load shows a placeholder.
  const [users, setUsers] = useState<C.AdminUser[] | null>(null);
  const directoryRevision = useAdminRevision('users');
  const directoryRequest = useRef(0);
  const [directoryError, setDirectoryError] = useState('');
  const loadDirectory = async () => {
    const request = ++directoryRequest.current;
    try {
      const { users: next } = await C.adminUsersScoped();
      if (request !== directoryRequest.current) return;
      // Only the fields rendered here matter; session/lock metadata changes need not replace rows.
      setUsers(old => old && old.length === next.length && old.every((u, i) => {
        const n = next[i]; return u.id === n.id && u.name === n.name && u.email === n.email && u.envAdmin === n.envAdmin;
      }) ? old : next);
      setDirectoryError('');
    } catch (e) { if (request === directoryRequest.current) setDirectoryError((e as Error).message); }
  };
  useEffect(() => { void loadDirectory(); return () => { ++directoryRequest.current; }; }, [id]);
  useAdminReload(directoryRevision, loadDirectory);
  const [name, setName] = useState('');
  const [members, setMembers] = useState<Record<string, boolean>>({}); // userId -> isManager
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [shapesOv, setShapesOv] = useState<Record<string, boolean>>({});
  const [globalShapes, setGlobalShapes] = useState<ShapeRules>(ALL_SHAPES_ON);
  const [templatesOv, setTemplatesOv] = useState<Record<string, boolean>>({});
  const [globalTemplates, setGlobalTemplates] = useState<TemplateRules>(ALL_TEMPLATES_ON);
  const [maxProjects, setMaxProjects] = useState('');
  const [maxStorage, setMaxStorage] = useState('');
  const [aiMonth, setAiMonth] = useState('');
  const [q, setQ] = useState('');
  const resultRef = useSearchResults(q);
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [note, setNote] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [global, setGlobal] = useState<Record<string, boolean>>({});
  const lock = useLock();
  const readOnly = locked || lockPending;
  useEffect(() => { if (readOnly) setConfirmDel(false); }, [readOnly]);
  useEffect(() => {
    C.adminGroup(id).then((d) => {
      setDetail(d); setName(d.group.name); setOff({ ...d.overrides.features }); setShapesOv({ ...(d.overrides.shapes ?? {}) }); setTemplatesOv({ ...(d.overrides.templates ?? {}) });
      setMaxProjects(d.overrides.limits.maxProjects == null ? '' : String(d.overrides.limits.maxProjects));
      setMaxStorage(d.overrides.limits.maxStorageMB == null ? '' : String(d.overrides.limits.maxStorageMB));
      setAiMonth(d.overrides.limits.aiPerMonth == null ? '' : String(d.overrides.limits.aiPerMonth));
      setMembers(Object.fromEntries(d.members.map((m) => [m.userId, m.isManager])));
    }).catch((e: Error) => setErr(e.message));
    C.adminGetSettings().then((r) => { setGlobal(flatten(r.settings.features)); if (r.settings.shapes) setGlobalShapes({ ...r.settings.shapes, layers: [] }); if (r.settings.templates) setGlobalTemplates({ ...r.settings.templates, layers: [] }); }).catch(() => undefined);
  }, [id]);
  if (!detail) return <div className="au-body">{err ? <p className="err">{err}</p> : <Loading />}</div>;
  const candidates = (users ?? []).filter((u) => !u.envAdmin && (!q.trim() || (u.name + ' ' + u.email).toLowerCase().includes(q.trim().toLowerCase())));
  const save = () => lock(async () => {
    if (readOnly) return;
    setBusy('save'); setErr('');
    try {
      await C.adminSaveGroup(id, {
        name: name.trim() || detail.group.name,
        overrides: { features: off, shapes: shapesOv, templates: templatesOv, limits: { maxProjects: maxProjects.trim() === '' ? null : Math.max(0, +maxProjects || 0), maxStorageMB: maxStorage.trim() === '' ? null : Math.max(0, +maxStorage || 0), aiPerMonth: aiMonth.trim() === '' ? null : Math.max(0, +aiMonth || 0) } },
        members: Object.entries(members).map(([userId, isManager]) => ({ userId, isManager })),
      });
      setNote(t('Saved')); setTimeout(() => setNote(''), 2200); onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  const removeGroup = () => lock(async () => {
    if (readOnly) return;
    setBusy('del'); setErr('');
    try { await C.adminDeleteGroup(id); onDeleted(); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  return (
    <div className="au-body">
      {err && <p className="err" role="alert">{err}</p>}
      <div className={'group-edit-status' + (readOnly ? ' locked' : '')} role="status">
        {readOnly ? <><Icon name="lock" size={14} /> {lockPending ? t('Updating group status…') : t('Group is locked. Enable it to edit settings.')}</> : <>{t('Group settings')}</>}
      </div>
      <fieldset className="group-edit-fields" disabled={readOnly}>
      <div className="au-cols">
        <section className="au-sec">
          <h5>{t('Group')}</h5>
          <label className="afield"><span>{t('Name')}</span><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
          <h5>{t('Group limits')}</h5>
          <p className="muted small">{t('Empty = no group value.')}</p>
          <label className="afield"><span>{t('Max projects per member')}</span><input type="number" min={0} value={maxProjects} placeholder={t('inherit')} onChange={(e) => setMaxProjects(e.target.value)} /></label>
          <label className="afield"><span>{t('Storage per member (MB)')}</span><input type="number" min={0} value={maxStorage} placeholder={t('inherit')} onChange={(e) => setMaxStorage(e.target.value)} /></label>
          <label className="afield"><span>{t('AI requests per member per month')}</span><input type="number" min={0} value={aiMonth} placeholder={t('inherit')} onChange={(e) => setAiMonth(e.target.value)} /></label>
          <h5>{t('Members')} · {Object.keys(members).length}</h5>
          <input className="admin-search" value={q} aria-label={t('Search by name or email…')} placeholder={t('Search by name or email…')} onChange={(e) => setQ(e.target.value)} />
          <div ref={resultRef} className="gm-list admin-search-results" aria-busy={users === null && !directoryError}>
            {users === null && !directoryError && <Loading />}
            {directoryError && <p className="err small" role="alert">{directoryError}</p>}
            {users !== null && !candidates.length && <p className="muted small admin-search-empty" role="status">{t('No matches.')}</p>}
            <ProgressiveItems key={q} items={candidates} render={(u) => {
              const inGroup = u.id in members;
              return (
                <div key={u.id} className={'gm-row' + (inGroup ? ' in' : '')}>
                  <label className="au-feat"><input type="checkbox" className="pcheck" checked={inGroup}
                    onChange={(e) => setMembers((m) => { const n = { ...m }; if (e.target.checked) n[u.id] = false; else delete n[u.id]; return n; })} />
                    <span>{u.name} <small className="muted">{u.email}</small></span></label>
                  {inGroup && <button type="button" className={'btn xs' + (members[u.id] ? ' primary' : '')} title={t('Group manager')}
                    onClick={() => setMembers((m) => ({ ...m, [u.id]: !m[u.id] }))}>★ {members[u.id] ? t('Manager') : t('Make manager')}</button>}
                </div>
              );
            }} />
          </div>
          <h5>{t('Danger zone')}</h5>
          {!confirmDel
            ? <button type="button" className="btn sm danger" onClick={() => setConfirmDel(true)}>{t('Delete group…')}</button>
            : <div className="acts"><span className="muted small">{t('Members keep their accounts and projects; only the group settings go.')}</span>
                <button type="button" className="btn sm danger" disabled={busy !== ''} onClick={() => void removeGroup()}>{busy === 'del' ? '…' : t('Delete for good')}</button>
                <button type="button" className="btn sm" onClick={() => setConfirmDel(false)}>{t('Cancel')}</button></div>}
        </section>
        <section className="au-sec">
          <h5>{t('Features for this group')}</h5>
          <p className="muted small">{t('Unchecked = off for every member of this group.')}</p>
          <FeatureMatrix inherited={global} off={off} setOff={setOff} />
          <h5>{t('Shapes for this group')}</h5>
          <p className="muted small">{t('Inherit = the global Shapes switches. If a member is in several groups, a group\'s Off beats another group\'s On; the member\'s own switches beat both.')}</p>
          <ShapeOverrides who="group" rules={globalShapes} value={shapesOv} onChange={setShapesOv} />
          <h5>{t('Templates for this group')}</h5>
          <p className="muted small">{t('Inherit = the global template switches. If a member is in several groups, a group\'s Off beats another group\'s On; the member\'s own switches beat both.')}</p>
          <TemplateOverrides who="group" rules={globalTemplates} value={templatesOv} onChange={setTemplatesOv} />
          <div className="acts"><button type="button" className="btn sm primary" disabled={busy !== ''} onClick={() => void save()}>{busy === 'save' ? '…' : t('Save group')}</button>
            {note && <span className="ok-note" role="status"><Icon name="check" size={14} /> {note}</span>}</div>
        </section>
      </div>
      </fieldset>
    </div>
  );
}

/** The global feature tree as a flat map (group switch AND child). */
export function flatten(f: C.AdminSettings['features']): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const g of Object.values(f) as Record<string, boolean>[]) for (const [k, v] of Object.entries(g)) if (k !== 'enabled') out[k] = !!g.enabled && !!v;
  return out;
}
