/** The local bridge: editor tabs on this computer connect to ws://127.0.0.1:<port> and receive the
 *  diagrams to draw. Only loopback is listened on, and a tab must come from an allowed origin (the
 *  Iso Draw Studio address, or localhost while developing) — a random web page cannot attach. The
 *  tab itself asks its person once before it lets an assistant draw (see src/state/aiBridge.ts). */
import { randomUUID } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import { AI_BRIDGE_PROTOCOL, isTabMessage, type BridgeMessage, type TabMessage } from '../../src/core/io/ai-bridge-protocol';
import type { AiDiagramSpec } from '../../src/core/io/ai-spec';

interface Tab { ws: WebSocket; project: string; page: string; lastUsed: number }
export interface DrawnInTab { project: string; page: { id: string; name: string }; warnings: string[] }

export interface BridgeOptions {
  port: number;
  /** origins allowed to connect, e.g. https://draw.example.com; localhost / 127.0.0.1 are always allowed */
  origins: string[];
  log: (msg: string) => void;
  /** how long to wait for a tab to draw (the first draw waits for the person to allow it) */
  timeoutMs?: number;
}

export const originAllowed = (origin: string | undefined, allowed: string[]) => {
  if (!origin) return false;
  try {
    const u = new URL(origin);
    if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]') && /^https?:$/.test(u.protocol)) return true;
    return allowed.some((a) => { try { return new URL(a).origin === u.origin; } catch { return false; } });
  } catch { return false; }
};

export class Bridge {
  private tabs = new Set<Tab>();
  private waiting = new Map<string, { resolve: (r: DrawnInTab) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private wss?: WebSocketServer;
  /** why the bridge is not listening (port taken…), for the tool's error message */
  problem = '';

  constructor(private o: BridgeOptions) {}

  start(): Promise<void> {
    return new Promise((resolve) => {
      const wss = new WebSocketServer({
        host: '127.0.0.1', port: this.o.port, maxPayload: 1 << 20,
        verifyClient: ({ origin }: { origin?: string }) => originAllowed(origin, this.o.origins),
      });
      wss.on('listening', () => { this.wss = wss; this.o.log(`editor bridge listening on 127.0.0.1:${this.o.port}`); resolve(); });
      wss.on('error', (e: NodeJS.ErrnoException) => {
        this.problem = e.code === 'EADDRINUSE'
          ? `port ${this.o.port} is already used (is another Iso Draw MCP running?) — set ISODRAW_BRIDGE_PORT to another port here and in the editor`
          : e.message;
        this.o.log('editor bridge off: ' + this.problem);
        resolve();
      });
      wss.on('connection', (ws) => this.accept(ws));
    });
  }

  private accept(ws: WebSocket) {
    const tab: Tab = { ws, project: '', page: '', lastUsed: 0 };
    let hello = false;
    ws.on('message', (raw) => {
      let m: TabMessage;
      try { const v = JSON.parse(String(raw)); if (!isTabMessage(v)) return; m = v; } catch { return; }
      if (m.type === 'hello') {
        if (m.protocol !== AI_BRIDGE_PROTOCOL) { ws.close(4000, 'Update Iso Draw Studio or the MCP server: the bridge protocols differ'); return; }
        hello = true; tab.project = m.project; tab.page = m.page; tab.lastUsed = Date.now();
        this.tabs.add(tab);
        this.send(ws, { type: 'welcome', protocol: AI_BRIDGE_PROTOCOL });
        this.o.log(`editor tab connected: ${m.project}`);
      } else if (!hello) return;
      else if (m.type === 'focus') { tab.project = m.project; tab.page = m.page; tab.lastUsed = Date.now(); }
      else if (m.type === 'drawn') {
        const w = this.waiting.get(m.id);
        if (!w) return;
        this.waiting.delete(m.id); clearTimeout(w.timer);
        if (m.ok) w.resolve({ project: m.project, page: m.page, warnings: m.warnings });
        else w.reject(new Error(m.error));
      }
    });
    ws.on('close', () => { this.tabs.delete(tab); });
    ws.on('error', () => { this.tabs.delete(tab); });
  }

  private send(ws: WebSocket, m: BridgeMessage) { ws.send(JSON.stringify(m)); }

  /** the tab used last, if any is connected */
  get activeTab(): { project: string; page: string } | undefined {
    let best: Tab | undefined;
    for (const t of this.tabs) if (t.ws.readyState === t.ws.OPEN && (!best || t.lastUsed > best.lastUsed)) best = t;
    return best && { project: best.project, page: best.page };
  }

  draw(spec: AiDiagramSpec): Promise<DrawnInTab> {
    let best: Tab | undefined;
    for (const t of this.tabs) if (t.ws.readyState === t.ws.OPEN && (!best || t.lastUsed > best.lastUsed)) best = t;
    if (!best) return Promise.reject(new Error('No Iso Draw Studio tab is connected'));
    const id = randomUUID(), tab = best;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error('The editor tab did not answer in time — the person may not have allowed the assistant to draw yet'));
      }, this.o.timeoutMs ?? 90_000);
      this.waiting.set(id, { resolve, reject, timer });
      this.send(tab.ws, { type: 'draw', id, spec });
    });
  }

  close() {
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new Error('MCP server stopping')); }
    this.waiting.clear();
    for (const t of this.tabs) t.ws.close();
    this.wss?.close();
  }
}
