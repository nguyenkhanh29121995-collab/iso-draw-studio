// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, expect, test, vi } from 'vitest';

/** EventSource stand-in: records every stream the app opens and closes. */
class FakeEventSource {
  static all: FakeEventSource[] = [];
  closed = false;
  constructor(readonly url: string) { FakeEventSource.all.push(this); }
  addEventListener() { /* events are not needed here */ }
  close() { this.closed = true; }
}

afterEach(() => { vi.unstubAllGlobals(); FakeEventSource.all = []; });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const until = async (cond: () => boolean, what: string, ms = 2000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('Timed out: ' + what); await new Promise((r) => setTimeout(r, 5)); }
};

test('start-up opens the live events stream once, after the session is known (no cancelled first stream)', async () => {
  let releaseMe!: () => void;
  const meGate = new Promise<void>((r) => { releaseMe = r; });
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/health')) return json({ ok: true, db: true });
    if (url.endsWith('/api/auth/me')) { await meGate; return json({ user: { id: 'u1', email: 'a@x.io', name: 'A' } }); }
    return json({ error: 'not here' }, 404);
  }));
  const { initCloud, useCloud } = await import('../../src/state/cloud');
  const booting = initCloud();
  await new Promise((r) => setTimeout(r, 50)); // config module loaded, /api/auth/me still pending
  expect(FakeEventSource.all).toHaveLength(0);
  releaseMe();
  await booting;
  await until(() => FakeEventSource.all.length > 0, 'stream opened');
  useCloud.setState({ sync: 'syncing' }); // everyday state changes do not touch the stream
  await new Promise((r) => setTimeout(r, 20));
  expect(FakeEventSource.all).toHaveLength(1);
  expect(FakeEventSource.all[0].closed).toBe(false);
  // signing out (or in as someone else) re-opens it, so personal events follow the account
  useCloud.setState({ status: 'signedOut', user: undefined });
  expect(FakeEventSource.all).toHaveLength(2);
  expect(FakeEventSource.all[0].closed).toBe(true);
});
