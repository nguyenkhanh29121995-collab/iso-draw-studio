import type { ReactNode } from 'react';

/** Small isometric illustrations for empty lists — drawn with the same
 *  lit-top / shaded-sides rule as the 3D blocks, in theme-aware colours. */
type Art = 'projects' | 'trash' | 'search' | 'comments' | 'shared';

// Iso helpers: a block standing on the paper at (x, y) with half-width w and height h.
const top = (x: number, y: number, w: number) => `${x},${y} ${x + w},${y + w / 2} ${x},${y + w} ${x - w},${y + w / 2}`;
const left = (x: number, y: number, w: number, h: number) => `${x - w},${y + w / 2} ${x},${y + w} ${x},${y + w + h} ${x - w},${y + w / 2 + h}`;
const right = (x: number, y: number, w: number, h: number) => `${x},${y + w} ${x + w},${y + w / 2} ${x + w},${y + w / 2 + h} ${x},${y + w + h}`;

function Block({ x, y, w, h, c }: { x: number; y: number; w: number; h: number; c: 'a' | 'b' | 'c' | 'd' }) {
  return (
    <g className={'es-blk es-' + c}>
      <polygon className="l" points={left(x, y, w, h)} />
      <polygon className="r" points={right(x, y, w, h)} />
      <polygon className="t" points={top(x, y, w)} />
    </g>
  );
}

function Picture({ art }: { art: Art }) {
  return (
    <svg viewBox="0 0 160 110" width="160" height="110" aria-hidden="true" className="es-art">
      {/* the paper tile everything stands on */}
      <polygon className="es-floor" points={top(80, 44, 66)} />
      {art === 'projects' && <>
        <Block x={58} y={52} w={22} h={10} c="a" />
        <Block x={102} y={52} w={22} h={18} c="b" />
        <Block x={80} y={30} w={22} h={30} c="c" />
        <polygon className="es-dash" points={top(80, 68, 22)} />
      </>}
      {art === 'shared' && <>
        <Block x={62} y={48} w={20} h={22} c="a" />
        <Block x={100} y={48} w={20} h={22} c="c" />
        <path className="es-link" d="M70 44 Q81 26 92 44" />
      </>}
      {art === 'trash' && <>
        <Block x={80} y={40} w={26} h={30} c="d" />
        <polygon className="es-hole" points={top(80, 40, 20).split(' ').map((p) => { const [a, b] = p.split(',').map(Number); return `${a},${b + 3}`; }).join(' ')} />
        <circle className="es-spark" cx="118" cy="38" r="2.5" /><circle className="es-spark" cx="44" cy="52" r="2" />
      </>}
      {art === 'search' && <>
        <Block x={70} y={46} w={22} h={20} c="b" />
        <g className="es-lens"><circle cx="104" cy="44" r="13" /><path d="M113 53 L124 64" /></g>
      </>}
      {art === 'comments' && <>
        <Block x={68} y={50} w={20} h={16} c="a" />
        <g className="es-bubble"><path d="M92 22 h34 a6 6 0 0 1 6 6 v14 a6 6 0 0 1 -6 6 h-20 l-8 8 v-8 h-6 a6 6 0 0 1 -6 -6 v-14 a6 6 0 0 1 6 -6 z" /><circle cx="101" cy="35" r="1.8" /><circle cx="109" cy="35" r="1.8" /><circle cx="117" cy="35" r="1.8" /></g>
      </>}
    </svg>
  );
}

export function EmptyState({ art, title, children }: { art: Art; title: string; children?: ReactNode }) {
  return (
    <div className="empty-state" role="status">
      <Picture art={art} />
      <b>{title}</b>
      {children && <p className="muted small">{children}</p>}
    </div>
  );
}
