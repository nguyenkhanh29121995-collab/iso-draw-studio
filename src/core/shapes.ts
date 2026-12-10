import { EXPANDED_SHAPES, EXPANDED_SHAPE_GROUPS } from './expandedShapes';
import type { LabelPosition, NodeKind, NodeStyle, TableColumn, TextStyle } from './types';

/** Base 3D geometry families implemented by the renderer (render/shapes3d.ts). */
export type Geom =
  | 'box' | 'card' | 'cylinder' | 'ellipse' | 'diamond' | 'hexagon' | 'triangle' | 'pill'
  | 'parallelogram' | 'document' | 'note' | 'cloud' | 'actor' | 'crowd' | 'text' | 'image'
  | 'container' | 'swimlane' | 'table' | 'sphere' | 'cone' | 'pyramid' | 'arrow' | 'server' | 'queue'
  /** a sequence-diagram lifeline: one dashed line down the middle (connectors attach along its sides) */
  | 'lifeline'
  /** any outline given as normalised points (ShapeDef.poly), extruded in 3D */
  | 'poly'
  /** v1.31: a flat ring (an ellipse with a hole) — a hash ring, a track, a cycle */
  | 'ring';

export type DiagramCategory = 'architecture' | 'flowchart' | 'general';

export interface ShapeDef {
  type: string;
  name: string;
  group: string;
  category: DiagramCategory[];
  geom: Geom;
  kind: NodeKind;
  icon?: string;
  w: number;
  h: number;
  depth: number;
  fill: string;
  stroke?: string;
  labelPos: LabelPosition;
  pill?: boolean;
  /** draw.io style used for XML export */
  drawio: string;
  /** outline for geom 'poly': points in 0..1 of width/height, clockwise from top-left */
  poly?: [number, number][];
  /** per-shape defaults merged into new nodes */
  style?: Partial<NodeStyle>;
  textStyle?: Partial<TextStyle>;
  columns?: TableColumn[];
}

const A: DiagramCategory[] = ['architecture'];
const F: DiagramCategory[] = ['flowchart'];
const G: DiagramCategory[] = ['general', 'flowchart', 'architecture'];

const s = (type: string, name: string, group: string, category: DiagramCategory[], geom: Geom, w: number, h: number, depth: number, fill: string,
  extra: Partial<ShapeDef> = {}): ShapeDef => ({
  type, name, group, category, geom, kind: 'shape', w, h, depth, fill, labelPos: 'inside', drawio: 'rounded=1;whiteSpace=wrap;html=1;', ...extra
});

export const SHAPE_GROUPS = ['Cloud & Infrastructure', 'Application', 'Data & Analytics', 'Security & Identity', 'General', 'Simulation', 'Basic Shapes', 'Arrows', 'Flowchart', 'BPMN', 'UML', 'Network', 'People & Devices', 'Mockup / UI', 'Containers & Data', 'Lending & Finance', 'Integration Patterns', 'Kubernetes', 'DevOps & Observability', 'AI & Agents', 'ERD (Chen)', 'Mind map & Org chart', 'Timeline & Project', 'Sticky notes & Kanban', 'Business & Finance', 'Floor plan', 'E-commerce & Logistics', 'Transport', 'Buildings & City', 'Nature & Weather', 'Energy & IoT', 'Charts & Infographic', 'Education & Science', 'Symbols & Badges', 'Sequence diagram', 'Cloud service tiles', 'Boundaries', ...EXPANDED_SHAPE_GROUPS] as const;

export const SHAPES: ShapeDef[] = [
  // Cloud & Infrastructure
  s('cloud', 'Cloud', 'Cloud & Infrastructure', A, 'cloud', 150, 90, 40, '#f4f8fd', { icon: 'cloud', drawio: 'ellipse;shape=cloud;whiteSpace=wrap;html=1;' }),
  s('server', 'Server', 'Cloud & Infrastructure', A, 'server', 110, 90, 70, '#8db7f2', { icon: 'server', labelPos: 'below', pill: true }),
  s('vm', 'Container', 'Cloud & Infrastructure', A, 'box', 110, 90, 50, '#7fd1c7', { icon: 'container', labelPos: 'below', pill: true }),
  s('database', 'Database', 'Cloud & Infrastructure', A, 'cylinder', 100, 100, 80, '#f4d47c', { icon: 'database', labelPos: 'below', pill: true, drawio: 'shape=cylinder3;whiteSpace=wrap;html=1;boundedLbl=1;size=12;' }),
  s('lb', 'Load Balancer', 'Cloud & Infrastructure', A, 'hexagon', 110, 96, 30, '#7fd1c7', { icon: 'globe', labelPos: 'below', pill: true, drawio: 'shape=hexagon;perimeter=hexagonPerimeter2;whiteSpace=wrap;html=1;' }),
  s('vpc', 'VPC', 'Cloud & Infrastructure', A, 'card', 110, 90, 30, '#ece6fa', { icon: 'network', labelPos: 'below', pill: true }),
  s('cache', 'Cache', 'Cloud & Infrastructure', A, 'cylinder', 100, 100, 60, '#dff7f2', { icon: 'layers', labelPos: 'below', pill: true, stroke: '#0ea59a', drawio: 'shape=cylinder3;whiteSpace=wrap;html=1;' }),
  s('storage', 'Object Storage', 'Cloud & Infrastructure', A, 'cylinder', 100, 90, 50, '#a9d98b', { icon: 'storage', labelPos: 'below', pill: true, drawio: 'shape=cylinder3;whiteSpace=wrap;html=1;' }),
  s('rack', 'Server Rack', 'Cloud & Infrastructure', A, 'server', 80, 80, 140, '#5b6170', { icon: 'server', labelPos: 'below', pill: true }),
  // Application
  s('service', 'Service', 'Application', A, 'card', 200, 64, 24, '#ffffff', { icon: 'stack' }),
  s('microservice', 'Microservice', 'Application', A, 'card', 200, 64, 24, '#ffffff', { icon: 'box', stroke: '#7a5cc7' }),
  s('webapp', 'App', 'Application', A, 'card', 160, 64, 24, '#ffffff', { icon: 'app' }),
  s('api', 'API', 'Application', A, 'card', 160, 64, 24, '#ffffff', { icon: 'api' }),
  s('gateway', 'API Gateway', 'Application', A, 'card', 200, 90, 30, '#dff7f2', { icon: 'gateway', stroke: '#0ea59a' }),
  s('function', 'Function', 'Application', A, 'card', 160, 64, 24, '#fdf0e2', { icon: 'code', stroke: '#e0873f' }),
  s('queue', 'Queue', 'Application', A, 'queue', 190, 64, 30, '#fdf0e2', { icon: 'queue', stroke: '#e0873f' }),
  s('worker', 'Worker', 'Application', A, 'card', 200, 64, 24, '#fdf0e2', { icon: 'api', stroke: '#e0873f' }),
  s('monitoring', 'Monitoring', 'Application', A, 'card', 150, 56, 20, '#ffffff', { icon: 'chart' }),
  s('logging', 'Logging', 'Application', A, 'card', 150, 56, 20, '#ffffff', { icon: 'logs' }),
  s('cicd', 'CI / CD', 'Application', A, 'card', 150, 56, 20, '#ffffff', { icon: 'cicd' }),
  s('auth', 'Auth', 'Application', A, 'card', 150, 56, 20, '#ffffff', { icon: 'shield' }),
  // General
  s('rect', 'Rectangle', 'General', G, 'box', 120, 70, 24, '#ffffff', { drawio: 'whiteSpace=wrap;html=1;' }),
  s('rounded', 'Rounded', 'General', G, 'card', 120, 70, 24, '#ffffff'),
  s('ellipse', 'Ellipse', 'General', G, 'ellipse', 120, 80, 24, '#ffffff', { drawio: 'ellipse;whiteSpace=wrap;html=1;' }),
  s('diamond', 'Diamond', 'General', G, 'diamond', 110, 110, 24, '#ffffff', { drawio: 'rhombus;whiteSpace=wrap;html=1;' }),
  s('hexagon', 'Hexagon', 'General', G, 'hexagon', 120, 100, 24, '#ffffff', { drawio: 'shape=hexagon;perimeter=hexagonPerimeter2;whiteSpace=wrap;html=1;' }),
  s('triangle', 'Triangle', 'General', G, 'triangle', 110, 100, 24, '#ffffff', { drawio: 'triangle;direction=north;whiteSpace=wrap;html=1;' }),
  s('cube', 'Cube', 'General', G, 'box', 90, 90, 90, '#e8e2d6'),
  s('sphere', 'Sphere', 'General', G, 'sphere', 90, 90, 90, '#f29c9c', { drawio: 'ellipse;whiteSpace=wrap;html=1;' }),
  s('cone', 'Cone', 'General', G, 'cone', 90, 90, 100, '#f6b37f', { drawio: 'triangle;direction=north;whiteSpace=wrap;html=1;' }),
  s('pyramid', 'Pyramid', 'General', G, 'pyramid', 100, 100, 90, '#f4d47c', { drawio: 'triangle;direction=north;whiteSpace=wrap;html=1;' }),
  s('arrow', 'Block Arrow', 'General', G, 'arrow', 140, 70, 20, '#f6b37f', { drawio: 'shape=singleArrow;whiteSpace=wrap;html=1;' }),
  s('note', 'Note', 'General', G, 'note', 140, 100, 4, '#fff1a6', { drawio: 'shape=note;whiteSpace=wrap;html=1;' }),
  s('custom', 'Custom polygon', 'General', G, 'poly', 140, 100, 12, '#dff7f2', { poly: [[0,.2],[.5,0],[1,.2],[.85,1],[.15,1]], drawio: 'whiteSpace=wrap;html=1;' }),
  s('freehand', 'Freehand stroke', 'General', G, 'poly', 140, 100, 0, '#ffffff', { poly: [[0,0],[1,0],[1,1]], drawio: 'whiteSpace=wrap;html=1;', labelPos: 'hidden' }),
  s('text', 'Text', 'General', G, 'text', 200, 40, 0, '#ffffff', { kind: 'text', drawio: 'text;html=1;' }),
  s('image', 'Image', 'General', G, 'image', 160, 120, 4, '#ffffff', { kind: 'image', labelPos: 'below', pill: true, drawio: 'shape=image;html=1;' }),
  // Flowchart
  s('terminator', 'Start / End', 'Flowchart', F, 'pill', 140, 60, 24, '#a9d98b', { drawio: 'rounded=1;arcSize=50;whiteSpace=wrap;html=1;' }),
  s('process', 'Process', 'Flowchart', F, 'box', 140, 70, 24, '#8db7f2', { drawio: 'whiteSpace=wrap;html=1;' }),
  s('decision', 'Decision', 'Flowchart', F, 'diamond', 130, 110, 24, '#f4d47c', { drawio: 'rhombus;whiteSpace=wrap;html=1;' }),
  s('data', 'Data I/O', 'Flowchart', F, 'parallelogram', 150, 70, 24, '#c9b6f2', { drawio: 'shape=parallelogram;perimeter=parallelogramPerimeter;whiteSpace=wrap;html=1;' }),
  s('document', 'Document', 'Flowchart', F, 'document', 140, 80, 24, '#f6b37f', { drawio: 'shape=document;whiteSpace=wrap;html=1;boundedLbl=1;' }),
  s('subprocess', 'Subprocess', 'Flowchart', F, 'box', 140, 70, 24, '#dff7f2', { drawio: 'shape=process;whiteSpace=wrap;html=1;' }),
  // Network
  s('router', 'Router', 'Network', A, 'cylinder', 100, 70, 30, '#7fd1c7', { icon: 'router', labelPos: 'below', pill: true }),
  s('switch', 'Switch', 'Network', A, 'box', 140, 56, 24, '#8db7f2', { icon: 'switch', labelPos: 'below', pill: true }),
  s('firewall', 'Firewall', 'Network', A, 'box', 120, 50, 60, '#f29c9c', { icon: 'shield', labelPos: 'below', pill: true }),
  s('wifi', 'Access Point', 'Network', A, 'cylinder', 80, 80, 20, '#e8e2d6', { icon: 'wifi', labelPos: 'below', pill: true }),
  // People & Devices
  s('user', 'User', 'People & Devices', G, 'actor', 70, 70, 80, '#7fb3f0', { icon: 'user', labelPos: 'below', pill: true, drawio: 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;' }),
  s('crowd', 'Users', 'People & Devices', A, 'crowd', 200, 90, 30, '#efe7d8', { icon: 'users', labelPos: 'below', pill: true, drawio: 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;' }),
  s('desktop', 'Web App', 'People & Devices', A, 'card', 120, 90, 20, '#ffffff', { icon: 'monitor' }),
  s('phone', 'Mobile App', 'People & Devices', A, 'card', 100, 100, 20, '#ffffff', { icon: 'mobile' }),
  s('thirdparty', 'Third-party App', 'People & Devices', A, 'card', 120, 90, 20, '#ffffff', { icon: 'code' }),
  // Containers & data
  s('container', 'Container', 'Containers & Data', G, 'container', 420, 280, 6, '#f1eefa', { kind: 'container', labelPos: 'top', stroke: '#7a5cc7', drawio: 'rounded=1;arcSize=4;dashed=1;verticalAlign=top;align=left;spacingLeft=8;container=1;whiteSpace=wrap;html=1;' }),
  s('frame', 'Frame', 'Containers & Data', G, 'container', 420, 280, 6, '#ffffff', { kind: 'container', labelPos: 'top', drawio: 'rounded=0;verticalAlign=top;align=left;spacingLeft=8;container=1;whiteSpace=wrap;html=1;' }),
  s('swimlane', 'Swimlane', 'Containers & Data', G, 'swimlane', 560, 300, 6, '#ffffff', { kind: 'swimlane', labelPos: 'top', drawio: 'swimlane;horizontal=0;whiteSpace=wrap;html=1;' }),
  s('table', 'Table', 'Containers & Data', G, 'table', 200, 140, 16, '#ffffff', { kind: 'table', labelPos: 'top', drawio: 'shape=table;startSize=30;container=1;collapsible=0;html=1;' })
];


/* ---------------------------------------------------------------- polygon helpers (normalised 0..1) */
type Pt = [number, number];
const round = (n: number) => Math.round(n * 1000) / 1000;
const ngon = (n: number, rot = -Math.PI / 2): Pt[] => Array.from({ length: n }, (_, i) => { const a = rot + (i * 2 * Math.PI) / n; return [round(.5 + .5 * Math.cos(a)), round(.5 + .5 * Math.sin(a))] as Pt; });
const star = (n: number, inner: number): Pt[] => Array.from({ length: n * 2 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / n, r = i % 2 ? inner * .5 : .5; return [round(.5 + r * Math.cos(a)), round(.5 + r * Math.sin(a))] as Pt; });
/** arc points from angle a0 to a1 on an ellipse centred (cx, cy) with radii (rx, ry) */
const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, steps = 10): Pt[] => Array.from({ length: steps + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / steps; return [round(cx + rx * Math.cos(a)), round(cy + ry * Math.sin(a))] as Pt; });
const P = Math.PI;
export const POLYS: Record<string, Pt[]> = {
  pentagon: ngon(5), octagon: ngon(8, -P / 8), heptagon: ngon(7), decagon: ngon(10),
  star5: star(5, .45), star6: star(6, .55), star8: star(8, .62), burst: star(12, .72),
  trapezoid: [[.2, 0], [.8, 0], [1, 1], [0, 1]],
  manualOp: [[0, 0], [1, 0], [.8, 1], [.2, 1]],
  manualInput: [[0, .3], [1, 0], [1, 1], [0, 1]],
  cross: [[.33, 0], [.67, 0], [.67, .33], [1, .33], [1, .67], [.67, .67], [.67, 1], [.33, 1], [.33, .67], [0, .67], [0, .33], [.33, .33]],
  xshape: [[.2, 0], [.5, .3], [.8, 0], [1, .2], [.7, .5], [1, .8], [.8, 1], [.5, .7], [.2, 1], [0, .8], [.3, .5], [0, .2]],
  chevron: [[0, 0], [.75, 0], [1, .5], [.75, 1], [0, 1], [.25, .5]],
  step: [[0, 0], [.8, 0], [1, .5], [.8, 1], [0, 1]],
  callout: [[0, 0], [1, 0], [1, .72], [.42, .72], [.22, 1], [.24, .72], [0, .72]],
  calloutRound: [...arc(.5, .4, .5, .4, P * .62, P * 2.38, 18), [.22, 1]],
  doubleArrow: [[0, .5], [.22, 0], [.22, .28], [.78, .28], [.78, 0], [1, .5], [.78, 1], [.78, .72], [.22, .72], [.22, 1]],
  leftArrow: [[0, .5], [.4, 0], [.4, .3], [1, .3], [1, .7], [.4, .7], [.4, 1]],
  upArrow: [[.5, 0], [1, .4], [.7, .4], [.7, 1], [.3, 1], [.3, .4], [0, .4]],
  notchedArrow: [[0, .3], [.6, .3], [.6, 0], [1, .5], [.6, 1], [.6, .7], [0, .7], [.12, .5]],
  lshape: [[0, 0], [.4, 0], [.4, .6], [1, .6], [1, 1], [0, 1]],
  frameCorner: [[0, 0], [1, 0], [1, .25], [.25, .25], [.25, 1], [0, 1]],
  parallelogramL: [[0, 0], [.82, 0], [1, 1], [.18, 1]],
  heart: [[.5, 1], [.06, .5], ...arc(.27, .3, .23, .25, P * .85, P * 2, 12), ...arc(.73, .3, .23, .25, P, P * 2.15, 12), [.94, .5]],
  bolt: [[.55, 0], [.15, .55], [.45, .55], [.35, 1], [.85, .4], [.55, .4], [.7, 0]],
  tag: [[0, 0], [.75, 0], [1, .5], [.75, 1], [0, 1]],
  banner: [[0, 0], [1, 0], [.88, .5], [1, 1], [0, 1], [.12, .5]],
  delay: [[0, 0], [.6, 0], ...arc(.6, .5, .4, .5, -P / 2, P / 2, 12).slice(1), [0, 1]],
  display: [[.18, 0], [.8, 0], ...arc(.8, .5, .2, .5, -P / 2, P / 2, 10).slice(1), [.18, 1], [0, .5]],
  storedData: [...arc(.15, .5, .15, .5, P / 2, P * 1.5, 10), ...arc(1, .5, .12, .5, P * 1.5, P / 2, 10)],
  offPage: [[0, 0], [1, 0], [1, .65], [.5, 1], [0, .65]],
  card: [[.2, 0], [1, 0], [1, 1], [0, 1], [0, .25]],
  loopLimit: [[.15, 0], [.85, 0], [1, .3], [1, 1], [0, 1], [0, .3]],
  merge: [[0, 0], [1, 0], [.5, 1]],
  sort: [[.5, 0], [1, .5], [.5, 1], [0, .5]],
  funnel: [[0, 0], [1, 0], [.62, .5], [.62, .88], [.38, 1], [.38, .5]],
  pinPoly: [...arc(.5, .36, .36, .36, P * .78, P * 2.22, 14), [.5, 1]],
  housePoly: [[.5, 0], [1, .42], [.88, .42], [.88, 1], [.12, 1], [.12, .42], [0, .42]],
  pinePoly: [[.5, 0], [.82, .34], [.68, .34], [.94, .66], [.76, .66], [1, .92], [.58, .92], [.58, 1], [.42, 1], [.42, .92], [0, .92], [.24, .66], [.06, .66], [.32, .34], [.18, .34]],
  treePoly: [...arc(.5, .36, .46, .36, P * .62, P * 2.38, 16), [.58, .78], [.58, 1], [.42, 1], [.42, .78]],
  mountainPoly: [[.3, 0], [.62, .5], [.74, .32], [1, 1], [0, 1]],
  dropPoly: [[.5, 0], ...arc(.5, .62, .36, .38, -P * .25, P * 1.25, 14)],
  flamePoly: [[.5, 0], [.78, .32], [.92, .62], [.82, .9], [.5, 1], [.18, .9], [.08, .62], [.24, .3]],
  gemPoly: [[.25, 0], [.75, 0], [1, .3], [.5, 1], [0, .3]],
  crownPoly: [[0, 1], [.04, .25], [.3, .55], [.5, 0], [.7, .55], [.96, .25], [1, 1]],
  hourglassPoly: [[.1, 0], [.9, 0], [.9, .12], [.58, .5], [.9, .88], [.9, 1], [.1, 1], [.1, .88], [.42, .5], [.1, .12]],
  badgePoly: [[.5, 0], [.68, .1], [.88, .08], [.94, .3], [1, .5], [.94, .7], [.88, .92], [.68, .9], [.5, 1], [.32, .9], [.12, .92], [.06, .7], [0, .5], [.06, .3], [.12, .08], [.32, .1]],
  roadPoly: [[0, 0], [.85, 0], [1, .5], [.85, 1], [0, 1], [.15, .5]],
  hexagonTall: [[.5, 0], [1, .25], [1, .75], [.5, 1], [0, .75], [0, .25]],
  shield: [[.5, 0], [1, .15], [.95, .55], [.5, 1], [.05, .55], [0, .15]],
  folder: [[0, .12], [.38, .12], [.45, 0], [1, 0], [1, 1], [0, 1]],
  tabbed: [[0, .2], [0, 0], [.4, 0], [.4, .2], [1, .2], [1, 1], [0, 1]],
  speech: [[0, 0], [1, 0], [1, .7], [.35, .7], [.15, 1], [.18, .7], [0, .7]],
  diamondWide: [[.5, 0], [1, .5], [.5, 1], [0, .5]],
  triangleRight: [[0, 0], [1, 1], [0, 1]],
  triangleDown: [[0, 0], [1, 0], [.5, 1]],
  plusThin: [[.42, 0], [.58, 0], [.58, .42], [1, .42], [1, .58], [.58, .58], [.58, 1], [.42, 1], [.42, .58], [0, .58], [0, .42], [.42, .42]],
  moon: [...arc(.5, .5, .5, .5, P * .35, P * 1.65, 14), ...arc(.72, .5, .38, .42, P * 1.5, P * .5, 10).slice(1, -1)],
};
const poly = (type: string, name: string, group: string, cat: DiagramCategory[], key: keyof typeof POLYS, w: number, h: number, depth: number, fill: string, extra: Partial<ShapeDef> = {}) =>
  s(type, name, group, cat, 'poly', w, h, depth, fill, { poly: POLYS[key], drawio: 'whiteSpace=wrap;html=1;', ...extra });
const svc = (type: string, name: string, group: string, icon: string, fill = '#ffffff', stroke?: string, extra: Partial<ShapeDef> = {}) =>
  s(type, name, group, A, 'card', 170, 60, 22, fill, { icon, stroke, ...extra });
const node3d = (type: string, name: string, group: string, geom: Geom, icon: string, fill: string, depth = 60, extra: Partial<ShapeDef> = {}) =>
  s(type, name, group, A, geom, 100, 90, depth, fill, { icon, labelPos: 'below', pill: true, ...extra });

const MORE: ShapeDef[] = [
  // Cloud & infrastructure (generic, vendor-neutral)
  node3d('cdn', 'CDN', 'Cloud & Infrastructure', 'hexagon', 'globe', '#dff1fb'),
  node3d('dns', 'DNS', 'Cloud & Infrastructure', 'cylinder', 'signpost', '#e8e2d6', 30),
  node3d('k8s', 'K8s Cluster', 'Cloud & Infrastructure', 'poly', 'helm', '#c7d8fb', 40, { poly: POLYS.hexagonTall, drawio: 'shape=hexagon;whiteSpace=wrap;html=1;' }),
  node3d('pod', 'Pod', 'Cloud & Infrastructure', 'hexagon', 'container', '#dfe9fd', 40),
  node3d('vmachine', 'Virtual Machine', 'Cloud & Infrastructure', 'box', 'cpu', '#c9b6f2', 60),
  node3d('broker', 'Message Broker', 'Cloud & Infrastructure', 'queue', 'queue', '#fdf0e2', 40, { stroke: '#e0873f' }),
  s('eventbus', 'Event Bus', 'Cloud & Infrastructure', A, 'pill', 260, 46, 20, '#fdf0e2', { icon: 'bolt', stroke: '#e0873f', drawio: 'rounded=1;arcSize=50;whiteSpace=wrap;html=1;' }),
  node3d('region', 'Region', 'Cloud & Infrastructure', 'container', 'globe', '#f4f8fd', 6, { kind: 'container', labelPos: 'top', pill: false, w: 520, h: 320, stroke: '#3d6fd6', drawio: 'rounded=1;arcSize=3;dashed=1;verticalAlign=top;align=left;container=1;whiteSpace=wrap;html=1;' }),
  node3d('az', 'Availability Zone', 'Cloud & Infrastructure', 'container', 'layers', '#f6fbf3', 6, { kind: 'container', labelPos: 'top', pill: false, w: 360, h: 260, stroke: '#4f9a3a', drawio: 'rounded=1;arcSize=3;dashed=1;verticalAlign=top;align=left;container=1;whiteSpace=wrap;html=1;' }),
  node3d('subnet', 'Subnet', 'Cloud & Infrastructure', 'container', 'network', '#fbfaf6', 6, { kind: 'container', labelPos: 'top', pill: false, w: 300, h: 200, stroke: '#8a8475', drawio: 'rounded=0;dashed=1;verticalAlign=top;align=left;container=1;whiteSpace=wrap;html=1;' }),
  node3d('nas', 'File Storage', 'Cloud & Infrastructure', 'box', 'folder', '#f4d47c', 50),
  node3d('backup', 'Backup', 'Cloud & Infrastructure', 'cylinder', 'archive', '#e8e2d6', 50),
  svc('scheduler', 'Scheduler', 'Application', 'clock'),
  svc('email', 'Email Service', 'Application', 'mail'),
  svc('notify', 'Notifications', 'Application', 'bell', '#fff8e1', '#e0a33f'),
  svc('payment', 'Payment Gateway', 'Application', 'card', '#eef8f1', '#4f9a3a'),
  svc('search', 'Search Engine', 'Application', 'search'),
  svc('ai', 'AI / ML Model', 'Application', 'sparkle', '#f6f3fd', '#7a5cc7'),
  svc('llm', 'LLM Agent', 'Application', 'sparkle', '#ebe4fa', '#7a5cc7'),
  svc('webhook', 'Webhook', 'Application', 'link'),
  svc('graphql', 'GraphQL API', 'Application', 'api', '#fdf0f7', '#c2408a'),
  svc('frontend', 'Frontend', 'Application', 'monitor'),
  svc('backend', 'Backend', 'Application', 'server'),
  svc('cron', 'Cron Job', 'Application', 'clock', '#fdf0e2', '#e0873f'),
  svc('ratelimit', 'Rate Limiter', 'Application', 'gauge'),
  svc('featureflag', 'Feature Flags', 'Application', 'flag'),
  // Data & analytics
  node3d('warehouse', 'Data Warehouse', 'Data & Analytics', 'cylinder', 'warehouse', '#c7d8fb', 90, { w: 130, h: 110 }),
  node3d('datalake', 'Data Lake', 'Data & Analytics', 'cylinder', 'waves', '#dff1fb', 50, { w: 140, h: 100 }),
  node3d('nosql', 'NoSQL DB', 'Data & Analytics', 'cylinder', 'doc', '#a9d98b', 70),
  node3d('graphdb', 'Graph DB', 'Data & Analytics', 'cylinder', 'branch', '#c9b6f2', 70),
  node3d('tsdb', 'Time-series DB', 'Data & Analytics', 'cylinder', 'chart', '#f6b37f', 70),
  node3d('vectordb', 'Vector DB', 'Data & Analytics', 'cylinder', 'sparkle', '#ebe4fa', 70),
  node3d('replica', 'Read Replica', 'Data & Analytics', 'cylinder', 'database', '#fff1a6', 60),
  svc('etl', 'ETL / Pipeline', 'Data & Analytics', 'branch', '#eaf1fb', '#3d6fd6'),
  svc('stream', 'Stream Processor', 'Data & Analytics', 'waves', '#eaf1fb', '#3d6fd6'),
  svc('bi', 'BI Dashboard', 'Data & Analytics', 'chart'),
  svc('notebook', 'Notebook', 'Data & Analytics', 'code'),
  // Security & identity
  svc('idp', 'Identity Provider', 'Security & Identity', 'key', '#fdf6e3', '#b07d20'),
  svc('vault', 'Secrets Vault', 'Security & Identity', 'lock', '#fdf6e3', '#b07d20'),
  svc('waf', 'WAF', 'Security & Identity', 'shield', '#fde3dd', '#d8442f'),
  svc('iam', 'IAM / Roles', 'Security & Identity', 'users'),
  svc('audit', 'Audit Log', 'Security & Identity', 'logs'),
  node3d('hsm', 'HSM / KMS', 'Security & Identity', 'box', 'key', '#f4d47c', 50),
  poly('shieldshape', 'Shield', 'Security & Identity', A, 'shield', 90, 100, 24, '#fde3dd', { icon: 'shield', stroke: '#d8442f' }),
  // Basic shapes
  poly('pentagon', 'Pentagon', 'Basic Shapes', G, 'pentagon', 100, 96, 24, '#ffffff'),
  poly('octagon', 'Octagon', 'Basic Shapes', G, 'octagon', 100, 100, 24, '#ffffff'),
  poly('heptagon', 'Heptagon', 'Basic Shapes', G, 'heptagon', 100, 100, 24, '#ffffff'),
  poly('decagon', 'Decagon', 'Basic Shapes', G, 'decagon', 100, 100, 24, '#ffffff'),
  poly('star', 'Star', 'Basic Shapes', G, 'star5', 100, 96, 24, '#f4d47c', { drawio: 'shape=mxgraph.basic.star;whiteSpace=wrap;html=1;' }),
  poly('star6', '6-point Star', 'Basic Shapes', G, 'star6', 100, 100, 24, '#f4d47c'),
  poly('burst', 'Burst', 'Basic Shapes', G, 'burst', 110, 110, 20, '#f6b37f'),
  poly('trapezoid', 'Trapezoid', 'Basic Shapes', G, 'trapezoid', 130, 80, 24, '#ffffff', { drawio: 'shape=trapezoid;perimeter=trapezoidPerimeter;whiteSpace=wrap;html=1;' }),
  poly('cross', 'Cross', 'Basic Shapes', G, 'cross', 90, 90, 24, '#f29c9c', { drawio: 'shape=cross;whiteSpace=wrap;html=1;' }),
  poly('xmark', 'X', 'Basic Shapes', G, 'xshape', 90, 90, 20, '#f29c9c'),
  poly('plus', 'Plus', 'Basic Shapes', G, 'plusThin', 90, 90, 20, '#a9d98b'),
  poly('heart', 'Heart', 'Basic Shapes', G, 'heart', 100, 90, 24, '#f29c9c'),
  poly('bolt', 'Lightning', 'Basic Shapes', G, 'bolt', 70, 110, 20, '#f4d47c'),
  poly('moon', 'Moon', 'Basic Shapes', G, 'moon', 90, 100, 20, '#fff1a6'),
  poly('lshape', 'L-Shape', 'Basic Shapes', G, 'lshape', 110, 110, 24, '#ffffff'),
  poly('corner', 'Corner', 'Basic Shapes', G, 'frameCorner', 110, 110, 24, '#ffffff'),
  poly('rtriangle', 'Right Triangle', 'Basic Shapes', G, 'triangleRight', 100, 100, 24, '#ffffff'),
  poly('folder', 'Folder', 'Basic Shapes', G, 'folder', 120, 90, 24, '#f4d47c', { drawio: 'shape=folder;whiteSpace=wrap;html=1;' }),
  poly('tabbed', 'Tab', 'Basic Shapes', G, 'tabbed', 140, 90, 24, '#ffffff'),
  poly('tagshape', 'Tag', 'Basic Shapes', G, 'tag', 120, 60, 16, '#dff7f2'),
  poly('banner', 'Banner', 'Basic Shapes', G, 'banner', 180, 60, 12, '#c9b6f2'),
  poly('callout', 'Callout', 'Basic Shapes', G, 'callout', 150, 100, 8, '#ffffff', { drawio: 'shape=callout;whiteSpace=wrap;html=1;perimeter=calloutPerimeter;' }),
  poly('speech', 'Speech Bubble', 'Basic Shapes', G, 'calloutRound', 150, 100, 8, '#ffffff'),
  // Arrows
  poly('arrowleft', 'Left Arrow', 'Arrows', G, 'leftArrow', 140, 70, 20, '#f6b37f'),
  poly('arrowup', 'Up Arrow', 'Arrows', G, 'upArrow', 70, 140, 20, '#f6b37f'),
  poly('arrow2', 'Double Arrow', 'Arrows', G, 'doubleArrow', 170, 70, 20, '#f6b37f', { drawio: 'shape=doubleArrow;whiteSpace=wrap;html=1;' }),
  poly('notched', 'Notched Arrow', 'Arrows', G, 'notchedArrow', 150, 70, 20, '#f6b37f'),
  poly('chevron', 'Chevron', 'Arrows', G, 'chevron', 140, 70, 20, '#8db7f2', { drawio: 'shape=step;perimeter=stepPerimeter;fixedSize=1;whiteSpace=wrap;html=1;' }),
  poly('stepshape', 'Step', 'Arrows', G, 'step', 140, 70, 20, '#8db7f2', { drawio: 'shape=offPageConnector;direction=east;whiteSpace=wrap;html=1;' }),
  // Flowchart (classic symbols)
  poly('manualinput', 'Manual Input', 'Flowchart', F, 'manualInput', 140, 70, 24, '#c9b6f2', { drawio: 'shape=manualInput;whiteSpace=wrap;html=1;' }),
  poly('manualop', 'Manual Operation', 'Flowchart', F, 'manualOp', 140, 70, 24, '#f6b37f', { drawio: 'shape=trapezoid;perimeter=trapezoidPerimeter;direction=west;whiteSpace=wrap;html=1;' }),
  s('preparation', 'Preparation', 'Flowchart', F, 'hexagon', 150, 70, 24, '#dff7f2', { drawio: 'shape=hexagon;perimeter=hexagonPerimeter2;whiteSpace=wrap;html=1;' }),
  poly('delay', 'Delay', 'Flowchart', F, 'delay', 130, 70, 24, '#f4d47c', { drawio: 'shape=delay;whiteSpace=wrap;html=1;' }),
  poly('display', 'Display', 'Flowchart', F, 'display', 150, 70, 24, '#dff1fb', { drawio: 'shape=display;whiteSpace=wrap;html=1;' }),
  poly('offpage', 'Off-page Ref', 'Flowchart', F, 'offPage', 80, 80, 24, '#e8e2d6', { drawio: 'shape=offPageConnector;whiteSpace=wrap;html=1;' }),
  s('onpage', 'Connector', 'Flowchart', F, 'ellipse', 50, 50, 20, '#e8e2d6', { drawio: 'ellipse;whiteSpace=wrap;html=1;aspect=fixed;' }),
  poly('punchcard', 'Card', 'Flowchart', F, 'card', 130, 80, 24, '#fff1a6', { drawio: 'shape=card;whiteSpace=wrap;html=1;' }),
  poly('loop', 'Loop Limit', 'Flowchart', F, 'loopLimit', 140, 70, 24, '#ebe4fa', { drawio: 'shape=loopLimit;whiteSpace=wrap;html=1;' }),
  poly('merge', 'Merge', 'Flowchart', F, 'merge', 90, 80, 24, '#e8e2d6', { drawio: 'triangle;direction=south;whiteSpace=wrap;html=1;' }),
  s('extract', 'Extract', 'Flowchart', F, 'triangle', 90, 80, 24, '#e8e2d6', { drawio: 'triangle;direction=north;whiteSpace=wrap;html=1;' }),
  poly('sortshape', 'Sort', 'Flowchart', F, 'sort', 90, 90, 24, '#e8e2d6', { drawio: 'shape=sortShape;perimeter=rhombusPerimeter;whiteSpace=wrap;html=1;' }),
  s('datastore', 'Stored Data', 'Flowchart', F, 'cylinder', 120, 80, 40, '#f6b37f', { drawio: 'shape=dataStorage;whiteSpace=wrap;html=1;' }),
  s('multidoc', 'Multi-document', 'Flowchart', F, 'document', 150, 90, 36, '#f6b37f', { icon: 'layers', drawio: 'shape=document;whiteSpace=wrap;html=1;' }),
  // BPMN
  s('bpmnStart', 'Start Event', 'BPMN', F, 'ellipse', 54, 54, 16, '#eef8f1', { stroke: '#4f9a3a', labelPos: 'below', style: { strokeWidth: 2 }, drawio: 'ellipse;html=1;' }),
  s('bpmnInter', 'Intermediate Event', 'BPMN', F, 'ellipse', 54, 54, 16, '#fff8e1', { stroke: '#b07d20', labelPos: 'below', icon: 'clock', style: { strokeWidth: 2, strokeDash: 'dashed' }, drawio: 'ellipse;html=1;' }),
  s('bpmnMsg', 'Message Event', 'BPMN', F, 'ellipse', 54, 54, 16, '#eaf1fb', { stroke: '#3d6fd6', labelPos: 'below', icon: 'mail', style: { strokeWidth: 2 }, drawio: 'ellipse;html=1;' }),
  s('bpmnTimer', 'Timer Event', 'BPMN', F, 'ellipse', 54, 54, 16, '#fff8e1', { stroke: '#b07d20', labelPos: 'below', icon: 'clock', style: { strokeWidth: 2 }, drawio: 'ellipse;html=1;' }),
  s('bpmnEnd', 'End Event', 'BPMN', F, 'ellipse', 54, 54, 16, '#fde3dd', { stroke: '#d8442f', labelPos: 'below', style: { strokeWidth: 4 }, drawio: 'ellipse;html=1;strokeWidth=4;' }),
  s('bpmnTask', 'Task', 'BPMN', F, 'card', 140, 80, 24, '#ffffff', { style: { radius: 12 } }),
  s('bpmnUserTask', 'User Task', 'BPMN', F, 'card', 140, 80, 24, '#ffffff', { icon: 'user', style: { radius: 12 } }),
  s('bpmnServiceTask', 'Service Task', 'BPMN', F, 'card', 140, 80, 24, '#ffffff', { icon: 'gear', style: { radius: 12 } }),
  s('bpmnScript', 'Script Task', 'BPMN', F, 'card', 140, 80, 24, '#ffffff', { icon: 'code', style: { radius: 12 } }),
  s('bpmnSub', 'Sub-process', 'BPMN', F, 'card', 160, 90, 24, '#f6f3fd', { icon: 'plus', style: { radius: 12 } }),
  s('bpmnXor', 'Exclusive Gateway', 'BPMN', F, 'diamond', 60, 60, 20, '#fff8e1', { icon: 'xmark', labelPos: 'below', stroke: '#b07d20', drawio: 'rhombus;html=1;' }),
  s('bpmnAnd', 'Parallel Gateway', 'BPMN', F, 'diamond', 60, 60, 20, '#fff8e1', { icon: 'plus', labelPos: 'below', stroke: '#b07d20', drawio: 'rhombus;html=1;' }),
  s('bpmnOr', 'Inclusive Gateway', 'BPMN', F, 'diamond', 60, 60, 20, '#fff8e1', { icon: 'circle', labelPos: 'below', stroke: '#b07d20', drawio: 'rhombus;html=1;' }),
  s('bpmnData', 'Data Object', 'BPMN', F, 'note', 60, 76, 10, '#ffffff', { labelPos: 'below', drawio: 'shape=note;whiteSpace=wrap;html=1;size=14;' }),
  s('bpmnStore', 'Data Store', 'BPMN', F, 'cylinder', 70, 70, 40, '#ffffff', { labelPos: 'below', drawio: 'shape=cylinder3;whiteSpace=wrap;html=1;' }),
  s('bpmnPool', 'Pool', 'BPMN', F, 'swimlane', 620, 260, 6, '#ffffff', { kind: 'swimlane', labelPos: 'top', drawio: 'swimlane;horizontal=0;whiteSpace=wrap;html=1;' }),
  // UML
  s('umlClass', 'Class', 'UML', G, 'table', 200, 120, 16, '#fffbea', { kind: 'table', labelPos: 'top', columns: [{ name: '- id', type: 'UUID' }, { name: '- name', type: 'String' }, { name: '+ save()', type: 'void' }], drawio: 'swimlane;fontStyle=1;align=center;verticalAlign=top;childLayout=stackLayout;html=1;' }),
  s('umlInterface', 'Interface', 'UML', G, 'table', 200, 96, 16, '#eef8f1', { kind: 'table', labelPos: 'top', columns: [{ name: '+ find(id)', type: 'Entity' }, { name: '+ save(e)', type: 'void' }], textStyle: { italic: true }, drawio: 'swimlane;fontStyle=3;align=center;verticalAlign=top;html=1;' }),
  s('umlEnum', 'Enumeration', 'UML', G, 'table', 180, 100, 16, '#f6f3fd', { kind: 'table', labelPos: 'top', columns: [{ name: 'ACTIVE', type: '' }, { name: 'SUSPENDED', type: '' }, { name: 'CLOSED', type: '' }], drawio: 'swimlane;fontStyle=1;html=1;' }),
  s('umlActor', 'Actor', 'UML', G, 'actor', 60, 60, 80, '#ffffff', { labelPos: 'below', drawio: 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;' }),
  s('usecase', 'Use Case', 'UML', G, 'ellipse', 150, 70, 20, '#ffffff', { drawio: 'ellipse;whiteSpace=wrap;html=1;' }),
  s('umlComponent', 'Component', 'UML', G, 'card', 160, 80, 24, '#ffffff', { icon: 'component', drawio: 'shape=component;align=left;spacingLeft=36;html=1;' }),
  poly('umlPackage', 'Package', 'UML', G, 'tabbed', 200, 140, 10, '#fbfaf6', { labelPos: 'top', drawio: 'shape=folder;fontStyle=1;tabWidth=80;tabHeight=20;tabPosition=left;html=1;' }),
  s('umlNode', 'Node (Deployment)', 'UML', G, 'box', 160, 100, 60, '#e8e2d6', { icon: 'server' }),
  s('umlState', 'State', 'UML', G, 'pill', 140, 60, 20, '#ffffff', { style: { radius: 18 }, drawio: 'rounded=1;arcSize=40;whiteSpace=wrap;html=1;' }),
  s('umlInitial', 'Initial State', 'UML', G, 'ellipse', 30, 30, 16, '#2b2a27', { labelPos: 'hidden', drawio: 'ellipse;fillColor=#000000;html=1;' }),
  s('umlFinal', 'Final State', 'UML', G, 'ellipse', 34, 34, 16, '#2b2a27', { labelPos: 'hidden', style: { strokeWidth: 4, stroke: '#ffffff' }, drawio: 'ellipse;html=1;shape=endState;fillColor=#000000;' }),
  s('umlLifeline', 'Lifeline', 'UML', G, 'card', 120, 50, 16, '#ffffff', { icon: 'user', drawio: 'shape=umlLifeline;perimeter=lifelinePerimeter;html=1;' }),
  s('umlNote', 'Comment', 'UML', G, 'note', 150, 80, 4, '#fffbea', { drawio: 'shape=note;whiteSpace=wrap;html=1;size=14;' }),
  // Network
  node3d('internet', 'Internet', 'Network', 'cloud', 'globe', '#f4f8fd', 30, { w: 140, h: 90 }),
  node3d('modem', 'Modem', 'Network', 'box', 'wifi', '#e8e2d6', 30, { w: 110, h: 50 }),
  node3d('vpn', 'VPN Gateway', 'Network', 'box', 'lock', '#c9b6f2', 40),
  node3d('nat', 'NAT Gateway', 'Network', 'hexagon', 'branch', '#dff7f2', 30),
  node3d('lb7', 'L7 Proxy', 'Network', 'hexagon', 'gateway', '#7fd1c7', 30),
  node3d('pc', 'Desktop PC', 'Network', 'box', 'monitor', '#ffffff', 40),
  node3d('laptop', 'Laptop', 'Network', 'box', 'laptop', '#ffffff', 12, { w: 110, h: 76 }),
  node3d('printer', 'Printer', 'Network', 'box', 'printer', '#e8e2d6', 50),
  node3d('ipphone', 'IP Phone', 'Network', 'box', 'phone', '#ffffff', 30, { w: 70, h: 70 }),
  node3d('cam', 'Camera', 'Network', 'cylinder', 'camera', '#5b6170', 40, { w: 70, h: 70 }),
  node3d('iot', 'IoT Device', 'Network', 'box', 'cpu', '#dff1fb', 30, { w: 80, h: 80 }),
  node3d('sensor', 'Sensor', 'Network', 'cylinder', 'gauge', '#a9d98b', 30, { w: 70, h: 70 }),
  // People & devices
  s('admin', 'Admin', 'People & Devices', G, 'actor', 70, 70, 80, '#f29c9c', { icon: 'user', labelPos: 'below', pill: true, drawio: 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;' }),
  s('customer', 'Customer', 'People & Devices', G, 'actor', 70, 70, 80, '#a9d98b', { icon: 'user', labelPos: 'below', pill: true, drawio: 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;' }),
  s('team', 'Team', 'People & Devices', A, 'crowd', 140, 80, 30, '#c9b6f2', { icon: 'users', labelPos: 'below', pill: true, drawio: 'shape=umlActor;html=1;' }),
  s('tablet', 'Tablet', 'People & Devices', A, 'card', 120, 100, 14, '#ffffff', { icon: 'tablet' }),
  s('watch', 'Wearable', 'People & Devices', A, 'card', 80, 90, 14, '#ffffff', { icon: 'clock' }),
  s('bot', 'Bot / Assistant', 'People & Devices', A, 'card', 130, 80, 20, '#ebe4fa', { icon: 'sparkle', stroke: '#7a5cc7' }),
  // Mockup / UI
  s('uiBrowser', 'Browser Window', 'Mockup / UI', G, 'container', 480, 320, 6, '#ffffff', { kind: 'container', labelPos: 'top', icon: 'globe', stroke: '#5b6170', drawio: 'shape=mxgraph.mockup.containers.browserWindow;html=1;container=1;' }),
  s('uiPhone', 'Phone Frame', 'Mockup / UI', G, 'container', 220, 420, 10, '#ffffff', { kind: 'container', labelPos: 'top', icon: 'mobile', stroke: '#2b2a27', style: { radius: 28 }, drawio: 'rounded=1;arcSize=10;container=1;html=1;' }),
  s('uiButton', 'Button', 'Mockup / UI', G, 'pill', 120, 40, 10, '#3d6fd6', { textStyle: { color: '#ffffff', bold: true }, stroke: '#2b55b0', drawio: 'rounded=1;arcSize=50;fillColor=#3d6fd6;fontColor=#ffffff;html=1;' }),
  s('uiInput', 'Text Input', 'Mockup / UI', G, 'box', 220, 40, 6, '#ffffff', { textStyle: { color: '#8a8475', align: 'left' }, stroke: '#8a8475', drawio: 'rounded=1;arcSize=10;fontColor=#999999;align=left;spacingLeft=8;html=1;' }),
  s('uiSearch', 'Search Box', 'Mockup / UI', G, 'pill', 220, 40, 6, '#ffffff', { icon: 'search', textStyle: { color: '#8a8475' }, stroke: '#8a8475', drawio: 'rounded=1;arcSize=50;html=1;' }),
  s('uiCheckbox', 'Checkbox', 'Mockup / UI', G, 'card', 150, 36, 4, '#ffffff', { icon: 'checkbox', textStyle: { align: 'left' } }),
  s('uiToggle', 'Toggle', 'Mockup / UI', G, 'pill', 70, 34, 8, '#a9d98b', { labelPos: 'hidden', drawio: 'rounded=1;arcSize=50;html=1;' }),
  s('uiSelect', 'Dropdown', 'Mockup / UI', G, 'box', 200, 40, 6, '#ffffff', { icon: 'chevronDown', textStyle: { align: 'left' }, drawio: 'rounded=1;arcSize=10;align=left;spacingLeft=8;html=1;' }),
  s('uiCard', 'Card', 'Mockup / UI', G, 'card', 220, 140, 10, '#ffffff', { textStyle: { position: 'top' }, style: { radius: 12, shadow: true } }),
  s('uiModal', 'Modal Dialog', 'Mockup / UI', G, 'container', 320, 220, 10, '#ffffff', { kind: 'container', labelPos: 'top', stroke: '#2b2a27', style: { radius: 14, shadow: true }, drawio: 'rounded=1;arcSize=6;container=1;html=1;' }),
  s('uiAvatar', 'Avatar', 'Mockup / UI', G, 'ellipse', 56, 56, 10, '#c9b6f2', { icon: 'user', labelPos: 'below', drawio: 'ellipse;html=1;' }),
  s('uiImage', 'Image Placeholder', 'Mockup / UI', G, 'box', 180, 120, 6, '#e8e2d6', { icon: 'image', labelPos: 'below' }),
  s('uiNav', 'Navigation Bar', 'Mockup / UI', G, 'box', 480, 50, 8, '#2b2a27', { icon: 'menu', textStyle: { color: '#ffffff', align: 'left', bold: true }, drawio: 'fillColor=#333333;fontColor=#ffffff;align=left;spacingLeft=10;html=1;' }),
  s('uiTabs', 'Tabs', 'Mockup / UI', G, 'poly', 300, 60, 8, '#ffffff', { poly: POLYS.tabbed, textStyle: { align: 'left' }, drawio: 'shape=folder;tabWidth=80;tabHeight=20;html=1;' }),
  s('uiChart', 'Chart Widget', 'Mockup / UI', G, 'card', 220, 140, 10, '#ffffff', { icon: 'chart', style: { radius: 10 } }),
  s('uiTable', 'Data Grid', 'Mockup / UI', G, 'table', 260, 130, 10, '#ffffff', { kind: 'table', labelPos: 'top', columns: [{ name: 'Name', type: 'Status' }, { name: 'Alice', type: 'Active' }, { name: 'Bob', type: 'Invited' }], drawio: 'shape=table;html=1;' })
];
SHAPES.push(...MORE,
  node3d('firewallNode', 'Network Firewall', 'Network', 'box', 'shield', '#fde3dd', 46),
  node3d('coreSwitch', 'Core Switch', 'Network', 'server', 'network', '#c7d8fb', 30),
  node3d('branchRouter', 'Branch Router', 'Network', 'hexagon', 'network', '#7fd1c7', 34),
  node3d('wifiAccessPoint', 'Wi-Fi Access Point', 'Network', 'cylinder', 'wifi', '#dff1fb', 16),
  node3d('objectStorage', 'Object Storage', 'Cloud & Infrastructure', 'cylinder', 'archive', '#fff1a6', 58),
  node3d('jobWorker', 'Background Worker', 'Cloud & Infrastructure', 'server', 'gear', '#c9b6f2'),
  node3d('serverlessFunction', 'Serverless Function', 'Cloud & Infrastructure', 'hexagon', 'bolt', '#f6b37f', 36),
  node3d('serviceRegistry', 'Service Registry', 'Cloud & Infrastructure', 'box', 'layers', '#dff7f2', 40),
  svc('apiClient', 'API Client', 'Application', 'code'),
  svc('batchJob', 'Batch Job', 'Application', 'clock'),
  svc('approvalService', 'Approval Service', 'Application', 'checkbox', '#eef8f1', '#4f9a3a'),
  svc('documentService', 'Document Service', 'Application', 'doc'),
  svc('riskEngine', 'Risk Engine', 'Application', 'gauge', '#f6f3fd', '#7a5cc7'),
  svc('scoringService', 'Scoring Service', 'Application', 'chart', '#f6f3fd', '#7a5cc7'),
  node3d('searchIndex', 'Search Index', 'Data & Analytics', 'cylinder', 'search', '#c9b6f2', 60),
  node3d('eventStore', 'Event Store', 'Data & Analytics', 'cylinder', 'bolt', '#f4d47c', 60),
  svc('dataQuality', 'Data Quality Check', 'Data & Analytics', 'checkbox'),
  svc('authenticator', 'Authenticator', 'Security & Identity', 'key', '#fdf6e3', '#b07d20'),
  svc('securityMonitor', 'Security Monitor', 'Security & Identity', 'shield', '#fde3dd', '#d8442f'),
  s('externalActor', 'External Actor', 'People & Devices', G, 'actor', 70, 70, 80, '#8db7f2', { labelPos: 'below' }),
  s('bpmnParticipant', 'Participant Boundary', 'BPMN', F, 'swimlane', 420, 260, 6, '#ffffff', { kind: 'swimlane', labelPos: 'top' }),
  s('systemBoundary', 'System Boundary', 'Containers & Data', G, 'container', 480, 280, 4, '#fbfaf6', { kind: 'container', labelPos: 'top', style: { strokeDash: 'dashed' } })
);

SHAPES.push(
  // Lending & Finance
  s('loanIntake', 'Loan Intake', 'Lending & Finance', [...A, ...F], 'document', 150, 78, 24, '#dff1fb', { icon: 'doc' }),
  node3d('losMaster', 'LOS Orchestrator', 'Lending & Finance', 'server', 'gear', '#dff7f2', 52),
  node3d('creditBureau', 'Credit Bureau', 'Lending & Finance', 'cylinder', 'database', '#ebe4fa', 52),
  node3d('creditPolicy', 'Credit Policy Rules', 'Lending & Finance', 'hexagon', 'shield', '#fff1a6', 28),
  s('dtiCheck', 'DTI Check', 'Lending & Finance', [...A, ...F], 'diamond', 150, 78, 24, '#fdf0e2', { icon: 'gauge' }),
  s('ptiCheck', 'PTI Check', 'Lending & Finance', [...A, ...F], 'diamond', 150, 78, 24, '#c7d8fb', { icon: 'gauge' }),
  s('underwriting', 'Underwriting Review', 'Lending & Finance', [...A, ...F], 'card', 150, 78, 24, '#dff1fb', { icon: 'user' }),
  s('loanDecision', 'Loan Decision', 'Lending & Finance', [...A, ...F], 'diamond', 150, 78, 24, '#dff7f2', { icon: 'branch' }),
  node3d('kycCheck', 'KYC Verification', 'Lending & Finance', 'hexagon', 'key', '#ebe4fa', 28),
  s('amlCheck', 'AML Screening', 'Lending & Finance', [...A, ...F], 'diamond', 150, 78, 24, '#fff1a6', { icon: 'shield' }),
  s('incomeVerify', 'Income Verification', 'Lending & Finance', [...A, ...F], 'card', 150, 78, 24, '#fdf0e2', { icon: 'checkbox' }),
  s('fraudReview', 'Fraud Review', 'Lending & Finance', [...A, ...F], 'card', 150, 78, 24, '#c7d8fb', { icon: 'search' }),
  s('collateral', 'Collateral Assessment', 'Lending & Finance', [...A, ...F], 'document', 150, 78, 24, '#dff1fb', { icon: 'doc' }),
  s('loanOffer', 'Loan Offer', 'Lending & Finance', [...A, ...F], 'document', 150, 78, 24, '#dff7f2', { icon: 'doc' }),
  s('eContract', 'Electronic Contract', 'Lending & Finance', [...A, ...F], 'document', 150, 78, 24, '#ebe4fa', { icon: 'doc' }),
  node3d('loanBooking', 'Loan Booking', 'Lending & Finance', 'cylinder', 'database', '#fff1a6', 52),
  s('disbursement', 'Disbursement', 'Lending & Finance', [...A, ...F], 'arrow', 150, 78, 24, '#fdf0e2', { icon: 'card' }),
  node3d('coreBanking', 'Core Banking', 'Lending & Finance', 'server', 'server', '#c7d8fb', 52),
  s('paymentSchedule', 'Repayment Schedule', 'Lending & Finance', [...A, ...F], 'card', 150, 78, 24, '#dff1fb', { icon: 'clock' }),
  node3d('collections', 'Collections Queue', 'Lending & Finance', 'queue', 'queue', '#dff7f2', 28),
  node3d('ledger', 'General Ledger', 'Lending & Finance', 'cylinder', 'database', '#ebe4fa', 52),
  s('reconciliation', 'Payment Reconciliation', 'Lending & Finance', [...A, ...F], 'card', 150, 78, 24, '#fff1a6', { icon: 'branch' }),
  s('refund', 'Refund Request', 'Lending & Finance', [...A, ...F], 'document', 150, 78, 24, '#fdf0e2', { icon: 'card' }),
  node3d('settlement', 'Settlement Batch', 'Lending & Finance', 'queue', 'clock', '#c7d8fb', 28),
  node3d('merchant', 'Merchant', 'Lending & Finance', 'actor', 'user', '#dff1fb', 28),
  s('creditLimit', 'Credit Limit Check', 'Lending & Finance', [...A, ...F], 'diamond', 150, 78, 24, '#dff7f2', { icon: 'gauge' }),
  // Integration Patterns
  node3d('webhookReceiver', 'Webhook Receiver', 'Integration Patterns', 'hexagon', 'link', '#dff1fb', 28),
  node3d('eventTransformer', 'Event Transformer', 'Integration Patterns', 'hexagon', 'gear', '#dff7f2', 28),
  node3d('deadLetterQueue', 'Dead Letter Queue', 'Integration Patterns', 'queue', 'queue', '#ebe4fa', 28),
  node3d('retryQueue', 'Retry Queue', 'Integration Patterns', 'queue', 'clock', '#fff1a6', 28),
  node3d('eventTopic', 'Event Topic', 'Integration Patterns', 'queue', 'bolt', '#fdf0e2', 28),
  node3d('eventSubscriber', 'Event Subscriber', 'Integration Patterns', 'card', 'app', '#c7d8fb', 28),
  node3d('eventPublisher', 'Event Publisher', 'Integration Patterns', 'card', 'bolt', '#dff1fb', 28),
  node3d('outbox', 'Transactional Outbox', 'Integration Patterns', 'cylinder', 'database', '#dff7f2', 52),
  node3d('inbox', 'Idempotent Inbox', 'Integration Patterns', 'cylinder', 'archive', '#ebe4fa', 52),
  node3d('schemaRegistry', 'Schema Registry', 'Integration Patterns', 'server', 'code', '#fff1a6', 52),
  node3d('changeDataCapture', 'Change Data Capture', 'Integration Patterns', 'hexagon', 'database', '#fdf0e2', 28),
  node3d('sagaCoordinator', 'Saga Coordinator', 'Integration Patterns', 'hexagon', 'branch', '#c7d8fb', 28),
  node3d('circuitBreaker', 'Circuit Breaker', 'Integration Patterns', 'diamond', 'shield', '#dff1fb', 28),
  node3d('serviceAdapter', 'Service Adapter', 'Integration Patterns', 'card', 'api', '#dff7f2', 28),
  node3d('fileExchange', 'File Exchange', 'Integration Patterns', 'document', 'folder', '#ebe4fa', 28),
  node3d('dataMapper', 'Data Mapper', 'Integration Patterns', 'parallelogram', 'branch', '#fff1a6', 28),
  node3d('fanOut', 'Fan-out Router', 'Integration Patterns', 'triangle', 'network', '#fdf0e2', 28),
  node3d('aggregate', 'Message Aggregator', 'Integration Patterns', 'hexagon', 'layers', '#c7d8fb', 28),
  node3d('poller', 'Polling Worker', 'Integration Patterns', 'server', 'clock', '#dff1fb', 52),
  node3d('as2Endpoint', 'AS2 Endpoint', 'Integration Patterns', 'hexagon', 'lock', '#dff7f2', 28),
  // Cloud & Infrastructure
  node3d('ingressController', 'Ingress Controller', 'Cloud & Infrastructure', 'hexagon', 'network', '#dff1fb', 28),
  node3d('serviceMesh', 'Service Mesh', 'Cloud & Infrastructure', 'hexagon', 'network', '#dff7f2', 28),
  node3d('sidecarProxy', 'Sidecar Proxy', 'Cloud & Infrastructure', 'box', 'api', '#ebe4fa', 28),
  node3d('containerRegistry', 'Container Registry', 'Cloud & Infrastructure', 'cylinder', 'container', '#fff1a6', 52),
  node3d('edgeCache', 'Edge Cache', 'Cloud & Infrastructure', 'cylinder', 'globe', '#fdf0e2', 52),
  node3d('computePool', 'Compute Pool', 'Cloud & Infrastructure', 'server', 'server', '#c7d8fb', 52),
  node3d('gpuWorker', 'GPU Worker', 'Cloud & Infrastructure', 'server', 'cpu', '#dff1fb', 52),
  s('standbyRegion', 'Standby Region', 'Cloud & Infrastructure', A, 'container', 400, 260, 6, '#dff7f2', { kind: 'container', icon: 'globe', labelPos: 'top' }),
  // Data & Analytics
  node3d('featureStore', 'Feature Store', 'Data & Analytics', 'cylinder', 'database', '#dff1fb', 52),
  node3d('metricStore', 'Metrics Store', 'Data & Analytics', 'cylinder', 'chart', '#dff7f2', 52),
  node3d('dataCatalog', 'Data Catalog', 'Data & Analytics', 'card', 'folder', '#ebe4fa', 28),
  node3d('lineage', 'Data Lineage', 'Data & Analytics', 'hexagon', 'branch', '#fff1a6', 28),
  node3d('lakehouse', 'Lakehouse', 'Data & Analytics', 'cylinder', 'warehouse', '#fdf0e2', 52),
  node3d('dataExtract', 'Data Extract', 'Data & Analytics', 'document', 'doc', '#c7d8fb', 28),
  node3d('reportingMart', 'Reporting Mart', 'Data & Analytics', 'cylinder', 'chart', '#dff1fb', 52),
  node3d('experiment', 'Experiment', 'Data & Analytics', 'card', 'gauge', '#dff7f2', 28),
  // Flowchart
  s('escalationStep', 'Escalation', 'Flowchart', F, 'arrow', 145, 72, 24, '#dff1fb', { icon: 'flag' }),
  s('exceptionStep', 'Exception', 'Flowchart', F, 'diamond', 145, 72, 24, '#dff7f2', { icon: 'bolt' }),
  s('reviewCheckpoint', 'Review Checkpoint', 'Flowchart', F, 'hexagon', 145, 72, 24, '#ebe4fa', { icon: 'checkbox' }),
  s('externalDependency', 'External Dependency', 'Flowchart', F, 'cloud', 145, 72, 24, '#fff1a6', { icon: 'link' }),
  s('manualHold', 'Manual Hold', 'Flowchart', F, 'pill', 145, 72, 24, '#fdf0e2', { icon: 'clock' }),
  s('completedStep', 'Completed', 'Flowchart', F, 'pill', 145, 72, 24, '#c7d8fb', { icon: 'checkbox' }),
);

/* ---------------------------------------------------------------- v0.9: more families, each with its own attribute schema (attributes.ts) */
const K = 'Kubernetes', DV = 'DevOps & Observability', AI = 'AI & Agents', ER = 'ERD (Chen)', MM = 'Mind map & Org chart', TL = 'Timeline & Project', SN = 'Sticky notes & Kanban', BF = 'Business & Finance', FP = 'Floor plan';
const k8s = (type: string, name: string, geom: Geom, icon: string, fill: string, extra: Partial<ShapeDef> = {}) => s(type, name, K, A, geom, 110, 90, 40, fill, { icon, stroke: '#326ce5', labelPos: 'below', pill: true, ...extra });
const MORE2: ShapeDef[] = [
  // Kubernetes
  k8s('k8snode', 'Node', 'box', 'server', '#dfe9fd', { w: 130, h: 100, depth: 60 }),
  k8s('deployment', 'Deployment', 'hexagon', 'layers', '#c7d8fb'),
  k8s('statefulset', 'StatefulSet', 'hexagon', 'database', '#c7d8fb'),
  k8s('daemonset', 'DaemonSet', 'hexagon', 'stack', '#c7d8fb'),
  k8s('replicaset', 'ReplicaSet', 'hexagon', 'layers', '#dfe9fd'),
  k8s('k8spod', 'Pod', 'hexagon', 'container', '#eaf1fb', { w: 90, h: 80 }),
  k8s('job', 'Job', 'hexagon', 'play', '#dfe9fd'),
  k8s('cronjob', 'CronJob', 'hexagon', 'clock', '#dfe9fd'),
  k8s('hpa', 'HPA', 'hexagon', 'gauge', '#eaf1fb'),
  k8s('k8ssvc', 'Service', 'pill', 'network', '#ffffff', { w: 150, h: 50, depth: 20, labelPos: 'inside', pill: false }),
  k8s('ingress', 'Ingress', 'poly', 'gateway', '#ffffff', { poly: POLYS.chevron, w: 150, h: 60, depth: 20, labelPos: 'inside', pill: false }),
  k8s('netpol', 'NetworkPolicy', 'poly', 'shield', '#fde3dd', { poly: POLYS.shield, w: 80, h: 90, depth: 20, stroke: '#d8442f' }),
  k8s('pvc', 'PersistentVolumeClaim', 'cylinder', 'storage', '#fff1d6', { w: 90, h: 90 }),
  k8s('configmap', 'ConfigMap', 'note', 'doc', '#ffffff', { w: 90, h: 100, depth: 8 }),
  k8s('secret', 'Secret', 'note', 'key', '#fdf6e3', { w: 90, h: 100, depth: 8, stroke: '#b07d20' }),
  s('namespace', 'Namespace', K, A, 'container', 460, 300, 6, '#f4f8fd', { kind: 'container', labelPos: 'top', icon: 'frame', stroke: '#326ce5', drawio: 'rounded=1;arcSize=3;dashed=1;verticalAlign=top;align=left;container=1;whiteSpace=wrap;html=1;' }),
  // DevOps & observability
  s('gitrepo', 'Git Repository', DV, A, 'card', 170, 60, 22, '#ffffff', { icon: 'branch', stroke: '#e0873f' }),
  s('pipeline', 'CI/CD Pipeline', DV, A, 'poly', 200, 60, 20, '#fdf0e2', { poly: POLYS.chevron, icon: 'cicd', stroke: '#e0873f' }),
  s('registry', 'Container Registry', DV, A, 'box', 120, 90, 50, '#dfe9fd', { icon: 'box', labelPos: 'below', pill: true }),
  s('artifact', 'Artifact', DV, A, 'box', 70, 70, 70, '#f4d47c', { icon: 'archive', labelPos: 'below', pill: true }),
  s('iac', 'Infrastructure as Code', DV, A, 'card', 190, 60, 22, '#f6f3fd', { icon: 'code', stroke: '#7a5cc7' }),
  s('deploy', 'Deployment Target', DV, A, 'card', 170, 60, 22, '#eef8f1', { icon: 'rocket', stroke: '#4f9a3a' }),
  s('release', 'Release', DV, A, 'poly', 140, 60, 16, '#a9d98b', { poly: POLYS.tag, icon: 'flag' }),
  s('metrics', 'Metrics', DV, A, 'card', 160, 60, 22, '#ffffff', { icon: 'chart' }),
  s('tracing', 'Tracing', DV, A, 'card', 160, 60, 22, '#ffffff', { icon: 'branch' }),
  s('alerting', 'Alerting', DV, A, 'card', 160, 60, 22, '#fde3dd', { icon: 'bell', stroke: '#d8442f' }),
  s('dashboardobs', 'Ops Dashboard', DV, A, 'card', 170, 60, 22, '#ffffff', { icon: 'monitor' }),
  s('uptime', 'Uptime Check', DV, A, 'card', 160, 60, 22, '#eef8f1', { icon: 'pulse', stroke: '#4f9a3a' }),
  // AI & agents
  s('agent', 'AI Agent', AI, A, 'box', 110, 100, 60, '#ebe4fa', { icon: 'robot', stroke: '#7a5cc7', labelPos: 'below', pill: true }),
  s('prompt', 'Prompt / Template', AI, A, 'note', 150, 90, 8, '#fffbea', { icon: 'prompt' }),
  s('embedder', 'Embedding Model', AI, A, 'card', 170, 60, 22, '#f6f3fd', { icon: 'brain', stroke: '#7a5cc7' }),
  s('retriever', 'Retriever (RAG)', AI, A, 'card', 170, 60, 22, '#f6f3fd', { icon: 'search', stroke: '#7a5cc7' }),
  s('knowledge', 'Knowledge Base', AI, A, 'cylinder', 110, 100, 70, '#ebe4fa', { icon: 'doc', labelPos: 'below', pill: true }),
  s('guardrail', 'Guardrail', AI, A, 'poly', 90, 100, 24, '#fde3dd', { poly: POLYS.shield, icon: 'shield', stroke: '#d8442f' }),
  s('evaluator', 'Evaluator', AI, A, 'card', 160, 60, 22, '#ffffff', { icon: 'target' }),
  s('toolcall', 'Tool / Function', AI, A, 'card', 160, 60, 22, '#ffffff', { icon: 'gear' }),
  s('mcp', 'MCP Server', AI, A, 'hexagon', 110, 90, 40, '#dff7f2', { icon: 'plug', stroke: '#0ea59a', labelPos: 'below', pill: true }),
  s('human', 'Human Review', AI, A, 'actor', 70, 70, 80, '#a9d98b', { icon: 'user', labelPos: 'below', pill: true }),
  // ERD (Chen notation)
  s('erdEntity', 'Entity', ER, G, 'box', 150, 70, 30, '#ffffff', { style: { radius: 0 }, textStyle: { bold: true }, drawio: 'whiteSpace=wrap;html=1;' }),
  s('erdWeak', 'Weak Entity', ER, G, 'box', 150, 70, 30, '#ffffff', { style: { radius: 0, strokeWidth: 4 }, textStyle: { bold: true }, drawio: 'shape=ext;double=1;whiteSpace=wrap;html=1;' }),
  s('erdRel', 'Relationship', ER, G, 'diamond', 130, 80, 24, '#fff8e1', { stroke: '#b07d20', drawio: 'rhombus;whiteSpace=wrap;html=1;' }),
  s('erdAttr', 'Attribute', ER, G, 'ellipse', 120, 54, 16, '#ffffff', { drawio: 'ellipse;whiteSpace=wrap;html=1;' }),
  s('erdKey', 'Key Attribute', ER, G, 'ellipse', 120, 54, 16, '#fff1a6', { textStyle: { bold: true }, drawio: 'ellipse;whiteSpace=wrap;html=1;fontStyle=4;' }),
  s('erdMulti', 'Multivalued Attribute', ER, G, 'ellipse', 130, 58, 16, '#ffffff', { style: { strokeWidth: 3.5 }, drawio: 'ellipse;shape=doubleEllipse;whiteSpace=wrap;html=1;' }),
  s('erdDerived', 'Derived Attribute', ER, G, 'ellipse', 120, 54, 16, '#ffffff', { style: { strokeDash: 'dashed' }, drawio: 'ellipse;dashed=1;whiteSpace=wrap;html=1;' }),
  // Mind map & org chart
  s('mmCentral', 'Central Topic', MM, G, 'ellipse', 200, 100, 30, '#f4d47c', { textStyle: { bold: true, fontSize: 18 }, style: { strokeWidth: 2 } }),
  s('mmMain', 'Main Topic', MM, G, 'pill', 160, 50, 20, '#8db7f2', { textStyle: { bold: true } }),
  s('mmSub', 'Subtopic', MM, G, 'pill', 130, 40, 12, '#dfe9fd'),
  s('mmNote', 'Topic Note', MM, G, 'note', 140, 70, 4, '#fffbea'),
  s('orgCeo', 'Executive', MM, G, 'card', 190, 74, 24, '#2b2a27', { icon: 'trophy', textStyle: { color: '#ffffff', bold: true }, stroke: '#2b2a27' }),
  s('orgManager', 'Manager', MM, G, 'card', 180, 70, 22, '#c7d8fb', { icon: 'users' }),
  s('orgEmployee', 'Employee', MM, G, 'card', 170, 64, 20, '#ffffff', { icon: 'user' }),
  s('orgVacancy', 'Open Position', MM, G, 'card', 170, 64, 20, '#fbfaf6', { icon: 'plus', style: { strokeDash: 'dashed' } }),
  s('orgTeam', 'Department', MM, G, 'container', 420, 240, 6, '#f6fbf3', { kind: 'container', labelPos: 'top', icon: 'users', stroke: '#4f9a3a', drawio: 'rounded=1;arcSize=4;container=1;verticalAlign=top;align=left;html=1;' }),
  // Timeline & project
  s('milestone', 'Milestone', TL, G, 'diamond', 44, 44, 20, '#d8442f', { labelPos: 'below', drawio: 'rhombus;whiteSpace=wrap;html=1;' }),
  s('phase', 'Phase', TL, G, 'pill', 260, 44, 14, '#8db7f2', { textStyle: { bold: true } }),
  s('gate', 'Quality Gate', TL, G, 'poly', 90, 100, 16, '#a9d98b', { poly: POLYS.banner, icon: 'checkbox', labelPos: 'below' }),
  s('sprint', 'Sprint', TL, G, 'card', 200, 60, 16, '#ffffff', { icon: 'calendar' }),
  s('deadline', 'Deadline', TL, G, 'poly', 70, 80, 16, '#f29c9c', { poly: POLYS.offPage, icon: 'clock', labelPos: 'below' }),
  s('timelineBar', 'Timeline Axis', TL, G, 'poly', 600, 30, 6, '#2b2a27', { poly: POLYS.step, labelPos: 'hidden' }),
  // Sticky notes & kanban
  s('sticky', 'Sticky Note', SN, G, 'note', 150, 150, 4, '#fff1a6', { textStyle: { align: 'left', position: 'inside' }, style: { shadow: true } }),
  s('stickyPink', 'Sticky (pink)', SN, G, 'note', 150, 150, 4, '#fbd3e3', { style: { shadow: true } }),
  s('stickyBlue', 'Sticky (blue)', SN, G, 'note', 150, 150, 4, '#d3e6fb', { style: { shadow: true } }),
  s('stickyGreen', 'Sticky (green)', SN, G, 'note', 150, 150, 4, '#d6f2c9', { style: { shadow: true } }),
  s('kanbanCard', 'Kanban Card', SN, G, 'card', 200, 90, 10, '#ffffff', { textStyle: { align: 'left' }, style: { radius: 8, shadow: true } }),
  s('story', 'User Story', SN, G, 'card', 200, 90, 10, '#eef8f1', { icon: 'user', stroke: '#4f9a3a', style: { radius: 8 } }),
  s('bug', 'Bug', SN, G, 'card', 200, 90, 10, '#fde3dd', { icon: 'bug', stroke: '#d8442f', style: { radius: 8 } }),
  s('epic', 'Epic', SN, G, 'card', 220, 90, 14, '#ebe4fa', { icon: 'bolt', stroke: '#7a5cc7', style: { radius: 8 } }),
  s('kanbanBoard', 'Kanban Board', SN, G, 'swimlane', 720, 360, 6, '#ffffff', { kind: 'swimlane', labelPos: 'top', drawio: 'swimlane;html=1;' }),
  // Business & finance
  s('invoice', 'Invoice', BF, G, 'document', 120, 110, 14, '#ffffff', { icon: 'receipt' }),
  s('contract', 'Contract', BF, G, 'document', 120, 110, 14, '#fffbea', { icon: 'pen' }),
  s('report', 'Report', BF, G, 'document', 120, 110, 14, '#ffffff', { icon: 'chart' }),
  s('policy', 'Policy', BF, G, 'document', 120, 110, 14, '#f6f3fd', { icon: 'shield' }),
  s('spec', 'Specification', BF, G, 'document', 120, 110, 14, '#eaf1fb', { icon: 'doc' }),
  s('coin', 'Money', BF, G, 'cylinder', 80, 80, 16, '#f4d47c', { icon: 'coin', labelPos: 'below', pill: true }),
  s('wallet', 'Wallet / Account', BF, G, 'card', 170, 60, 20, '#eef8f1', { icon: 'wallet' }),
  s('bank', 'Bank', BF, G, 'box', 120, 100, 60, '#e8e2d6', { icon: 'bank', labelPos: 'below', pill: true }),
  s('budget', 'Budget Line', BF, G, 'card', 190, 60, 18, '#ffffff', { icon: 'chart' }),
  s('kpi', 'KPI Tile', BF, G, 'card', 170, 90, 14, '#ffffff', { icon: 'target', textStyle: { fontSize: 20, bold: true }, style: { radius: 12 } }),

  // Simulation (v1.31): the pieces step-by-step explainers keep needing
  s('sim-ring', 'Ring', 'Simulation', G, 'ring', 320, 320, 10, '#cfe5dc', {
    stroke: '#5f8f84', labelPos: 'inside', textStyle: { bold: true },
    drawio: 'ellipse;shape=doubleEllipse;whiteSpace=wrap;html=1;',
  }),
  s('sim-ghost', 'Ghost block', 'Simulation', G, 'box', 120, 90, 60, '#ffffff', {
    labelPos: 'below', pill: true, stroke: '#6f695e',
    // only its dashed edges: a block that is not there (yet). Sharp corners, so every edge is drawn
    // (a see-through body turns charcoal in the lit 3D view, so there is none)
    style: { fillEnabled: false, strokeDash: 'dashed', strokeWidth: 2, shadow: false, radius: 0, rounded: false, bevel: 0 },
    drawio: 'rounded=1;dashed=1;fillColor=none;whiteSpace=wrap;html=1;',
  }),
  s('sim-pad', 'Pad', 'Simulation', G, 'container', 300, 200, 10, '#eef2f7', {
    kind: 'container', labelPos: 'top', stroke: '#9fb0c4', style: { radius: 18, strokeDash: 'solid' },
    drawio: 'rounded=1;arcSize=8;verticalAlign=top;align=left;spacingLeft=8;container=1;whiteSpace=wrap;html=1;',
  }),
  s('sim-metrics', 'Metrics panel', 'Simulation', G, 'card', 220, 132, 12, '#ffffff', {
    icon: 'pulse', labelPos: 'inside', stroke: '#c9c2b4', style: { radius: 12 },
    textStyle: { align: 'left', fontSize: 13 },
    drawio: 'rounded=1;arcSize=6;align=left;spacingLeft=10;whiteSpace=wrap;html=1;',
  }),
  // Floor plan (real 3D heights in px: 1 m ≈ 100 px)
  s('room', 'Room', FP, G, 'container', 400, 300, 4, '#f7f3ea', { kind: 'container', labelPos: 'top', stroke: '#8a8475', drawio: 'rounded=0;container=1;verticalAlign=top;align=left;html=1;' }),
  s('openspace', 'Open Space', FP, G, 'container', 600, 400, 4, '#fbfaf6', { kind: 'container', labelPos: 'top', stroke: '#8a8475', style: { strokeDash: 'dashed' } }),
  s('wall', 'Wall', FP, G, 'box', 300, 14, 260, '#e8e2d6', { labelPos: 'hidden', style: { radius: 0 } }),
  s('door', 'Door', FP, G, 'box', 90, 10, 210, '#c9a27a', { icon: 'door', labelPos: 'hidden', style: { radius: 0 } }),
  s('windowfp', 'Window', FP, G, 'box', 120, 8, 140, '#cfe8f7', { labelPos: 'hidden', style: { radius: 0, opacity: .7 } }),
  s('desk', 'Desk', FP, G, 'box', 140, 70, 75, '#d9c2a0', { labelPos: 'hidden', style: { radius: 2 } }),
  s('chair', 'Chair', FP, G, 'box', 50, 50, 45, '#5b6170', { icon: 'chair', labelPos: 'hidden' }),
  s('tablefp', 'Round Table', FP, G, 'cylinder', 110, 110, 75, '#d9c2a0', { labelPos: 'hidden' }),
  s('sofa', 'Sofa', FP, G, 'box', 200, 85, 80, '#8db7f2', { labelPos: 'hidden', style: { radius: 14 } }),
  s('bed', 'Bed', FP, G, 'box', 160, 200, 50, '#f4f1e9', { icon: 'bed', labelPos: 'hidden', style: { radius: 6 } }),
  s('cabinet', 'Cabinet', FP, G, 'box', 100, 50, 180, '#c9a27a', { labelPos: 'hidden', style: { radius: 0 } }),
  s('plant', 'Plant', FP, G, 'cone', 50, 50, 120, '#6fbf5a', { icon: 'leaf', labelPos: 'hidden' }),
  s('stairs', 'Stairs', FP, G, 'poly', 120, 200, 120, '#e8e2d6', { poly: [[0, 0], [1, 0], [1, 1], [0, 1]], icon: 'stairs', labelPos: 'hidden' }),
  s('toilet', 'Toilet', FP, G, 'ellipse', 45, 65, 40, '#ffffff', { labelPos: 'hidden' }),
  s('sink', 'Sink', FP, G, 'box', 60, 45, 85, '#ffffff', { labelPos: 'hidden', style: { radius: 8 } }),
  // a few more infrastructure pieces
  s('objectstore', 'Object Bucket', 'Cloud & Infrastructure', A, 'cylinder', 100, 90, 50, '#a9d98b', { icon: 'archive', labelPos: 'below', pill: true }),
  s('extapi', 'External API', 'Cloud & Infrastructure', A, 'cloud', 140, 90, 30, '#ffffff', { icon: 'api', stroke: '#8a8475', style: { strokeDash: 'dashed' }, labelPos: 'below', pill: true }),
  s('pubsub', 'Pub/Sub Topic', 'Cloud & Infrastructure', A, 'pill', 180, 46, 20, '#fdf0e2', { icon: 'bell', stroke: '#e0873f' }),
  s('batch', 'Batch Job', 'Application', A, 'card', 160, 60, 22, '#ffffff', { icon: 'stack' }),
  s('cert', 'TLS Certificate', 'Security & Identity', A, 'card', 170, 60, 22, '#fdf6e3', { icon: 'certificate', stroke: '#b07d20' }),
  s('token', 'Access Token', 'Security & Identity', A, 'pill', 150, 46, 14, '#fdf6e3', { icon: 'ticket', stroke: '#b07d20' }),
  s('secretscan', 'Secret Scanner', 'Security & Identity', A, 'card', 170, 60, 22, '#ffffff', { icon: 'search' })
];
SHAPES.push(...MORE2);


/* ---------------------------------------------------------------- v1.0: everyday diagram families (anime-isometric friendly silhouettes) */
const EC = 'E-commerce & Logistics', TR = 'Transport', BC = 'Buildings & City', NW = 'Nature & Weather', EI = 'Energy & IoT', CI = 'Charts & Infographic', ED = 'Education & Science', SB = 'Symbols & Badges';
const bld = (type: string, name: string, icon: string, fill: string, w: number, h: number, depth: number, extra: Partial<ShapeDef> = {}) =>
  s(type, name, BC, G, 'box', w, h, depth, fill, { icon, labelPos: 'below', pill: true, style: { radius: 4 }, ...extra });
const sym = (type: string, name: string, icon: string, fill: string, extra: Partial<ShapeDef> = {}) =>
  s(type, name, SB, G, 'ellipse', 80, 80, 22, fill, { icon, labelPos: 'below', pill: true, ...extra });
const MORE3: ShapeDef[] = [
  // E-commerce & Logistics
  s('shopStore', 'Storefront', EC, A, 'box', 150, 110, 80, '#f6b37f', { icon: 'store', labelPos: 'below', pill: true }),
  s('cartItem', 'Shopping Cart', EC, G, 'card', 150, 60, 22, '#ffffff', { icon: 'cart' }),
  s('checkoutStep', 'Checkout', EC, [...A, ...F], 'card', 160, 64, 24, '#eef8f1', { icon: 'card', stroke: '#4f9a3a' }),
  s('orderDoc', 'Order', EC, [...A, ...F], 'document', 130, 90, 16, '#ffffff', { icon: 'receipt' }),
  s('parcel', 'Parcel', EC, G, 'box', 90, 90, 80, '#e8c9a0', { icon: 'package', labelPos: 'below', pill: true }),
  s('pallet', 'Pallet', EC, G, 'box', 140, 120, 30, '#d9c2a0', { icon: 'layers', labelPos: 'below', pill: true }),
  s('deliveryTruck', 'Delivery Truck', EC, G, 'box', 170, 80, 90, '#8db7f2', { icon: 'truck', labelPos: 'below', pill: true }),
  s('deliveryVan', 'Delivery Van', EC, G, 'box', 140, 70, 80, '#7fd1c7', { icon: 'truck', labelPos: 'below', pill: true }),
  s('fulfillment', 'Fulfillment Center', EC, A, 'box', 200, 140, 90, '#f4d47c', { icon: 'warehouse', labelPos: 'below', pill: true }),
  s('dropPoint', 'Pickup Point', EC, G, 'poly', 90, 110, 24, '#f29c9c', { poly: POLYS.pinPoly, icon: 'pin', labelPos: 'below', pill: true }),
  s('routeStop', 'Route Stop', EC, G, 'poly', 70, 85, 18, '#a9d98b', { poly: POLYS.pinPoly, labelPos: 'below' }),
  s('barcodeTag', 'Barcode / SKU', EC, G, 'card', 130, 60, 10, '#ffffff', { icon: 'barcode' }),
  s('qrTag', 'QR Code', EC, G, 'box', 80, 80, 10, '#ffffff', { icon: 'qr', labelPos: 'below' }),
  s('posTerminal', 'POS Terminal', EC, G, 'box', 90, 70, 60, '#5b6170', { icon: 'calculator', labelPos: 'below', pill: true }),
  s('returnFlow', 'Return / Refund', EC, [...A, ...F], 'poly', 140, 70, 20, '#fde3dd', { poly: POLYS.leftArrow, icon: 'replay', stroke: '#d8442f' }),
  s('promoTag', 'Discount Tag', EC, G, 'poly', 120, 60, 16, '#f4d47c', { poly: POLYS.tag, icon: 'star' }),
  s('reviewCard', 'Customer Review', EC, G, 'card', 160, 70, 14, '#fffbea', { icon: 'star' }),
  s('supportDesk', 'Customer Support', EC, G, 'card', 160, 64, 22, '#ebe4fa', { icon: 'users', stroke: '#7a5cc7' }),
  // Transport
  s('carShape', 'Car', TR, G, 'box', 150, 70, 55, '#f29c9c', { icon: 'car', labelPos: 'below', pill: true }),
  s('busShape', 'Bus', TR, G, 'box', 190, 70, 85, '#f4d47c', { icon: 'bus', labelPos: 'below', pill: true }),
  s('trainShape', 'Train', TR, G, 'box', 230, 60, 85, '#8db7f2', { icon: 'train', labelPos: 'below', pill: true }),
  s('shipShape', 'Ship', TR, G, 'poly', 180, 90, 60, '#7fd1c7', { poly: [[0, .55], [.12, .3], [.3, .3], [.3, 0], [.56, 0], [.56, .3], [1, .3], [.88, 1], [.12, 1]], icon: 'ship', labelPos: 'below', pill: true }),
  s('planeShape', 'Airplane', TR, G, 'poly', 170, 150, 40, '#ffffff', { poly: [[.44, 0], [.56, 0], [.6, .34], [1, .55], [1, .68], [.6, .6], [.56, .86], [.72, .95], [.72, 1], [.28, 1], [.28, .95], [.44, .86], [.4, .6], [0, .68], [0, .55], [.4, .34]], icon: 'plane', labelPos: 'below', pill: true }),
  s('bikeShape', 'Bicycle', TR, G, 'card', 120, 60, 40, '#a9d98b', { icon: 'bike', labelPos: 'below', pill: true }),
  s('trafficLight', 'Traffic Light', TR, G, 'box', 45, 45, 150, '#5b6170', { icon: 'trafficlight', labelPos: 'below', pill: true }),
  s('roadSegment', 'Road', TR, G, 'poly', 260, 90, 6, '#8a8475', { poly: POLYS.roadPoly, labelPos: 'inside', textStyle: { color: '#ffffff' } }),
  s('bridgeShape', 'Bridge', TR, G, 'box', 240, 60, 40, '#c9a27a', { icon: 'bridgeIcon', labelPos: 'below', pill: true }),
  s('fuelStation', 'Fuel Station', TR, G, 'box', 120, 90, 70, '#f6b37f', { icon: 'fuel', labelPos: 'below', pill: true }),
  s('parkingLot', 'Parking', TR, G, 'container', 220, 160, 4, '#eef2f7', { kind: 'container', labelPos: 'top', icon: 'car', stroke: '#3d6fd6' }),
  s('evCharger', 'EV Charger', TR, G, 'box', 60, 50, 110, '#a9d98b', { icon: 'bolt', labelPos: 'below', pill: true }),
  // Buildings & City
  bld('housePoly', 'House', 'house', '#f6b37f', 130, 110, 100, { geom: 'poly', poly: POLYS.housePoly } as Partial<ShapeDef>),
  bld('apartment', 'Apartment Block', 'buildingIcon', '#c7d8fb', 120, 100, 200),
  bld('officeTower', 'Office Tower', 'buildingIcon', '#8db7f2', 110, 110, 260),
  bld('factoryBld', 'Factory', 'factory', '#c9b6f2', 190, 130, 110),
  bld('hospitalBld', 'Hospital', 'hospital', '#f29c9c', 170, 130, 150),
  bld('schoolBld', 'School', 'school', '#f4d47c', 180, 130, 100),
  bld('hotelBld', 'Hotel', 'hotel', '#ebe4fa', 130, 110, 220),
  bld('bankBld', 'Bank Building', 'bank', '#e8e2d6', 150, 120, 120),
  bld('dataCenter', 'Data Center', 'server', '#7fd1c7', 200, 140, 90),
  bld('shopHouse', 'Shop House', 'store', '#a9d98b', 110, 100, 130),
  bld('antennaTower', 'Telecom Tower', 'antenna', '#8a8475', 70, 70, 240, { w: 70 }),
  s('cityPark', 'Park', BC, G, 'container', 240, 180, 4, '#e7f5db', { kind: 'container', labelPos: 'top', icon: 'tree', stroke: '#4f9a3a' }),
  s('cityBlock', 'City Block', BC, G, 'container', 320, 240, 4, '#f4f1e9', { kind: 'container', labelPos: 'top', icon: 'frame', stroke: '#8a8475' }),
  s('crosswalk', 'Plaza', BC, G, 'box', 160, 160, 6, '#efe9dc', { labelPos: 'top' }),
  // Nature & Weather
  s('treeRound', 'Tree', NW, G, 'poly', 90, 120, 70, '#6fbf5a', { poly: POLYS.treePoly, labelPos: 'below' }),
  s('treePine', 'Pine Tree', NW, G, 'poly', 90, 130, 70, '#3f9a52', { poly: POLYS.pinePoly, labelPos: 'below' }),
  s('flowerShape', 'Flower', NW, G, 'ellipse', 70, 70, 40, '#fbd3e3', { icon: 'flower', labelPos: 'below' }),
  s('bush', 'Bush', NW, G, 'cloud', 110, 70, 50, '#a9d98b', { labelPos: 'below' }),
  s('mountainShape', 'Mountain', NW, G, 'poly', 180, 120, 110, '#b8b2a5', { poly: POLYS.mountainPoly, labelPos: 'below' }),
  s('lake', 'Lake / Water', NW, G, 'ellipse', 200, 130, 8, '#9fd0f5', { icon: 'waves', labelPos: 'inside' }),
  s('sunShape', 'Sun', NW, G, 'ellipse', 90, 90, 30, '#ffd966', { icon: 'sun', labelPos: 'below' }),
  s('rainCloud', 'Rain Cloud', NW, G, 'cloud', 130, 80, 36, '#c9d4e4', { icon: 'rain', labelPos: 'below' }),
  s('snowCloud', 'Snow Cloud', NW, G, 'cloud', 130, 80, 36, '#e8eef7', { icon: 'snow', labelPos: 'below' }),
  s('stormCloud', 'Storm', NW, G, 'cloud', 130, 80, 36, '#8f93a8', { icon: 'bolt', labelPos: 'below' }),
  s('dropShape', 'Water Drop', NW, G, 'poly', 70, 90, 30, '#9fd0f5', { poly: POLYS.dropPoly, labelPos: 'below' }),
  s('flameShape', 'Flame', NW, G, 'poly', 80, 100, 36, '#f6b37f', { poly: POLYS.flamePoly, icon: 'fire', labelPos: 'below', stroke: '#d8442f' }),
  // Energy & IoT
  s('batteryShape', 'Battery', EI, A, 'box', 120, 60, 60, '#a9d98b', { icon: 'battery', labelPos: 'below', pill: true }),
  s('solarPanel', 'Solar Panel', EI, A, 'parallelogram', 150, 100, 20, '#4a5f8a', { icon: 'solar', labelPos: 'below', pill: true, textStyle: {}, style: {} }),
  s('windTurbine', 'Wind Turbine', EI, A, 'poly', 90, 90, 200, '#ffffff', { poly: POLYS.hexagonTall, icon: 'wind', labelPos: 'below', pill: true }),
  s('powerPlant', 'Power Plant', EI, A, 'box', 180, 130, 100, '#c9b6f2', { icon: 'bolt', labelPos: 'below', pill: true }),
  s('transformerBox', 'Transformer', EI, A, 'box', 100, 80, 70, '#8a8475', { icon: 'plug', labelPos: 'below', pill: true }),
  s('powerPylon', 'Power Pylon', EI, A, 'poly', 80, 80, 220, '#9a9384', { poly: POLYS.hexagonTall, icon: 'pylon', labelPos: 'below', pill: true }),
  s('smartMeter', 'Smart Meter', EI, A, 'box', 70, 70, 30, '#ffffff', { icon: 'gauge', labelPos: 'below', pill: true }),
  s('generatorBox', 'Generator', EI, A, 'box', 120, 90, 70, '#f6b37f', { icon: 'gear', labelPos: 'below', pill: true }),
  s('smartBulb', 'Smart Light', EI, A, 'sphere', 60, 60, 60, '#fff1a6', { icon: 'bulb', labelPos: 'below', pill: true }),
  s('thermostat', 'Thermostat', EI, A, 'ellipse', 70, 70, 24, '#ffffff', { icon: 'gauge', labelPos: 'below', pill: true }),
  s('pumpStation', 'Pump', EI, A, 'cylinder', 80, 80, 60, '#7fd1c7', { icon: 'drop', labelPos: 'below', pill: true }),
  s('chargeStation', 'Charging Hub', EI, A, 'box', 110, 80, 90, '#a9d98b', { icon: 'bolt', labelPos: 'below', pill: true }),
  // Charts & Infographic
  s('barChart', 'Bar Chart', CI, G, 'card', 180, 120, 14, '#ffffff', { icon: 'chart', textStyle: { position: 'top' }, style: { radius: 10 } }),
  s('lineChart', 'Line Chart', CI, G, 'card', 180, 120, 14, '#ffffff', { icon: 'trendup', textStyle: { position: 'top' }, style: { radius: 10 } }),
  s('pieChart', 'Pie Chart', CI, G, 'ellipse', 120, 120, 24, '#ffffff', { icon: 'pie', labelPos: 'below' }),
  s('donutKpi', 'Donut KPI', CI, G, 'ellipse', 110, 110, 20, '#fffbea', { icon: 'target', labelPos: 'below' }),
  s('gaugeCard', 'Gauge', CI, G, 'card', 150, 100, 14, '#ffffff', { icon: 'gauge', textStyle: { position: 'top' }, style: { radius: 10 } }),
  s('funnelShape', 'Funnel', CI, G, 'poly', 140, 150, 30, '#8db7f2', { poly: POLYS.funnel, icon: 'funnel', labelPos: 'below' }),
  s('pyramidChart', 'Pyramid Chart', CI, G, 'pyramid', 140, 120, 110, '#f4d47c', { labelPos: 'below' }),
  s('kpiUp', 'KPI ↑', CI, G, 'poly', 90, 110, 24, '#a9d98b', { poly: POLYS.upArrow, icon: 'trendup', labelPos: 'below' }),
  s('kpiDown', 'KPI ↓', CI, G, 'poly', 90, 110, 24, '#f29c9c', { poly: [[.5, 1], [0, .6], [.3, .6], [.3, 0], [.7, 0], [.7, .6], [1, .6]], icon: 'trenddown', labelPos: 'below' }),
  s('scoreTile', 'Score Tile', CI, G, 'card', 140, 90, 16, '#ebe4fa', { textStyle: { fontSize: 22, bold: true }, style: { radius: 12 } }),
  s('matrixQuad', '2×2 Matrix', CI, G, 'swimlane', 320, 320, 6, '#ffffff', { kind: 'swimlane', labelPos: 'top' }),
  s('roadmapArrow', 'Roadmap Stage', CI, G, 'poly', 220, 70, 18, '#7fd1c7', { poly: POLYS.chevron }),
  s('legendCard', 'Legend', CI, G, 'card', 150, 90, 8, '#fbfaf6', { textStyle: { align: 'left', position: 'top' } }),
  s('bigNumber', 'Big Number', CI, G, 'text', 160, 80, 0, '#fffbea', { kind: 'text', textStyle: { fontSize: 42, bold: true }, labelPos: 'inside' }),
  // Education & Science
  s('bookShape', 'Book', ED, G, 'box', 110, 80, 26, '#8db7f2', { icon: 'book', labelPos: 'below', pill: true }),
  s('notebookShape', 'Notebook', ED, G, 'card', 110, 90, 16, '#fffbea', { icon: 'pen', labelPos: 'below' }),
  s('gradCap', 'Graduation', ED, G, 'diamond', 110, 110, 30, '#5b6170', { icon: 'gradcap', labelPos: 'below', pill: true }),
  s('flaskShape', 'Flask', ED, G, 'poly', 90, 110, 40, '#c9e8f7', { poly: [[.4, 0], [.6, 0], [.6, .34], [1, .9], [.92, 1], [.08, 1], [0, .9], [.4, .34]], icon: 'flask', labelPos: 'below' }),
  s('atomShape', 'Atom / Physics', ED, G, 'sphere', 90, 90, 90, '#ebe4fa', { icon: 'atom', labelPos: 'below', pill: true }),
  s('microscopeCard', 'Experiment', ED, G, 'card', 150, 64, 22, '#ffffff', { icon: 'search' }),
  s('pencilShape', 'Pencil', ED, G, 'poly', 60, 160, 20, '#f4d47c', { poly: [[.3, 0], [.7, 0], [.7, .78], [.5, 1], [.3, .78]], icon: 'pencil', labelPos: 'below' }),
  s('rulerShape', 'Ruler', ED, G, 'box', 200, 40, 10, '#f6b37f', { icon: 'rulerIcon', labelPos: 'below' }),
  s('calcShape', 'Calculator', ED, G, 'box', 80, 110, 20, '#5b6170', { icon: 'calculator', labelPos: 'below', pill: true }),
  s('globeStand', 'Globe', ED, G, 'sphere', 90, 90, 90, '#9fd0f5', { icon: 'globe', labelPos: 'below', pill: true }),
  s('diplomaDoc', 'Certificate', ED, G, 'document', 130, 90, 10, '#fffbea', { icon: 'certificate', labelPos: 'below' }),
  s('lessonCard', 'Lesson / Course', ED, G, 'card', 170, 70, 18, '#eef8f1', { icon: 'book', stroke: '#4f9a3a' }),
  // Symbols & Badges
  sym('checkBadge', 'Check', 'checkbox', '#a9d98b'),
  sym('crossBadge', 'Reject', 'xmark', '#f29c9c'),
  s('warnTriangle', 'Warning', SB, G, 'triangle', 95, 85, 24, '#ffd966', { icon: 'warning', labelPos: 'below' }),
  sym('infoBadge', 'Info', 'info', '#9fd0f5'),
  sym('questionBadge', 'Question', 'question', '#c9b6f2'),
  s('starBadge', 'Star', SB, G, 'poly', 100, 95, 24, '#ffd966', { poly: POLYS.star5, labelPos: 'below' }),
  s('medalBadge', 'Medal', SB, G, 'poly', 90, 100, 20, '#f4d47c', { poly: POLYS.badgePoly, icon: 'medal', labelPos: 'below' }),
  s('trophyBadge', 'Trophy', SB, G, 'poly', 100, 100, 40, '#ffd966', { poly: [[.1, 0], [.9, 0], [.9, .18], [1, .18], [.86, .5], [.72, .55], [.6, .72], [.72, .9], [.72, 1], [.28, 1], [.28, .9], [.4, .72], [.28, .55], [.14, .5], [0, .18], [.1, .18]], labelPos: 'below' }),
  s('crownBadge', 'Crown', SB, G, 'poly', 110, 80, 26, '#ffd966', { poly: POLYS.crownPoly, labelPos: 'below' }),
  s('gemBadge', 'Gem', SB, G, 'poly', 90, 85, 30, '#9fd0f5', { poly: POLYS.gemPoly, icon: 'gem', labelPos: 'below' }),
  s('pinMarker', 'Map Pin', SB, G, 'poly', 80, 100, 26, '#f29c9c', { poly: POLYS.pinPoly, labelPos: 'below' }),
  s('flagMarker', 'Flag', SB, G, 'poly', 90, 110, 16, '#f4d47c', { poly: [[.18, 0], [.3, 0], [.3, .08], [1, .14], [.3, .5], [.3, 1], [.18, 1]], icon: 'flag', labelPos: 'below' }),
  s('compassBadge', 'Compass', SB, G, 'ellipse', 90, 90, 24, '#fffbea', { icon: 'compass', labelPos: 'below' }),
  s('hourglassShape', 'Hourglass', SB, G, 'poly', 80, 100, 30, '#f6d7a0', { poly: POLYS.hourglassPoly, labelPos: 'below' }),
  s('umbrellaBadge', 'Umbrella', SB, G, 'ellipse', 90, 90, 26, '#f29c9c', { icon: 'umbrella', labelPos: 'below' }),
  sym('giftBadge', 'Gift', 'gift', '#fbd3e3'),
  sym('puzzleBadge', 'Puzzle Piece', 'puzzle', '#c9b6f2'),
  sym('ideaBadge', 'Idea', 'bulb', '#fff1a6'),
  sym('heartBadge', 'Heart', 'sparkle', '#fbd3e3'),
  sym('lockBadge', 'Locked', 'lock', '#e8e2d6'),
  sym('rocketBadge', 'Launch', 'rocket', '#8db7f2'),
  sym('timeBadge', 'Time', 'clock', '#dff1fb')
];
SHAPES.push(...MORE3);

/* ---- v1.9: sequence diagrams, cloud service tiles (flat coloured squares with a white glyph), boundaries */
const SEQ = 'Sequence diagram', TILE = 'Cloud service tiles', BND = 'Boundaries';
const tile = (type: string, name: string, fill: string, icon: string): ShapeDef =>
  s(type, name, TILE, A, 'card', 72, 72, 16, fill, { icon, labelPos: 'below', stroke: '#ffffff', style: { strokeEnabled: false, radius: 12 } });
const frame = (type: string, name: string, stroke: string, fill: string, extra: Partial<ShapeDef> = {}): ShapeDef =>
  s(type, name, BND, G, 'container', 460, 300, 6, fill, { kind: 'container', labelPos: 'top', stroke, drawio: 'rounded=1;arcSize=3;dashed=1;verticalAlign=top;align=left;spacingLeft=8;container=1;whiteSpace=wrap;html=1;', ...extra });
SHAPES.push(
  s('seqParticipant', 'Participant', SEQ, G, 'card', 130, 56, 16, '#ffffff', { drawio: 'rounded=1;whiteSpace=wrap;html=1;' }),
  s('seqActor', 'Actor', SEQ, G, 'actor', 60, 60, 80, '#7fb3f0', { icon: 'user', labelPos: 'below', pill: true, drawio: 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;' }),
  s('seqLifeline', 'Lifeline', SEQ, G, 'lifeline', 16, 420, 2, '#ffffff', { labelPos: 'hidden', style: { strokeDash: 'dashed', fillEnabled: false }, drawio: 'line;strokeWidth=1;direction=south;html=1;dashed=1;' }),
  s('seqActivation', 'Activation', SEQ, G, 'box', 16, 120, 12, '#f1eefa', { labelPos: 'hidden', stroke: '#7a5cc7', drawio: 'html=1;points=[];perimeter=orthogonalPerimeter;' }),
  s('seqLoop', 'Loop frame', SEQ, G, 'container', 420, 200, 4, '#fbf8ef', { kind: 'container', labelPos: 'top', stroke: '#c58a2e', style: { strokeDash: 'solid' }, drawio: 'shape=umlFrame;whiteSpace=wrap;html=1;' }),
  s('seqAlt', 'Alt / else frame', SEQ, G, 'container', 420, 240, 4, '#f6f3fd', { kind: 'container', labelPos: 'top', stroke: '#7a5cc7', style: { strokeDash: 'solid' }, drawio: 'shape=umlFrame;whiteSpace=wrap;html=1;' }),
  s('seqOpt', 'Opt frame', SEQ, G, 'container', 420, 160, 4, '#eef8f1', { kind: 'container', labelPos: 'top', stroke: '#3f8f78', style: { strokeDash: 'solid' }, drawio: 'shape=umlFrame;whiteSpace=wrap;html=1;' }),
  s('seqNote', 'Note', SEQ, G, 'note', 160, 60, 4, '#fff6c9', { drawio: 'shape=note;whiteSpace=wrap;html=1;size=14;' }),
  tile('tileDns', 'DNS', '#8c4fff', 'globe'),
  tile('tileLb', 'Load balancer', '#8c4fff', 'network'),
  tile('tileCdn', 'CDN', '#8c4fff', 'waves'),
  tile('tileGateway', 'API gateway', '#e7157b', 'gateway'),
  tile('tileCompute', 'Compute', '#ed7100', 'cpu'),
  tile('tileContainers', 'Container service', '#ed7100', 'container'),
  tile('tileFunction', 'Function', '#ed7100', 'lambda'),
  tile('tileK8s', 'Kubernetes', '#326ce5', 'helm'),
  tile('tileDatabase', 'Relational DB', '#2e73b8', 'database'),
  tile('tileDbCluster', 'DB cluster', '#2e73b8', 'layers'),
  tile('tileCache', 'In-memory cache', '#2e73b8', 'bolt'),
  tile('tileWarehouse', 'Data warehouse', '#8c4fff', 'warehouse'),
  tile('tileStorage', 'Object storage', '#3f8624', 'storage'),
  tile('tileQueue', 'Message queue', '#e7157b', 'queue'),
  tile('tileTopic', 'Pub/Sub topic', '#e7157b', 'bell'),
  tile('tileMonitoring', 'Monitoring', '#e7157b', 'chart'),
  tile('tileIdentity', 'Identity', '#dd344c', 'key'),
  tile('tileSecrets', 'Secrets', '#dd344c', 'lock'),
  tile('tileFirewall', 'Firewall / WAF', '#dd344c', 'shield'),
  tile('tileAi', 'AI service', '#01a88d', 'brain'),
  frame('bndSystem', 'System boundary', '#2b2a27', '#fbfaf6'),
  frame('bndCloud', 'Cloud account', '#ed7100', '#fff8f0', { icon: 'cloud' }),
  frame('bndRegion', 'Region', '#2e73b8', '#f3f8fd', { icon: 'globe' }),
  frame('bndVpc', 'Virtual network', '#3f8624', '#f3faf0', { icon: 'network' }),
  frame('bndSubnet', 'Subnet', '#01a88d', '#effaf7', { icon: 'branch' }),
  frame('bndSecurity', 'Security group', '#dd344c', '#fdf3f4', { icon: 'shield' }),
);

SHAPES.push(...EXPANDED_SHAPES);

export const SHAPE_MAP: Record<string, ShapeDef> = Object.fromEntries(SHAPES.map((d) => [d.type, d]));
export const shapeDef = (type: string): ShapeDef => SHAPE_MAP[type] ?? SHAPE_MAP.rect;
