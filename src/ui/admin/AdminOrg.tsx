import { Loading } from '../Loading';
import { useAdminRevision } from './useAdminLive';
/** Admin → Templates & libraries: publish a page as an organisation template, or a shape library
 *  (from this project or a .drawio/.xml/.json library file), for everyone or for chosen user groups.
 *  Users find them first in "New page from template" and as "Org" sections in the shape library. */
import { ProgressiveItems } from './AdminLazy';
import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { assetsFor } from '../../state/actions';
import { useEditor } from '../../state/store';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { fmtBytes, fmtDate, useLock } from './shared';

function GroupPicker({ groups, value, onChange }: { groups: C.AdminGroupSummary[]; value: string[]; onChange(v: string[]): void }) {
  return <div className="org-groups">
    <label className="au-feat"><input type="checkbox" className="pcheck" checked={!value.length} onChange={() => onChange([])} /><span>{t('Everyone (all signed-in accounts)')}</span></label>
    {groups.map((g) => <label key={g.id} className="au-feat"><input type="checkbox" className="pcheck" checked={value.includes(g.id)}
      onChange={(e) => onChange(e.target.checked ? [...value, g.id] : value.filter((x) => x !== g.id))} /><span>{g.name} <small className="muted">{g.members} {t('members')}</small></span></label>)}
    {!groups.length && <small className="muted">{t('Create user groups (Groups) to publish for some people only.')}</small>}
  </div>;
}

export function OrgAssetsSection() {
  const [list, setList] = useState<C.AdminOrgAsset[] | null>(null);
  const [groups, setGroups] = useState<C.AdminGroupSummary[]>([]);
  const [err, setErr] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ name: string; description: string; groupIds: string[] }>({ name: '', description: '', groupIds: [] });
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  // publishing
  const doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId);
  const [kind, setKind] = useState<'template' | 'library'>('template');
  const [srcPage, setSrcPage] = useState(pageId);
  const [srcLib, setSrcLib] = useState(doc.libraries.find((l) => l.items.length)?.id ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [form, setForm] = useState<{ name: string; description: string; groupIds: string[] }>({ name: '', description: '', groupIds: [] });
  const lock = useLock();
  const revision = useAdminRevision('org','groups');
  const reload = () => Promise.all([C.adminOrgAssets(), C.adminGroups()]).then(([a, g]) => { setList(a); setGroups(g); }).catch((e: Error) => setErr(e.message));
  useEffect(() => { void reload(); }, [revision]);
  const flash = (m: string) => { setNote(m); setTimeout(() => setNote(''), 2500); };
  const groupName = (id: string) => groups.find((g) => g.id === id)?.name ?? '?';

  const publish = () => lock(async () => {
    setBusy('pub'); setErr('');
    try {
      let data: unknown;
      if (kind === 'template') {
        const page = doc.pages.find((p) => p.id === srcPage); if (!page) throw new Error(t('Pick a page'));
        if (!page.nodes.length) throw new Error(t('That page is empty'));
        data = { page, assets: assetsFor(page.nodes, doc) };
      } else if (file) {
        const { parseLibrary, thumbFor } = await import('../../core/io/library');
        const assets: typeof doc.assets = {};
        const lib = await parseLibrary(await file.text(), file.name, assets);
        data = { items: lib.items.map((it) => ({ ...it, thumb: it.thumb ?? thumbFor({ ...doc, assets: { ...doc.assets, ...assets } }, it) })), assets };
      } else {
        const lib = doc.libraries.find((l) => l.id === srcLib); if (!lib || !lib.items.length) throw new Error(t('Pick a library with items'));
        data = { items: lib.items, assets: assetsFor(lib.items.flatMap((i) => i.nodes), doc) };
      }
      const name = form.name.trim() || (kind === 'template' ? doc.pages.find((p) => p.id === srcPage)?.name : file?.name.replace(/\.[^.]+$/, '') ?? doc.libraries.find((l) => l.id === srcLib)?.name) || t('Untitled');
      await C.adminCreateOrgAsset({ kind, name, description: form.description.trim(), data, groupIds: form.groupIds });
      setForm({ name: '', description: '', groupIds: [] }); setFile(null);
      await reload(); flash(t('Published'));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  const saveEdit = (id: string) => lock(async () => {
    setBusy('edit'); setErr('');
    try { await C.adminUpdateOrgAsset(id, draft); setEditing(null); await reload(); flash(t('Saved')); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  const remove = (id: string) => lock(async () => {
    setBusy('del'); setErr('');
    try { await C.adminDeleteOrgAsset(id); setConfirmDel(null); await reload(); flash(t('Deleted')); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });

  return <div className="asec admin-org-grid">
    <h3>{t('Templates & libraries')}</h3>
    <p className="muted small">{t('Publish pages as organisation templates and shape sets as organisation libraries. People see them first in “New page from template” and as “Org” sections in the shape library — everyone, or only the user groups you pick. Changes reach open tabs right away.')}</p>
    {err && <p className="err" role="alert">{err}</p>}
    {note && <p className="ok-note" role="status"><Icon name="check" size={14} /> {note}</p>}

    <section className="ag asub org-pub">
      <header className="ag-head"><div className="ag-title"><b>{t('Publish')}</b><span className="muted small">{t('from the project open in the editor, or from a library file')}</span></div></header>
      <div className="asub-body plain">
        <div className="seg org-kind" role="radiogroup">
          <button type="button" role="radio" aria-checked={kind === 'template'} className={kind === 'template' ? 'on' : ''} onClick={() => setKind('template')}>{t('Template (a page)')}</button>
          <button type="button" role="radio" aria-checked={kind === 'library'} className={kind === 'library' ? 'on' : ''} onClick={() => setKind('library')}>{t('Shape library')}</button>
        </div>
        {kind === 'template' ? <label className="afield"><span>{t('Page')}</span>
          <Select value={srcPage} aria-label={t('Page')} onChange={(e) => setSrcPage(e.target.value)}>{doc.pages.map((p, i) => <option key={p.id} value={p.id}>{i + 1}. {p.name} · {p.nodes.length} {t('shapes')}</option>)}</Select></label>
          : <>
            <label className="afield"><span>{t('Library from this project')}</span>
              <Select value={file ? '' : srcLib} disabled={!!file} aria-label={t('Library from this project')} onChange={(e) => setSrcLib(e.target.value)}>
                <option value="">—</option>
                {doc.libraries.filter((l) => l.items.length).map((l) => <option key={l.id} value={l.id}>{l.id === 'scratchpad' ? t('Scratchpad') : l.name} · {l.items.length}</option>)}
              </Select></label>
            <label className="afield"><span>{t('…or a library file (.xml, .drawiolib, .json)')}</span>
              <input type="file" accept=".json,.xml,.drawiolib,.mxlibrary" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
          </>}
        <label className="afield"><span>{t('Name')}</span><input value={form.name} maxLength={80} placeholder={t('e.g. Loan process (standard)')} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label className={'afield' + (kind === 'template' ? ' org-wide' : '')}><span>{t('Description')}</span><input value={form.description} maxLength={300} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
        <div className="org-who org-wide"><span>{t('Who sees it')}</span>
          <GroupPicker groups={groups} value={form.groupIds} onChange={(groupIds) => setForm({ ...form, groupIds })} /></div>
        <div className="acts org-wide"><button type="button" className="btn sm primary" disabled={busy !== ''} onClick={() => void publish()}>{busy === 'pub' ? '…' : t('Publish')}</button></div>
      </div>
    </section>

    {!list ? <Loading rows={4} /> : !list.length ? <p className="muted small">{t('Nothing published yet.')}</p> : <div className="plist admin-users">
      <ProgressiveItems items={list} render={(a) => <div key={a.id} className={'au' + (editing === a.id ? ' open' : '')}>
        <div className="prow">
          <div className="pmain static">
            <b><span className={'tagchip ' + (a.kind === 'template' ? 'ok' : '')}>{a.kind === 'template' ? t('Template') : t('Library')}</span> {a.name}
              {(a.groupIds.length ? a.groupIds.map(groupName) : [t('Everyone')]).map((g) => <span key={g} className="tagchip">{g}</span>)}</b>
            <span className="muted small">{a.description ? a.description + ' · ' : ''}{a.items} {a.kind === 'template' ? t('shapes') : t('items')} · {fmtBytes(a.bytes)} · {t('updated')} {fmtDate(a.updatedAt)}</span>
          </div>
          <button type="button" className={'btn sm' + (editing === a.id ? ' primary' : '')} onClick={() => { setEditing(editing === a.id ? null : a.id); setDraft({ name: a.name, description: a.description, groupIds: a.groupIds }); }}>{editing === a.id ? t('Close') : t('Edit')}</button>
          {confirmDel === a.id
            ? <><button type="button" className="btn sm danger" disabled={busy !== ''} onClick={() => void remove(a.id)}>{t('Delete for good')}</button><button type="button" className="btn sm" onClick={() => setConfirmDel(null)}>{t('Cancel')}</button></>
            : <button type="button" className="btn sm danger" onClick={() => setConfirmDel(a.id)}>{t('Delete…')}</button>}
        </div>
        {editing === a.id && <div className="au-body">
          <label className="afield"><span>{t('Name')}</span><input value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className="afield"><span>{t('Description')}</span><input value={draft.description} maxLength={300} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
          <div className="org-who"><span>{t('Who sees it')}</span>
            <GroupPicker groups={groups} value={draft.groupIds} onChange={(groupIds) => setDraft({ ...draft, groupIds })} /></div>
          <div className="acts"><button type="button" className="btn sm primary" disabled={busy !== '' || !draft.name.trim()} onClick={() => void saveEdit(a.id)}>{busy === 'edit' ? '…' : t('Save')}</button></div>
        </div>}
      </div>} />
    </div>}
  </div>;
}
