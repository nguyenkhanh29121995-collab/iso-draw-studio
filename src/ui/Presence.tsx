import { useEscapeLayer } from './escape';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useServerConfig } from '../state/config';
import { t } from '../i18n';
import { applyLockedPages, receiveRemote, useCloud, signedOutByServer, revalidateSession, recheckAccess, applyRoomLock, api, ApiError } from '../state/cloud';
import type { CollabHello, CollabSession } from '../collab/provider';
import { endSession } from '../collab/registry';
import { catchUpAi, ingestAi, type AiEvent } from '../state/aiActivity';
import { useEditor } from '../state/store';
import * as A from '../state/actions';

/** see COLLAB_MODEL in collab/ymodel.ts */
export const PRESENCE_COLLAB_MODEL = 2;
import { create } from 'zustand';

/** One connection (tab). `u` identifies the account (opaque), so several tabs of one person count once. */
type Peer = { key: string; u?: string; name: string; pageId: string; x?: number; y?: number; selection?: string[] };
type Feed = { id: number; at: number; who: string; text: string };
let feedSeq = 0;

/** What the top bar shows about collaboration (who is here, recent activity). The canvas keeps
 *  only the live cursors; the "N online" chip lives in the top bar next to the cloud status. */
const usePresenceUi = create<{ active: boolean; offline: boolean; peers: { key: string; name: string }[]; feed: Feed[] }>(() => ({ active: false, offline: false, peers: [], feed: [] }));

const AVATAR = ['#2f7fc1', '#d0622f', '#2f9d6a', '#8a4fc9', '#c23d6b', '#b8860b', '#16808f', '#5b6bd6'];
const avatarColor = (name: string) => AVATAR[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATAR.length];
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';

export function PresenceChip() {
  const { active, offline, peers, feed } = usePresenceUi();
  const feedOn = useServerConfig((s) => s.features.activityFeed);
  const [open, setOpen] = useState(false);
  useEscapeLayer(open, () => { setOpen(false); (document.activeElement as HTMLElement | null)?.blur(); });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('pointerdown', close, true);
    return () => { removeEventListener('pointerdown', close, true); };
  }, [open]);
  if (!active) return null;
  const count = peers.length + 1;
  const names = peers.map((p) => p.name).join(', ');
  const label = offline ? t('Collaboration offline') : `${count} ${t('online')}`;
  const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return <div className="rel presence-chip-wrap" ref={box}>
    <button type="button" className={`presence-chip${offline ? ' off' : ''}`} aria-live="polite" aria-expanded={open} aria-label={label}
      title={offline ? label : `${label}${names ? ` — ${names}` : ''}${feedOn ? ` · ${t('Show who is doing what')}` : ''}`} onClick={() => feedOn && setOpen((v) => !v)}>
      <span className="pc-dot" aria-hidden="true" />
      {!offline && peers.length > 0 && <span className="pc-avatars" aria-hidden="true">
        {peers.slice(0, 3).map((p) => <i key={p.key} style={{ background: avatarColor(p.name) }}>{initials(p.name)}</i>)}
        {peers.length > 3 && <i className="more">+{peers.length - 3}</i>}
      </span>}
      <span className="pc-n">{offline ? t('Offline') : count}</span>
      {feed.length > 0 && !open && <span className="pc-new" aria-hidden="true" />}
    </button>
    {open && feedOn && <div className="presence-feed" role="log" aria-label={t('Activity')}>
      <div className="pf-head"><b>{label}</b>{names && <span className="muted"> · {names}</span>}</div>
      {feed.length === 0 ? <div className="pf-row muted">{t('No activity yet — edits by others will show up here.')}</div>
        : [...feed].reverse().map((f) => <div className="pf-row" key={f.id}><span className="pf-t">{clock(f.at)}</span><b>{f.who}</b> {f.text}</div>)}
    </div>}
  </div>;
}

export function Presence({ host }: { host: HTMLElement | null }) {
  const docId = useEditor((s) => s.doc.id);
  const pageId = useEditor((s) => s.pageId);
  const signedIn = useCloud((s) => s.status === 'signedIn');
  const linked = useCloud((s) => !!s.remote[docId]);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [offline, setOffline] = useState(false);
  const [feed, setFeed] = useState<Feed[]>([]);
  const known = useRef<Map<string, string>>(new Map());
  const pushFeed = (who: string, text: string, at = Date.now()) =>
    setFeed((f) => [...f.slice(-29), { id: ++feedSeq, at, who, text }]);
  const cursors = useRef<HTMLDivElement>(null);

  const presenceOn = useServerConfig((s) => s.features.presence);
  // the page is read when a cursor packet goes out: switching pages must not reconnect the socket
  const pageRef = useRef(pageId);
  pageRef.current = pageId;
  const sendCursorRef = useRef<() => void>(() => undefined);
  useEffect(() => { sendCursorRef.current(); }, [pageId]);
  useEffect(() => {
    if (!host || !linked || !signedIn || !presenceOn) return;
    const base = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_URL?.replace(/\/$/, '') ?? '';
    const url = new URL(`${base}/api/projects/${encodeURIComponent(docId)}/presence`, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    // which shape of the shared document this browser writes (COLLAB_MODEL in collab/ymodel.ts — kept
    // as a number here so the editor does not load Yjs just to read it; a test keeps the two equal)
    url.searchParams.set('cv', String(PRESENCE_COLLAB_MODEL));
    // live co-editing: the Yjs session of this project rides on the same socket (binary frames);
    // its code (Yjs) is loaded on demand, the socket opens once it is here
    let collab: CollabSession | null = null;
    let stopped = false;
    let socket: WebSocket | undefined;
    let reconnect: ReturnType<typeof setTimeout>;
    let cursorTimer: ReturnType<typeof setTimeout> | undefined;
    let retry = 1000;
    let lastSent = 0;
    let point: { x: number; y: number } | null = null;
    const sendCursor = () => {
      if (socket?.readyState !== WebSocket.OPEN) return;
      lastSent = Date.now();
      socket.send(JSON.stringify({ type: 'cursor', pageId: pageRef.current, ...point, selection: [...useEditor.getState().selection].slice(0, 20) }));
    };
    sendCursorRef.current = sendCursor;
    const move = (event: PointerEvent) => {
      point = A.env.renderer?.screenToPlane(event.clientX, event.clientY) ?? null;
      // Send on movement, capped at roughly 12 cursor packets per second.
      if (Date.now() - lastSent >= 80) sendCursor();
      else if (!cursorTimer) cursorTimer = setTimeout(() => { cursorTimer = undefined; sendCursor(); }, 80);
    };
    const leave = () => { point = null; clearTimeout(cursorTimer); cursorTimer = undefined; sendCursor(); };
    // a socket refused before it ever opened, twice in a row: ask once over HTTP whether this person
    // may still open the project (another account signed in, access removed, project deleted) —
    // if not, stop knocking instead of retrying forever
    let refused = 0;
    const stillAllowed = async () => {
      try {
        await api('GET', `/api/projects/${encodeURIComponent(docId)}/access`);
        return true;
      } catch (e) { return !(e instanceof ApiError && [401,403,404,410].includes(e.status)); } // offline: keep retrying
    };
    const connect = () => {
      if (stopped) return;
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      socket = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true; refused = 0;
        retry = 1000; setOffline(false); sendCursor();
        collab?.attach({ send: (data) => { if (ws.readyState === WebSocket.OPEN) ws.send(data); } });
      };
      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) { collab?.onFrame(new Uint8Array(event.data)); return; }
        try {
          const message = JSON.parse(event.data) as { type?: string; you?: string; peers?: Peer[]; version?: number; change?: { by: string; label: string; at: number }; id?: number; text?: string; vars?: Record<string, string | number>; lockedPages?: string[]; roomLocked?: boolean } & CollabHello;
          // v1.24: the server's word on which pages this person may change (page locks)
          // v1.38: Claude Desktop (MCP) activity rides on this socket too
          if (message.type === 'ai') { ingestAi((message as unknown as { events: AiEvent[] }).events ?? []); return; }
          if (message.type === 'hello') {
            // (re)connected: fetch the actions missed meanwhile, once
            if (useServerConfig.getState().features.mcp !== false) void catchUpAi();
            if (message.roomLocked === true) applyRoomLock(docId, true);
            else if (useEditor.getState().roomLocked) void recheckAccess(docId);
            applyLockedPages(docId, message.lockedPages); collab?.onHello(message); return;
          }
          if (message.type === 'barrier') { collab?.onBarrier(message.id ?? 0); return; }
          if (message.type === 'notice') { if (message.text) useEditor.getState().notify(t(message.text, message.vars)); return; }
          if (message.type !== 'presence') return;
          // my own other tabs are not "someone else": no cursor, no count, no join/leave notice
          const next = (message.peers ?? []).filter((p) => !message.you || p.u !== message.you);
          // join/leave notices per person (a second tab of someone already here is not a join)
          const seen = new Map(next.map((p) => [p.u ?? p.key, p.name] as const));
          for (const [who, name] of seen) if (!known.current.has(who)) pushFeed(name, t('joined'));
          for (const [who, name] of known.current) if (!seen.has(who)) pushFeed(name, t('left'));
          known.current = seen;
          setPeers(next);
          if (message.change) pushFeed(message.change.by, t(message.change.label), message.change.at);
          if (typeof message.version === 'number') void receiveRemote(docId, message.version).catch(() => undefined);
        } catch { /* Ignore malformed frames. */ }
      };
      ws.onclose = (event) => {
        if (socket === ws) collab?.detach();
        if (stopped) return;
        if (event.code === 4003) { stopped = true; signedOutByServer(event.reason || 'revoked'); return; }
        if (event.code === 4001) { void revalidateSession(); void recheckAccess(docId); }
        setOffline(true); setPeers([]); known.current = new Map();
        if (!opened && ++refused >= 2) {
          void stillAllowed().then((ok) => {
            if (stopped) return;
            if (!ok) { stopped = true; setOffline(false); return; }
            refused = 0; reconnect = setTimeout(connect, retry); retry = Math.min(retry * 2, 30_000);
          });
          return;
        }
        reconnect = setTimeout(connect, retry);
        retry = Math.min(retry * 2, 30_000);
      };
      ws.onerror = () => ws.close();
    };
    host.addEventListener('pointermove', move);
    host.addEventListener('pointerleave', leave);
    let selected = useEditor.getState().selection;
    const unsubscribe = useEditor.subscribe((state) => {
      if (selected !== state.selection) { selected = state.selection; sendCursor(); }
    });

    void import('../collab/provider').then((m) => { if (!stopped) collab = m.sessionFor(docId); }, () => undefined)
      .finally(() => { if (!stopped) connect(); });
    return () => {
      stopped = true; clearTimeout(reconnect); clearTimeout(cursorTimer);
      sendCursorRef.current = () => undefined;
      collab?.detach();
      // signed out, presence switched off, another project: whole-document saves take over again
      // (unconfirmed live edits are kept in IndexedDB and merge on the next live session)
      endSession(docId);
      socket?.close(); setPeers([]);
      unsubscribe();
      host.removeEventListener('pointermove', move); host.removeEventListener('pointerleave', leave);
    };
  }, [host, docId, linked, signedIn, presenceOn]);

  useEffect(() => {
    const renderer = A.env.renderer;
    if (!renderer) return;
    const draw = () => {
      const root = cursors.current;
      if (!root) return;
      const pointers = root.querySelectorAll<HTMLElement>('.remote-cursor');
      for (const [i, peer] of peers.entries()) {
        const node = pointers[i];
        if (!node) continue;
        if (peer.pageId !== pageId || peer.x === undefined || peer.y === undefined) { node.hidden = true; continue; }
        const point = renderer.planeToScreen(peer.x, peer.y);
        node.hidden = false;
        node.style.transform = `translate(${point.x}px, ${point.y}px)`;
      }
      for (const marker of root.querySelectorAll<HTMLElement>('.remote-selection')) {
        const center = renderer.midpointOf(marker.dataset.id ?? '');
        if (!center) { marker.hidden = true; continue; }
        const at = renderer.planeToScreen(center.x, center.y);
        marker.hidden = false;
        marker.style.transform = `translate(${at.x}px, ${at.y}px)`;
      }
    };
    draw();
    return renderer.onFrame(draw);
  }, [peers, pageId]);

  // mirror into the top-bar chip
  // Cursor packets arrive many times a second and each one carries the whole peer list: only
  // touch the chip when the set of people actually changes.
  const people = useMemo(() => {
    const byPerson = new Map<string, { key: string; name: string }>();
    for (const p of peers) { const k = p.u ?? p.key; if (!byPerson.has(k)) byPerson.set(k, { key: k, name: p.name }); }
    return [...byPerson.values()];
  }, [peers]);
  const peopleSig = people.map((p) => p.key + ':' + p.name).join('|');
  useEffect(() => {
    usePresenceUi.setState({ active: signedIn && linked && presenceOn, offline, peers: people, feed });
  }, [signedIn, linked, presenceOn, offline, peopleSig, feed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => usePresenceUi.setState({ active: false, peers: [], feed: [] }), []);

  if (!signedIn || !linked) return null;
  return <>
    <div className="presence-cursors" ref={cursors} aria-hidden="true">
      {peers.map((peer) => <span className="remote-cursor" key={peer.key} hidden>➤ {peer.name}</span>)}
      {peers.filter((peer) => peer.pageId === pageId).flatMap((peer) => (peer.selection ?? []).map((id) =>
        <span className="remote-selection" data-id={id} key={`${peer.key}:${id}`} title={`${peer.name} selected this block`}>●</span>))}
    </div>
  </>;
}
