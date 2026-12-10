/**
 * RedisCache adapter. The fail-soft test needs nothing; the rest runs against a real Redis
 * (skipped without TEST_REDIS_URL, e.g. TEST_REDIS_URL=redis://localhost:6379 npm test).
 */
import assert from 'node:assert/strict';
import { createConnection, createServer, type AddressInfo, type Socket } from 'node:net';
import { it } from 'node:test';
import { RedisCache } from '../src/cache/redis.js';

const url = process.env.TEST_REDIS_URL;
const skip = !url && 'set TEST_REDIS_URL to run the Redis tests';

it('fails soft when Redis cannot be reached', async () => {
  const errors = console.error; console.error = () => undefined;
  const c = new RedisCache('redis://127.0.0.1:1');
  try {
    assert.equal(await c.ping(), false);
    assert.equal(await c.get('x'), null);
    await c.set('x', '1', 10); await c.del('x'); await c.clear();
    assert.equal(await c.incr('n', 10), 0); // rate limiting lets the request through
  } finally { await c.close(); console.error = errors; }
});

it('get / set with TTL / del / incr', { skip }, async () => {
  const c = new RedisCache(url!, `t${process.pid}:`);
  try {
    assert.equal(await c.ready(), true);
    assert.equal(await c.ping(), true);
    await c.set('a', 'one', 30);
    assert.equal(await c.get('a'), 'one');
    const ttl = await c.r.ttl(`t${process.pid}:a`);
    assert.ok(ttl > 0 && ttl <= 30);
    await c.del('a'); assert.equal(await c.get('a'), null);
    assert.equal(await c.incr('n', 30), 1); assert.equal(await c.incr('n', 30), 2);
    assert.ok((await c.r.ttl(`t${process.pid}:n`)) > 0);
  } finally { await c.clear(); await c.close(); }
});

it('keys(prefix) lists this app\'s keys under a prefix (server registry)', { skip }, async () => {
  const c = new RedisCache(url!, `k${process.pid}:`), other = new RedisCache(url!, `ko${process.pid}:`);
  try {
    assert.equal(await c.ready(), true); assert.equal(await other.ready(), true);
    await c.set('inst:a', '1', 30); await c.set('inst:b', '2', 30); await c.set('sess:x', '3', 30); await other.set('inst:z', '4', 30);
    assert.deepEqual((await c.keys('inst:')).sort(), ['inst:a', 'inst:b']);
    assert.deepEqual(await c.keys('nothing:'), []);
  } finally { await c.clear(); await other.clear(); await c.close(); await other.close(); }
});

it('clear() removes only this prefix', { skip }, async () => {
  const mine = new RedisCache(url!, `mine${process.pid}:`), other = new RedisCache(url!, `other${process.pid}:`);
  try {
    await mine.ready(); await other.ready();
    for (let i = 0; i < 1200; i++) await mine.set('k' + i, 'v', 60); // more than one SCAN page
    await other.set('keep', 'v', 60);
    await mine.clear();
    assert.equal((await mine.r.keys(`mine${process.pid}:*`)).length, 0);
    assert.equal(await other.get('keep'), 'v');
  } finally { await other.clear(); await mine.close(); await other.close(); }
});

it('publish reaches subscribers on another connection', { skip }, async () => {
  const a = new RedisCache(url!, `ps${process.pid}:`), b = new RedisCache(url!, `ps${process.pid}:`);
  try {
    await a.ready(); await b.ready();
    const got = new Promise<string>((r) => { void b.subscribe('config', r); });
    await new Promise((r) => setTimeout(r, 100));
    await a.publish('config', 'hello');
    assert.equal(await Promise.race([got, new Promise((r) => setTimeout(() => r('timeout'), 2000))]), 'hello');
  } finally { await a.close(); await b.close(); }
});

it('an invalidation sent while the connection is down is applied on reconnect', { skip }, async () => {
  // a cuttable TCP proxy in front of Redis: the cache keeps its data, only this client loses it
  const target = new URL(url!);
  const socks = new Set<Socket>(); let open = true;
  const proxy = createServer((client) => {
    if (!open) { client.destroy(); return; }
    const up = createConnection(Number(target.port || 6379), target.hostname);
    socks.add(client); socks.add(up);
    client.pipe(up); up.pipe(client);
    const end = () => { client.destroy(); up.destroy(); socks.delete(client); socks.delete(up); };
    client.on('error', end); up.on('error', end); client.on('close', end); up.on('close', end);
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
  const errors = console.error; console.error = () => undefined;
  const direct = new RedisCache(url!, `rc${process.pid}:`);
  // same database number as the direct client (redis://host:6379/5)
  const viaProxy = new RedisCache(`redis://127.0.0.1:${(proxy.address() as AddressInfo).port}${target.pathname}`, `rc${process.pid}:`);
  try {
    await direct.ready(); await viaProxy.ready();
    await viaProxy.set('proj:1', 'old', 600);
    open = false; for (const s of socks) s.destroy();
    await new Promise((r) => setTimeout(r, 50));
    await viaProxy.del('proj:1'); // fails: queued
    assert.equal(viaProxy.pendingInvalidations, 1);
    assert.equal(await direct.get('proj:1'), 'old'); // still stale in Redis
    open = true;
    assert.equal(await viaProxy.ready(5000), true);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(await direct.get('proj:1'), null);
    assert.equal(viaProxy.pendingInvalidations, 0);
  } finally {
    console.error = errors;
    await direct.clear(); await direct.close(); await viaProxy.close();
    for (const s of socks) s.destroy(); proxy.close();
  }
});
