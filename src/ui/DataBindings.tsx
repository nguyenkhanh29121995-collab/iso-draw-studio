import { Select } from './Select';
import { t } from '../i18n';
import { liveKey, liveSnapshot, validLiveUrl } from '../state/liveData';
import { useState } from 'react';
import { bindingValue, EDGE_TARGETS, NODE_TARGETS, type BindingTarget, type DataBinding } from '../core/bindings';
import { command, editDoc } from '../core/history';
import { isPageFullyLocked } from '../core/layerLock';
import { parseCsv } from '../core/csv';
import { updateEdges, updateNodes } from '../core/ops';
import type { DiagramEdge, DiagramNode } from '../core/types';
import * as A from '../state/actions';
import { currentPage, useEditor } from '../state/store';
import { Section } from './controls';

const SAMPLE = JSON.stringify({
  showcase: { applications: '15,900', approvalRate: '74.2%', active: true },
  loan: { risk_score: 642, risk_tier: 'B', pd: 3.8, ltv: 76, health: 'ok', load: 72, colour: '#ffc9bc', flow: 1.5 }
}, null, 2);

export function LiveDataSource() {
  const doc = useEditor((s) => s.doc);
  const live = useEditor((s) => s.liveData);
  const readOnly = useEditor((s) => s.readOnly || isPageFullyLocked(currentPage(s)));
  const source = doc.liveSource;
  const current = source && live?.key === liveKey(doc.id, source.url) ? live : undefined;
  const [error, setError] = useState('');
  const update = (next: typeof source) => useEditor.getState().run(command('Configure live data', (doc) => editDoc(doc, (draft) => { draft.liveSource = next; })));
  return <Section title={t('Live data source')} defaultOpen={false}>
    <form key={JSON.stringify(source)} onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const url = String(form.get('url') ?? '').trim();
      if (!validLiveUrl(url)) { setError('Enter an HTTPS JSON endpoint, or an HTTP localhost URL.'); return; }
      setError('');
      update({ url, seconds: Number(form.get('seconds')), enabled: true });
    }}>
      <p className="muted small">{t('Public JSON endpoint with browser CORS access. Local snapshot is used until the first refresh succeeds.')}</p>
      <label className="field"><span>JSON URL</span><input name="url" type="url" required readOnly={readOnly} defaultValue={source?.url} /></label>
      <label className="field"><span>{t('Refresh interval (seconds)')}</span><input name="seconds" type="number" required min={5} max={3600} readOnly={readOnly} defaultValue={source?.seconds ?? 15} /></label>
      <div className="acts"><button className="btn" disabled={readOnly}>{t('Start live refresh')}</button>
        {source?.enabled && <button type="button" className="btn" disabled={readOnly} onClick={() => update({ ...source, enabled: false })}>{t('Stop live refresh')}</button>}</div>
      {error && <p role="alert">{error}</p>}
    </form>
    {source?.enabled && <p role="status">{current?.state === 'error' ? `${current.snapshot ? t('Stale data') : t('Using local snapshot')} · ${current.error}` : current?.state === 'ready' && current.updatedAt ? `Live · refreshed ${new Date(current.updatedAt).toLocaleTimeString()}` : 'Connecting…'}</p>}
  </Section>;
}

export function DataSource() {
  const doc = useEditor((s) => s.doc);
  const source = doc.dataSnapshot;
  const live = useEditor(liveSnapshot);
  const effective = live ?? source;
  const readOnly = useEditor((s) => s.readOnly || isPageFullyLocked(currentPage(s)));
  const used = doc.pages.flatMap((page) => [...page.nodes, ...page.edges].flatMap((item) =>
    Object.entries(item.bindings ?? {}).flatMap(([target, binding]) => binding ? [{ page, item, target: target as BindingTarget, binding }] : [])));
  const [draft, setDraft] = useState<string>();
  const [format, setFormat] = useState('json');
  const [error, setError] = useState('');
  const save = (value: object | undefined) => {
    useEditor.getState().run(command('Update data snapshot', (doc) => editDoc(doc, (next) => { next.dataSnapshot = value; })));
    setDraft(undefined);
    setError('');
  };
  const apply = () => {
    try {
      const input = draft ?? JSON.stringify(source ?? {}, null, 2);
      let value: unknown;
      if (format === 'csv') {
        const [headers, ...rows] = parseCsv(input);
        if (!headers?.length || headers.some((name) => !name) || new Set(headers).size !== headers.length || rows.some((row) => row.length !== headers.length)) {
          throw new Error('CSV needs unique column names and matching field counts.');
        }
        value = { rows: rows.map((row) => Object.fromEntries(headers.map((name, i) => [name, row[i]]))) };
      } else value = JSON.parse(input);
      if (!value || typeof value !== 'object') throw new Error('Enter a JSON object or array.');
      save(value);
      setFormat('json');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid data.');
    }
  };
  return <Section title={`Project data snapshot · ${used.length} linked`} defaultOpen>
    <p className="muted small">This is project data, shared by all pages. A shape changes only when its Data tab binds a field (for example, <code>showcase.applications</code>) to its title, colour or meter. The original shape value remains unchanged.</p>
    <label className="field"><span>{t('Source format')}</span><Select disabled={readOnly} value={format} onChange={(e) => {
      setFormat(e.target.value);
      if (e.target.value === 'csv' && draft === undefined) setDraft('');
    }}><option value="json">JSON</option><option value="csv">CSV</option></Select></label>
    <label className="field"><span>{t('Snapshot data')}</span><textarea rows={7} spellCheck={false} readOnly={readOnly} value={draft ?? (source ? JSON.stringify(source, null, 2) : '')} onChange={(e) => { setDraft(e.target.value); setError(''); }} /></label>
    {error && <p role="alert">{error}</p>}
    <div className="acts">
      <button type="button" className="btn" disabled={readOnly} onClick={apply}>{t('Apply snapshot')}</button>
      <button type="button" className="btn" disabled={readOnly} onClick={() => { setFormat('json'); save(JSON.parse(SAMPLE) as object); }}>{t('Load Loan sample')}</button>
      {source && <button type="button" className="btn" disabled={readOnly} onClick={() => { save(undefined); setFormat('json'); }}>{t('Clear snapshot')}</button>}
    </div>
    <div className="card" aria-label={t('Snapshot usage')}>
      <strong>{live ? 'Live data active' : source ? 'Snapshot active' : 'No snapshot'} · {used.length} binding{used.length === 1 ? '' : 's'}</strong>
      {!used.length ? <p className="muted small">{t('Select a shape → Data → Data Bindings to connect a snapshot field. The Loan sample changes the Loan Origination KPI cards when their bindings are present.')}</p>
        : used.map(({ page, item, target, binding }) => {
          const result = bindingValue(effective, target, binding);
          return <button key={`${page.id}-${item.id}-${target}`} type="button" className="btn" style={{ display: 'block', width: '100%', textAlign: 'left', marginTop: 5 }} onClick={() => {
            const state = useEditor.getState(); state.setPage(page.id); state.select([item.id]); state.set({ inspectorTab: 'data' });
            setTimeout(() => { const point = A.env.renderer?.midpointOf(item.id); if (point) A.env.renderer?.focus(point); }, 30);
          }}>{page.name} / {'text' in item ? item.text.title : item.label || 'Connector'} · {target} ← {binding.path}: <b>{String(result.value ?? 'no value')}</b>{result.warning ? ` (${result.warning})` : ''}</button>;
        })}
    </div>
    {format === 'csv' && <p className="muted small">{t('Use paths such as ')}<code>rows.0.risk_score</code>.</p>}
  </Section>;
}

export function BindingsEditor({ item }: { item: DiagramNode | DiagramEdge }) {
  const source = useEditor((s) => liveSnapshot(s) ?? s.doc.dataSnapshot);
  const readOnly = useEditor((s) => s.readOnly || isPageFullyLocked(currentPage(s)));
  const isEdge = 'source' in item;
  const targets = Object.entries(isEdge ? EDGE_TARGETS : NODE_TARGETS) as [BindingTarget, string][];
  const available = targets.filter(([key]) => !item.bindings?.[key]);
  const [selected, setSelected] = useState<BindingTarget | 'property'>();
  const [property, setProperty] = useState('');
  const [propertyForm, setPropertyForm] = useState(0);
  const propertyKey = `property.${property.trim()}` as const;
  const propertyValid = /^[A-Za-z_][\w.-]{0,40}$/.test(property.trim()) && !item.bindings?.[propertyKey];
  const target = selected === 'property' && !isEdge ? 'property' : available.some(([key]) => key === selected) ? selected : available[0]?.[0] ?? (isEdge ? undefined : 'property');
  const existingTargets = [
    ...targets,
    ...(!isEdge ? Object.keys(item.bindings ?? {}).filter((key) => key.startsWith('property.')).map((key): [BindingTarget, string] => [key as BindingTarget, `%${key.slice('property.'.length)}%`]) : [])
  ];
  const save = (key: BindingTarget, binding?: DataBinding) => {
    const state = useEditor.getState();
    const change = (current: DiagramNode | DiagramEdge) => {
      const bindings = { ...current.bindings };
      if (binding) bindings[key] = binding;
      else delete bindings[key];
      current.bindings = Object.keys(bindings).length ? bindings : undefined;
    };
    state.run(isEdge ? updateEdges(state.pageId, [item.id], change, 'Edit data binding') : updateNodes(state.pageId, [item.id], change, 'Edit data binding'));
  };
  return <Section title={t('Data Bindings')}>
    {!source && <p className="muted small">{t('Add a project data snapshot to resolve paths.')}</p>}
    {existingTargets.map(([key, label]) => {
      const binding = item.bindings?.[key];
      return binding && <BindingForm key={JSON.stringify([key, binding])} label={label} target={key} source={source} binding={binding} disabled={readOnly} onSave={(value) => save(key, value)} onRemove={() => save(key)} />;
    })}
    {target && !readOnly && <>
      <label className="field"><span>{t('Bind to')}</span><Select value={target} onChange={(e) => setSelected(e.target.value as BindingTarget | 'property')}>
        {available.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        {!isEdge && <option value="property">{t('Label property (%key%)')}</option>}
      </Select></label>
      {target === 'property' ? <>
        <label className="field"><span>{t('Property name')}</span><input placeholder="riskScore" value={property} onChange={(e) => setProperty(e.target.value)} /></label>
        <p className="muted small">{t('Use ')}<code>%{property.trim() || 'riskScore'}%</code> in the shape title or subtitle.</p>
        <BindingForm key={propertyForm} label="Label property" target={propertyKey} source={source} invalid={!propertyValid} onSave={(value) => { save(propertyKey, value); setProperty(''); setPropertyForm((value) => value + 1); }} />
      </> : <BindingForm key={target} label={targets.find(([key]) => target === key)![1]} target={target} source={source} onSave={(value) => save(target, value)} />}
    </>}
  </Section>;
}

function BindingForm({ label, target, source, binding, disabled, invalid, onSave, onRemove }: {
  label: string; target: BindingTarget; source: unknown; binding?: DataBinding; disabled?: boolean; invalid?: boolean;
  onSave: (value: DataBinding) => void; onRemove?: () => void;
}) {
  const [path, setPath] = useState(binding?.path ?? '');
  const [fallback, setFallback] = useState(binding?.fallback ?? '');
  const [limit, setLimit] = useState(binding?.warnAbove?.toString() ?? '');
  const warnAbove = limit.trim() ? Number(limit) : undefined;
  const draft = { path: path.trim(), fallback: fallback || undefined, warnAbove };
  const canSave = draft.path && !disabled && !invalid && (warnAbove === undefined || Number.isFinite(warnAbove));
  const preview = bindingValue(source, target, draft);
  return <form className="card" onSubmit={(e) => { e.preventDefault(); if (canSave) onSave(draft); }}>
    {binding && <strong>{label}</strong>}
    <label className="field"><span>{t('Data path')}</span><input placeholder="loan.risk_score" readOnly={disabled} value={path} onChange={(e) => setPath(e.target.value)} /></label>
    <label className="field"><span>{t('Fallback')}</span><input readOnly={disabled} value={fallback} onChange={(e) => setFallback(e.target.value)} /></label>
    <label className="field"><span>{t('Warn above (optional)')}</span><input type="number" step="any" readOnly={disabled} value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
    {draft.path && <p className="muted small" aria-live="polite">{preview.warning && `${preview.warning}. `}{preview.value === undefined ? 'Using the original property.' : `Preview: ${preview.value}`}</p>}
    <div className="acts">
      <button className="btn" disabled={!canSave}>{binding ? t('Save binding') : t('Add binding')}</button>
      {onRemove && <button type="button" className="btn" disabled={disabled} onClick={onRemove}>{t('Remove binding')}</button>}
    </div>
  </form>;
}

