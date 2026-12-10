import type { ComponentMaster, Token, TokenLinks } from './components';
import type { Timeline } from './timeline';
import type { DataBindings } from './bindings';

/**
 * Document model — the single source of truth.
 * Pure data: never holds THREE.Object3D or DOM references, so it can be
 * serialized, diffed, undone and (later) synced with a CRDT.
 *
 * Units: "px" like draw.io (1 unit = 1 CSS px at zoom 100%).
 * Plane: x → right, y → down on the 2D plane. In 3D the plane is the ground,
 * `transform.z` is the elevation above ground and `transform.depth` the extrusion height.
 * Node transforms are ABSOLUTE (world) coordinates; `parentId` only expresses hierarchy.
 */
export type Id = string;

export interface Vec2 { x: number; y: number }

export interface Transform {
  /** top-left corner on the plane */
  x: number;
  y: number;
  /** elevation above ground (3D only) */
  z: number;
  width: number;
  height: number;
  /** 3D extrusion height */
  depth: number;
  /** degrees, clockwise when seen from above */
  rotation: number;
}

export type Dash = 'solid' | 'dashed' | 'dotted';

export type Surface = 'matte' | 'satin' | 'metal';
export interface ShapeAnimation {
  preset: 'pulse' | 'bounce';
  duration: number;
  delay: number;
  easing: 'linear' | 'easeInOut';
  loop: boolean;
}

export interface NodeStyle {
  bevel?: number;
  surface?: Surface;
  lightResponse?: 'lit' | 'unlit';
  fillEnabled: boolean;
  fill: string;
  fillOpacity: number; // 0..1
  gradient: boolean;
  gradientTo: string;
  strokeEnabled: boolean;
  stroke: string;
  strokeWidth: number;
  strokeDash: Dash;
  opacity: number; // whole node 0..1
  radius: number; // corner radius px
  shadow: boolean;
  shadowBlur: number;
  glow: boolean;
  glowColor: string;
  /** Ambient effect the shape plays while on the canvas. */
  effect?: ShapeEffect;
  /** Effect speed multiplier, 0.25–3 (default 1). */
  effectSpeed?: number;
  /** 'alert' effect: flash when the meter reaches this % (default 80) or the status is DOWN. */
  alertAbove?: number;
  /** false = sharp corners even on card shapes; true = round any shape; undefined = shape default */
  rounded?: boolean;
  /** translucent glassy body with a sheen */
  glass?: boolean;
  /** hand-drawn, slightly wobbly outline */
  sketch?: boolean;
  /** draw as a small stack of the same shape (a set of servers, documents…) */
  multiple?: boolean;
}

export type ShapeEffect = 'none' | 'float' | 'pulse' | 'spin' | 'sway' | 'bounce' | 'alert';

/** 'under' (v1.34): below the block on the ground in 3D (in 2D the same as 'below', which in 3D sits on
 *  the front edge of the block's top) */
export type LabelPosition = 'inside' | 'top' | 'below' | 'under' | 'above' | 'hidden';

export interface TextStyle {
  autoFit?: boolean;
  weight?: 400 | 500 | 600 | 700;
  padding?: number;
  underline?: boolean;
  lineHeight?: number;
  letterSpacing?: number;
  opacity?: number;
  offsetX?: number;
  offsetY?: number;
  fontFamily?: string;
  background?: string;
  rotation?: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  position: LabelPosition;
  /** render label as a pill badge (iso style) */
  pill: boolean;
  /** wrap long lines inside the label width (default true) */
  wrap?: boolean;
  /** fixed label width in px (0 / undefined = automatic) */
  labelWidth?: number;
  /** per-side spacing in px [top, right, bottom, left]; overrides `padding` */
  spacing?: [number, number, number, number];
  /** label border colour ('' = none) */
  border?: string;
  /** soft drop shadow behind the label text */
  textShadow?: boolean;
}

export interface RichTextValue {
  title: string;
  subtitle?: string;
}

export type Side = 'n' | 'e' | 's' | 'w';

export interface Port {
  id: string;
  side: Side;
  /** 0..1 along the side */
  offset: number;
}

export type NodeKind = 'shape' | 'group' | 'container' | 'swimlane' | 'table' | 'text' | 'image';

export interface TableColumn {
  name: string; type: string; pk?: boolean;
  /** referenced table (this column is a foreign key) */
  fk?: string;
  notNull?: boolean; unique?: boolean; increment?: boolean;
  /** default value as written in DBML: 123, 'text', `now()` */
  default?: string;
  note?: string;
  /** the values of the column's enum type */
  enumValues?: string[];
  /** column-level CHECK constraint(s), as written */
  check?: string;
  /** custom properties from the DBML (`[pii: true]`, Metadata Column …) */
  props?: Record<string, string>;
  /** NoSQL key role: partition (Cassandra / DynamoDB), clustering (Cassandra, with its order), sort (DynamoDB) */
  key?: 'partition' | 'clustering' | 'sort';
  keyOrder?: 'asc' | 'desc';
  /** Cassandra static column */
  isStatic?: boolean;
}
export interface Lane { id: string; title: string; size: number }

export type ActionType = 'highlight' | 'focus' | 'openLink' | 'gotoPage' | 'toggleLayer' | 'toggleFlow' | 'pulse';
export interface DiagramAction {
  id: Id;
  trigger: 'click' | 'hover';
  type: ActionType;
  /** node id, page id, layer id or URL depending on type */
  target?: string;
}

export interface DiagramNode {
  /** Normalised outline or open freehand stroke, stored with the shape. */
  customPoints?: [number, number][];
  componentId?: string;
  tokenLinks?: TokenLinks;
  id: Id;
  /** shape registry key, e.g. "process", "database", "server" */
  type: string;
  kind: NodeKind;
  parentId?: Id;
  layerId: Id;
  transform: Transform;
  style: NodeStyle;
  textStyle: TextStyle;
  text: RichTextValue;
  /** icon registry key drawn on the shape's top face */
  icon?: string;
  ports: Port[];
  data: Record<string, string>;
  bindings?: DataBindings;
  tags: string[];
  link?: string;
  tooltip?: string;
  actions: DiagramAction[];
  locked: boolean;
  hidden: boolean;
  status?: 'ok' | 'down';
  /** 0..100 load meter badge, null = hidden */
  meter?: number | null;
  /** manual offset of the status/meter badge, plane px relative to its anchor */
  badgeOffsetX?: number;
  badgeOffsetY?: number;
  /** badge size multiplier (0.5–3) */
  badgeScale?: number;
  /** manual nudge of the icon, plane px from where the layout puts it (in the block's own frame) */
  iconOffsetX?: number;
  iconOffsetY?: number;
  /** icon size multiplier (0.3–4) */
  iconScale?: number;
  columns?: TableColumn[];
  lanes?: Lane[];
  lanesVertical?: boolean;
  assetId?: Id;
  /** Optional number of visible rings, server slots or queue segments. */
  detailCount?: number;
  collapsed?: boolean;
  /** size to restore when a collapsed container is expanded */
  expandedSize?: { width: number; height: number };
  /** resize keeps width/height ratio (draw.io "Constrain proportions") */
  aspectLocked?: boolean;
  positionLocked?: boolean;
  sizeLocked?: boolean;
  animation?: ShapeAnimation;
  /** people count for crowd shapes */
  count?: number;
  /** drawn from the page's DBML: "table:schema.name", "group:name" or "note:name" (dbml/reconcile.ts) */
  dbml?: string;
  /** table rows shown: all (undefined), only key columns, or none (header only) — the page's DBML display mode */
  tableRows?: 'keys' | 'none';
  /** User-selected visible field capacity. Omitted = ten rows by default. */
  tableViewportRows?: number;
}

export interface Endpoint { nodeId: Id; portId?: string; /** Diagram coordinates for a detached endpoint. */ point?: Vec2 }

/** 'one' … 'oneMany': entity-relationship ends (crow's foot): | one, ⋔ many, o| zero or one, o⋔ zero or many */
export type ArrowHead = 'none' | 'arrow' | 'triangle' | 'diamond' | 'circle' | 'one' | 'many' | 'zeroOne' | 'zeroMany' | 'oneMany' | 'oneOne';
export const ER_HEADS = new Set<string>(['one', 'many', 'zeroOne', 'zeroMany', 'oneMany', 'oneOne']);
export type Router = 'straight' | 'orthogonal' | 'curved' | 'manual';

export interface EdgeStyle {
  color: string;
  width: number;
  dash: Dash;
  arrowStart: ArrowHead;
  arrowEnd: ArrowHead;
  flow: boolean;
  flowSpeed: number;
  /** Icon (a key of ICONS) carried along the connector instead of the round packet; unset: the dot. */
  flowIcon?: string;
  /** Colour of the moving icon / dot; unset: the connector's own colour. */
  flowColor?: string;
  opacity: number;
}

export interface DiagramEdge {
  id: Id;
  layerId: Id;
  source: Endpoint;
  target: Endpoint;
  router: Router;
  /** manual bend points; when non-empty the router passes through them */
  waypoints: Vec2[];
  style: EdgeStyle;
  label?: string;
  tooltip?: string;
  data: Record<string, string>;
  bindings?: DataBindings;
  tags: string[];
  /** drawn from a DBML relationship (dbml/reconcile.ts) */
  dbml?: string;
}

export interface Layer { id: Id; name: string; visible: boolean; locked: boolean }

export interface PageBackground { color: string; grid: boolean; gridSize: number }

export interface DiagramPage {
  /** print / PDF sheet for this page (undefined = fit to drawing) */
  paper?: import('./paper').PaperSetting;
  timeline?: Timeline;
  /** step-by-step simulation of this diagram (v1.29); older pages have none */
  simulation?: import('./simulation').Simulation;
  /** Freeze all edits on this page until explicitly unlocked. */
  locked?: boolean;
  id: Id;
  name: string;
  layers: Layer[];
  activeLayerId: Id;
  /** array order = z-order (later = on top) */
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  viewport: { x: number; y: number; zoom: number };
  background: PageBackground;
  /** review notes pinned on the page or on a shape (optional: older files have none) */
  comments?: DiagramComment[];
  /** manual ruler guides: axis 'x' = vertical line at x = pos, 'y' = horizontal line at y = pos */
  guides?: Guide[];
  /** database diagram: the DBML source this page is drawn from (two-way, see core/dbml) */
  dbml?: string;
  /** database diagram: the DiagramView shown (undefined = every table) */
  dbmlView?: string;
  /** database diagram: table rows shown — every column, key columns only, or table names only */
  dbmlDisplay?: 'all' | 'keys' | 'names';
  /** database diagram: the schema as it was at a saved point (e.g. deployed), for migration scripts */
  dbmlBaseline?: { text: string; at: number; label?: string };
  /** database diagram: the .dbml file in a Git repository this page is synced with (no token here) */
  dbmlGit?: DbGitLink;
  /** "Validate diagram" findings the person chose to keep (PageCheck keys) */
  checkIgnore?: string[];
  /** database diagram: how Auto-arrange lays the tables out (left to right when unset) */
  dbArrange?: 'lr' | 'pipeline' | 'snowflake' | 'compact';
}
export interface DbGitLink {
  provider: 'github' | 'gitlab';
  /** owner/name (GitHub), group/project path or numeric id (GitLab) */
  repo: string; branch: string; path: string;
  /** self-hosted GitLab or GitHub Enterprise: https://git.example.com */
  baseUrl?: string;
  /** what the last pull / push saw: the file's blob sha (GitHub) or last commit id (GitLab), when, and a hash of the code then */
  sha?: string; at?: number; hash?: string;
}

export interface CommentReply { id: Id; text: string; author: string; createdAt: number }
export interface DiagramComment {
  id: Id;
  /** anchored shape; the pin follows it. When the shape is gone the pin stays at (x, y). */
  nodeId?: Id;
  /** offset from the shape's top-left when anchored */
  dx?: number; dy?: number;
  /** absolute plane position (fallback / free pins) */
  x: number; y: number;
  text: string;
  author: string;
  createdAt: number;
  resolved: boolean;
  replies: CommentReply[];
}
export interface Guide { id: Id; axis: 'x' | 'y'; pos: number }

/** A picture. Since v1.15 the data URL is stored once, by key: `blob` = SHA-256 of the data URL; in
 *  storage and sync `dataUrl` is '' and the editor fills it in from the blob cache (collab/blobs.ts). */
export interface Asset { id: Id; mime: string; dataUrl: string; hash: string; width: number; height: number; blob?: string }
export interface LibraryRef { id: Id; name: string; items: LibraryItem[] }
export interface LibraryItem { id: Id; name: string; nodes: DiagramNode[]; edges: DiagramEdge[]; /** small SVG data URL shown in the library panel */ thumb?: string }

export const SCHEMA_VERSION = 5;

export interface TourStop {
  id: Id;
  label: string;
  pageId: Id;
  mode: '2d' | '3d';
  camera: { x: number; y: number; zoom: number; az: number; el: number };
}

export interface DiagramDocument {
  dataSnapshot?: object;
  liveSource?: { url: string; seconds: number; enabled: boolean };
  components?: ComponentMaster[];
  tokens?: Token[];
  schemaVersion: typeof SCHEMA_VERSION;
  id: Id;
  name: string;
  themeId: string;
  pages: DiagramPage[];
  /** presentation fly-through: ordered camera stops across pages */
  tour?: TourStop[];
  assets: Record<Id, Asset>;
  /** custom libraries incl. the scratchpad (id "scratchpad") */
  libraries: LibraryRef[];
  updatedAt: number;
}

export interface Rect { x: number; y: number; width: number; height: number }
