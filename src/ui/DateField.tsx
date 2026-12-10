import { useEscapeLayer } from './escape';
/** A date (and optionally time) field in the app's own style, instead of the browser's picker:
 *  a field that opens a small calendar with a time row, "Now / Today", "Clear" and "Done". */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getLang, t } from '../i18n';
import { Icon } from './Icon';
import { Select } from './Select';

const pad = (n: number) => String(n).padStart(2, '0');
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** "03/12/2026 18:30:45" (or the date alone) in the person's own order of day and month */
export function formatDateTime(ts: number, withTime: boolean): string {
  if (!ts) return '';
  const d = new Date(ts);
  const date = d.toLocaleDateString(getLang() === 'vi' ? 'vi-VN' : undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });
  return withTime ? `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : date;
}

export function DateField({ value, onChange, withTime = true, placeholder, min, max, label, className }: {
  value: number; onChange(ts: number): void; withTime?: boolean; placeholder?: string; min?: number; max?: number; label?: string; className?: string;
}) {
  const [open, setOpen] = useState<DOMRect | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <span className={'datef' + (open ? ' open' : '') + (className ? ' ' + className : '')}>
      <button ref={btn} type="button" className="datef-btn" aria-haspopup="dialog" aria-expanded={!!open} aria-label={label}
        onClick={() => setOpen(open ? null : btn.current!.getBoundingClientRect())}>
        <Icon name="calendar" size={14} />
        <span className={value ? '' : 'muted'}>{value ? formatDateTime(value, withTime) : placeholder ?? (withTime ? t('Pick a date and time') : t('Pick a date'))}</span>
      </button>
      {!!value && <button type="button" className="datef-clear" aria-label={t('Clear')} title={t('Clear')} onClick={() => { onChange(0); setOpen(null); }}><Icon name="close" size={12} /></button>}
      {open && <Picker anchor={open} value={value} withTime={withTime} min={min} max={max} onClose={() => setOpen(null)} onChange={onChange} trigger={btn.current} />}
    </span>
  );
}

function Picker({ anchor, value, withTime, min, max, onClose, onChange, trigger }: {
  anchor: DOMRect; value: number; withTime: boolean; min?: number; max?: number; onClose(): void; onChange(ts: number): void; trigger: HTMLElement | null;
}) {
  const now = new Date();
  // what is being picked: starts at the current value, or the current local date and time when empty
  const [draft, setDraft] = useState(() => {
    const d = new Date(value || now.getTime()); d.setMilliseconds(0);
    if (!value && min !== undefined && d.getTime() < min) d.setTime(min);
    if (!value && max !== undefined && d.getTime() > max) d.setTime(max);
    return d;
  });
  const [month, setMonth] = useState(() => new Date(draft.getFullYear(), draft.getMonth(), 1));
  const ref = useRef<HTMLDivElement>(null);
  const [xy, setXy] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const position = () => {
      const el = ref.current; if (!el) return;
      const box = trigger?.getBoundingClientRect() ?? anchor;
      const w = el.offsetWidth, h = el.offsetHeight;
      const preferred = box.bottom + 6 + h <= innerHeight - 8 ? box.bottom + 6 : box.top - h - 6;
      setXy({ left: Math.max(8, Math.min(innerWidth - w - 8, box.left)), top: Math.max(8, Math.min(innerHeight - h - 8, preferred)) });
    };
    position();
    window.addEventListener('resize', position);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(position) : null;
    if (ref.current) observer?.observe(ref.current);
    return () => { window.removeEventListener('resize', position); observer?.disconnect(); };
  }, [anchor, trigger]);
  useEffect(() => {
    // the hour / minute / second lists open in their own layer: clicks there belong to the picker
    const onDown = (e: PointerEvent) => { const el = e.target as Element; if (!ref.current?.contains(el) && !trigger?.contains(el) && !el.closest?.('.paper-select-menu')) onClose(); };
    const tm = setTimeout(() => addEventListener('pointerdown', onDown, true), 0);
    const onScroll = (e: Event) => { const el = e.target; if (el instanceof Element && (ref.current?.contains(el) || el.closest('.paper-select-menu'))) return; onClose(); };
    addEventListener('scroll', onScroll, true);
    return () => { clearTimeout(tm); removeEventListener('pointerdown', onDown, true); removeEventListener('scroll', onScroll, true); };
  }, [onClose, trigger]);
  useEscapeLayer(true, () => { onClose(); trigger?.blur(); }, 60);
  const locale = getLang() === 'vi' ? 'vi-VN' : undefined;
  const monthName = month.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  // weeks start on Monday
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: 'narrow' })), [locale]);
  const first = (month.getDay() + 6) % 7;
  const days = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - first + i));
  const minDay = min !== undefined ? startOfDay(new Date(min)).getTime() : -Infinity;
  const maxDay = max !== undefined ? startOfDay(new Date(max)).getTime() : Infinity;
  const valid = (ts: number) => (min === undefined || ts >= min) && (max === undefined || ts <= max);
  const draftValue = withTime ? draft.getTime() : startOfDay(draft).getTime();
  const pickDay = (d: Date) => {
    const n = new Date(draft); n.setFullYear(d.getFullYear(), d.getMonth(), d.getDate());
    setDraft(n);
    if (d.getMonth() !== month.getMonth()) setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    if (!withTime && valid(startOfDay(n).getTime())) { onChange(startOfDay(n).getTime()); onClose(); }
  };
  const setTime = (h: number, m: number, sec: number) => { const n = new Date(draft); n.setHours(h, m, sec, 0); setDraft(n); };
  const done = () => { if (valid(draftValue)) { onChange(draftValue); onClose(); } };
  return createPortal(
    <div ref={ref} className="datef-pop" role="dialog" aria-label={withTime ? t('Pick a date and time') : t('Pick a date')}
      style={xy ? { left: xy.left, top: xy.top } : { left: 0, top: 0, visibility: 'hidden' }}>
      <div className="datef-head">
        <button type="button" className="ib" aria-label={t('Previous month')} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><Icon name="chevronLeft" size={15} /></button>
        <b>{monthName.charAt(0).toUpperCase() + monthName.slice(1)}</b>
        <button type="button" className="ib" aria-label={t('Next month')} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><Icon name="chevronRight" size={15} /></button>
      </div>
      <div className="datef-grid" role="grid">
        {weekdays.map((w, i) => <span key={'w' + i} className="datef-wd">{w}</span>)}
        {days.map((d) => {
          const out = d.getMonth() !== month.getMonth(), today = startOfDay(d).getTime() === startOfDay(now).getTime();
          const sel = startOfDay(d).getTime() === startOfDay(draft).getTime(), disabled = d.getTime() < minDay || d.getTime() > maxDay;
          return <button key={d.toISOString()} type="button" disabled={disabled} className={'datef-day' + (out ? ' out' : '') + (today ? ' today' : '') + (sel ? ' sel' : '')}
            aria-selected={sel} onClick={() => pickDay(d)}>{d.getDate()}</button>;
        })}
      </div>
      {withTime && <>
        <div className="datef-time">
          {([
            ['Hour', draft.getHours(), 24],
            ['Minute', draft.getMinutes(), 60],
            ['Second', draft.getSeconds(), 60],
          ] as const).map(([unit, current, count], index) => <div className="datef-unit" key={unit}>
            <span className="muted small">{t(unit)}</span>
            <Select className="datef-sel" aria-label={t(unit)} value={current} onChange={(e) => {
              const n = +e.target.value;
              setTime(index === 0 ? n : draft.getHours(), index === 1 ? n : draft.getMinutes(), index === 2 ? n : draft.getSeconds());
            }}>
              {Array.from({ length: count }, (_, n) => <option key={n} value={n}>{pad(n)}</option>)}
            </Select>
          </div>)}
        </div>
        <div className="datef-quick">
          {[30, 60, 120].map((mins) => <button key={mins} type="button" className="btn xs" title={t('From now')} onClick={() => { const n = new Date(Date.now() + mins * 60e3); n.setMilliseconds(0); setDraft(n); setMonth(new Date(n.getFullYear(), n.getMonth(), 1)); }}>+{mins < 60 ? mins + "'" : mins / 60 + 'h'}</button>)}
        </div>
        {!valid(draftValue) && <p className="datef-error" role="alert">{t('Date and time is outside the allowed range')}</p>}
      </>}
      <div className="datef-foot">
        <button type="button" className="link small" onClick={() => { const n = new Date(); if (withTime) n.setMilliseconds(0); setDraft(n); setMonth(new Date(n.getFullYear(), n.getMonth(), 1)); if (!withTime && valid(startOfDay(n).getTime())) { onChange(startOfDay(n).getTime()); onClose(); } }}>{withTime ? t('Now') : t('Today')}</button>
        <button type="button" className="link small" onClick={() => { onChange(0); onClose(); }}>{t('Clear')}</button>
        <span className="grow" />
        {withTime && <button type="button" className="btn sm primary" disabled={!valid(draftValue)} onClick={done}>{t('Done')}</button>}
      </div>
    </div>,
    document.body,
  );
}
