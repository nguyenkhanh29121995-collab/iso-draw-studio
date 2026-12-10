import { Select } from './Select';
import { EmptyState } from './EmptyState';
import { t as tr } from '../i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { commentPoint, deleteComment, deleteReply, replyComment, updateComment } from '../core/ops';
import type { DiagramComment, DiagramPage } from '../core/types';
import * as A from '../state/actions';
import { currentPage, useEditor } from '../state/store';
import { Icon } from './Icon';
import { loadPeople, sendMentions, usePeople } from '../state/mentions';

const st = () => useEditor.getState();
const when = (t: number) => { const d = Date.now() - t; return d < 60e3 ? 'just now' : d < 3600e3 ? `${Math.round(d / 60e3)} min ago` : d < 86400e3 ? `${Math.round(d / 3600e3)} h ago` : new Date(t).toLocaleDateString(); };
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

/** Screen position of a plane point, lifted to the top of its shape in 3D. */
function screenOf(page: DiagramPage, x: number, y: number, nodeId?: string) {
  const r = A.env.renderer!; const s = st();
  const n = nodeId ? page.nodes.find((q) => q.id === nodeId) : undefined;
  const z = s.mode === '3d' && n ? r.topHeight(n.id) : 0;
  return r.planeToScreen(x, y, z);
}

/** Numbered comment pins over the canvas + the open thread / composer popover. */
export function CommentLayer() {
  const doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId), show = useEditor((s) => s.settings.showComments && !s.present), ui = useEditor((s) => s.commentUi);
  const page = currentPage({ doc, pageId });
  const comments = page.comments ?? [];
  const pinRefs = useRef(new Map<string, HTMLButtonElement>());
  const popRef = useRef<HTMLDivElement>(null);
  const openId = ui && 'id' in ui ? ui.id : undefined;
  const visible = comments.filter((c) => !c.resolved || c.id === openId);

  useEffect(() => {
    const r = A.env.renderer; if (!r) return;
    return r.onFrame(() => {
      const pg = currentPage(st()), cs = pg.comments ?? [];
      for (const [id, el] of pinRefs.current) {
        const c = cs.find((x) => x.id === id); if (!c) continue;
        const p = commentPoint(pg, c), q = screenOf(pg, p.x, p.y, p.nodeId);
        el.style.transform = `translate(${q.x}px, ${q.y - 30}px)`;
      }
      const pop = popRef.current, u = st().commentUi;
      if (pop && u) {
        let p: { x: number; y: number; nodeId?: string } | undefined;
        if ('draft' in u) p = u.draft; else { const c = cs.find((x) => x.id === u.id); if (c) p = commentPoint(pg, c); }
        if (!p) return;
        const q = screenOf(pg, p.x, p.y, p.nodeId), host = r.host.getBoundingClientRect();
        const w = pop.offsetWidth, h = pop.offsetHeight;
        let left = q.x + 26, top = q.y - 34;
        if (left + w > host.width - 8) left = q.x - w - 12;
        top = Math.max(8, Math.min(host.height - h - 54, top));
        pop.style.transform = `translate(${Math.max(8, left)}px, ${top}px)`;
      }
    });
  }, []);
  // close on Escape
  useEffect(() => {
    if (!ui) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('.cpop textarea')) { e.stopPropagation(); st().set({ commentUi: null }); } };
    addEventListener('keydown', k, true); return () => removeEventListener('keydown', k, true);
  }, [ui]);

  useEffect(() => {
    if (!show || !openId) return;
    const closeOutside = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || popRef.current?.contains(target) || target.closest('.cpin, .citem')) return;
      if (st().commentUi && st().commentUi === ui) st().set({ commentUi: null });
    };
    addEventListener('pointerdown', closeOutside, true);
    return () => removeEventListener('pointerdown', closeOutside, true);
  }, [openId, show, ui]);

  if (!show) return null;
  const numberOf = (c: DiagramComment) => comments.indexOf(c) + 1;
  const open = openId ? comments.find((c) => c.id === openId) : undefined;
  return (
    <div className="comments-layer">
      {visible.map((c) => (
        <button key={c.id} type="button" ref={(el) => { if (el) pinRefs.current.set(c.id, el); else pinRefs.current.delete(c.id); }}
          className={'cpin' + (c.resolved ? ' resolved' : '') + (c.id === openId ? ' on' : '')} title={c.text}
          aria-label={`${tr('Comment {n}', { n: numberOf(c) })}: ${c.text}`} onClick={() => st().set({ commentUi: c.id === openId ? null : { id: c.id } })}>
          {c.replies.length ? <b>{numberOf(c)}<small>+{c.replies.length}</small></b> : <b>{numberOf(c)}</b>}
        </button>
      ))}
      {ui && 'draft' in ui && <div className="cpop" ref={popRef} role="dialog" aria-label={tr('New comment')}><Composer placeholder={tr('Add a comment…')} button="Post" onSubmit={(text) => { A.postComment(text); const ui = st().commentUi; if (ui && 'id' in ui) void sendMentions(text, ui.id); }} onCancel={() => st().set({ commentUi: null })} autoFocus /></div>}
      {open && <div className="cpop" ref={popRef} role="dialog" aria-label={tr('Comment {n}', { n: numberOf(open) })}><Thread c={open} n={numberOf(open)} /></div>}
    </div>
  );
}

/** "@someone" shown as a chip in comment text */
function withMentions(text: string) {
  const parts = text.split(/(@[^\s@.,;:!?()]{1,40})/g);
  return parts.map((p, i) => (i % 2 ? <span key={i} className="mention">{p}</span> : p));
}

function Composer({ placeholder, button, onSubmit, onCancel, autoFocus, initial = '' }: { placeholder: string; button: string; onSubmit: (t: string) => void; onCancel?: () => void; autoFocus?: boolean; initial?: string }) {
  const [t, setT] = useState(initial);
  const area = useRef<HTMLTextAreaElement>(null);
  // @mention suggestions: people of this (cloud) project matching the word after "@"
  const people = usePeople();
  const [query, setQuery] = useState<string | null>(null), [pick, setPick] = useState(0);
  const matches = query === null ? [] : people.filter((p) => (p.name + ' ' + p.email).toLowerCase().includes(query.toLowerCase())).slice(0, 6);
  const track = (value: string, caret: number) => { const m = /(^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret)); setQuery(m ? m[2] : null); setPick(0); };
  const choose = (p: { name: string }) => {
    const el = area.current; if (!el) return;
    const caret = el.selectionStart ?? t.length, before = t.slice(0, caret).replace(/@([^\s@]{0,30})$/, '@' + p.name + ' ');
    const next = before + t.slice(caret);
    setT(next); setQuery(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(before.length, before.length); });
  };
  const go = () => { if (t.trim()) { onSubmit(t); setT(''); setQuery(null); } };
  return (
    <div className="composer">
      <textarea ref={area} rows={2} value={t} autoFocus={autoFocus} placeholder={placeholder} aria-label={placeholder} maxLength={4000}
        aria-autocomplete="list" aria-expanded={matches.length > 0}
        onFocus={() => void loadPeople()}
        onChange={(e) => { setT(e.target.value); track(e.target.value, e.target.selectionStart ?? e.target.value.length); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (matches.length) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setPick((i) => (i + 1) % matches.length); return; }
            if (e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i - 1 + matches.length) % matches.length); return; }
            if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') { e.preventDefault(); choose(matches[pick]); return; }
            if (e.key === 'Escape') { e.preventDefault(); setQuery(null); return; }
          }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(); } if (e.key === 'Escape') { e.preventDefault(); onCancel?.(); }
        }} />
      {matches.length > 0 && <div className="mention-list" role="listbox" aria-label={tr('Mention someone')}>
        {matches.map((p, i) => <button key={p.id} type="button" role="option" aria-selected={i === pick} className={i === pick ? 'on' : ''}
          onMouseDown={(e) => { e.preventDefault(); choose(p); }}><span className="av">{initials(p.name)}</span><b>{p.name}</b><span className="muted small">{p.email}</span></button>)}
      </div>}
      <div className="row-end">
        {onCancel && <button type="button" className="btn sm" onClick={onCancel}>{tr('Cancel')}</button>}
        <button type="button" className="btn sm primary" disabled={!t.trim()} onClick={go}>{button}</button>
      </div>
    </div>
  );
}

function Thread({ c, n }: { c: DiagramComment; n: number }) {
  const pid = st().pageId;
  const [editing, setEditing] = useState(false);
  const target = c.nodeId ? currentPage(st()).nodes.find((x) => x.id === c.nodeId) : undefined;
  return (
    <div className="thread">
      <header>
        <span className="cnum">{n}</span>
        <span className="muted small">{target ? 'on ' + (target.text.title || target.type) : 'on canvas'}</span>
        <span className="grow" />
        <button type="button" className={'ib xs' + (c.resolved ? ' on' : '')} title={c.resolved ? tr('Reopen') : tr('Resolve')} aria-label={c.resolved ? tr('Reopen') : tr('Resolve')} onClick={() => st().run(updateComment(pid, c.id, { resolved: !c.resolved }, c.resolved ? 'Reopen comment' : 'Resolve comment'))}><Icon name="check" size={14} /></button>
        <button type="button" className="ib xs danger" title={tr('Delete thread')} aria-label={tr('Delete thread')} onClick={() => { st().run(deleteComment(pid, c.id)); st().set({ commentUi: null }); }}><Icon name="trash" size={14} /></button>
        <button type="button" className="ib xs" aria-label={tr('Close')} onClick={() => st().set({ commentUi: null })}><Icon name="close" size={14} /></button>
      </header>
      <div className="msg">
        <div className="who"><span className="av">{initials(c.author)}</span><b>{c.author}</b><span className="muted small">{when(c.createdAt)}</span>
          {!editing && <button type="button" className="link small" onClick={() => setEditing(true)}>{tr('Edit')}</button>}</div>
        {editing ? <Composer placeholder={tr('Edit comment')} button="Save" initial={c.text} autoFocus onCancel={() => setEditing(false)} onSubmit={(t) => { const before = c.text; st().run(updateComment(pid, c.id, { text: t.trim() })); setEditing(false); void sendMentions(t, c.id, before); }} /> : <p>{withMentions(c.text)}</p>}
      </div>
      {c.replies.map((r) => (
        <div className="msg reply" key={r.id}>
          <div className="who"><span className="av">{initials(r.author)}</span><b>{r.author}</b><span className="muted small">{when(r.createdAt)}</span>
            <button type="button" className="link small" aria-label={tr('Delete reply')} onClick={() => st().run(deleteReply(pid, c.id, r.id))}>{tr('Delete')}</button></div>
          <p>{withMentions(r.text)}</p>
        </div>
      ))}
      {c.resolved ? <p className="muted small resolved-note">{tr('Resolved — reopen to continue the discussion.')}</p>
        : <Composer placeholder={tr('Reply…')} button="Reply" onSubmit={(t) => { st().run(replyComment(pid, c.id, { text: t.trim(), author: A.authorName() })); void sendMentions(t, c.id); }} />}
    </div>
  );
}

/** Side panel list of the page's threads, filterable. */
export function CommentsPanel() {
  const doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId), ui = useEditor((s) => s.commentUi), show = useEditor((s) => s.settings.showComments);
  const page = currentPage({ doc, pageId });
  const [filter, setFilter] = useState<'open' | 'resolved' | 'all'>('open');
  const all = page.comments ?? [];
  const list = useMemo(() => all.filter((c) => (filter === 'all' ? true : filter === 'open' ? !c.resolved : c.resolved)), [all, filter]);
  const openId = ui && 'id' in ui ? ui.id : undefined;
  return (
    <section className="cpanel" aria-label={tr('Comments')}>
      <div className="olf">
        <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label={tr('Filter comments')}>
          <option value="open">{tr('Open')} ({all.filter((c) => !c.resolved).length})</option><option value="resolved">{tr('Resolved')} ({all.filter((c) => c.resolved).length})</option><option value="all">{tr('All')} ({all.length})</option>
        </Select>
        <span className="grow" />
        <button type="button" className={'ib' + (show ? ' on' : '')} title={show ? tr('Hide pins') : tr('Show pins')} aria-label={show ? tr('Hide comment pins') : tr('Show comment pins')} onClick={() => st().setSettings({ showComments: !show })}><Icon name={show ? 'eye' : 'eyeOff'} size={16} /></button>
        <button type="button" className="btn sm" onClick={() => A.startComment()}><Icon name="plus" size={14} /> {tr('Comment')}</button>
      </div>
      <div className="clist">
        {!list.length && <EmptyState art="comments" title={all.length ? tr('Nothing in this filter.') : tr('No comments yet')}>{all.length ? null : tr('Press K and click a shape, or right-click → Add comment.')}</EmptyState>}
        {list.map((c) => {
          const tgt = c.nodeId ? page.nodes.find((n) => n.id === c.nodeId) : undefined;
          return (
            <button key={c.id} type="button" className={'citem' + (c.id === openId ? ' on' : '') + (c.resolved ? ' resolved' : '')} onClick={() => A.focusComment(c.id)}>
              <span className="cnum">{all.indexOf(c) + 1}</span>
              <span className="cbody"><b>{c.author}</b> <span className="muted small">· {when(c.createdAt)}{tgt ? ' · ' + (tgt.text.title || tgt.type) : ''}</span><span className="ctext">{c.text}</span>
                {c.replies.length > 0 && <span className="muted small">{tr(c.replies.length > 1 ? '{n} replies' : '{n} reply', { n: c.replies.length })}</span>}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
