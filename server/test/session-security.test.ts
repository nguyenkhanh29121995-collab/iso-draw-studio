import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesSession, sessionDenial } from '../src/sessionSecurity.js';
import { MemoryStore } from '../src/store/memory.js';

const now = 1000;
const member = { userId: 'a', expiresAt: 2000, email: 'a@example.com', disabled: false, mustChangePassword: false };
test('valid, expired and missing sessions', () => {
  assert.equal(sessionDenial(member, 'guest', now), undefined);
  assert.equal(sessionDenial({ ...member, expiresAt: now }, 'guest', now), 'revoked');
  assert.equal(sessionDenial(null, 'guest', now), 'revoked');
});
test('disabled accounts rejected under every access policy', () => {
  for (const mode of ['public', 'guest', 'account'] as const) assert.equal(sessionDenial({ ...member, disabled: true }, mode, now), 'locked');
});
test('authentication required denies guest sessions only', () => {
  const guest = { ...member, email: 'g@guest.invalid' };
  assert.equal(sessionDenial(guest, 'account', now), 'policy');
  assert.equal(sessionDenial(guest, 'guest', now), undefined);
  assert.equal(sessionDenial(member, 'account', now), undefined);
});
test('user revocation targets all of that user’s tabs and no other user', () => {
  assert.equal(matchesSession({ userId: 'a' }, { uid: 'a', sh: 'one' }), true);
  assert.equal(matchesSession({ userId: 'a' }, { uid: 'a', sh: 'two' }), true);
  assert.equal(matchesSession({ userId: 'a' }, { uid: 'b', sh: 'three' }), false);
  assert.equal(matchesSession({ userId: 'a' }, {}), false);
});
test('single-device revocation matches the exact session', () => {
  assert.equal(matchesSession({ sh: 'one' }, { uid: 'a', sh: 'one' }), true);
  assert.equal(matchesSession({ sh: 'one' }, { uid: 'a', sh: 'two' }), false);
  assert.equal(matchesSession({}, {}), false);
});
test('durable identity sees lock and session deletion; unlock does not resurrect it', async () => {
  const store = new MemoryStore();
  await store.createUser({ id: 'a', email: 'a@example.com', name: 'A', passwordHash: 'test', createdAt: now });
  await store.createUser({ id: 'b', email: 'b@example.com', name: 'B', passwordHash: 'test', createdAt: now });
  for (const [tokenHash, userId] of [['one', 'a'], ['two', 'a'], ['three', 'b']]) await store.createSession({ tokenHash, userId, expiresAt: 2000 });
  assert.equal(sessionDenial(await store.getSessionIdentity('one'), 'guest', now), undefined);
  await store.setUserFlags('a', { disabled: true });
  assert.equal(sessionDenial(await store.getSessionIdentity('one'), 'guest', now), 'locked');
  assert.deepEqual((await store.deleteSessionsForUser('a')).sort(), ['one', 'two']);
  await store.setUserFlags('a', { disabled: false });
  assert.equal(sessionDenial(await store.getSessionIdentity('one'), 'guest', now), 'revoked');
  assert.equal(sessionDenial(await store.getSessionIdentity('two'), 'guest', now), 'revoked');
  assert.equal(sessionDenial(await store.getSessionIdentity('three'), 'guest', now), undefined);
});

test('manual suspension preserves a valid guest and member cookie, without granting access while locked', async () => {
  const store = new MemoryStore();
  for (const [id, email] of [['guest', 'g@guest.invalid'], ['member', 'member@example.com']]) {
    await store.createUser({ id, email, name: id, passwordHash: 'test', createdAt: now });
    await store.createSession({ tokenHash: id + '-cookie', userId: id, expiresAt: 2000 });
    await store.setUserFlags(id, { disabled: true });
    assert.equal(sessionDenial(await store.getSessionIdentity(id + '-cookie'), 'guest', now), 'locked');
    assert.equal((await store.listSessionsForUser(id)).length, 1);
    await store.setUserFlags(id, { disabled: false });
    assert.equal(sessionDenial(await store.getSessionIdentity(id + '-cookie'), 'guest', now), undefined);
    assert.equal((await store.getSessionIdentity(id + '-cookie'))?.userId, id);
    assert.equal(sessionDenial(await store.getSessionIdentity(id + '-cookie'), 'account', now), id === 'guest' ? 'policy' : undefined);
  }
});
test('expiry while suspended wins over enable; deleted cookies never recover', async () => {
  assert.equal(sessionDenial({ ...member, disabled: true, expiresAt: now }, 'guest', now), 'revoked');
  assert.equal(sessionDenial({ ...member, disabled: false, expiresAt: now }, 'guest', now), 'revoked');
  assert.equal(sessionDenial(null, 'guest', now), 'revoked');
});
