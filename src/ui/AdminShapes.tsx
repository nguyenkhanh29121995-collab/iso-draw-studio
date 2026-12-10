/** Admin → Shapes: which built-in library shapes people may add.
 *
 *  ShapesSection  — the global switches: one master switch for the whole library, one per library
 *                   group and one per shape (a shape is offered only when all three are on).
 *  ShapeOverrides — per user / per user-group: every key can follow the level above ("Inherit"),
 *                   or be forced on or off. Forcing on works even for shapes that are off for
 *                   everyone else, so one team can get a set nobody else sees. */
import { ProgressiveItems, useSearchResults } from './admin/AdminLazy';
import { useMemo, useState } from 'react';
import { t } from '../i18n';
import { SHAPE_GROUPS, SHAPES, type ShapeDef } from '../core/shapes';
import { groupKey, shapeFilter, shapeKey, type ShapeRules } from '../core/shapeAccess';
import { Chevron, Icon, ShapeThumb } from './Icon';

export interface GlobalShapes { enabled: boolean; off: string[] }

const BY_GROUP: [string, ShapeDef[]][] = SHAPE_GROUPS.map((g) => [g, SHAPES.filter((d) => d.group === g)]);
const matches = (d: ShapeDef, needle: string) =>
  !needle || (d.name + ' ' + t(d.name) + ' ' + d.type + ' ' + d.group + ' ' + t(d.group)).toLowerCase().includes(needle);

/* ------------------------------------------------------------------ global */
export function ShapesSection({ shapes, patch }: { shapes: GlobalShapes; patch: (fn: (s: GlobalShapes) => void) => void }) {
  const [q, setQ] = useState('');
  const resultRef = useSearchResults(q);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const off = useMemo(() => new Set(shapes.off), [shapes.off]);
  const ok = useMemo(() => shapeFilter({ enabled: shapes.enabled, off: shapes.off }), [shapes.enabled, shapes.off]);
  const needle = q.trim().toLowerCase();
  const onCount = SHAPES.reduce((n, d) => n + (ok(d.type) ? 1 : 0), 0);
  const setOff = (keys: string[], isOff: boolean) => patch((s) => {
    const next = new Set(s.off);
    for (const k of keys) { if (isOff) next.add(k); else next.delete(k); }
    s.off = [...next].sort();
  });
  const groupsShown = BY_GROUP.map(([g, list]) => [g, list.filter((d) => matches(d, needle))] as const).filter(([, l]) => l.length);

  return <div className="asec">
    <h3>{t('Shapes & shape groups')}</h3>
    <p className="muted small">{t('Which built-in library shapes people can add. A shape is offered only when the master switch, its group and the shape itself are all on. Users and groups can be given their own switches under Users / Groups. Shapes already in diagrams keep working.')}</p>

    <section className={'ag shp-master' + (shapes.enabled ? '' : ' off')}>
      <header className="ag-head">
        <label className="pswitch" title={t('Whole shape library')}>
          <input type="checkbox" checked={shapes.enabled} aria-label={t('Whole shape library')} onChange={(e) => patch((s) => { s.enabled = e.target.checked; })} />
          <span className="knob" aria-hidden="true" />
        </label>
        <div className="ag-title"><b>{t('Whole shape library')}</b>
          <span className="muted small">{shapes.enabled ? t('On — the switches below decide each group and shape.') : t('Off — nobody can add library shapes, unless a user or group is switched on for them.')}</span></div>
        <span className="ag-count muted small"><b className="shp-num">{onCount}</b>/{SHAPES.length} {t('on')}</span>
      </header>
      <div className="shp-tools">
        <input className="admin-search inline" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Find a shape or group…')} aria-label={t('Find a shape or group…')} />
        <button type="button" className="btn sm" disabled={!shapes.off.length && shapes.enabled} onClick={() => patch((s) => { s.enabled = true; s.off = []; })}>{t('Turn everything on')}</button>
        <button type="button" className="btn sm" onClick={() => setOff(SHAPE_GROUPS.map(groupKey), true)}>{t('Turn every group off')}</button>
        <button type="button" className="btn sm" onClick={() => setOpen(Object.fromEntries(SHAPE_GROUPS.map((g) => [g, !Object.values(open).some(Boolean)])))}>
          {Object.values(open).some(Boolean) ? t('Collapse all') : t('Expand all')}</button>
      </div>
    </section>

    <div ref={resultRef} className="admin-catalog-results admin-search-results"><div className="ag-grid shp-grid">
      {groupsShown.map(([g, list]) => {
        const all = BY_GROUP.find(([x]) => x === g)![1];
        const gOn = !off.has(groupKey(g));
        const active = gOn && shapes.enabled ? all.filter((d) => !off.has(shapeKey(d.type))).length : 0;
        const expanded = !!needle || !!open[g];
        return <section key={g} data-admin-key={g} className={'ag' + (gOn && shapes.enabled ? '' : ' off') + (expanded ? '' : ' collapsed')}>
          <header className="ag-head">
            <label className="pswitch">
              <input type="checkbox" checked={gOn} disabled={!shapes.enabled} aria-label={t(g)} onChange={(e) => setOff([groupKey(g)], !e.target.checked)} />
              <span className="knob" aria-hidden="true" />
            </label>
            <button type="button" className="ag-title" aria-expanded={expanded} onClick={() => setOpen((o) => ({ ...o, [g]: !o[g] }))}>
              <b>{t(g)}</b><span className="muted small">{all.length} {t('shapes')}</span>
            </button>
            <span className="ag-count muted small">{active}/{all.length} {t('on')}</span>
            <button type="button" className="ag-chev" aria-label={expanded ? t('Collapse group') : t('Expand group')} onClick={() => setOpen((o) => ({ ...o, [g]: !o[g] }))}><Chevron open={expanded} size={16} /></button>
          </header>
          {expanded && <>
            <div className="shp-bulk">
              <button type="button" className="link" disabled={!gOn || !shapes.enabled} onClick={() => setOff(all.map((d) => shapeKey(d.type)), false)}>{t('All on')}</button>
              <button type="button" className="link" disabled={!gOn || !shapes.enabled} onClick={() => setOff(all.map((d) => shapeKey(d.type)), true)}>{t('All off')}</button>
            </div>
            <div className="shp-kids">
              <ProgressiveItems key={needle} items={list} render={(d) => {
                const sOn = !off.has(shapeKey(d.type));
                return <label key={d.type} className={'shp-kid' + (sOn ? '' : ' is-off')} title={d.type}>
                  <input type="checkbox" className="pcheck" checked={sOn} disabled={!gOn || !shapes.enabled} onChange={(e) => setOff([shapeKey(d.type)], !e.target.checked)} />
                  <span className="shp-thumb"><ShapeThumb geom={d.geom} fill={d.fill} stroke={d.stroke} icon={d.icon} poly={d.poly} /></span>
                  <span className="shp-name">{t(d.name)}</span>
                </label>;
              }} />
            </div>
          </>}
        </section>;
      })}
      {!groupsShown.length && <p className="muted small admin-search-empty" role="status">{t('No matches.')}</p>}
    </div></div>
  </div>;
}

/* --------------------------------------------------------- per user / group */
type Tri = boolean | undefined;

export function TriSwitch({ value, inherited, onChange, label }: { value: Tri; inherited: boolean; onChange: (v: Tri) => void; label: string }) {
  return <span className="tri" role="radiogroup" aria-label={label}>
    <button type="button" role="radio" aria-checked={value === undefined} className={'tri-inh' + (value === undefined ? ' on' : '')}
      title={t('Follow the level above') + ' (' + (inherited ? t('on') : t('off')) + ')'} onClick={() => onChange(undefined)}>
      {t('Inherit')}<i className={inherited ? 'dot-on' : 'dot-off'} aria-hidden="true" /></button>
    <button type="button" role="radio" aria-checked={value === true} className={'tri-yes' + (value === true ? ' on' : '')} onClick={() => onChange(true)}>{t('On')}</button>
    <button type="button" role="radio" aria-checked={value === false} className={'tri-no' + (value === false ? ' on' : '')} onClick={() => onChange(false)}>{t('Off')}</button>
  </span>;
}

/** `rules` = what applies above this level (global switches, and for a user: their groups). */
export function ShapeOverrides({ rules, value, onChange, who }: {
  rules: ShapeRules; value: Record<string, boolean>; onChange: (next: Record<string, boolean>) => void; who: 'user' | 'group';
}) {
  const [q, setQ] = useState('');
  const resultRef = useSearchResults(q);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const above = useMemo(() => shapeFilter(rules), [rules]);
  const withMine = useMemo(() => shapeFilter({ ...rules, layers: [...(rules.layers ?? []), value] }), [rules, value]);
  const set = (key: string, v: Tri) => { const n = { ...value }; if (v === undefined) delete n[key]; else n[key] = v; onChange(n); };
  /** what a key would inherit if it were not set here: the next less specific key here, else the level above */
  const inheritedFor = (d: ShapeDef, level: 'shape' | 'group'): boolean => {
    const here = level === 'shape' ? value[groupKey(d.group)] ?? value['*'] : value['*'];
    return here ?? above(d.type);
  };
  const needle = q.trim().toLowerCase();
  const total = SHAPES.reduce((n, d) => n + (withMine(d.type) ? 1 : 0), 0);
  const aboveAll = SHAPES.some((d) => above(d.type));
  const custom = Object.keys(value).length;
  const groupsShown = BY_GROUP.map(([g, list]) => [g, list.filter((d) => matches(d, needle))] as const).filter(([, l]) => l.length);

  return <div className="shp-ov">
    <div className="shp-ov-head">
      <span><b>{total}</b>/{SHAPES.length} {who === 'user' ? t('shapes this user can add') : t('shapes members can add')}</span>
      {custom > 0 && <button type="button" className="link" onClick={() => onChange({})}>{t('Clear all {n} switches', { n: custom })}</button>}
    </div>
    <input className="admin-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Find a shape or group…')} aria-label={t('Find a shape or group…')} />
    {/* the "All" row lives inside the scrolling list (pinned to its top), so its switch lines up
        with the group and shape switches whatever the scrollbar takes */}
    <div ref={resultRef} className="shp-ov-list admin-search-results">
      <div className="shp-ov-row all">
        <span className="shp-ov-name"><span className="shp-ov-ico all"><Icon name="grid" size={16} /></span><b>{t('All shapes')}</b></span>
        <TriSwitch label={t('All shapes')} value={value['*']} inherited={aboveAll} onChange={(v) => set('*', v)} />
      </div>
      {!groupsShown.length && <p className="muted small admin-search-empty" role="status">{t('No matches.')}</p>}
      {groupsShown.map(([g, list]) => {
        const all = BY_GROUP.find(([x]) => x === g)![1];
        const n = all.reduce((k, d) => k + (withMine(d.type) ? 1 : 0), 0);
        const expanded = !!needle || !!open[g];
        const own = all.filter((d) => shapeKey(d.type) in value).length;
        return <div key={g} className={'shp-ov-group' + (expanded ? ' open' : '')}>
          <div className="shp-ov-row">
            <button type="button" className="shp-ov-name" aria-expanded={expanded} onClick={() => setOpen((o) => ({ ...o, [g]: !o[g] }))}>
              <Chevron open={expanded} /><b>{t(g)}</b>
              <small className={'muted' + (n === 0 ? ' none' : '')}>{n}/{all.length}{own ? ' · ' + t('{n} set one by one', { n: own }) : ''}</small>
            </button>
            <TriSwitch label={t(g)} value={value[groupKey(g)]} inherited={value['*'] ?? all.some((d) => above(d.type))} onChange={(v) => set(groupKey(g), v)} />
          </div>
          {expanded && <div className="shp-ov-kids">
            <ProgressiveItems key={needle} items={list} render={(d) => <div key={d.type} className={'shp-ov-row kid' + (withMine(d.type) ? '' : ' is-off')}>
              <span className="shp-ov-name" title={d.type}>
                <span className="shp-ov-ico"><ShapeThumb geom={d.geom} fill={d.fill} stroke={d.stroke} icon={d.icon} poly={d.poly} />
                  <i className={withMine(d.type) ? 'dot-on' : 'dot-off'} aria-hidden="true" /></span>{t(d.name)}</span>
              <TriSwitch label={t(d.name)} value={value[shapeKey(d.type)]} inherited={inheritedFor(d, 'shape')} onChange={(v) => set(shapeKey(d.type), v)} />
            </div>} />
          </div>}
        </div>;
      })}
    </div>
  </div>;
}
