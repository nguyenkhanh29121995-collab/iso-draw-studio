import { useSyncExternalStore } from 'react';
import { ICONS, iconPath, iconsVersion, isSolidIcon, onIconsChange } from '../core/icons';
/** v1.33: re-render when the solid glyphs arrive (they load on their own, see core/icons.ts) */
const useIcons = () => useSyncExternalStore(onIconsChange, iconsVersion, iconsVersion);

/** UI glyphs (24×24 stroke) in addition to the shape icon registry. */
export const UI: Record<string, string> = {
  cursor: 'M5 3l14 8-6 2-3 6z',
  // v1.28: context-menu quick row and canvas menus
  cut: 'M6 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8.1 8.4L20 18M8.1 15.6L20 6',
  paste: 'M9 3.5h6v3H9zM8.5 5H6v15.5h12V5h-2.5M9 11h6M9 15h4',
  film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4',
  duplicate: 'M9 9h11v11H9zM5 15H4V4h11v1M14.5 12v5M12 14.5h5',
  // v1.22 admin
  shield: 'M12 3l8 3v6c0 4.6-3.3 8.1-8 9-4.7-.9-8-4.4-8-9V6zM8.5 12l2.5 2.5 4.5-5',
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  megaphone: 'M3 10v4h4l7 4V6L7 10zM17 9a4 4 0 0 1 0 6M7 14l1.5 5h2.5l-1.4-4.6',
  server: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01M12 7h5M12 17h5',
  alert: 'M12 3l9.5 17h-19zM12 10v4.5M12 17.5v.01',
  database: 'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  pulse: 'M3 12h4l2.5-6 4 12 2.5-6H21',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  wrench: 'M14.5 6.5a4 4 0 0 0 5 5l-9 9a2.1 2.1 0 0 1-3-3l9-9a4 4 0 0 0-2-2zM16 3.5l1.5 3 3 1.5',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.8c2 .7 3.2 2.5 3.5 5.2',
  key: 'M14.5 4a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM10.6 13.4L3 21M5 19l2 2M7.5 16.5l2 2',
  square: 'M4 5h16v14H4z',
  columnDot: 'M12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
  diamond: 'M12 3l9 9-9 9-9-9z',
  ellipse: 'M12 5c5 0 9 3.1 9 7s-4 7-9 7-9-3.1-9-7 4-7 9-7z',
  connector: 'M5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM19 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6.5 15.5L17.5 8.5',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12L4 7.5M12 12v9',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.01',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17.5v.01',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1',
  undo: 'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  redo: 'M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3',
  share: 'M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  close: 'M6 6l12 12M18 6L6 18',
  roomSave: 'M4 3h13l4 4v14H3V3h1zM7 3v7h10V3M7 21v-7h10v7',
  chevronDown: 'M6 9l6 6 6-6',
  chevronUp: 'M6 15l6-6 6 6',
  chevronRight: 'M9 6l6 6-6 6',
  chevronLeft: 'M15 6l-6 6 6 6',
  comment: 'M4 5h16v11H9l-5 4z',
  book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 5v16M8 7h7',
  ruler: 'M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  check: 'M5 12l5 5 9-10',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  fullscreen: 'M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.7M6.3 6.4C3.6 8.1 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 4.4-1.1',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  unlock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 7.5-2',
  folder: 'M3 6h6l2 2h10v11H3z',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  brush: 'M14 4l6 6-8 8H6v-6zM4 20l2-2',
  alignLeft: 'M4 3v18M8 7h10v4H8zM8 14h6v4H8z',
  alignCenter: 'M12 3v18M6 7h12v4H6zM8 14h8v4H8z',
  alignRight: 'M20 3v18M6 7h10v4H6zM10 14h6v4h-6z',
  alignTop: 'M3 4h18M7 8h4v10H7zM14 8h4v6h-4z',
  alignMiddle: 'M3 12h18M7 6h4v12H7zM14 8h4v8h-4z',
  alignBottom: 'M3 20h18M7 6h4v10H7zM14 10h4v6h-4z',
  distH: 'M4 4v16M20 4v16M9 8h6v8H9z',
  distV: 'M4 4h16M4 20h16M8 9h8v6H8z',
  front: 'M8 8h12v12H8zM4 4h12v4M4 4v12h4',
  back: 'M4 4h12v12H4zM8 20h12V8',
  layout: 'M3 4h6v5H3zM15 4h6v5h-6zM9 15h6v5H9zM6 9v3h12V9M12 12v3',
  // v1.28: the Format panel (its own icon — the brush is the freehand tool)
  sliders: 'M4 7h16M14 5v4M4 12h16M8 10v4M4 17h16M16 15v4',
  // v1.32.1: the handle of a card that can be moved
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  groupIcon: 'M3 3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M3 8V3M7 7h6v6H7zM11 11h6v6h-6z',
  ungroupIcon: 'M4 4h7v7H4zM13 13h7v7h-7z',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  tag: 'M3 12V3h9l9 9-9 9zM7.5 7.5h.01',
  pause: 'M7 5h3v14H7zM14 5h3v14h-3z',
  replay: 'M4 4v6h6M4.6 15a8 8 0 1 0 1.9-8.3L4 10',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  orbitL: 'M3 12a9 9 0 0 1 15-6.7M18 2v4h-4M21 12a9 9 0 0 1-9 9',
  orbitR: 'M21 12a9 9 0 0 0-15-6.7M6 2v4h4M3 12a9 9 0 0 0 9 9',
  file: 'M6 3h9l4 4v14H6zM14 3v5h5',
  search: ICONS.search,
  play: ICONS.play
};

export function Icon({ name, size = 18, className, title }: { name: string; size?: number; className?: string; title?: string }) {
  useIcons();
  const d = UI[name] ?? iconPath(name);
  if (!d) return null;
  return (
    <svg className={'ic ' + (className ?? '')} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      <path d={d} {...(isSolidIcon(name) ? { fill: 'currentColor', stroke: 'none' } : {})} />
    </svg>
  );
}

/** Library thumbnail of a shape type: small isometric-flavoured SVG. */
/** Expand / collapse arrow for lists and group headers: one drawn chevron that turns when open
 *  (replaces the ▸ / ▾ text glyphs, which rendered tiny and off-centre in most fonts). */
export function Chevron({ open, size = 14 }: { open: boolean; size?: number }) {
  return <span className={'chev-ico' + (open ? ' open' : '')} aria-hidden="true"><Icon name="chevronRight" size={size} /></span>;
}

export function ShapeThumb({ geom, fill, stroke, icon, poly }: { geom: string; fill: string; stroke?: string; icon?: string; poly?: [number, number][] }) {
  useIcons();
  const s = stroke ?? '#2b2a27';
  const body = (() => {
    switch (geom) {
      case 'ellipse': case 'sphere': return <ellipse cx="22" cy="20" rx="17" ry="11" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'diamond': return <path d="M22 5l16 15-16 15L6 20z" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'hexagon': return <path d="M13 7h18l8 13-8 13H13L5 20z" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'ring': return <path fillRule="evenodd" d="M5 20a17 13 0 1 0 34 0a17 13 0 1 0 -34 0zM12 20a10 6.5 0 1 0 20 0a10 6.5 0 1 0 -20 0z" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'triangle': case 'cone': case 'pyramid': return <path d="M22 5l16 28H6z" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'parallelogram': return <path d="M12 9h27l-7 22H5z" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'pill': return <rect x="4" y="11" width="36" height="18" rx="9" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'document': return <path d="M6 8h32v20c-8-5-12 5-16 2s-10-4-16 0z" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'note': return <path d="M7 6h24l6 6v22H7zM31 6v6h6" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'cylinder': return <g><path d="M8 11v18c0 3 6.3 5 14 5s14-2 14-5V11" fill={fill} stroke={s} strokeWidth={1.4} /><ellipse cx="22" cy="11" rx="14" ry="5" fill={fill} stroke={s} strokeWidth={1.4} /></g>;
      case 'cloud': return <path d="M13 32a7 7 0 0 1-1-14 9 9 0 0 1 17-2 7 7 0 0 1 2 16z" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'container': case 'swimlane': return <rect x="4" y="6" width="36" height="28" rx="4" fill={fill} stroke={s} strokeWidth={1.4} strokeDasharray={geom === 'container' ? '4 3' : undefined} />;
      case 'table': return <g><rect x="5" y="6" width="34" height="28" rx="3" fill={fill} stroke={s} strokeWidth={1.4} /><path d="M5 13h34M5 20h34M5 27h34" stroke={s} strokeWidth={1} /></g>;
      case 'arrow': return <path d="M4 15h20V8l14 12-14 12v-7H4z" fill={fill} stroke={s} strokeWidth={1.4} />;
      case 'text': return <path d="M12 10h20M22 10v20" stroke={s} strokeWidth={2.4} fill="none" />;
      case 'box': case 'server': case 'queue': return <g><path d="M22 6l15 7-15 7-15-7z" fill={fill} stroke={s} strokeWidth={1.3} /><path d="M7 13l15 7v14L7 27z" fill={fill} stroke={s} strokeWidth={1.3} /><path d="M37 13l-15 7v14l15-7z" fill={fill} stroke={s} strokeWidth={1.3} /><path d="M37 13l-15 7v14l15-7z" fill="#000" fillOpacity=".12" /></g>;
      // people drawn by their icon; a plain UML actor (no icon) is the stick figure
      case 'actor': return icon ? null : <g fill="none" stroke={s} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"><circle cx="22" cy="9" r="4.6" fill={fill} /><path d="M22 13.6V25M13 17.5h18M22 25l-7 10M22 25l7 10" /></g>;
      case 'crowd': return icon ? null : <g fill="none" stroke={s} strokeWidth={1.4} strokeLinecap="round"><circle cx="15" cy="11" r="4" fill={fill} /><circle cx="29" cy="11" r="4" fill={fill} /><path d="M15 15v10M9 19h12M15 25l-5 8M15 25l5 8M29 15v10M23 19h12M29 25l-5 8M29 25l5 8" /></g>;
      case 'lifeline': return <g><rect x="12" y="4" width="20" height="8" rx="2" fill={fill} stroke={s} strokeWidth={1.3} /><path d="M22 12v24" stroke={s} strokeWidth={1.4} strokeDasharray="3 3" /></g>;
      case 'poly': return poly ? <polygon points={poly.map(([x, y]) => `${5 + x * 34},${4 + y * 32}`).join(' ')} fill={fill} stroke={s} strokeWidth={1.4} strokeLinejoin="round" /> : null;
      default: return <rect x="4" y="9" width="36" height="22" rx="5" fill={fill} stroke={s} strokeWidth={1.4} />;
    }
  })();
  const d = iconPath(icon);
  const iconOnly = geom === 'crowd' || geom === 'actor';
  return (
    <svg width="44" height="40" viewBox="0 0 44 40" aria-hidden>
      {body}
      {d && <g transform={iconOnly ? 'translate(8 6) scale(1.17)' : 'translate(15 13) scale(.58)'} fill="none" stroke={iconOnly ? '#3d6fd6' : s} strokeWidth={iconOnly ? 1.6 : 2} strokeLinecap="round" strokeLinejoin="round"><path d={d} {...(isSolidIcon(icon) ? { fill: s, stroke: 'none' } : {})} /></g>}
    </svg>
  );
}
