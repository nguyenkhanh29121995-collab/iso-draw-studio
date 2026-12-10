/** Compact two-column Admin cards without moving DOM nodes or remounting form controls.
 * Normal CSS Grid reserves the tallest card's height for both columns. Here the grid
 * tracks are the union of the actual card edges: independent columns, real document
 * flow, and full-width barriers for headings, expanded editors and long data tables.
 */
const SELECTOR = '.admin-pair,.admin-settings-grid,.admin-connectors-grid,.admin-integrations-grid,.admin-org-grid,.admin-ai-grid,.admin-overview-grid,.ag-grid,.admin-users.plist,.au-cols,.system-health-grid,.admin-system-grid,.admin-integrations-grid > .au-fieldset';
const READY = 'admin-masonry-ready';
const GAP = 16;
type Lane = 0 | 1;
type Placement = { element: HTMLElement; column: string; top: number; bottom: number };
type State = { lanes: Map<HTMLElement, Lane>; items: HTMLElement[] };
type Preference = { order: string[]; lanes: Record<string, Lane> };
const itemKey = (el: HTMLElement): string => el.dataset.adminKey || el.id || el.dataset.card || el.querySelector(':scope > .ag-head .ag-title b, :scope > .prow .pmain b, :scope > h3, :scope > h4, :scope > h5, :scope > .admin-lazy-placeholder b, :scope > .admin-deferred > .admin-lazy-placeholder b, :scope > .asub > .ag-head .ag-title b, :scope > .admin-deferred > .asub > .ag-head .ag-title b')?.textContent?.trim() || '';
const visibleItems = (grid: HTMLElement) => Array.from(grid.children).filter((el): el is HTMLElement => el instanceof HTMLElement && getComputedStyle(el).display !== 'none' && !el.hidden);
function gridKey(root: HTMLElement, grid: HTMLElement) {
  const section = Array.from(root.classList).find(c => c.startsWith('admin-section-')) || 'admin';
  const path: string[] = [];
  for (let el: HTMLElement | null = grid; el && el !== root; el = el.parentElement) {
    if (el.matches(SELECTOR)) path.unshift(el.dataset.adminGrid || Array.from(el.classList).filter(c => c !== READY).sort().join('.'));
    else if (el.parentElement?.matches(SELECTOR)) path.unshift(itemKey(el) || el.className);
  }
  return section + ':' + path.join('/');
}
function orderedItems(grid: HTMLElement, items: HTMLElement[], pref?: Preference): HTMLElement[] {
  if (!pref?.order.length) return items;
  const result: HTMLElement[] = [], segment: HTMLElement[] = [];
  const rank = new Map(pref.order.map((key,i) => [key,i]));
  const flush = () => { result.push(...segment.sort((a,b) => (rank.get(itemKey(a)) ?? Infinity) - (rank.get(itemKey(b)) ?? Infinity))); segment.length = 0; };
  for (const item of items) { if (isFull(grid,item)) { flush(); result.push(item); } else segment.push(item); }
  flush(); return result;
}
function segmentOf(grid: HTMLElement, item: HTMLElement) {
  let segment = 0; for (const el of visibleItems(grid)) { if (el === item) return segment; if (isFull(grid,el)) segment++; } return -1;
}

function isFull(grid: HTMLElement, item: HTMLElement): boolean {
  if (item.matches('[data-admin-full],h1,h2,h3,h4,p,.admin-load-more,.conn-tiles')) return true;
  if (grid.matches('.admin-settings-grid')) return !item.matches('.asub') || !!grid.closest('.admin-section-features');
  if (grid.matches('.admin-connectors-grid')) return !item.matches('.admin-connector-card');
  if (grid.matches('.admin-integrations-grid')) return !item.matches('.admin-deferred,.admin-integration-card,.asub');
  if (grid.matches('.admin-org-grid')) return !item.matches('.org-pub,.admin-users');
  if (grid.matches('.admin-ai-grid')) return !item.matches('.asub,.admin-ai-report');
  if (grid.matches('.admin-users.plist')) return !item.matches('.au') || item.matches('.au.open');
  return false;
}
function setVar(el: HTMLElement, key: string, value: string) {
  if (el.style.getPropertyValue(key) !== value) el.style.setProperty(key, value);
}
function clearItem(el: HTMLElement) {
  el.style.removeProperty('--admin-masonry-column');
  el.style.removeProperty('--admin-masonry-row');
  el.style.removeProperty('--admin-masonry-order');
}
function clearGrid(el: HTMLElement) {
  el.classList.remove(READY);
  el.style.removeProperty('--admin-masonry-tracks');
  for (const child of Array.from(el.children)) if (child instanceof HTMLElement) clearItem(child);
}

/** Stable lanes during expansion/SSE updates; new cards fill the shorter column.
 * Rebalance after filtering/removing cards, rather than leaving an empty column.
 */
function layout(grid: HTMLElement, state: State, pref?: Preference) {
  const css = getComputedStyle(grid);
  const width = grid.clientWidth - parseFloat(css.paddingLeft || '0') - parseFloat(css.paddingRight || '0');
  const items = orderedItems(grid, visibleItems(grid), pref);
  const min = grid.matches('.system-health-grid,.admin-system-grid') ? 480 : 440;
  if (grid.closest('[hidden]') || grid.matches('.admin-org-grid > .admin-users') || width < 2 * min + GAP || items.filter(el => !isFull(grid, el)).length < 2) {
    if (grid.classList.contains(READY)) clearGrid(grid);
    state.lanes.clear(); state.items = items;
    items.forEach((el,i) => setVar(el,'--admin-masonry-order', String(i+1)));
    return;
  }
  if (state.items.some(el => !items.includes(el))) state.lanes.clear();
  items.forEach((el,i) => setVar(el,'--admin-masonry-order', String(i+1)));
  state.items = items;
  for (const el of state.lanes.keys()) if (!items.includes(el) || isFull(grid, el)) state.lanes.delete(el);

  // Give every item its final width first, then measure natural border-box heights.
  if (!grid.classList.contains(READY)) grid.classList.add(READY);
  for (const el of items) setVar(el, '--admin-masonry-column', isFull(grid, el) ? '1 / -1' : `${(state.lanes.get(el) ?? 0) + 1}`);
  const heights = items.map(el => Math.max(1, Math.ceil(el.getBoundingClientRect().height * 4) / 4));
  const ends = [0, 0];
  const placements: Placement[] = [];
  items.forEach((element, i) => {
    const full = isFull(grid, element);
    const savedLane = pref?.lanes[itemKey(element)];
    const lane = full ? 0 : ((savedLane === 0 || savedLane === 1) ? savedLane : (state.lanes.get(element) ?? (ends[0] <= ends[1] ? 0 : 1)));
    const top = full ? Math.max(...ends) : ends[lane];
    const bottom = top + heights[i];
    placements.push({ element, column: full ? '1 / -1' : `${lane + 1}`, top, bottom });
    if (full) { ends[0] = bottom + GAP; ends[1] = bottom + GAP; }
    else { state.lanes.set(element, lane); ends[lane] = bottom + GAP; }
  });
  // Compress tracks to actual card edges (at most 2N tracks, not one row per pixel).
  const edges = [...new Set([0, ...placements.flatMap(p => [p.top, p.bottom])])].sort((a, b) => a - b);
  const line = new Map(edges.map((y, i) => [y, i + 1]));
  setVar(grid, '--admin-masonry-tracks', edges.slice(1).map((y, i) => `${y - edges[i]}px`).join(' '));
  for (const p of placements) {
    setVar(p.element, '--admin-masonry-column', p.column);
    setVar(p.element, '--admin-masonry-row', `${line.get(p.top)} / ${line.get(p.bottom)}`);
  }
}

/** One observer pair per Admin workspace. No timers, network calls, or React state updates. */
export function startAdminMasonry(root: HTMLElement, userId = 'local'): () => void {
  if (typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
  let frame = 0, stopped = false;
  const states = new Map<HTMLElement, State>();
  const watched = new Set<Element>();
  const storagePrefix = 'isodraw.admin.layout.v1.' + encodeURIComponent(userId) + '.';
  const preferences = new Map<string, Preference | undefined>();
  const getPref = (grid: HTMLElement) => {
    const key = gridKey(root,grid);
    if (preferences.has(key)) return preferences.get(key);
    try { const raw = localStorage.getItem(storagePrefix + key); if (raw) {
      const p = JSON.parse(raw) as Preference;
      if (Array.isArray(p.order) && p.order.every(x => typeof x === 'string') && p.lanes && typeof p.lanes === 'object') {
        const lanes = Object.fromEntries(Object.entries(p.lanes).filter(([,v]) => v === 0 || v === 1));
        const safe = {order:p.order,lanes}; preferences.set(key,safe); return safe;
      }
    } } catch { /* local storage is optional */ }
    preferences.set(key,undefined); return undefined;
  };
  const savePref = (grid: HTMLElement, pref: Preference) => {
    const key = gridKey(root,grid); preferences.set(key,pref);
    try { localStorage.setItem(storagePrefix + key,JSON.stringify(pref)); } catch { /* session-only fallback */ }
  };
  const marked = new Map<HTMLElement,{drag:string|null; tab:string|null}>();
  let dragging: HTMLElement | null = null, target: HTMLElement | null = null, after = false;
  const editing = () => root.classList.contains('admin-layout-edit');
  function unmark(el: HTMLElement) { const old=marked.get(el); if (!old) return; for (const [k,v] of [['draggable',old.drag],['tabindex',old.tab]] as const) { if (v === null) el.removeAttribute(k); else el.setAttribute(k,v); } el.removeAttribute('data-admin-movable'); marked.delete(el); }
  function updateMarks(grids: HTMLElement[]) {
    const next = new Set<HTMLElement>();
    if (editing()) for (const grid of grids) {
      if (!grid.clientWidth || grid.closest('[hidden]')) continue;
      const all=visibleItems(grid); const keys=all.map(itemKey);
      for (const el of all) if (!isFull(grid,el) && itemKey(el) && keys.filter(k=>k===itemKey(el)).length===1 && all.some(other=>other!==el && !isFull(grid,other) && itemKey(other) && segmentOf(grid,other)===segmentOf(grid,el))) next.add(el);
    }
    for (const el of marked.keys()) if (!next.has(el)) unmark(el);
    for (const el of next) if (!marked.has(el)) { marked.set(el,{drag:el.getAttribute('draggable'),tab:el.getAttribute('tabindex')}); el.draggable=true; el.tabIndex=0; el.dataset.adminMovable='true'; }
    if (!editing()) endDrag();
  }
  function endDrag() { dragging?.classList.remove('admin-card-dragging'); target?.removeAttribute('data-admin-drop'); dragging=null;target=null; }
  function moveCard(from: HTMLElement,to: HTMLElement,below: boolean) {
    const grid=from.parentElement; if (!grid || to.parentElement!==grid || from===to || segmentOf(grid,from)!==segmentOf(grid,to)) return;
    const current=orderedItems(grid,visibleItems(grid),getPref(grid));
    const order=current.filter(el=>el!==from); const index=order.indexOf(to); if(index<0)return;
    order.splice(index+(below?1:0),0,from);
    const st=states.get(grid); const lanes: Record<string,Lane> = {...getPref(grid)?.lanes};
    if(grid.classList.contains(READY) && st) {
      for(const el of current){ const lane=st.lanes.get(el); if(lane!==undefined && itemKey(el)) lanes[itemKey(el)]=lane; }
      const a=st.lanes.get(from), b=st.lanes.get(to);
      if(a!==undefined && b!==undefined && a!==b) {
        // Swap across columns; do not empty one lane when there are just two cards.
        order.splice(0,order.length,...current.map(el=>el===from?to:el===to?from:el)); lanes[itemKey(from)]=b;lanes[itemKey(to)]=a;
      }
    }
    savePref(grid,{order:order.filter(el=>!isFull(grid,el)).map(itemKey).filter(Boolean),lanes});
    st?.lanes.clear(); schedule();
  }
  const closestCard=(el: EventTarget|null, grid?: HTMLElement|null): HTMLElement|null => {
    for(let node=el instanceof Element ? el : null;node && node!==root;node=node.parentElement) if(node instanceof HTMLElement && marked.has(node) && (!grid || node.parentElement===grid))return node;
    return null;
  };
  const dragStart=(e:DragEvent)=>{ if(!editing() || !e.dataTransfer)return; if(e.target instanceof Element && e.target.matches('input,textarea,select,[contenteditable=true],a,img'))return; const card=closestCard(e.target); if(!card)return; dragging=card;card.classList.add('admin-card-dragging'); e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',itemKey(card)); };
  const dragOver=(e:DragEvent)=>{ if(!dragging)return; const card=closestCard(e.target,dragging.parentElement); if(target && target!==card)target.removeAttribute('data-admin-drop'); target=null; if(!card || card===dragging || segmentOf(card.parentElement!,card)!==segmentOf(card.parentElement!,dragging))return; e.preventDefault(); if(e.dataTransfer)e.dataTransfer.dropEffect='move';const r=card.getBoundingClientRect(); after=e.clientY>r.top+r.height/2; target=card;card.dataset.adminDrop=after?'after':'before'; };
  const drop=(e:DragEvent)=>{ if(!dragging)return;e.preventDefault(); const card=closestCard(e.target,dragging.parentElement); if(target && card===target)moveCard(dragging,target,after);endDrag(); };
  const keyDown=(e:KeyboardEvent)=>{ if(!editing())return; if(e.key==='Escape'){endDrag();return;} if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)||!e.altKey)return;const card=closestCard(e.target);if(!card || e.target!==card)return; const grid=card.parentElement!;const all=orderedItems(grid,visibleItems(grid),getPref(grid)).filter(el=>marked.has(el)&&segmentOf(grid,el)===segmentOf(grid,card));const index=all.indexOf(card), next=all[index+(['ArrowDown','ArrowRight'].includes(e.key)?1:-1)];if(next){e.preventDefault();moveCard(card,next,index<all.indexOf(next));} };
  const reset=()=>{ const section=(Array.from(root.classList).find(c=>c.startsWith('admin-section-'))||'admin')+':';for(const key of preferences.keys())if(key.startsWith(section))preferences.delete(key);try{for(let i=localStorage.length-1;i>=0;i--){const k=localStorage.key(i);if(k?.startsWith(storagePrefix+section))localStorage.removeItem(k);}}catch{/* optional */}for(const st of states.values())st.lanes.clear();endDrag();schedule(); };
  root.addEventListener('dragstart',dragStart);root.addEventListener('dragover',dragOver);root.addEventListener('drop',drop);root.addEventListener('dragend',endDrag);root.addEventListener('keydown',keyDown);root.addEventListener('admin-layout-reset',reset);
  const schedule = () => { if (!stopped && !frame) frame = requestAnimationFrame(refresh); };
  const resize = new ResizeObserver(schedule);
  const mutations = new MutationObserver(records => {
    if (records.some(r => r.type === 'childList' || (r.target instanceof HTMLElement && (r.target === root || r.target.matches(SELECTOR) || !!r.target.parentElement?.matches(SELECTOR))))) schedule();
  });
  function refresh() {
    frame = 0;
    if (stopped) return;
    const grids = Array.from(root.querySelectorAll<HTMLElement>(SELECTOR));
    const next = new Set<Element>([root]);
    for (const grid of grids) { next.add(grid); for (const item of Array.from(grid.children)) next.add(item); }
    for (const el of watched) if (!next.has(el)) { resize.unobserve(el); watched.delete(el); }
    for (const el of next) if (!watched.has(el)) { resize.observe(el); watched.add(el); }
    for (const grid of states.keys()) if (!grids.includes(grid)) { clearGrid(grid); states.delete(grid); }
    // Nested grids first, then their parents; ResizeObserver catches a subsequent width change.
    for (const grid of grids.reverse()) {
      let state = states.get(grid);
      if (!state) { state = { lanes: new Map(), items: [] }; states.set(grid, state); }
      layout(grid, state, getPref(grid));
    }
    updateMarks(grids);
  }
  mutations.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] });
  refresh();
  return () => {
    stopped = true; cancelAnimationFrame(frame); mutations.disconnect(); resize.disconnect();
    endDrag(); for (const el of marked.keys()) unmark(el);
    root.removeEventListener('dragstart',dragStart);root.removeEventListener('dragover',dragOver);root.removeEventListener('drop',drop);root.removeEventListener('dragend',endDrag);root.removeEventListener('keydown',keyDown);root.removeEventListener('admin-layout-reset',reset);
    for (const grid of states.keys()) clearGrid(grid);
    states.clear(); watched.clear();
  };
}
