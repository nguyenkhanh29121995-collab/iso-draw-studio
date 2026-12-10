import { useEscapeLayer } from './escape';
/** The bell in the top bar: @mentions (and future events) for the signed-in account. Live through the
 *  server's event stream ('notify'), with a slow poll as fallback. Clicking an entry opens the
 *  project, the page and the comment thread. */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { api, openCloudProject, roleName, useCloud } from '../state/cloud';
import * as A from '../state/actions';
import { useEditor } from '../state/store';
import { Icon } from './Icon';

interface Note { id: string; kind: string; createdAt: number; read: boolean; data: { projectId?: string; projectName?: string; commentId?: string | null; pageId?: string | null; from?: string; text?: string;
  /** v1.22: a message from an administrator (broadcast), the storage warning (quota) */
  subject?: string; link?: string; percent?: number; usedMB?: number; limitMB?: number;
  /** v1.24: added to a project (personally or with a group) */
  role?: 'view' | 'edit' | 'manage'; group?: string } }

const ago = (ts: number) => {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return t('just now');
  if (s < 3600) return t('{n} min ago', { n: Math.floor(s / 60) });
  if (s < 86400) return t('{n} h ago', { n: Math.floor(s / 3600) });
  return new Date(ts).toLocaleDateString();
};

export function NotificationBell() {
  const signedIn = useCloud((s) => s.status === 'signedIn' && !!s.user && !s.user.guest);
  const userId = useCloud(s => s.user?.id);
  const [items, setItems] = useState<Note[]>([]), [unread, setUnread] = useState(0), [open, setOpen] = useState(false);
  useEscapeLayer(open, () => { setOpen(false); (document.activeElement as HTMLElement | null)?.blur(); });
  const btn = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const last = useRef(0);
  const refreshRef = useRef<() => void>(() => undefined);
  const load = () => refreshRef.current();
  useEffect(() => {
    setItems([]); setUnread(0); setOpen(false);
    if (!signedIn) return;
    let active = true, pending = false, queued = false;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      if (!active) return;
      if (pending) { queued = true; return; }
      pending = true; last.current = Date.now();
      try { const r = await api<{ items: Note[]; unread: number }>('GET', '/api/notifications?limit=30'); if (active) { setItems(r.items); setUnread(r.unread); } }
      catch { /* keep last good list */ }
      finally { pending = false; if (active && queued) { queued = false; void refresh(); } }
    };
    const schedule = () => { clearTimeout(debounce); debounce = setTimeout(() => void refresh(), 150); };
    refreshRef.current = schedule; void refresh();
    const onBack = () => { if (document.visibilityState === 'visible' && Date.now() - last.current > 300_000) schedule(); };
    addEventListener('isodraw:notify', schedule); document.addEventListener('visibilitychange', onBack); addEventListener('focus', onBack);
    const timer = setInterval(onBack, 60_000);
    return () => { active = false; refreshRef.current = () => undefined; clearTimeout(debounce); removeEventListener('isodraw:notify', schedule); document.removeEventListener('visibilitychange', onBack); removeEventListener('focus', onBack); clearInterval(timer); };
  }, [signedIn, userId]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { const el = e.target as Node; if (!pop.current?.contains(el) && !btn.current?.contains(el)) setOpen(false); };
    document.addEventListener('pointerdown', away, true);
    return () => { document.removeEventListener('pointerdown', away, true); };
  }, [open]);

  if (!signedIn) return null;
  const markRead = (ids: string[] | null) => api<{ unread: number }>('POST', '/api/notifications/read', ids ? { ids } : {})
    .then((r) => { setUnread(r.unread); setItems((xs) => xs.map((x) => (!ids || ids.includes(x.id) ? { ...x, read: true } : x))); }).catch(() => undefined);
  const go = async (n: Note) => {
    setOpen(false);
    if (!n.read) void markRead([n.id]);
    const d = n.data;
    if (n.kind === 'broadcast' && d.link && /^https?:\/\//.test(d.link)) { window.open(d.link, '_blank', 'noopener'); return; }
    if (n.kind === 'quota') { useEditor.getState().set({ dialog: 'projects' }); return; }
    if (!d.projectId) return;
    try {
      if (useEditor.getState().doc.id !== d.projectId) await openCloudProject(d.projectId);
      const s = useEditor.getState();
      if (d.pageId && s.doc.pages.some((p) => p.id === d.pageId)) s.setPage(d.pageId);
      if (d.commentId) setTimeout(() => { useEditor.getState().set({ leftTab: 'comments', leftOpen: true }); A.focusComment(d.commentId!); }, 250);
    } catch (e) { useEditor.getState().notify((e as Error).message); }
  };
  const r = btn.current?.getBoundingClientRect();
  return <>
    <button ref={btn} type="button" className={'ib bell' + (open ? ' on' : '')} aria-haspopup="dialog" aria-expanded={open}
      title={t('Notifications')} aria-label={unread ? t('Notifications ({n} unread)', { n: unread }) : t('Notifications')} onClick={() => { if (!open && Date.now() - last.current > 30000) load(); setOpen((v) => !v); }}>
      <Icon name="bell" size={17} />{unread > 0 && <span className="bell-n">{unread > 99 ? '99+' : unread}</span>}
    </button>
    {open && r && createPortal(<div ref={pop} className="notif-pop" role="dialog" aria-label={t('Notifications')}
      style={{ top: r.bottom + 8, right: Math.max(8, innerWidth - r.right - 8) }}>
      <header><b>{t('Notifications')}</b>{unread > 0 && <button type="button" className="link small" onClick={() => void markRead(null)}>{t('Mark all as read')}</button>}</header>
      {!items.length ? <p className="muted small pad">{t('Nothing yet. When someone @mentions you in a comment, it shows up here.')}</p> : <div className="notif-list">
        {items.map((n) => <button key={n.id} type="button" className={'notif' + (n.read ? '' : ' unread') + (n.kind === 'quota' ? ' warn' : '')} onClick={() => void go(n)}>
          <span className="av">{n.kind === 'quota' ? <Icon name="alert" size={15} /> : (n.data.from ?? '?').slice(0, 2).toUpperCase()}</span>
          <span className="notif-main">
            {n.kind === 'broadcast' ? <><span><b>{n.data.subject}</b> · <span className="muted">{n.data.from}</span></span>
              {n.data.text && <span className="notif-text notif-long">{n.data.text}</span>}</>
              : n.kind === 'quota' ? <><span><b>{t('{p}% of your storage is used', { p: n.data.percent ?? 0 })}</b></span>
                <span className="notif-text">{t('{used} MB of {limit} MB. Empty the trash or delete old projects, or ask an administrator for more space.', { used: n.data.usedMB ?? 0, limit: n.data.limitMB ?? 0 })}</span></>
              : n.kind === 'share' ? <><span><b>{n.data.from}</b> {n.data.group ? t('shared with your group {group}:', { group: n.data.group }) : t('shared with you:')} <b>{n.data.projectName}</b></span>
                <span className="notif-text">{roleName(n.data.role ?? 'view')}</span></>
              : <><span><b>{n.data.from}</b> {t('mentioned you in')} <b>{n.data.projectName}</b></span>
                {n.data.text && <span className="notif-text">{n.data.text}</span>}</>}
            <span className="muted small">{ago(n.createdAt)}</span>
          </span>
        </button>)}
      </div>}
    </div>, document.body)}
  </>;
}
