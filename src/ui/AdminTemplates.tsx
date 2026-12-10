import { useSearchResults } from './admin/AdminLazy';
/** Admin → Templates: which built-in templates people may start from.
 *
 *  TemplatesSection  — global: a master switch for every built-in template, one per category and one
 *                      per template (a template is offered only when all three are on). The Templates
 *                      feature switch (Features → Editing) stays above all of them.
 *  TemplateOverrides — per user / per user-group: each key follows the level above ("Inherit") or is
 *                      forced on / off. On works even for templates that are off for everyone else. */
import { useMemo, useState } from 'react';
import { t } from '../i18n';
import { categoryKey, TEMPLATE_CATALOG, TEMPLATE_CATEGORIES, templateFilter, templateKey, type TemplateEntry, type TemplateRules } from '../core/templateAccess';
import { templatePreview } from './Dialogs';
import { TriSwitch } from './AdminShapes';
import { useEditor } from '../state/store';
import { Chevron, Icon } from './Icon';

export interface GlobalTemplates { enabled: boolean; off: string[] }

const BY_CAT = TEMPLATE_CATEGORIES.map(([c, label]) => [c, label, TEMPLATE_CATALOG.filter((x) => x.category === c)] as const).filter(([, , l]) => l.length);
const matches = (x: TemplateEntry, needle: string) => !needle || (x.name + ' ' + t(x.name) + ' ' + x.id + ' ' + x.description + ' ' + x.category).toLowerCase().includes(needle);

function Preview({ x }: { x: TemplateEntry }) {
  const doc = useEditor((s) => s.doc);
  const url = useMemo(() => (x.category === 'database' ? null : templatePreview(x.id, doc)), [x, doc]);
  return <span className="tsw-thumb admin-template-preview">{url ? <img src={url} alt="" loading="lazy" /> : <Icon name="database" size={22} />}</span>;
}

/** small picture of a template for the per-user / per-group lists */
function MiniPreview({ x }: { x: TemplateEntry }) {
  const doc = useEditor((s) => s.doc);
  const url = useMemo(() => (x.category === 'database' ? null : templatePreview(x.id, doc)), [x, doc]);
  return url ? <img src={url} alt="" loading="lazy" /> : <Icon name="database" size={16} />;
}

/* ------------------------------------------------------------------ global */
export function TemplatesSection({ templates, patch, featureOn, turnFeatureOn }: {
  templates: GlobalTemplates; patch: (fn: (s: GlobalTemplates) => void) => void; featureOn: boolean; turnFeatureOn: () => void;
}) {
  const [q, setQ] = useState('');
  const resultRef = useSearchResults(q);
  const off = useMemo(() => new Set(templates.off), [templates.off]);
  const ok = useMemo(() => templateFilter({ enabled: templates.enabled, off: templates.off }), [templates.enabled, templates.off]);
  const needle = q.trim().toLowerCase();
  const onCount = TEMPLATE_CATALOG.filter((x) => ok(x.id)).length;
  const setOff = (keys: string[], isOff: boolean) => patch((s) => {
    const next = new Set(s.off);
    for (const k of keys) { if (isOff) next.add(k); else next.delete(k); }
    s.off = [...next].sort();
  });
  const shown = BY_CAT.map(([c, label, list]) => [c, label, list, list.filter((x) => matches(x, needle))] as const).filter(([, , , l]) => l.length);

  return <div className="asec">
    <h3>{t('Templates')}</h3>
    <p className="muted small">{t('Which built-in templates people can start from (Templates dialog, page tab and new projects). A template is offered only when the master switch, its category and the template itself are all on. Users and groups can be given their own switches under Users / Groups. Pages already made from a template stay as they are.')}</p>
    {!featureOn && <p className="tsw-warn" role="note"><Icon name="lock" size={14} /> {t('The Templates feature is off (Features → Editing): nobody sees any template, whatever is switched on here.')}
      <button type="button" className="btn sm" onClick={turnFeatureOn}>{t('Turn the Templates feature on')}</button></p>}

    <section className={'ag shp-master' + (templates.enabled ? '' : ' off')}>
      <header className="ag-head">
        <label className="pswitch" title={t('All built-in templates')}>
          <input type="checkbox" checked={templates.enabled} aria-label={t('All built-in templates')} onChange={(e) => patch((s) => { s.enabled = e.target.checked; })} />
          <span className="knob" aria-hidden="true" />
        </label>
        <div className="ag-title"><b>{t('All built-in templates')}</b>
          <span className="muted small">{templates.enabled ? t('On — the switches below decide each category and template.') : t('Off — nobody can use a built-in template, unless a user or group is switched on for them.')}</span></div>
        <span className="ag-count muted small"><b className="shp-num">{onCount}</b>/{TEMPLATE_CATALOG.length} {t('on')}</span>
      </header>
      <div className="shp-tools">
        <input className="admin-search inline" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Find a template…')} aria-label={t('Find a template…')} />
        <button type="button" className="btn sm" disabled={!templates.off.length && templates.enabled} onClick={() => patch((s) => { s.enabled = true; s.off = []; })}>{t('Turn everything on')}</button>
        <button type="button" className="btn sm" onClick={() => setOff(BY_CAT.map(([c]) => categoryKey(c)), true)}>{t('Turn every category off')}</button>
      </div>
    </section>

    <div ref={resultRef} className="admin-catalog-results admin-search-results"><div className="ag-grid tsw-grid">
      {shown.map(([c, label, all, list]) => {
        const cOn = !off.has(categoryKey(c));
        const active = cOn && templates.enabled ? all.filter((x) => !off.has(templateKey(x.id))).length : 0;
        return <section key={c} data-admin-key={c} className={'ag' + (cOn && templates.enabled ? '' : ' off')}>
          <header className="ag-head">
            <label className="pswitch">
              <input type="checkbox" checked={cOn} disabled={!templates.enabled} aria-label={t(label)} onChange={(e) => setOff([categoryKey(c)], !e.target.checked)} />
              <span className="knob" aria-hidden="true" />
            </label>
            <div className="ag-title"><b>{t(label)}</b><span className="muted small">{all.length} {t('templates')}</span></div>
            <span className="ag-count muted small">{active}/{all.length} {t('on')}</span>
          </header>
          <div className="tsw-kids">
            {list.map((x) => {
              const xOn = !off.has(templateKey(x.id));
              return <label key={x.id} className={'tsw-kid' + (xOn ? '' : ' is-off')} title={t(x.description)}>
                <input type="checkbox" className="pcheck" checked={xOn} disabled={!cOn || !templates.enabled} onChange={(e) => setOff([templateKey(x.id)], !e.target.checked)} />
                <Preview x={x} />
                <span className="tsw-name">{t(x.name)}</span>
              </label>;
            })}
          </div>
        </section>;
      })}
      {!shown.length && <p className="muted small admin-search-empty" role="status">{t('No matches.')}</p>}
    </div></div>
  </div>;
}

/* --------------------------------------------------------- per user / group */
type Tri = boolean | undefined;

/** `rules` = what applies above this level (global switches, and for a user: their groups). */
export function TemplateOverrides({ rules, value, onChange, who }: {
  rules: TemplateRules; value: Record<string, boolean>; onChange: (next: Record<string, boolean>) => void; who: 'user' | 'group';
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const above = useMemo(() => templateFilter(rules), [rules]);
  const withMine = useMemo(() => templateFilter({ ...rules, layers: [...(rules.layers ?? []), value] }), [rules, value]);
  const set = (key: string, v: Tri) => { const n = { ...value }; if (v === undefined) delete n[key]; else n[key] = v; onChange(n); };
  const total = TEMPLATE_CATALOG.filter((x) => withMine(x.id)).length;
  const custom = Object.keys(value).length;
  return <div className="shp-ov">
    <div className="shp-ov-head">
      <span><b>{total}</b>/{TEMPLATE_CATALOG.length} {who === 'user' ? t('templates this user can use') : t('templates members can use')}</span>
      {custom > 0 && <button type="button" className="link" onClick={() => onChange({})}>{t('Clear all {n} switches', { n: custom })}</button>}
    </div>
    <div className="shp-ov-list">
      <div className="shp-ov-row all">
        <span className="shp-ov-name"><span className="shp-ov-ico all"><Icon name="grid" size={16} /></span><b>{t('All templates')}</b></span>
        <TriSwitch label={t('All templates')} value={value['*']} inherited={TEMPLATE_CATALOG.some((x) => above(x.id))} onChange={(v) => set('*', v)} />
      </div>
      {BY_CAT.map(([c, label, all]) => {
        const n = all.filter((x) => withMine(x.id)).length;
        const own = all.filter((x) => templateKey(x.id) in value).length;
        const expanded = !!open[c];
        return <div key={c} className={'shp-ov-group' + (expanded ? ' open' : '')}>
          <div className="shp-ov-row">
            <button type="button" className="shp-ov-name" aria-expanded={expanded} onClick={() => setOpen((o) => ({ ...o, [c]: !o[c] }))}>
              <Chevron open={expanded} /><b>{t(label)}</b>
              <small className={'muted' + (n === 0 ? ' none' : '')}>{n}/{all.length}{own ? ' · ' + t('{n} set one by one', { n: own }) : ''}</small>
            </button>
            <TriSwitch label={t(label)} value={value[categoryKey(c)]} inherited={value['*'] ?? all.some((x) => above(x.id))} onChange={(v) => set(categoryKey(c), v)} />
          </div>
          {expanded && <div className="shp-ov-kids">
            {all.map((x) => <div key={x.id} className={'shp-ov-row kid' + (withMine(x.id) ? '' : ' is-off')}>
              <span className="shp-ov-name" title={t(x.description)}>
                <span className="shp-ov-ico admin-template-preview admin-template-mini"><MiniPreview x={x} /><i className={withMine(x.id) ? 'dot-on' : 'dot-off'} aria-hidden="true" /></span><span className="admin-template-name">{t(x.name)}</span></span>
              <TriSwitch label={t(x.name)} value={value[templateKey(x.id)]} inherited={value[categoryKey(c)] ?? value['*'] ?? above(x.id)} onChange={(v) => set(templateKey(x.id), v)} />
            </div>)}
          </div>}
        </div>;
      })}
    </div>
  </div>;
}
