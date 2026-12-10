/**
 * v1.36 — "Let AI assistants draw in this tab": the editor side of the local MCP bridge (mcp/). When
 * switched on (Settings → AI assistants), this tab connects to the Iso Draw Studio MCP server running
 * on the same computer (ws://127.0.0.1:port). An assistant's drawing arrives as a diagram spec; the
 * tab builds the page with the same code the server path uses (core/io/ai-spec) and adds it as a new
 * page — one undo step, saved and synced like any page.
 *
 * Safety: nothing is drawn before the person allows it (once, or for the rest of this tab's session);
 * a view-only tab refuses; the administrator's "AI assistants (MCP)" switch turns the bridge off.
 */
import { create } from 'zustand';
import { AI_BRIDGE_PORT, AI_BRIDGE_PROTOCOL, isBridgeMessage, type TabMessage } from '../core/io/ai-bridge-protocol';
import type { AiDiagramSpec } from '../core/io/ai-spec';
import { duplicatePageData } from '../core/ops';
import { t } from '../i18n';
import { useServerConfig } from './config';
import { EMBED } from './embed';
import { allowedNodes } from './actions/base';
import { newPage } from './actions/pages';
import { currentPage, useEditor } from './store';

declare const __APP_VERSION__: string | undefined;
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const ALLOWED_KEY = 'isodraw.aiBridge.allowed';

export type BridgeStatus = 'off' | 'connecting' | 'connected' | 'waiting';
export interface DrawRequest { title: string; blocks: number; connectors: number; answer(choice: 'once' | 'session' | 'no'): void }

export const useAiBridge = create<{ status: BridgeStatus; request: DrawRequest | null }>(() => ({ status: 'off', request: null }));

const ed = () => useEditor.getState();
const where = () => ({ project: ed().doc.name, page: currentPage(ed()).name });

let ws: WebSocket | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let backoff = 2000;
let wanted = false;
let port = AI_BRIDGE_PORT;

const allowedThisSession = () => { try { return sessionStorage.getItem(ALLOWED_KEY) === '1'; } catch { return false; } };

function send(m: TabMessage) { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); }

function ask(spec: AiDiagramSpec): Promise<boolean> {
  if (allowedThisSession()) return Promise.resolve(true);
  return new Promise((resolve) => {
    useAiBridge.getState().request?.answer('no'); // only one question at a time
    useAiBridge.setState({ request: {
      title: spec.title || t('AI diagram'), blocks: spec.nodes.length, connectors: spec.edges?.length ?? 0,
      answer(choice) {
        if (useAiBridge.getState().request === this) useAiBridge.setState({ request: null });
        if (choice === 'session') { try { sessionStorage.setItem(ALLOWED_KEY, '1'); } catch { /* storage blocked: ask again next time */ } }
        resolve(choice !== 'no');
      },
    } });
  });
}

async function draw(id: string, spec: AiDiagramSpec) {
  const fail = (error: string) => send({ type: 'drawn', id, ok: false, error });
  if (ed().readOnly) return fail('This tab can only view the project — the person cannot add pages here.');
  if (!(await ask(spec))) return fail('The person declined to let the assistant draw in this tab.');
  if (ed().readOnly) return fail('This tab became view-only.');
  try {
    const { pageFromAiSpec } = await import('../core/io/ai-spec');
    const { page, warnings } = pageFromAiSpec(spec);
    const tally = { n: 0 };
    const fresh = duplicatePageData({ ...page, nodes: allowedNodes(page.nodes, tally) });
    fresh.name = page.name;
    if (tally.n) warnings.push(`${tally.n} block(s) used shapes the administrator turned off and became a plain shape.`);
    const before = ed().pageId;
    newPage(fresh);
    const now = currentPage(ed());
    if (ed().pageId === before) return fail('The page could not be added (the project may be locked).');
    ed().notify(t('An AI assistant drew “{name}”', { name: now.name }));
    send({ type: 'drawn', id, ok: true, page: { id: now.id, name: now.name }, project: ed().doc.name, warnings });
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

function connect() {
  if (!wanted || ws) return;
  useAiBridge.setState({ status: 'connecting' });
  let opened = false;
  try { ws = new WebSocket(`ws://127.0.0.1:${port}`); } catch { ws = null; schedule(); return; }
  const sock = ws;
  sock.onopen = () => { opened = true; backoff = 2000; send({ type: 'hello', protocol: AI_BRIDGE_PROTOCOL, app: 'iso-draw-studio', version: VERSION, ...where() }); };
  sock.onmessage = (ev) => {
    let m: unknown; try { m = JSON.parse(String(ev.data)); } catch { return; }
    if (!isBridgeMessage(m)) return;
    if (m.type === 'welcome') useAiBridge.setState({ status: 'connected' });
    else if (m.type === 'draw') void draw(m.id, m.spec);
  };
  sock.onclose = (ev) => {
    if (ws === sock) ws = null;
    if (ev.code === 4000 && ev.reason) ed().notify(ev.reason);
    if (!opened) backoff = Math.min(30_000, backoff * 2);
    schedule();
  };
}

function schedule() {
  if (retry) clearTimeout(retry);
  retry = null;
  if (!wanted) { useAiBridge.setState({ status: 'off' }); return; }
  // the MCP server is not running yet (or restarted): try again, less often the longer it is away
  useAiBridge.setState({ status: 'waiting' });
  retry = setTimeout(() => { retry = null; connect(); }, backoff);
}

function apply() {
  const s = ed().settings, feat = useServerConfig.getState().features;
  const want = !EMBED && !!s.aiBridge && feat.aiAgents !== false;
  const p = Number(s.aiBridgePort) || AI_BRIDGE_PORT;
  if (want === wanted && p === port) return;
  wanted = want;
  const portChanged = p !== port; port = p;
  if (!want || portChanged) {
    if (retry) clearTimeout(retry);
    retry = null;
    const old = ws; ws = null; old?.close();
    useAiBridge.getState().request?.answer('no');
    useAiBridge.setState({ status: 'off' });
  }
  if (want) { backoff = 2000; connect(); }
}

/** Start following the setting (called once at startup). */
export function startAiBridge() {
  if (EMBED || typeof WebSocket === 'undefined') return;
  apply();
  useEditor.subscribe((s, prev) => { if (s.settings !== prev.settings) apply(); });
  useServerConfig.subscribe(apply);
  // drawings go to the tab used last
  const focus = () => { if (document.visibilityState === 'visible') send({ type: 'focus', ...where() }); };
  window.addEventListener('focus', focus);
  document.addEventListener('visibilitychange', focus);
  useEditor.subscribe((s, prev) => { if (s.pageId !== prev.pageId || s.doc.name !== prev.doc.name) send({ type: 'focus', ...where() }); });
}
