/** Diagram colour themes: one click recolours every shape and connector with a
 *  palette whose colours were chosen to sit together (fill, outline, connector,
 *  label and page colour). Shapes are coloured by *role* (compute, data,
 *  network…), so a themed diagram still reads at a glance. */
import { command, editDoc, type Command } from './history';
import { shapeDef } from './shapes';
import type { DiagramNode, DiagramPage, Id } from './types';

export type ColorRole = 'compute' | 'data' | 'network' | 'app' | 'async' | 'security' | 'people' | 'start' | 'decision' | 'doc' | 'container' | 'neutral';
interface Swatch { fill: string; stroke: string }
export interface ColorTheme {
  id: string; name: string;
  /** page colour ('' = the app's paper) */
  background: string;
  edge: string; text: string; subtle: string;
  roles: Record<ColorRole, Swatch>;
  /** extra glow on outlines (night themes) */
  glow?: boolean;
}

const r = (fill: string, stroke: string): Swatch => ({ fill, stroke });

export const COLOR_THEMES: ColorTheme[] = [
  {
    id: 'pastel', name: 'Pastel', background: '', edge: '#2b2a27', text: '#2b2a27', subtle: '#766f61',
    roles: {
      compute: r('#8db7f2', '#2b2a27'), data: r('#f4d47c', '#2b2a27'), network: r('#7fd1c7', '#2b2a27'), app: r('#ffffff', '#2b2a27'),
      async: r('#fdf0e2', '#e0873f'), security: r('#f29c9c', '#2b2a27'), people: r('#7fb3f0', '#2b2a27'), start: r('#a9d98b', '#2b2a27'),
      decision: r('#f4d47c', '#2b2a27'), doc: r('#f6b37f', '#2b2a27'), container: r('#f1eefa', '#7a5cc7'), neutral: r('#ffffff', '#2b2a27'),
    },
  },
  {
    id: 'blueprint', name: 'Blueprint', background: '#eaf2fb', edge: '#1f4e8c', text: '#12345a', subtle: '#4a6a8f',
    roles: {
      compute: r('#a9c9ef', '#1f4e8c'), data: r('#cfe2f7', '#1f4e8c'), network: r('#bfe0ea', '#1f6d8c'), app: r('#f7fbff', '#1f4e8c'),
      async: r('#dbe7fb', '#3b6fc4'), security: r('#d9d6f5', '#4b45a3'), people: r('#c3d8f3', '#1f4e8c'), start: r('#cde7e3', '#1f6d6a'),
      decision: r('#e3ecfa', '#1f4e8c'), doc: r('#eef4fc', '#1f4e8c'), container: r('#f4f8fd', '#4a78b5'), neutral: r('#f7fbff', '#1f4e8c'),
    },
  },
  {
    id: 'mint', name: 'Mint & coral', background: '#f3f8f4', edge: '#24443c', text: '#1d3a33', subtle: '#5c7a71',
    roles: {
      compute: r('#9fdcc8', '#24443c'), data: r('#ffd39a', '#24443c'), network: r('#bfe6dc', '#24443c'), app: r('#ffffff', '#24443c'),
      async: r('#ffe2d1', '#d9734e'), security: r('#ffb4a2', '#24443c'), people: r('#b8d8f5', '#24443c'), start: r('#c6ecb1', '#24443c'),
      decision: r('#ffe9a8', '#24443c'), doc: r('#ffd8c2', '#24443c'), container: r('#eaf6f1', '#3f8f78'), neutral: r('#ffffff', '#24443c'),
    },
  },
  {
    id: 'ink', name: 'Ink on paper', background: '#f6f3ea', edge: '#2b2a27', text: '#2b2a27', subtle: '#6f6a5e',
    roles: {
      compute: r('#e4dfd2', '#2b2a27'), data: r('#d6d0c1', '#2b2a27'), network: r('#ece8dd', '#2b2a27'), app: r('#fbf9f3', '#2b2a27'),
      async: r('#efe9da', '#2b2a27'), security: r('#cfc7b6', '#2b2a27'), people: r('#e9e4d7', '#2b2a27'), start: r('#dcd6c6', '#2b2a27'),
      decision: r('#efe6cf', '#2b2a27'), doc: r('#f3eee1', '#2b2a27'), container: r('#f8f5ee', '#8a8475'), neutral: r('#fbf9f3', '#2b2a27'),
    },
  },
  {
    id: 'neon', name: 'Night neon', background: '#16151d', edge: '#8aa7ff', text: '#f1efff', subtle: '#aaa6c8', glow: true,
    roles: {
      compute: r('#262a44', '#7aa2ff'), data: r('#3a3322', '#ffd166'), network: r('#1f3a3a', '#3cf2d6'), app: r('#24222f', '#c9c3ff'),
      async: r('#3a2a22', '#ff9f6b'), security: r('#3a2230', '#ff6b9d'), people: r('#24304a', '#8ec5ff'), start: r('#22382a', '#7cf29a'),
      decision: r('#3a3322', '#ffd166'), doc: r('#33283a', '#e29bff'), container: r('#1c1b26', '#6b63b5'), neutral: r('#24222f', '#c9c3ff'),
    },
  },
];

export const themeById = (id: string) => COLOR_THEMES.find((x) => x.id === id);

const BY_TYPE: Record<string, ColorRole> = {
  server: 'compute', vm: 'compute', rack: 'compute', function: 'async', worker: 'async', queue: 'async', process: 'compute', subprocess: 'compute',
  database: 'data', cache: 'data', storage: 'data', table: 'data', data: 'data',
  lb: 'network', vpc: 'network', router: 'network', switch: 'network', wifi: 'network', gateway: 'network', cloud: 'network',
  firewall: 'security', auth: 'security',
  user: 'people', crowd: 'people',
  terminator: 'start', decision: 'decision', document: 'doc', note: 'doc',
  container: 'container', frame: 'container', swimlane: 'container',
};

/** The colour role of a shape: its type first, then its library group. */
export function roleOf(n: DiagramNode): ColorRole {
  if (n.kind === 'container' || n.kind === 'swimlane') return 'container';
  const direct = BY_TYPE[n.type];
  if (direct) return direct;
  const group = shapeDef(n.type).group;
  if (group === 'Cloud & Infrastructure') return 'compute';
  if (group === 'Data & Analytics') return 'data';
  if (group === 'Network') return 'network';
  if (group === 'Security & Identity') return 'security';
  if (group === 'People & Devices') return 'app';
  if (group === 'Application') return 'app';
  return 'neutral';
}

/** Recolour a page (or only `ids`). Images, text-only shapes and groups keep their look,
 *  except that free text takes the theme's text colour. */
export function themePage(page: DiagramPage, theme: ColorTheme, ids?: ReadonlySet<Id>): DiagramPage {
  const pick = (id: Id) => !ids || ids.has(id);
  const nodes = page.nodes.map((n) => {
    if (!pick(n.id) || n.kind === 'group' || n.kind === 'image') return n;
    if (n.kind === 'text') return { ...n, textStyle: { ...n.textStyle, color: theme.text } };
    const sw = theme.roles[roleOf(n)];
    return {
      ...n,
      style: { ...n.style, fill: sw.fill, stroke: sw.stroke, gradient: false, glow: !!theme.glow && n.kind !== 'container' && n.kind !== 'swimlane', glowColor: theme.glow ? sw.stroke : n.style.glowColor },
      // every palette keeps its text colour readable on both its fills and its page colour
      textStyle: { ...n.textStyle, color: theme.text },
    };
  });
  const edges = page.edges.map((e) => (pick(e.id) ? { ...e, style: { ...e.style, color: theme.edge } } : e));
  return { ...page, nodes, edges, background: ids ? page.background : { ...page.background, color: theme.background } };
}

/** Undoable: apply a colour theme to the page (or to the selected shapes and connectors). */
export const applyColorTheme = (pageId: Id, themeId: string, ids?: Id[]): Command =>
  command('Colour theme', (doc) => editDoc(doc, (d) => {
    const theme = themeById(themeId); if (!theme) return false;
    const i = d.pages.findIndex((p) => p.id === pageId); if (i < 0) return false;
    d.pages[i] = themePage(d.pages[i], theme, ids?.length ? new Set(ids) : undefined);
  }));
