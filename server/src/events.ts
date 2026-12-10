/** v1.22 — where audit entries go besides the audit log:
 *  - outgoing webhooks (Admin → Integrations): a signed JSON POST per event to the systems that
 *    subscribed to its category (user, project, share, auth …), retried twice;
 *  - a SIEM: syslog (RFC 5424 over UDP, TCP or TLS) or an HTTP collector (Splunk HEC, Elastic,
 *    Graylog …), every entry or only some categories.
 *  Both are fed from one tap on store.addAudit, so entries written by background jobs (automatic
 *  backups, LDAP clean-up) go out too. Delivery never slows the request that caused it. */
import { createHmac, randomUUID } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { connect as netConnect, type Socket } from 'node:net';
import { hostname } from 'node:os';
import { connect as tlsConnect } from 'node:tls';
import type { SecretBox } from './secrets.js';
import type { AppSettings } from './settings.js';
import type { AuditEntry, Store, WebhookRow } from './store/types.js';

/** audit categories a webhook or the SIEM can pick */
export const EVENT_CATEGORIES = ['auth', 'user', 'group', 'project', 'share', 'settings', 'backup', 'org', 'token', 'webhook', 'broadcast', 'room', 'client'] as const;
export const categoryOf = (action: string) => action.split('.')[0] || 'other';

/** The JSON every receiver gets (webhook body, SIEM message). */
export function eventPayload(e: AuditEntry, app: string) {
  return { id: e.id ?? null, event: e.action, category: categoryOf(e.action), at: new Date(e.at).toISOString(),
    actor: e.actorEmail ? { id: e.actorId, email: e.actorEmail } : null, target: e.target, ip: e.ip ?? null, detail: e.detail ?? null, app };
}
export const signBody = (secret: string, body: string) => 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

export interface SinkDeps {
  store: Store; box: SecretBox; now: () => number;
  settings: () => Promise<AppSettings>;
}
export interface SiemStatus { sent: number; failed: number; dropped: number; lastOkAt: number | null; lastError: string | null; lastErrorAt: number | null }

export function createEventSink(d: SinkDeps) {
  const host = hostname();
  /* ------------------------------------------------------------ webhooks */
  let hooks: { at: number; list: WebhookRow[] } = { at: 0, list: [] };
  const webhooks = async () => {
    if (d.now() - hooks.at > 10_000) { try { hooks = { at: d.now(), list: await d.store.listWebhooks() }; } catch { hooks.at = d.now(); } }
    return hooks.list;
  };
  let inFlight = 0;
  const MAX_IN_FLIGHT = 200;
  /** POST one event to one webhook; true when it answered 2xx */
  async function postOnce(w: WebhookRow, body: string, event: string, delivery: string): Promise<{ ok: boolean; status: number | null; error: string | null }> {
    const secret = d.box.open(w.secret) ?? '';
    try {
      const res = await fetch(w.url, { method: 'POST', body, signal: AbortSignal.timeout(8000), redirect: 'manual',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'IsoDrawStudio-Webhook/1', 'X-Isodraw-Event': event, 'X-Isodraw-Delivery': delivery,
          ...(secret ? { 'X-Isodraw-Signature': signBody(secret, body) } : {}) } });
      return res.ok ? { ok: true, status: res.status, error: null } : { ok: false, status: res.status, error: `answered ${res.status}` };
    } catch (e) { return { ok: false, status: null, error: (e as Error).name === 'TimeoutError' ? 'no answer within 8 s' : (e as Error).message || 'unreachable' }; }
  }
  async function deliver(w: WebhookRow, e: AuditEntry, app: string) {
    const body = JSON.stringify(eventPayload(e, app)), delivery = randomUUID();
    let res = await postOnce(w, body, e.action, delivery);
    // two more tries for a network error or a server-side failure (4xx will not get better)
    for (const wait of [5_000, 30_000]) {
      if (res.ok || (res.status !== null && res.status < 500)) break;
      await new Promise((r) => setTimeout(r, wait).unref?.());
      res = await postOnce(w, body, e.action, delivery);
    }
    await d.store.recordWebhook(w.id, { at: d.now(), status: res.status, error: res.error, ok: res.ok }).catch(() => undefined);
    return res;
  }
  const wants = (w: WebhookRow, action: string) => w.enabled && (w.events.includes('*') || w.events.includes(categoryOf(action)));

  /* ------------------------------------------------------------ SIEM */
  const siem: SiemStatus = { sent: 0, failed: 0, dropped: 0, lastOkAt: null, lastError: null, lastErrorAt: null };
  let stream: { key: string; sock: Socket; ready: Promise<void> } | null = null;
  let queue = 0;
  const fail = (msg: string) => { siem.failed++; siem.lastError = msg; siem.lastErrorAt = d.now(); };
  const ok = () => { siem.sent++; siem.lastOkAt = d.now(); };
  /** RFC 5424: <PRI>1 TIMESTAMP HOST APP PROCID MSGID SD MSG — the message is the event as JSON */
  const syslogLine = (e: AuditEntry, app: string) => {
    const severity = /fail|lock|delete|purge|revoke/.test(e.action) ? 4 : 5; // warning : notice
    const pri = 13 * 8 + severity; // facility 13 = log audit
    const appName = app.replace(/[^\x21-\x7e]/g, '').slice(0, 48) || 'isodraw';
    return `<${pri}>1 ${new Date(e.at).toISOString()} ${host.slice(0, 255)} ${appName} ${process.pid} ${e.action.slice(0, 32)} - ${JSON.stringify(eventPayload(e, app))}`;
  };
  function streamFor(cfg: AppSettings['integrations']['siem']) {
    const key = `${cfg.protocol}://${cfg.host}:${cfg.port}`;
    if (stream && stream.key === key && !stream.sock.destroyed) return stream;
    stream?.sock.destroy();
    const sock = cfg.protocol === 'tls' ? tlsConnect({ host: cfg.host, port: cfg.port, servername: /^[\d.:]+$/.test(cfg.host) ? undefined : cfg.host }) : netConnect({ host: cfg.host, port: cfg.port });
    sock.setKeepAlive(true, 30_000); sock.setTimeout(60_000, () => sock.destroy());
    const ready = new Promise<void>((resolve, reject) => {
      sock.once(cfg.protocol === 'tls' ? 'secureConnect' : 'connect', () => resolve());
      sock.once('error', (err) => reject(err));
    });
    ready.catch(() => undefined);
    sock.on('error', (err) => { fail(err.message); });
    sock.on('close', () => { if (stream?.sock === sock) stream = null; });
    stream = { key, sock, ready };
    return stream;
  }
  async function sendSiem(cfg: AppSettings['integrations']['siem'], e: AuditEntry, app: string): Promise<{ ok: boolean; error?: string }> {
    try {
      if (cfg.kind === 'http') {
        const body = JSON.stringify({ time: Math.floor(e.at / 1000), host, source: 'isodraw', sourcetype: 'isodraw:audit', event: eventPayload(e, app) });
        const res = await fetch(cfg.url, { method: 'POST', body, signal: AbortSignal.timeout(8000),
          headers: { 'Content-Type': 'application/json', ...(cfg.authHeader ? { Authorization: cfg.authHeader } : {}) } });
        if (!res.ok) throw new Error(`the collector answered ${res.status}`);
      } else if (cfg.protocol === 'udp') {
        const line = Buffer.from(syslogLine(e, app));
        await new Promise<void>((resolve, reject) => {
          const s = createSocket(cfg.host.includes(':') ? 'udp6' : 'udp4');
          s.send(line, cfg.port, cfg.host, (err) => { s.close(); if (err) reject(err); else resolve(); });
        });
      } else {
        const st = streamFor(cfg);
        await Promise.race([st.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('no connection within 8 s')), 8000).unref?.())]);
        await new Promise<void>((resolve, reject) => st.sock.write(syslogLine(e, app) + '\n', (err) => (err ? reject(err) : resolve())));
      }
      ok();
      return { ok: true };
    } catch (err) { const m = (err as Error).message || 'failed'; fail(m); return { ok: false, error: m }; }
  }

  return {
    /** called for every audit entry: never throws, never waits */
    emit(e: AuditEntry) {
      void (async () => {
        let st: AppSettings;
        try { st = await d.settings(); } catch { return; }
        const app = st.branding.appName || 'Iso Draw Studio';
        const s = st.integrations.siem;
        if (s.enabled && (!s.categories.length || s.categories.includes(categoryOf(e.action)))) {
          if (queue >= 500) siem.dropped++;
          else { queue++; void sendSiem(s, e, app).finally(() => { queue--; }); }
        }
        for (const w of await webhooks()) {
          if (!wants(w, e.action)) continue;
          if (inFlight >= MAX_IN_FLIGHT) { void d.store.recordWebhook(w.id, { at: d.now(), status: null, error: 'too many deliveries waiting — this one was dropped', ok: false }).catch(() => undefined); continue; }
          inFlight++;
          void deliver(w, e, app).finally(() => { inFlight--; });
        }
      })().catch(() => undefined);
    },
    /** a webhook changed: read the list again on the next event */
    refresh() { hooks.at = 0; },
    /** Admin → Integrations → Send a test (one try, the answer comes back) */
    async testWebhook(w: WebhookRow, actorEmail: string) {
      const e: AuditEntry = { at: d.now(), actorId: null, actorEmail, action: 'webhook.test', target: w.name, detail: { message: 'A test from Admin → Integrations' }, ip: null };
      const app = (await d.settings()).branding.appName || 'Iso Draw Studio';
      const res = await postOnce(w, JSON.stringify(eventPayload(e, app)), e.action, randomUUID());
      await d.store.recordWebhook(w.id, { at: d.now(), status: res.status, error: res.error, ok: res.ok }).catch(() => undefined);
      return res;
    },
    async testSiem(cfg: AppSettings['integrations']['siem'], actorEmail: string) {
      const e: AuditEntry = { at: d.now(), actorId: null, actorEmail, action: 'settings.siem_test', target: null, detail: { message: 'A test from Admin → Integrations' }, ip: null };
      return sendSiem(cfg, e, (await d.settings()).branding.appName || 'Iso Draw Studio');
    },
    siemStatus: (): SiemStatus => ({ ...siem }),
    close() { stream?.sock.destroy(); stream = null; },
  };
}
export type EventSink = ReturnType<typeof createEventSink>;

/** The store as the app sees it, with every audit entry also handed to `tap` (after it is stored). */
export function withAuditTap<S extends Store>(store: S, tap: (e: AuditEntry) => void): S {
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (prop === 'addAudit') return async (e: AuditEntry) => { await target.addAudit(e); try { tap(e); } catch { /* never breaks the caller */ } };
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}
