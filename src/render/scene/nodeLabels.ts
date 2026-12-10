/**
 * DOM labels of blocks (CSS2D): the title / subtitle / table face built for a block, its status
 * badge, and the drag / resize handling of movable title pills and badges.
 * The renderer hands in a `LabelHost`: lazy access to the state these DOM handlers need later.
 */
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { fontStack } from '../../core/fonts';
import { faceLabelLayout } from '../faceLabel';
import { shapeDef } from '../../core/shapes';
import { resolvePlaceholders } from '../../core/text';
import { shownColumns, visibleTableColumns, tableLayout, tableScrollOffset, tableCapacity } from '../../core/tableLayout';
import type { DiagramNode, Id, Vec2 } from '../../core/types';
import { S } from '../shapes3d';
import type { NodeEntry, RenderState } from './common';
import { tableRow } from './tables';

export interface LabelCallbacks {
  move(id: Id, kind: 'label' | 'badge', dx: number, dy: number): void;
  resize(id: Id, kind: 'label' | 'badge', value: number): void;
  edit(id: Id): void;
}

/** What the label DOM handlers read from the renderer, at the moment they run. */
export interface LabelHost {
  state(): RenderState | undefined;
  node(id: Id): NodeEntry | undefined;
  zoom(): number;
  labelCb(): LabelCallbacks | undefined;
  scrollDragId(): Id | undefined;
  screenToPlane(cx: number, cy: number, elevation: number): Vec2 | null;
  startTableScrollDrag(id: Id, event: PointerEvent): void;
  scrollTableFromTrack(id: Id, delta: number, mode: number): boolean;
}

export function addLabels(host: LabelHost, n: DiagramNode, e: NodeEntry, s: RenderState) {
  const ts = n.textStyle, w = n.transform.width * S, h = n.transform.height * S;
  const face = ts.position === 'inside' && n.kind !== 'text' && n.kind !== 'table'
    ? faceLabelLayout(shapeDef(n.type).geom, n.transform.width, n.transform.height, !!n.icon, n.customPoints ?? shapeDef(n.type).poly) : undefined;
  if (ts.position !== 'hidden' && (n.text.title || n.text.subtitle || n.kind === 'table')) {
    const wrap = document.createElement('div');
    const el = document.createElement('div');
    // 'under' is laid out as 'below' (2D, dragging, collisions); only its 3D anchor differs: the foot
    const under = ts.position === 'under';
    const pos = under ? 'below' : ts.position;
    const compactCard = pos === 'inside' && !!n.icon && n.kind === 'shape'
      && n.transform.width < 170;
    const isCard = pos === 'inside' && !!n.icon && n.transform.width >= 110 && n.kind === 'shape' || compactCard;
    el.className = `lbl pos-${n.kind === 'table' ? 'table' : pos}${n.kind !== 'table' && ts.pill && pos !== 'inside' && pos !== 'top' ? ' pill' : ''}${isCard ? ' card' : ''}${compactCard ? ' compact-card' : ''}${face ? ' face-inside' : ''}${s.mode === '3d' && (pos === 'above' || pos === 'below') ? ' projected-external' : ''}${n.kind === 'text' ? ' text' : ''}${n.kind === 'table' ? ' table' : ''}`;
    const maxFont = compactCard ? Math.min(ts.fontSize, 11) : ts.fontSize;
    el.style.setProperty('--fs', String(maxFont));
    el.style.color = ts.color;
    if (ts.underline) el.style.textDecoration = 'underline';
    if (ts.lineHeight != null) el.style.lineHeight = String(ts.lineHeight);
    if (ts.letterSpacing != null) el.style.letterSpacing = `calc(var(--z, 1) * ${ts.letterSpacing}px)`;
    if (ts.opacity != null) el.style.opacity = String(ts.opacity);
    if (ts.fontFamily && ts.fontFamily !== 'default') el.style.fontFamily = fontStack(ts.fontFamily);
    if (ts.background && /^#[0-9a-f]{6}$/i.test(ts.background)) {
      el.style.backgroundColor = ts.background;
      el.classList.add('text-background');
    }
    if (ts.border && /^#[0-9a-f]{6}$/i.test(ts.border)) { el.style.border = `calc(var(--z,1) * 1px) solid ${ts.border}`; el.classList.add('text-background'); }
    if (ts.textShadow) el.style.textShadow = '0 calc(var(--z,1) * 1px) calc(var(--z,1) * 3px) rgba(0,0,0,.35)';
    el.style.fontWeight = String(ts.weight ?? (ts.bold || n.kind === 'container' || n.kind === 'swimlane' || n.kind === 'table' ? 700 : 600));
    if (ts.spacing) el.style.padding = ts.spacing.map((v) => `calc(var(--z, 1) * ${Number(v) || 0}px)`).join(' ');
    else if (ts.padding != null) el.style.padding = `calc(var(--z, 1) * ${ts.padding}px)`;
    if (ts.italic) el.style.fontStyle = 'italic';
    el.style.textAlign = isCard || pos === 'top' ? 'left' : ts.align;
    const title = document.createElement('div'); title.className = 't'; title.textContent = resolvePlaceholders(n.text.title, n, s.page, s.doc) + (n.link ? ' ↗' : ''); el.appendChild(title);
    if (n.text.subtitle) { const sub = document.createElement('div'); sub.className = 's'; sub.textContent = resolvePlaceholders(n.text.subtitle, n, s.page, s.doc); el.appendChild(sub); }
    if (n.kind === 'table') for (const c of visibleTableColumns(n)) el.appendChild(tableRow(c));
    if (n.kind === 'table') {
      const { width, height } = n.transform;
      const { header, row } = tableLayout(height, visibleTableColumns(n).length);
      // Table content sits on the top face, using the same compartments as the mesh.
      const heading = document.createElement('div'); heading.className = 'table-heading';
      heading.append(...Array.from(el.children).filter((child) => !child.classList.contains('col')));
      el.prepend(heading);
      el.style.setProperty('--z', '1'); // model-space layout; camera scales the entire face
      el.style.transformOrigin = '50% 50%';
      el.style.width = `calc(var(--z,1) * ${width}px)`;
      el.style.height = `calc(var(--z,1) * ${height}px)`;
      el.style.setProperty('--table-header', `calc(var(--z,1) * ${header}px)`);
      el.style.setProperty('--table-row', `calc(var(--z,1) * ${row}px)`);
      const total = shownColumns(n).length, start = tableScrollOffset(n), capacity = tableCapacity(n);
      if (total > capacity) {
        el.classList.add('table-windowed');
        el.classList.toggle('table-scroll-hover', s.hover === n.id);
        el.classList.toggle('table-scroll-drag', host.scrollDragId() === n.id);
        const track = document.createElement('div'); track.className = 'table-scroll-track';
        track.title = `Rows ${start + 1}–${start + capacity} / ${total} · Scroll to see more`;
        track.setAttribute('role', 'scrollbar'); track.setAttribute('aria-label', 'Table rows');
        track.setAttribute('aria-valuemin', '0'); track.setAttribute('aria-valuemax', String(total - capacity)); track.setAttribute('aria-valuenow', String(start));
        const thumb = document.createElement('div'); thumb.className = 'table-scroll-thumb';
        const fraction = Math.max(.08, capacity / total);
        thumb.style.height = `${fraction * 100}%`;
        thumb.style.top = `${start / (total - capacity) * (1 - fraction) * 100}%`;
        track.appendChild(thumb); el.appendChild(track);
        track.addEventListener('pointerdown', event => host.startTableScrollDrag(n.id, event));
        track.addEventListener('wheel', event => { if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !host.state()?.editingId && host.scrollTableFromTrack(n.id, event.deltaY, event.deltaMode)) { event.preventDefault(); event.stopPropagation(); } }, { passive: false });
      }
    }
    if (pos === 'inside' && n.kind !== 'text' && n.kind !== 'table') {
      el.style.maxWidth = `calc(var(--z,1) * ${Math.max(1, n.transform.width - (isCard && !compactCard ? 56 : 12))}px)`;
      if (s.mode === '3d') el.style.maxHeight = `calc(var(--z,1) * ${Math.max(1, n.transform.height - 12)}px)`;
    }
    if (face) {
      // Its anchor and clipping bounds are both in the shape's own plane. A card sticker hugs its
      // text (like in 2D) and the face only caps its size; plain face text keeps the face width.
      const faceW = `calc(var(--z,1) * ${face.width}px)`;
      el.style.width = isCard ? 'max-content' : faceW;
      el.style.maxWidth = faceW;
      el.style.maxHeight = `calc(var(--z,1) * ${face.height}px)`;
    }
    // (a table draws its own heading across the whole top: the title width limit is not for it)
    if (pos === 'top' && n.kind !== 'table') el.style.maxWidth = `calc(var(--z,1) * ${Math.max(1, n.transform.width - (n.icon ? 42 : 20))}px)`;
    if (s.mode === '3d' && (pos === 'above' || pos === 'below'))
      el.style.maxWidth = `calc(var(--z,1) * ${Math.min(240, Math.max(120, n.transform.width + 20))}px)`;
    if (n.kind === 'text') el.style.width = `calc(var(--z,1) * ${n.transform.width}px)`;
    // text options: a fixed label width, and "no wrap" keeps each line on one row
    if (n.kind !== 'table' && ts.labelWidth && ts.labelWidth > 0) { el.style.width = `calc(var(--z,1) * ${ts.labelWidth}px)`; el.style.maxWidth = el.style.width; }
    if (ts.wrap === false) { el.style.whiteSpace = 'pre'; if (!ts.labelWidth) el.style.maxWidth = 'none'; el.style.overflowWrap = 'normal'; el.style.wordBreak = 'normal'; }
    e.labelMode = n.kind === 'table' ? 'table' : pos === 'top' ? 'header' : pos === 'above' || pos === 'below' ? pos : 'fixed';
    wrap.appendChild(el);
    const o = new CSS2DObject(wrap);
    const top = e.top + 0.01;
    if (n.kind === 'table') o.position.set(0, top, 0);
    else if (face) o.position.set((face.x + face.width / 2 - n.transform.width / 2) * S, top, (face.y + face.height / 2 - n.transform.height / 2) * S);
    else if (pos === 'inside') o.position.set(isCard ? -w / 2 + 50 * S : 0, top, 0);
    else if (pos === 'top') o.position.set(-w / 2 + (n.icon ? 34 : 12) * S, top, -h / 2 + 6 * S);
    else if (pos === 'above') o.position.set(0, top, -h / 2);
    else o.position.set(0, top, h / 2);
    if (face) {
      o.center.set(.5, .5);
      el.style.transformOrigin = '50% 50%';
    } else if (n.kind !== 'table' && (s.mode === '3d' || pos === 'top')) {
      // CSS2DObject normally centres its DOM box, and the old CSS translate
      // then moved that box along the rotated screen axes. Give each label
      // a fixed model-space attachment and rotate around that attachment.
      if (compactCard) {
        // A narrow icon block has no room for a side-by-side sticker. Put a
        // short title along its lower edge, anchored in model coordinates.
        o.position.set(0, top, h / 2 - 6 * S);
        o.center.set(.5, 1);
        el.style.transformOrigin = '50% 100%';
      } else if (pos === 'top' || isCard) {
        if (isCard) o.position.z = -h / 2 + 6 * S;
        o.center.set(0, 0);
        el.style.transformOrigin = '0 0';
      } else if (pos === 'below') {
        o.position.z += 9 * S;
        o.center.set(.5, 0);
        el.style.transformOrigin = '50% 0';
      } else if (pos === 'above') {
        o.position.z -= 9 * S;
        o.center.set(.5, 1);
        el.style.transformOrigin = '50% 100%';
      } else {
        el.style.transformOrigin = '50% 50%';
      }
    }
    if (n.kind !== 'table' && pos !== 'above' && pos !== 'below') {
      o.position.x += (ts.offsetX ?? 0) * S;
      o.position.z += (ts.offsetY ?? 0) * S;
    }
    if (under && s.mode === '3d') o.position.y = .02; // on the ground just in front of the block
    if (pos === 'above' || pos === 'below') makeAdjustable(host, el, n.id, 'label');
    e.group.add(o); e.label = o;
  }
  const badgeTxt = n.status === 'down' ? '▲ DOWN' : n.meter != null && n.kind === 'shape' ? `${Math.round(n.meter)}%` : '';
  if (badgeTxt) {
    const wrap = document.createElement('div'), el = document.createElement('div');
    el.className = 'badge' + (n.status === 'down' ? ' bad' : '');
    if (n.status !== 'down') { const bar = document.createElement('span'); bar.className = 'bar'; const fill = document.createElement('i'); fill.style.width = n.meter + '%'; fill.className = n.meter! >= 85 ? 'crit' : n.meter! >= 70 ? 'hot' : ''; bar.appendChild(fill); el.append(bar); }
    el.append(document.createTextNode(badgeTxt));
    wrap.appendChild(el);
    const o = new CSS2DObject(wrap); o.position.set((n.badgeOffsetX ?? 0) * S, e.top + 0.05, -h / 2 + (n.badgeOffsetY ?? 0) * S);
    if (s.mode === '3d') { o.center.set(.5, 1); el.style.transformOrigin = '50% 100%'; }
    if (n.badgeScale && n.badgeScale !== 1) el.style.scale = String(n.badgeScale);
    makeAdjustable(host, el, n.id, 'badge');
    e.group.add(o); e.badge = o;
  }
}

/** Lets a title pill or status badge be dragged (reposition) and resized
 *  via its corner grip, in 2D and 3D alike. Active only while its node is
 *  selected (see setState), so plain clicks still select the node. */
export function makeAdjustable(host: LabelHost, el: HTMLElement, id: Id, kind: 'label' | 'badge') {
  const grip = document.createElement('span');
  grip.className = 'lgrip'; grip.title = 'Drag to resize';
  el.appendChild(grip);
  el.addEventListener('pointerdown', (event: PointerEvent) => {
    const labelCb = host.labelCb();
    if (event.button !== 0 || !labelCb) return;
    event.stopPropagation(); event.preventDefault();
    if (event.detail >= 2 && kind === 'label') { labelCb.edit(id); return; }
    const node = host.state()?.page.nodes.find((n) => n.id === id);
    const entry = host.node(id);
    if (!node || !entry) return;
    const resizing = event.target === grip;
    const elevation = (entry.group.position.y + entry.top) / S;
    const from = host.screenToPlane(event.clientX, event.clientY, elevation);
    const angle = -(node.transform.rotation ?? 0) * Math.PI / 180;
    const fontSize0 = node.textStyle.fontSize;
    const scale0 = node.badgeScale ?? 1;
    const translate0 = el.style.translate;
    const start = { x: event.clientX, y: event.clientY };
    let moved = false, lastLocal = { x: 0, y: 0 }, lastValue = kind === 'label' ? fontSize0 : scale0;
    el.setPointerCapture(event.pointerId);
    const onMove = (ev: PointerEvent) => {
      const sx = ev.clientX - start.x, sy = ev.clientY - start.y;
      if (Math.abs(sx) + Math.abs(sy) > 2) moved = true;
      if (!moved) return;
      if (resizing) {
        const grow = (sx + sy) / 2;
        if (kind === 'label') {
          lastValue = Math.min(72, Math.max(6, fontSize0 + grow / (3 * host.zoom())));
          el.style.setProperty('--fs', String(lastValue));
        } else {
          lastValue = Math.min(3, Math.max(.5, scale0 + grow / 90));
          el.style.scale = String(lastValue);
        }
        return;
      }
      // live preview in screen space; the real offset lands in the document on release
      const baseX = Number(el.dataset.titleX ?? 0), baseY = Number(el.dataset.titleY ?? 0);
      el.style.translate = kind === 'label' ? `${baseX + sx}px ${baseY + sy}px` : `${sx}px ${sy}px`;
      const to = host.screenToPlane(ev.clientX, ev.clientY, elevation);
      if (from && to) {
        const dx = to.x - from.x, dy = to.y - from.y;
        lastLocal = { x: dx * Math.cos(angle) - dy * Math.sin(angle), y: dx * Math.sin(angle) + dy * Math.cos(angle) };
      }
    };
    const onUp = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      if (el.hasPointerCapture(ev.pointerId)) el.releasePointerCapture(ev.pointerId);
      if (!moved) return;
      if (resizing) { host.labelCb()?.resize(id, kind, lastValue); return; }
      el.style.translate = translate0;
      if (lastLocal.x || lastLocal.y) host.labelCb()?.move(id, kind, lastLocal.x, lastLocal.y);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  });
}

/** Pointer access to labels/badges follows the selection. */
export function syncLabelInteractivity(nodes: Map<Id, NodeEntry>, s: RenderState) {
  for (const [id, entry] of nodes) {
    const on = s.selection.has(id) && !s.editingId;
    const label = entry.label?.element.firstElementChild as HTMLElement | undefined;
    if (label && (entry.labelMode === 'above' || entry.labelMode === 'below')) {
      label.style.pointerEvents = on ? 'auto' : 'none';
      label.style.cursor = on ? 'move' : '';
      label.classList.toggle('adjustable', on);
    }
    const badge = entry.badge?.element.firstElementChild as HTMLElement | undefined;
    if (badge) {
      badge.style.pointerEvents = on ? 'auto' : 'none';
      badge.style.cursor = on ? 'move' : '';
      badge.classList.toggle('adjustable', on);
    }
  }
}
