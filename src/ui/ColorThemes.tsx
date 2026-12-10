import { COLOR_THEMES, applyColorTheme, type ColorTheme } from '../core/colorThemes';
import { t } from '../i18n';
import { useEditor } from '../state/store';

const st = () => useEditor.getState();

const shade = (hex: string, k: number) => {
  const n = parseInt(hex.slice(1), 16), c = (v: number) => Math.max(0, Math.min(255, Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k))));
  return '#' + [c(n >> 16), c((n >> 8) & 255), c(n & 255)].map((v) => v.toString(16).padStart(2, '0')).join('');
};

/** A tiny isometric cube: lit top, mid left face, darker right face. */
function Cube({ x, y, s, fill, stroke }: { x: number; y: number; s: number; fill: string; stroke: string }) {
  const h = s * .58, d = s;
  const top = `${x},${y} ${x + s},${y + h / 2 * 1} ${x},${y + h} ${x - s},${y + h / 2}`;
  const left = `${x - s},${y + h / 2} ${x},${y + h} ${x},${y + h + d} ${x - s},${y + h / 2 + d}`;
  const right = `${x},${y + h} ${x + s},${y + h / 2} ${x + s},${y + h / 2 + d} ${x},${y + h + d}`;
  return <g stroke={stroke} strokeWidth="1" strokeLinejoin="round"><polygon points={left} fill={shade(fill, -.12)} /><polygon points={right} fill={shade(fill, -.26)} /><polygon points={top} fill={shade(fill, .18)} /></g>;
}

export function ThemePreview({ theme }: { theme: ColorTheme }) {
  const R = theme.roles, bg = theme.background || '#f4f1e9';
  return (
    <svg viewBox="0 0 120 64" width="100%" height="64" aria-hidden="true" style={{ display: 'block', borderRadius: 8, background: bg }}>
      <path d="M14 46 L60 23 L106 46" fill="none" stroke={theme.edge} strokeWidth="1.2" strokeDasharray="3 3" opacity=".7" />
      <Cube x={30} y={22} s={13} fill={R.compute.fill} stroke={R.compute.stroke} />
      <Cube x={60} y={10} s={13} fill={R.data.fill} stroke={R.data.stroke} />
      <Cube x={90} y={22} s={13} fill={R.network.fill} stroke={R.network.stroke} />
    </svg>
  );
}

/** Theme cards; applying is one undoable step (Ctrl+Z restores the previous colours). */
export function ColorThemePicker({ pageId, ids }: { pageId: string; ids?: string[] }) {
  return (
    <div className="theme-grid">
      {COLOR_THEMES.map((th) => (
        <button key={th.id} type="button" className="theme-card" title={ids?.length ? t('Apply to the selection') : t('Apply to the whole page')} onClick={() => st().run(applyColorTheme(pageId, th.id, ids))}>
          <ThemePreview theme={th} />
          <span>{t(th.name)}</span>
        </button>
      ))}
    </div>
  );
}
