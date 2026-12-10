import { useEscapeLayer } from './escape';
import { Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

type Option = { value: string; label: ReactNode; disabled: boolean };
type Change = { target: { value: string }; currentTarget: { value: string } };

/** Paper-style listbox with the familiar select value/onChange contract. */
export function Select({ value, onChange, children, disabled, className = '', style, onPointerDown, onKeyDown, onBlur, ...rest }: {
  value: string | number; onChange: (event: Change) => void; children: ReactNode; disabled?: boolean;
  className?: string; style?: CSSProperties;
  onPointerDown?: () => void; onKeyDown?: () => void; onBlur?: () => void;
  'aria-label'?: string;
}) {
  const options: Option[] = Children.toArray(children).filter(isValidElement).map((element) => {
    const option = element as ReactElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>;
    return { value: String(option.props.value ?? option.props.children ?? ''), label: option.props.children, disabled: !!option.props.disabled };
  });
  const selected = options.findIndex((item) => item.value === String(value));
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false), [active, setActive] = useState(Math.max(0, selected));
  const [position, setPosition] = useState<CSSProperties>({});
  useEscapeLayer(open, () => { setOpen(false); trigger.current?.blur(); }, 100);
  const id = useId();
  const enabled = options.map((item, index) => item.disabled ? -1 : index).filter((index) => index >= 0);
  const positionList = () => {
    const box = trigger.current?.getBoundingClientRect(); if (!box) return;
    const below = Math.max(0, innerHeight - box.bottom - 8), above = Math.max(0, box.top - 8);
    const naturalHeight = Math.min(280, menu.current?.scrollHeight || options.length * 31 + 12);
    const upward = below < naturalHeight && above > below;
    const height = Math.max(0, Math.min(280, upward ? above - 5 : below - 5));
    const visibleHeight = Math.min(naturalHeight, height);
    setPosition({ left: Math.max(8, Math.min(box.left, innerWidth - Math.max(box.width, 180) - 8)),
      top: upward ? Math.max(8, box.top - visibleHeight - 5) : box.bottom + 5,
      width: Math.max(box.width, 180), maxHeight: height });
  };
  const show = () => { if (disabled || !enabled.length) return; positionList(); setActive(enabled.includes(selected) ? selected : enabled[0]); setOpen(true); };
  const choose = (index: number) => {
    const option = options[index]; if (!option || option.disabled) return;
    const before = document.activeElement;
    onChange({ target: { value: option.value }, currentTarget: { value: option.value } });
    setOpen(false);
    // back to the button — unless the handler sent focus somewhere on purpose (the camera picker
    // hands it to the canvas so Space pans right away)
    const now = document.activeElement;
    if (now === before || now === document.body || !now || menu.current?.contains(now)) trigger.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !trigger.current?.contains(target) && !menu.current?.contains(target)) setOpen(false);
    };
    const close = () => setOpen(false);
    const scroll = (event: Event) => { if (!(event.target instanceof Node) || !menu.current?.contains(event.target)) close(); };
    document.addEventListener('pointerdown', outside, true);
    addEventListener('resize', close); addEventListener('scroll', scroll, true);
    return () => { document.removeEventListener('pointerdown', outside, true); removeEventListener('resize', close); removeEventListener('scroll', scroll, true); };
  }, [open, id]);
  // The actual option height may differ from the estimate (wrapped labels).
  // Measure after the portal mounts so an upward menu touches its trigger.
  useLayoutEffect(() => { if (open) positionList(); }, [open, options.length]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  const key = (event: KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.();
    if (event.key === 'Escape') { if (open) { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.blur(); } return; }
    if (event.key === 'Tab') { setOpen(false); return; }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (open) choose(active); else show(); return; }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); if (!open) { show(); return; }
      const current = enabled.indexOf(active);
      const next = event.key === 'Home' ? enabled[0] : event.key === 'End' ? enabled[enabled.length - 1]
        : enabled[(current + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length];
      setActive(next); document.getElementById(`${id}-${next}`)?.scrollIntoView?.({ block: 'nearest' });
    }
    if (event.key.length === 1 && /[\w#]/i.test(event.key)) {
      const start = Math.max(0, enabled.indexOf(active));
      const match = [...enabled.slice(start + 1), ...enabled.slice(0, start + 1)]
        .find((index) => String(options[index].label ?? '').toLowerCase().startsWith(event.key.toLowerCase()));
      if (match !== undefined) { event.preventDefault(); if (!open) show(); setActive(match); }
    }
  };
  return <div className={`paper-select ${className}`} style={style}>
    <button ref={trigger} type="button" className="paper-select-trigger" role="combobox" aria-haspopup="listbox" data-value={String(value ?? '')}
      aria-expanded={open} aria-controls={id} aria-activedescendant={open ? `${id}-${active}` : undefined}
      aria-label={rest['aria-label']} disabled={disabled} onPointerDown={() => onPointerDown?.()}
      onClick={() => open ? setOpen(false) : show()} onKeyDown={key} onBlur={() => onBlur?.()}>
      <span className="paper-select-value">{options[selected]?.label ?? options[0]?.label ?? 'Choose…'}</span>
      <span className="paper-select-chevron" aria-hidden="true"><Icon name="chevronDown" size={15} /></span>
    </button>
    {open && createPortal(<div ref={menu} id={id} className="paper-select-menu" role="listbox" aria-label={rest['aria-label']} style={position}>
      {options.map((option, index) => <div key={`${option.value}-${index}`} id={`${id}-${index}`} data-value={option.value} role="option"
        aria-selected={index === selected} aria-disabled={option.disabled} className={`paper-select-option${index === active ? ' active' : ''}${index === selected ? ' selected' : ''}`}
        onPointerEnter={() => { if (!option.disabled) setActive(index); }} onPointerDown={(event) => event.preventDefault()}
        onClick={() => choose(index)}>{option.label}{index === selected && <span aria-hidden="true">✓</span>}</div>)}
    </div>, document.body)}
  </div>;
}
