/** Admin → Users → Manage: one person's account, role, limits, features and shapes. */
import { Loading } from '../Loading';
import { useEffect, useState, type ReactNode } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { ShapeOverrides } from '../AdminShapes';
import { TemplateOverrides } from '../AdminTemplates';
import { ALL_TEMPLATES_ON, type TemplateRules } from '../../core/templateAccess';
import { ALL_SHAPES_ON, type ShapeRules } from '../../core/shapeAccess';
import { TREE, useLock } from './shared';
import { DeleteUser, ROLE_HINT, ROLE_LABEL, ROLES, UserSessions, ViewAs } from './AdminPeople';
import { downloadBlob } from './shared';

/** Per-user editor: personal feature off-list, personal limits, rename /
 *  email / password, and deletion. Overrides can only DISABLE — the global
 *  tree stays the ceiling. */
export function UserEditor({ user, scope, onChanged, onDeleted }: { user: C.AdminUser; scope: C.AdminScope; onChanged(): void; onDeleted(): void }) {
  /** admins and auditors see the features and limits (auditors read-only); support and managers help with the account */
  const isAdmin = scope === 'admin' || scope === 'auditor';
  const readOnly = scope === 'auditor';
  const [temp, setTemp] = useState(true);
  const [tab, setTab] = useState('account');
  const [info, setInfo] = useState<C.UserOverridesInfo | null>(null);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [shapesOv, setShapesOv] = useState<Record<string, boolean>>({});
  const [templatesOv, setTemplatesOv] = useState<Record<string, boolean>>({});
  const [maxProjects, setMaxProjects] = useState('');
  const [maxStorage, setMaxStorage] = useState('');
  const [aiMonth, setAiMonth] = useState('');
  const [viewAs, setViewAs] = useState(false);
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);
  const [users, setUsers] = useState<C.AdminUser[]>([]);
  useEffect(() => {
    if (!confirmDel || scope !== 'admin' || !user.projects) return;
    let active = true;
    C.adminUsersScoped().then(r => { if (active) setUsers(r.users); }).catch(e => { if (active) setErr((e as Error).message); });
    return () => { active = false; };
  }, [confirmDel, scope, user.projects]);

  useEffect(() => {
    if (!isAdmin) return; // per-user features & limits are admin-only
    C.adminGetUserSettings(user.id).then((r) => {
      setInfo(r); setOff({ ...r.overrides.features }); setShapesOv({ ...(r.overrides.shapes ?? {}) }); setTemplatesOv({ ...(r.overrides.templates ?? {}) });
      setMaxProjects(r.overrides.limits.maxProjects == null ? '' : String(r.overrides.limits.maxProjects));
      setMaxStorage(r.overrides.limits.maxStorageMB == null ? '' : String(r.overrides.limits.maxStorageMB));
      setAiMonth(r.overrides.limits.aiPerMonth == null ? '' : String(r.overrides.limits.aiPerMonth));
    }).catch((e: Error) => setErr(e.message));
  }, [user.id, isAdmin]);

  const [noteAt, setNoteAt] = useState('');
  const flash = (m: string, at = '') => { setNote(m); setNoteAt(at); setTimeout(() => setNote(''), 2200); };
  const lock = useLock();
  const run = (key: string, fn: () => Promise<void>, done?: string) => lock(async () => {
    setBusy(key); setErr('');
    try { await fn(); if (done) flash(done, key); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });

  const saveOverrides = () => run('ov', async () => {
    await C.adminSaveUserSettings(user.id, {
      features: off,
      shapes: shapesOv,
      templates: templatesOv,
      limits: {
        maxProjects: maxProjects.trim() === '' ? null : Math.max(0, +maxProjects || 0),
        maxStorageMB: maxStorage.trim() === '' ? null : Math.max(0, +maxStorage || 0),
        aiPerMonth: aiMonth.trim() === '' ? null : Math.max(0, +aiMonth || 0),
      },
    });
    onChanged();
  }, t('Saved'));

  if (isAdmin && err && !info) return <div className="au-body"><p className="err" role="alert">{err}</p></div>;
  if (isAdmin && !info) return <div className="au-body"><Loading /></div>;

  const accountBlock = <>
    {user.guest && <p className="muted small">{t('Guest accounts have no email or password. They upgrade themselves from the Account dialog.')}</p>}
    {!user.guest && <div className="admin-pair admin-account-grid" data-admin-grid="user-account">
      <section className="admin-user-mini-card" data-admin-key="account"><h5>{t('Account')}</h5>
      <label className="afield"><span>{t('Name')}</span><input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
      <label className="afield"><span>{t('Email')}</span><input type="email" value={email} disabled={!isAdmin} title={isAdmin ? undefined : t('Only admins can change email addresses')} onChange={(e) => setEmail(e.target.value)} /></label>
      <div className="acts">
        <button type="button" className="btn sm" disabled={busy !== '' || (name === user.name && email === user.email)}
          onClick={() => run('acct', async () => { await C.adminEditUserFull(user.id, { ...(name !== user.name ? { name } : {}), ...(email !== user.email ? { email } : {}) }); onChanged(); }, t('Saved'))}>
          {busy === 'acct' ? '…' : t('Save account')}</button>
      </div>
      </section><section className="admin-user-mini-card" data-admin-key="password"><h5>{t('Password')}</h5>
      <label className="afield"><span>{t('Set a new password')}</span>
        <input type="password" value={pw} autoComplete="new-password" placeholder={t('At least 8 characters')} onChange={(e) => setPw(e.target.value)} />
        <span className="au-feat"><input type="checkbox" className="pcheck" checked={temp} onChange={(e) => setTemp(e.target.checked)} /><span>{t('Temporary: ask for a new password at the next sign-in')}</span></span></label>
      <div className="acts">
        <button type="button" className="btn sm" disabled={busy !== '' || pw.length < 8}
          onClick={() => run('pw', async () => { await C.adminEditUserFull(user.id, { password: pw, mustChangePassword: temp }); setPw(''); onChanged(); }, temp ? t('Password set — they choose their own at the next sign-in') : t('Password updated — their other sessions are signed out'))}>
          {busy === 'pw' ? '…' : t('Set password')}</button>
        {user.mustChangePassword && <button type="button" className="btn sm" disabled={busy !== ''} onClick={() => run('mcp', async () => { await C.adminEditUserFull(user.id, { mustChangePassword: false }); onChanged(); }, t('Saved'))}>{t('Cancel the password change request')}</button>}
      </div>
      </section>
      {scope !== 'manager' && <section className="admin-user-mini-card" data-admin-key="security">
        <h5>{t('Role & security')}</h5>
        <label className="afield"><span>{t('Role')}</span>
          <Select value={user.role ?? 'user'} disabled={busy !== '' || scope !== 'admin'} aria-label={t('Role')} onChange={(e) => void run('role', async () => { await C.adminEditUserFull(user.id, { role: e.target.value as C.UserRole }); onChanged(); }, t('Saved'))}>
            {ROLES.map((r) => <option key={r} value={r}>{t(ROLE_LABEL[r])}</option>)}
          </Select>
          <small className="muted">{t(ROLE_HINT[user.role ?? 'user'])} {t('Group managers are set in Groups.')}</small></label>
        <div className="acts">
          <span className="muted small">{t('Two-factor')}: <b>{user.twoFactor ? t('On') : t('Off')}</b></span>
          {user.twoFactor && <button type="button" className="btn sm" disabled={busy !== ''} onClick={() => void run('2fa', async () => { await C.adminEditUserFull(user.id, { reset2fa: true }); onChanged(); }, t('Two-factor reset — they can sign in with the password and set it up again'))}>{t('Reset two-factor')}</button>}
        </div>
      </section>}
    </div>}
  </>;

  // A locked account is read-only here: unlock it (Enable) first, then change it.
  const locked = !!user.disabled;
  const lockedNote = locked && <p className="au-locked-note" role="note"><Icon name="lock" size={14} /> {t('This account is locked. Enable it to change its settings.')}</p>;
  // the "Saved" confirmation floats over the panel corner: it must not push the content down
  const toast = note && noteAt !== 'ov' && <p className="ok-note au-toast" role="status"><Icon name="check" size={14} /> {note}</p>;

  if (!isAdmin) return (
    <div className="au-body">
      {err && <p className="err" role="alert">{err}</p>}
      {toast}{lockedNote}
      <div className="au-cols"><section className="au-sec"><fieldset className="au-fieldset" disabled={locked}>{accountBlock}</fieldset></section>
        <section className="au-sec">
          {scope === 'support' ? <>
            <p className="muted small">{t('As support you can lock people, sign them out, set a temporary password and reset two-factor. Features, limits, roles and deletion are up to an admin.')}</p>
            <UserSessions userId={user.id} />
          </> : <p className="muted small">{t('As a group manager you can lock members, rename them and set a new password. Features, limits and deletion are up to an admin.')}</p>}
        </section></div>
    </div>
  );
  const exportData = () => run('export', async () => { downloadBlob(await C.adminUserExport(user.id), `personal-data-${user.email.replace(/[^\w.@-]+/g, '-')}.json`); }, t('Downloaded'));

  return (
    <div className="au-body">
      {err && <p className="err" role="alert">{err}</p>}
      {toast}{lockedNote}
      {readOnly && <p className="au-locked-note" role="note"><Icon name="eye" size={14} /> {t('Read-only: auditors can look, not change.')}</p>}
      <div className="acts va-open"><button type="button" className={'btn sm' + (viewAs ? ' primary' : '')} onClick={() => setViewAs(!viewAs)}><Icon name="eye" size={13} /> {t('See what they get')}</button>
        <span className="muted small">{t('Features, limits and usage after every global, group and personal switch.')}</span></div>
      {viewAs && <ViewAs userId={user.id} onClose={() => setViewAs(false)} />}
      <nav className="admin-user-tabs" aria-label={t('Manage user')}>
        {([['account','Account & security'],['limits','Personal limits'],['features','Features'],['shapes','Shapes'],['templates','Templates'],['sessions','Signed-in devices'],['data','Personal data']] as const).map(([id,label]) => <button key={id} type="button" className={'btn sm' + (tab === id ? ' primary' : '')} aria-pressed={tab === id} onClick={() => setTab(id)}>{t(label)}</button>)}
      </nav>
      <fieldset className="au-fieldset ro-wrap" disabled={readOnly}>
        {tab === 'account' && <section className="au-sec admin-user-tab-card"><fieldset className="au-fieldset" disabled={locked}>{accountBlock}</fieldset></section>}
        {tab === 'limits' && <section className="au-sec admin-user-tab-card"><fieldset className="au-fieldset" disabled={locked}>          <h5>{t('Personal limits')}</h5>
          <p className="muted small">{t('Empty = inherit from groups / the global value.')} · {t('In use')}: {info!.usage.projects} {t('projects')}, {(info!.usage.bytes / 1e6).toFixed(1)} MB</p>
          <label className="afield"><span>{t('Max projects for this user')}</span>
            <input type="number" min={0} value={maxProjects} placeholder={t('inherit')} onChange={(e) => setMaxProjects(e.target.value)} /></label>
          <label className="afield"><span>{t('Storage for this user (MB)')}</span>
            <input type="number" min={0} value={maxStorage} placeholder={t('inherit')} onChange={(e) => setMaxStorage(e.target.value)} /></label>
          <label className="afield"><span>{t('AI requests per month for this user')}</span>
            <input type="number" min={0} value={aiMonth} placeholder={t('inherit')} onChange={(e) => setAiMonth(e.target.value)} />
            <small className="muted">{t('0 = no cap. Saved with the features below.')}</small></label>
</fieldset></section>}
        {tab === 'features' && <section className="au-sec admin-user-tab-card"><fieldset className="au-fieldset" disabled={locked}>          <h5>{t('Features for this user')}</h5>
          {!!info!.groups?.length && <p className="muted small">{t('Groups')}: {info!.groups.map((g) => g.name + (g.isManager ? ' ★' : '')).join(', ')} — {t('their switches are already applied below.')}</p>}
          <p className="muted small">{t('Unchecked = off for this user only. A feature the global tree turns off cannot be enabled here.')}</p>
          <FeatureMatrix inherited={info!.global} off={off} setOff={setOff} />
</fieldset></section>}
        {tab === 'shapes' && <section className="au-sec admin-user-tab-card"><fieldset className="au-fieldset" disabled={locked}>          <h5>{t('Shapes for this user')}</h5>
          <p className="muted small">{t('Inherit = same as their groups / the global Shapes switches. On / Off here wins — On even unlocks shapes that are off for everyone else.')}</p>
          <ShapeOverrides who="user" rules={(info!.shapes as ShapeRules | undefined) ?? ALL_SHAPES_ON} value={shapesOv} onChange={setShapesOv} />
</fieldset></section>}
        {tab === 'templates' && <section className="au-sec admin-user-tab-card"><fieldset className="au-fieldset" disabled={locked}>          <h5>{t('Templates for this user')}</h5>
          <p className="muted small">{t('Inherit = same as their groups / the global template switches. On / Off here wins — On even unlocks templates that are off for everyone else.')}</p>
          <TemplateOverrides who="user" rules={(info!.templates as TemplateRules | undefined) ?? ALL_TEMPLATES_ON} value={templatesOv} onChange={setTemplatesOv} />
</fieldset></section>}
        {tab === 'sessions' && <section className="au-sec admin-user-tab-card"><UserSessions userId={user.id} /></section>}
        {tab === 'data' && <section className="au-sec admin-user-tab-card">          <h5>{t('Personal data')}</h5>
          <div className="acts"><button type="button" className="btn sm" disabled={busy !== ''} onClick={() => void exportData()}><Icon name="download" size={13} /> {busy === 'export' ? '…' : t('Download their data')}</button>
            <span className="muted small">{t('Account, projects, devices, activity — one JSON file, for a data request.')}</span></div>
          {!readOnly && <>
            <h5>{t('Danger zone')}</h5>
            {!confirmDel
              ? <button type="button" className="btn sm danger" onClick={() => setConfirmDel(true)}>{t('Delete user…')}</button>
              : <DeleteUser user={user} users={users} onDeleted={onDeleted} onCancel={() => setConfirmDel(false)} />}
          </>}
</section>}
        {['limits','features','shapes','templates'].includes(tab) && <div className="admin-user-save">          <div className="acts">
            <button type="button" className="btn sm primary" disabled={busy !== '' || locked} onClick={() => void saveOverrides()}>{busy === 'ov' ? '…' : t('Save user features, shapes & limits')}</button>
            {note && noteAt === 'ov' && <span className="ok-note" role="status"><Icon name="check" size={14} /> {note}</span>}
          </div>
</div>}
      </fieldset>
    </div>
  );
}

/** Feature checkboxes for a user or a group: inherited = what is allowed above this level. */
/** Global-only switches (mirror of the server's GLOBAL_ONLY_FEATURES): hidden from per-user/group matrices. */
export const GLOBAL_ONLY = new Set(['signup', 'guests', 'oauth', 'passwordReset', 'emailVerification']);

export function FeatureMatrix({ inherited, off, setOff }: { inherited: Record<string, boolean>; off: Record<string, boolean>; setOff: (f: (o: Record<string, boolean>) => Record<string, boolean>) => void }) {
  return (
    <div className="au-feats">
      {TREE.map((g) => (
        <div key={g.key} className="au-fgroup">
          <b className="muted small">{t(g.label)}</b>
          {g.key === 'account' && <small className="muted au-note">{t('Sign-up, guest, provider sign-in, password reset and email verification apply to the whole server — set them in Features.')}</small>}
          {g.children.filter((ch) => !GLOBAL_ONLY.has(ch.key)).map((ch) => {
            const above = inherited[ch.key] !== false;
            const allowed = above && off[ch.key] !== false;
            return (
              <label key={ch.key} className={'au-feat' + (above ? '' : ' g-off')}>
                <input type="checkbox" className="pcheck" disabled={!above} checked={allowed}
                  onChange={(e) => setOff((o) => { const n = { ...o }; if (e.target.checked) delete n[ch.key]; else n[ch.key] = false; return n; })} />
                <span>{t(ch.label)}{!above && <small className="muted"> · {t('off above')}</small>}</span>
              </label>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function SubSec({ title, hint, children, grid = true }: { title: string; hint?: string; children: ReactNode; grid?: boolean }) {
  return (
    <section className="ag asub" data-admin-key={title}>
      <header className="ag-head">
        <div className="ag-title"><b>{title}</b>{hint && <span className="muted small">{hint}</span>}</div>
      </header>
      <div className={grid ? 'asub-body' : 'asub-body plain'}>{children}</div>
    </section>
  );
}
