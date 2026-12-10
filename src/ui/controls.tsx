import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { moveCaret } from '../collab/textmerge';
import { t } from '../i18n';
import { history } from '../state/store';
import { Icon } from './Icon';

export const PALETTE = ['#ffffff', '#fbf8f1', '#e8e2d6', '#8db7f2', '#dff1fb', '#a9d98b', '#dff7f2', '#7fd1c7', '#f4d47c', '#fff1a6', '#f6b37f', '#fdf0e2', '#f29c9c', '#c9b6f2', '#ebe4fa', '#5b6170', '#2b2a27'];

/** Numeric input with steppers and immediate updates for complete, in-range values. */
export function NumberField({ label, value, onChange, step = 1, min, max, suffix, width, inputId }: { inputId?: string; label?: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string; width?: number }) {
  const generatedId = useId(), id = inputId ?? generatedId;
  const [txt, setTxt] = useState(fmt(value));
  const focused = useRef(false);
  const cancelled = useRef(false);
  useEffect(() => { if (!focused.current) setTxt(fmt(value)); }, [value]);
  const change = (raw: string) => {
    setTxt(raw);
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw.trim())) return;
    const number = Number(raw);
    if (Number.isFinite(number) && number >= (min ?? -Infinity) && number <= (max ?? Infinity) && number !== value) onChange(number);
  };
  const commit = (v: number) => { if (!isFinite(v)) { setTxt(fmt(value)); return; } const c = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)); if (c !== value) onChange(c); setTxt(fmt(c)); };
  // v1.28 (C2): labels are English keys from many callers; translate them here once
  const lb = label ? t(label) : undefined;
  return (
    <div className={'num-field' + (label ? ' has-label' : '')} style={width ? { width } : undefined}>
      {lb && <label className="num-caption" htmlFor={id}>{lb}</label>}
      <div className="num">
      <input id={id} inputMode="decimal" value={txt} aria-label={lb} onFocus={() => { focused.current = true; }} onChange={(e) => change(e.target.value)} onBlur={() => { focused.current = false; if (cancelled.current) { cancelled.current = false; setTxt(fmt(value)); return; } commit(txt.trim() ? Number(txt) : NaN); }}
        onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); cancelled.current = true; e.currentTarget.blur(); return; } if (e.key === 'Enter') commit(txt.trim() ? Number(txt) : NaN); if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); commit((parseFloat(txt) || 0) + (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1)); } }} />
      {suffix && <span className="num-s">{suffix}</span>}
      <span className="steps"><button type="button" tabIndex={-1} aria-label={t('Increase')} onClick={() => commit(value + step)}>▴</button><button type="button" tabIndex={-1} aria-label={t('Decrease')} onClick={() => commit(value - step)}>▾</button></span>
      </div>
    </div>
  );
}
const fmt = (v: number) => (Math.round(v * 100) / 100).toString();

/** Checkbox + swatch + hex + percent, like the Style tab in the concept. */
export function ColorRow({ label, enabled, onToggle, color, onColor, percent, onPercent, extra }: { label: string; enabled?: boolean; onToggle?: (v: boolean) => void; color: string; onColor: (c: string) => void; percent?: number; onPercent?: (p: number) => void; extra?: ReactNode }) {
  const [hex, setHex] = useState(color);
  useEffect(() => setHex(color), [color]);
  const lb = t(label);
  return (
    <div className="crow">
      {onToggle ? <label className="chk"><input type="checkbox" checked={!!enabled} onChange={(e) => onToggle(e.target.checked)} /><span>{lb}</span></label> : <span className="crow-l">{lb}</span>}
      <div className="hexbox">
        <label className="swatch" style={{ background: color }}><input type="color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#ffffff'} onChange={(e) => onColor(e.target.value)} aria-label={t('{name} colour', { name: lb })} /></label>
        <input className="hex" value={hex.toUpperCase().replace('#', '#')} aria-label={t('{name} hex', { name: lb })} onChange={(e) => {
          const value = e.target.value;
          setHex(value);
          if (/^#[0-9a-f]{6}$/i.test(value) && value.toUpperCase() !== color.toUpperCase()) onColor(value);
        }} onBlur={() => setHex(color)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </div>
      {percent != null && onPercent && <NumberField value={Math.round(percent)} onChange={onPercent} min={0} max={100} step={5} suffix="%" width={78} />}
      {extra}
    </div>
  );
}

export function Swatches({ value, onPick, colors = PALETTE }: { value?: string; onPick: (c: string) => void; colors?: string[] }) {
  return <div className="sw">{colors.map((c) => <button key={c} type="button" className={c === value ? 'on' : ''} style={{ background: c }} aria-label={t('Colour {c}', { c })} onClick={() => onPick(c)} />)}</div>;
}

export function Seg<T extends string | number>({ value, options, onChange, small }: { value: T; options: [T, ReactNode, string?][]; onChange: (v: T) => void; small?: boolean }) {
  return <div className={'seg' + (small ? ' sm' : '')} role="radiogroup">{options.map(([v, label, title]) => <button key={String(v)} type="button" role="radio" aria-checked={v === value} title={title} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{label}</button>)}</div>;
}

/* Collapsed/open state of every titled section survives a reload. */
const SEC_KEY = 'isodraw.sections';
let secMem: Record<string, boolean> | null = null;
const secState = (): Record<string, boolean> => {
  if (!secMem) { try { const v = JSON.parse(localStorage.getItem(SEC_KEY) || '{}'); secMem = v && typeof v === 'object' ? v : {}; } catch { secMem = {}; } }
  return secMem!;
};
let secTimer: ReturnType<typeof setTimeout> | undefined;
const rememberSection = (key: string, open: boolean) => {
  secState()[key] = open;
  clearTimeout(secTimer);
  secTimer = setTimeout(() => { try { localStorage.setItem(SEC_KEY, JSON.stringify(secMem)); } catch { /* private browsing */ } }, 250);
};

export function Section({ title, children, defaultOpen = true, right, open: controlledOpen, onOpenChange }: { title: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [localOpen, setLocalOpen] = useState(() => secState()[title] ?? defaultOpen);
  const open = controlledOpen ?? localOpen;
  return (
    <section className="sec">
      <header><button type="button" className="sec-h" aria-expanded={open} onClick={() => { if (onOpenChange) onOpenChange(!open); else { setLocalOpen(!open); rememberSection(title, !open); } }}>{title}<Icon name={open ? 'chevronDown' : 'chevronRight'} size={16} /></button>{right}</header>
      {open && <div className="sec-b">{children}</div>}
    </section>
  );
}

export function Slider({ value, min, max, step, onChange, onCommit, label }: { value: number; min: number; max: number; step: number; onChange: (v: number) => void; onCommit?: () => void; label: string }) {
  return <input className="slider" type="range" aria-label={t(label)} min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} onPointerUp={onCommit} onKeyUp={onCommit} />;
}

export function IconButton({ icon, label, onClick, active, disabled, size = 18, className }: { icon: string; label: string; onClick?: () => void; active?: boolean; disabled?: boolean; size?: number; className?: string }) {
  return <button type="button" className={'ib ' + (active ? 'on ' : '') + (className ?? '')} title={label} aria-label={label} aria-pressed={active} disabled={disabled} onClick={onClick}><Icon name={icon} size={size} /></button>;
}

/**
 * A text box bound to the diagram (title, label, tooltip…). It saves on every keystroke like a plain
 * controlled input, and when someone else's typing arrives (live co-editing) the caret stays on the
 * same characters instead of jumping to the end.
 */
export function LiveText({ value, onText, multiline, rows, placeholder, disabled, ariaLabel, id }: {
  value: string; onText: (value: string) => void; multiline?: boolean; rows?: number; placeholder?: string; disabled?: boolean; ariaLabel?: string; id?: string;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  /** what the box showed before this render (the user's own typing lands here first) */
  const shown = useRef(value);
  const selection = useRef<[number, number] | null>(null);
  const remember = () => { const el = ref.current; if (el && el.selectionStart != null) selection.current = [el.selectionStart, el.selectionEnd ?? el.selectionStart]; };
  // a new value from outside: read the caret now, while the box still shows the old text
  if (value !== shown.current && ref.current && ref.current.value === shown.current && typeof document !== 'undefined' && document.activeElement === ref.current) remember();
  useLayoutEffect(() => {
    const el = ref.current, before = shown.current;
    shown.current = value;
    if (!el || before === value || document.activeElement !== el || !selection.current || el.value !== value) return;
    const [a, b] = selection.current;
    const next: [number, number] = [moveCaret(before, value, a), moveCaret(before, value, b)];
    el.setSelectionRange(next[0], next[1]);
    selection.current = next;
  }, [value]);
  const props = {
    ref, id, value, placeholder, disabled, 'aria-label': ariaLabel,
    onChange: (e: { target: { value: string } }) => { shown.current = e.target.value; remember(); onText(e.target.value); },
    onSelect: remember, onKeyUp: remember, onClick: remember, onFocus: remember,
    // the next time someone types here is a new undo step (typing bursts, v1.31)
    onBlur: () => history.seal()
  };
  return multiline ? <textarea rows={rows ?? 2} {...props} /> : <input {...props} />;
}
