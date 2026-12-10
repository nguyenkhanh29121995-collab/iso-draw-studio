/** Admin → Integrations (v1.22): API tokens for scripts / SCIM / monitoring, outgoing webhooks, and the
 *  SIEM connection (its settings live in the settings document; here it can be tested). */
import { randomBytes } from 'node:crypto';
import { newId, sha256 } from '../auth.js';
import type { Cache } from '../cache/types.js';
import { EVENT_CATEGORIES, type EventSink } from '../events.js';
import { HttpError, Reply, type Ctx, type Router } from '../http.js';
import type { SecretBox } from '../secrets.js';
import { keepSecrets, sanitizeSettings, type AppSettings } from '../settings.js';
import type { ApiTokenRow, Store, TokenScope, User, WebhookRow } from '../store/types.js';
import type { Perm } from './admin.js';

export interface IntegrationDeps {
  r: Router; store: Store; cache: Cache;
  now: () => number;
  json: <T>(c: Ctx) => Promise<T>;
  needAdmin: (c: Ctx, perm?: Perm) => Promise<User>;
  audit: (c: Ctx, action: string, target: string | null, detail?: unknown) => Promise<void>;
  settings: () => Promise<AppSettings>;
  sink: EventSink; box: SecretBox;
  publicUrl: string;
  appOrigin: (c: Ctx) => string;
}
const SCOPES: TokenScope[] = ['read', 'admin', 'scim'];
const urlOk = (u: string) => /^https:\/\/[^\s<>"']+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s<>"']*)?$/.test(u);
const cleanEvents = (v: unknown) => {
  const list = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  if (list.includes('*')) return ['*'];
  return [...new Set(list.filter((x) => (EVENT_CATEGORIES as readonly string[]).includes(x)))];
};

export function registerIntegrations(d: IntegrationDeps) {
  const { r, store, cache, now, json, needAdmin, audit, settings, sink, box } = d;
  const base = (c: Ctx) => (d.publicUrl || d.appOrigin(c)).replace(/\/+$/, '');

  /* ------------------------------------------------------------ API tokens */
  const tokenView = async (t: ApiTokenRow) => {
    const by = t.createdBy ? await store.getUserById(t.createdBy) : null;
    return { id: t.id, name: t.name, prefix: t.prefix, scope: t.scope, createdBy: by ? { name: by.name, email: by.email } : null, createdAt: t.createdAt,
      expiresAt: t.expiresAt, lastUsedAt: t.lastUsedAt, lastIp: t.lastIp, revokedAt: t.revokedAt, expired: !!t.expiresAt && t.expiresAt <= now() };
  };
  r.get('/api/admin/tokens', async (c) => {
    await needAdmin(c);
    return { tokens: await Promise.all((await store.listApiTokens()).map(tokenView)) };
  });
  r.post('/api/admin/tokens', async (c) => {
    const me = await needAdmin(c, 'admin');
    if (c.token) throw new HttpError(403, 'Make new tokens from the Admin panel, not with a token');
    const b = await json<{ name?: string; scope?: string; expiresInDays?: number }>(c);
    const name = String(b.name ?? '').trim().slice(0, 60);
    if (!name) throw new HttpError(422, 'Give the token a name', { field: 'name' });
    const scope = SCOPES.includes(b.scope as TokenScope) ? b.scope as TokenScope : 'read';
    const days = typeof b.expiresInDays === 'number' && b.expiresInDays > 0 ? Math.min(3650, Math.round(b.expiresInDays)) : null;
    if ((await store.listApiTokens()).filter((t) => !t.revokedAt).length >= 100) throw new HttpError(422, 'At most 100 tokens — revoke an old one first');
    const secret = 'idt_' + randomBytes(30).toString('base64url');
    const row: ApiTokenRow = { id: newId('tk_'), name, tokenHash: sha256(secret), prefix: secret.slice(0, 10), scope, createdBy: me.id, createdAt: now(),
      expiresAt: days ? now() + days * 86400e3 : null, lastUsedAt: null, lastIp: null, revokedAt: null };
    await store.createApiToken(row);
    await audit(c, 'token.create', name, { scope, expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null });
    // the only time the token is shown: only its hash is kept
    return new Reply(201, { token: secret, ...(await tokenView(row)) });
  });
  r.delete('/api/admin/tokens/:id', async (c) => {
    await needAdmin(c, 'admin');
    const t = (await store.listApiTokens()).find((x) => x.id === c.params.id);
    if (!t) throw new HttpError(404, 'No such token');
    await store.revokeApiToken(t.id, now());
    await cache.del('tok:' + t.tokenHash); // stops working now, not when the cached copy runs out
    await audit(c, 'token.revoke', t.name, { scope: t.scope });
    return { ok: true };
  });

  /* ------------------------------------------------------------ webhooks */
  const hookView = (w: WebhookRow) => ({ id: w.id, name: w.name, url: w.url, events: w.events, enabled: w.enabled, createdAt: w.createdAt,
    lastAt: w.lastAt, lastStatus: w.lastStatus, lastError: w.lastError, failures: w.failures });
  r.get('/api/admin/webhooks', async (c) => {
    await needAdmin(c);
    return { webhooks: (await store.listWebhooks()).map(hookView), categories: EVENT_CATEGORIES };
  });
  r.post('/api/admin/webhooks', async (c) => {
    const me = await needAdmin(c, 'admin');
    const b = await json<{ name?: string; url?: string; events?: unknown; enabled?: boolean }>(c);
    const name = String(b.name ?? '').trim().slice(0, 60), url = String(b.url ?? '').trim().slice(0, 1000);
    if (!name) throw new HttpError(422, 'Give the webhook a name', { field: 'name' });
    if (!urlOk(url)) throw new HttpError(422, 'The address must start with https:// (http:// only for localhost)', { field: 'url' });
    const events = cleanEvents(b.events);
    if (!events.length) throw new HttpError(422, 'Pick at least one kind of event', { field: 'events' });
    if ((await store.listWebhooks()).length >= 30) throw new HttpError(422, 'At most 30 webhooks');
    const secret = 'whsec_' + randomBytes(24).toString('base64url');
    const w: WebhookRow = { id: newId('wh_'), name, url, secret: box.seal(secret), events, enabled: b.enabled !== false, createdBy: me.id, createdAt: now(), lastAt: null, lastStatus: null, lastError: null, failures: 0 };
    await store.saveWebhook(w);
    sink.refresh();
    await audit(c, 'webhook.create', name, { url, events });
    return new Reply(201, { ...hookView(w), secret });
  });
  r.put('/api/admin/webhooks/:id', async (c) => {
    await needAdmin(c, 'admin');
    const w = (await store.listWebhooks()).find((x) => x.id === c.params.id);
    if (!w) throw new HttpError(404, 'No such webhook');
    const b = await json<{ name?: string; url?: string; events?: unknown; enabled?: boolean; rotateSecret?: boolean }>(c);
    const next = { ...w };
    if (typeof b.name === 'string' && b.name.trim()) next.name = b.name.trim().slice(0, 60);
    if (typeof b.url === 'string') { const u = b.url.trim().slice(0, 1000); if (!urlOk(u)) throw new HttpError(422, 'The address must start with https:// (http:// only for localhost)', { field: 'url' }); next.url = u; }
    if (b.events !== undefined) { const ev = cleanEvents(b.events); if (!ev.length) throw new HttpError(422, 'Pick at least one kind of event', { field: 'events' }); next.events = ev; }
    if (typeof b.enabled === 'boolean') next.enabled = b.enabled;
    let secret: string | undefined;
    if (b.rotateSecret) { secret = 'whsec_' + randomBytes(24).toString('base64url'); next.secret = box.seal(secret); }
    await store.saveWebhook(next);
    sink.refresh();
    await audit(c, 'webhook.update', next.name, { url: next.url, events: next.events, enabled: next.enabled, ...(secret ? { newSecret: true } : {}) });
    return { ...hookView(next), ...(secret ? { secret } : {}) };
  });
  r.delete('/api/admin/webhooks/:id', async (c) => {
    await needAdmin(c, 'admin');
    const w = (await store.listWebhooks()).find((x) => x.id === c.params.id);
    if (!w || !(await store.deleteWebhook(w.id))) throw new HttpError(404, 'No such webhook');
    sink.refresh();
    await audit(c, 'webhook.delete', w.name, { url: w.url });
    return { ok: true };
  });
  r.post('/api/admin/webhooks/:id/test', async (c) => {
    const me = await needAdmin(c, 'admin');
    const w = (await store.listWebhooks()).find((x) => x.id === c.params.id);
    if (!w) throw new HttpError(404, 'No such webhook');
    return sink.testWebhook(w, me.email);
  });

  /* ------------------------------------------------------------ SIEM + SCIM status */
  r.get('/api/admin/integrations', async (c) => {
    await needAdmin(c);
    return { siem: sink.siemStatus(), scimUrl: base(c) + '/api/scim/v2', categories: EVENT_CATEGORIES };
  });
  /** Try the SIEM settings on screen (saved or not) with one test event. */
  r.post('/api/admin/integrations/siem/test', async (c) => {
    const me = await needAdmin(c, 'admin');
    const b = await json<{ siem?: unknown }>(c);
    const stored = await settings();
    const body = { ...stored, integrations: { ...stored.integrations, siem: { ...(b.siem && typeof b.siem === 'object' ? b.siem : stored.integrations.siem), enabled: true } } };
    keepSecrets(body, stored);
    const s = sanitizeSettings(body).integrations.siem;
    if (s.kind === 'syslog' ? !s.host : !s.url) return { ok: false, error: s.kind === 'syslog' ? 'Enter the syslog server address' : 'Enter the collector address (https://…)' };
    const res = await sink.testSiem(s, me.email);
    return res;
  });
}
