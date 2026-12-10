/** SCIM 2.0 provisioning (v1.22, RFC 7643 / 7644) for Microsoft Entra ID, Okta, OneLogin, Keycloak …:
 *  the company directory creates, updates and locks accounts and keeps groups in step, so people who
 *  leave lose access the moment HR closes them — no sign-in needed first.
 *
 *  Base address: /api/scim/v2 · auth: an API token with the "SCIM" scope (Admin → Integrations) ·
 *  switched on in Admin → Integrations → SCIM. Users: userName = e-mail, displayName / name, active,
 *  externalId. Groups: displayName, members. Removing someone ("DELETE /Users/…") locks the account
 *  by default (projects kept); the admin can choose to delete instead. ADMIN_EMAILS accounts are never
 *  changed from here. */
import { EMAIL_RE, hashPassword, newId, newToken } from '../auth.js';
import type { Cache } from '../cache/types.js';
import { HttpError, Reply, type Ctx, type Router } from '../http.js';
import type { AppSettings } from '../settings.js';
import type { GroupRow, Store, User, UserRole } from '../store/types.js';
import type { StaffRole } from './admin.js';
import { rescueTeamProjects } from './sharing.js';

export interface ScimDeps {
  r: Router; store: Store; cache: Cache;
  now: () => number;
  json: <T>(c: Ctx) => Promise<T>;
  audit: (c: Ctx, action: string, target: string | null, detail?: unknown) => Promise<void>;
  settings: () => Promise<AppSettings>;
  isGuestEmail: (email: string) => boolean;
  signOutEverywhere: (userId: string, why?: 'admin' | 'locked') => Promise<void>;
  bust: (m: { kind: 'users'; ids: string[] }) => void;
  envAdmin: (email: string) => boolean;
  staffRole: (u: { email: string; role?: UserRole }) => StaffRole | null;
}

const BASE = '/api/scim/v2';
const S_USER = 'urn:ietf:params:scim:schemas:core:2.0:User', S_GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group';
const S_LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse', S_ERR = 'urn:ietf:params:scim:api:messages:2.0:Error', S_PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
const CT = { 'Content-Type': 'application/scim+json; charset=utf-8' };
class ScimError extends Error { constructor(readonly status: number, message: string, readonly scimType?: string) { super(message); } }
const truthy = (v: unknown) => v === true || (typeof v === 'string' && v.toLowerCase() === 'true');
type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});

/** `userName eq "a@b.c"` → { attr: 'username', value } (the few filters directories send) */
export function parseFilter(f: string | null): { attr: string; value: string } | null {
  if (!f) return null;
  const m = /^\s*([A-Za-z.]+(?:\[[^\]]*\])?(?:\.[A-Za-z]+)?)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(f);
  if (!m) throw new ScimError(400, 'Only "attribute eq \\"value\\"" filters are supported', 'invalidFilter');
  return { attr: m[1].toLowerCase().replace(/\[type eq "work"\]/i, ''), value: m[2].replace(/\\(.)/g, '$1') };
}

export function registerScim(d: ScimDeps) {
  const { r, store, cache, now, json, audit, settings, isGuestEmail, signOutEverywhere, bust, envAdmin } = d;
  const origin = (c: Ctx) => `${c.req.headers['x-forwarded-proto'] ?? 'http'}://${c.req.headers.host ?? 'localhost'}`;

  /** every SCIM handler: the switch, the token, SCIM-shaped errors */
  const scim = (h: (c: Ctx) => Promise<unknown>) => async (c: Ctx) => {
    try {
      if (!c.token || c.token.scope !== 'scim') throw new ScimError(401, 'Use an API token with the SCIM scope (Admin → Integrations)');
      if (!(await settings()).integrations.scim.enabled) throw new ScimError(403, 'SCIM provisioning is switched off in Admin → Integrations');
      const out = await h(c);
      if (out instanceof Reply) return out;
      return new Reply(200, out, CT);
    } catch (e) {
      const status = e instanceof ScimError || e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error('[scim]', e);
      return new Reply(status, { schemas: [S_ERR], status: String(status), detail: status === 500 ? 'Server error' : (e as Error).message, ...(e instanceof ScimError && e.scimType ? { scimType: e.scimType } : {}) }, CT);
    }
  };

  /* ------------------------------------------------------------ users */
  const memberships = async () => {
    const by = new Map<string, { value: string; display: string }[]>();
    for (const m of await store.allMemberships()) by.set(m.userId, [...(by.get(m.userId) ?? []), { value: m.groupId, display: m.groupName }]);
    return by;
  };
  const externalIdOf = async (userId: string) => (await store.identitiesForUser(userId)).find((x) => x.provider === 'scim')?.subject;
  const userResource = async (c: Ctx, u: User, groups?: Map<string, { value: string; display: string }[]>) => ({
    schemas: [S_USER], id: u.id, externalId: await externalIdOf(u.id), userName: u.email,
    name: { formatted: u.name }, displayName: u.name, emails: [{ value: u.email, type: 'work', primary: true }],
    active: !u.disabled, groups: (groups ?? await memberships()).get(u.id) ?? [],
    meta: { resourceType: 'User', created: new Date(u.createdAt).toISOString(), location: `${origin(c)}${BASE}/Users/${u.id}` },
  });
  const userOr404 = async (id: string) => {
    const u = await store.getUserById(id);
    if (!u || isGuestEmail(u.email)) throw new ScimError(404, `User ${id} not found`);
    return u;
  };
  const protectedAccount = (u: User) => { if (envAdmin(u.email)) throw new ScimError(403, 'This administrator account (ADMIN_EMAILS) is managed on the server, not by provisioning', 'mutability'); };
  /** what a SCIM user body says, in our terms */
  const readUser = (b: Json) => {
    const emails = Array.isArray(b.emails) ? b.emails.map(obj) : [];
    const email = String(b.userName ?? (emails.find((e) => truthy(e.primary)) ?? emails[0])?.value ?? '').trim().toLowerCase();
    const n = obj(b.name);
    const name = String(b.displayName ?? n.formatted ?? [n.givenName, n.familyName].filter((x) => typeof x === 'string' && x).join(' ') ?? '').trim().slice(0, 60);
    return { email, name, active: b.active === undefined ? undefined : truthy(b.active), externalId: typeof b.externalId === 'string' && b.externalId.trim() ? b.externalId.trim().slice(0, 300) : undefined };
  };
  const setActive = async (c: Ctx, u: User, active: boolean) => {
    if (active === !u.disabled) return;
    protectedAccount(u);
    await store.setUserFlags(u.id, { disabled: !active });
    if (!active) await signOutEverywhere(u.id, 'locked');
    bust({ kind: 'users', ids: [u.id] });
    await audit(c, active ? 'user.scim_unlock' : 'user.scim_lock', u.email);
  };
  const applyUser = async (c: Ctx, u: User, x: { email?: string; name?: string; active?: boolean; externalId?: string }) => {
    const patch: { name?: string; email?: string } = {};
    if (x.name && x.name !== u.name) patch.name = x.name;
    if (x.email && x.email !== u.email) {
      protectedAccount(u);
      if (!EMAIL_RE.test(x.email)) throw new ScimError(400, 'userName must be an e-mail address', 'invalidValue');
      const other = await store.getUserByEmail(x.email);
      if (other && other.id !== u.id) throw new ScimError(409, 'Another account already uses this e-mail address', 'uniqueness');
      patch.email = x.email;
    }
    if (Object.keys(patch).length) {
      await store.adminUpdateUser(u.id, patch);
      bust({ kind: 'users', ids: [u.id] });
      await audit(c, 'user.scim_update', patch.email ?? u.email, patch);
    }
    if (x.externalId) await store.linkIdentity('scim', x.externalId, u.id, now());
    if (x.active !== undefined) await setActive(c, { ...u, ...patch }, x.active);
  };

  r.get(BASE + '/Users', scim(async (c) => {
    const f = parseFilter(c.query.get('filter'));
    const start = Math.max(1, Number(c.query.get('startIndex')) || 1), count = Math.max(0, Math.min(200, c.query.has('count') ? Number(c.query.get('count')) : 100));
    let list: User[];
    if (f) {
      let u: User | null = null;
      if (f.attr === 'username' || f.attr === 'emails.value' || f.attr === 'emails') u = await store.getUserByEmail(f.value.toLowerCase());
      else if (f.attr === 'externalid') { const id = await store.getIdentityUser('scim', f.value); u = id ? await store.getUserById(id) : null; }
      else if (f.attr === 'id') u = await store.getUserById(f.value);
      else throw new ScimError(400, `Filtering on ${f.attr} is not supported`, 'invalidFilter');
      list = u && !isGuestEmail(u.email) ? [u] : [];
    } else {
      const dir = (await store.adminDirectory()).filter((x) => !isGuestEmail(x.email));
      const page = dir.slice(start - 1, start - 1 + count);
      list = (await Promise.all(page.map((x) => store.getUserById(x.id)))).filter((x): x is User => !!x);
      const groups = await memberships();
      return { schemas: [S_LIST], totalResults: dir.length, startIndex: start, itemsPerPage: list.length, Resources: await Promise.all(list.map((u) => userResource(c, u, groups))) };
    }
    const groups = await memberships();
    return { schemas: [S_LIST], totalResults: list.length, startIndex: 1, itemsPerPage: list.length, Resources: await Promise.all(list.map((u) => userResource(c, u, groups))) };
  }));
  r.get(BASE + '/Users/:id', scim(async (c) => userResource(c, await userOr404(c.params.id))));
  r.post(BASE + '/Users', scim(async (c) => {
    const x = readUser(obj(await json<Json>(c)));
    if (!EMAIL_RE.test(x.email) || isGuestEmail(x.email)) throw new ScimError(400, 'userName must be an e-mail address', 'invalidValue');
    if (await store.getUserByEmail(x.email)) throw new ScimError(409, 'An account with this e-mail address already exists', 'uniqueness');
    const u: User = { id: newId('u_'), email: x.email, name: x.name || x.email.split('@')[0], passwordHash: await hashPassword(newToken()), createdAt: now(), verifiedAt: now() };
    await store.createUser(u);
    await store.setUserFlags(u.id, { verifiedAt: now(), ...(x.active === false ? { disabled: true } : {}) });
    if (x.externalId) await store.linkIdentity('scim', x.externalId, u.id, now());
    const dg = (await settings()).integrations.scim.defaultGroupId;
    if (dg && await store.getGroup(dg)) {
      const members = await store.groupMembers(dg);
      await store.setGroupMembers(dg, [...members.map((m) => ({ userId: m.userId, isManager: m.isManager })), { userId: u.id, isManager: false }]);
    }
    await audit(c, 'user.scim_create', u.email, { active: x.active !== false, externalId: x.externalId ?? null });
    return new Reply(201, await userResource(c, (await store.getUserById(u.id))!), { ...CT, Location: `${origin(c)}${BASE}/Users/${u.id}` });
  }));
  r.put(BASE + '/Users/:id', scim(async (c) => {
    const u = await userOr404(c.params.id);
    await applyUser(c, u, readUser(obj(await json<Json>(c))));
    return userResource(c, (await store.getUserById(u.id))!);
  }));
  r.add('PATCH', BASE + '/Users/:id', scim(async (c) => {
    const u = await userOr404(c.params.id);
    const ops = patchOps(await json<Json>(c));
    const x: { email?: string; name?: string; active?: boolean; externalId?: string } = {};
    for (const op of ops) {
      if (op.op === 'remove') continue; // nothing of ours can be emptied
      const set = (path: string, v: unknown) => {
        const p = path.toLowerCase();
        if (p === 'active') x.active = truthy(v);
        else if (p === 'username' || p === 'emails[type eq "work"].value' || p === 'emails.value') x.email = String(v ?? '').trim().toLowerCase();
        else if (p === 'displayname' || p === 'name.formatted') x.name = String(v ?? '').trim().slice(0, 60);
        else if (p === 'externalid') x.externalId = String(v ?? '').trim().slice(0, 300) || undefined;
        else if (p === 'emails' && Array.isArray(v)) { const e = v.map(obj); x.email = String((e.find((m) => truthy(m.primary)) ?? e[0])?.value ?? '').trim().toLowerCase() || undefined; }
        else if (p === 'name' && v && typeof v === 'object') { const n = obj(v); const nm = String(n.formatted ?? [n.givenName, n.familyName].filter(Boolean).join(' ')).trim(); if (nm) x.name = nm.slice(0, 60); }
      };
      if (op.path) set(op.path, op.value);
      else for (const [k, v] of Object.entries(obj(op.value))) set(k, v); // { op: replace, value: { active: false } }
    }
    await applyUser(c, u, x);
    return userResource(c, (await store.getUserById(u.id))!);
  }));
  r.delete(BASE + '/Users/:id', scim(async (c) => {
    const u = await userOr404(c.params.id);
    protectedAccount(u);
    if ((await settings()).integrations.scim.onDelete === 'delete') {
      await signOutEverywhere(u.id);
      // v1.24: team projects stay with their group
      const rescued = await rescueTeamProjects(store, u.id, null);
      await store.deleteUser(u.id);
      bust({ kind: 'users', ids: [u.id, ...new Set(rescued.map((p) => p.ownerId))] });
      await audit(c, 'user.scim_delete', u.email, rescued.length ? { teamProjects: rescued.length } : undefined);
    } else await setActive(c, u, false);
    return new Reply(204);
  }));

  /* ------------------------------------------------------------ groups */
  const groupResource = async (c: Ctx, g: GroupRow, withMembers = true) => ({
    schemas: [S_GROUP], id: g.id, displayName: g.name,
    ...(withMembers ? { members: (await store.groupMembers(g.id)).map((m) => ({ value: m.userId, display: m.name ?? m.email ?? '' })) } : {}),
    meta: { resourceType: 'Group', created: new Date(g.createdAt).toISOString(), location: `${origin(c)}${BASE}/Groups/${g.id}` },
  });
  const groupOr404 = async (id: string) => { const g = await store.getGroup(id); if (!g) throw new ScimError(404, `Group ${id} not found`); return g; };
  const memberIds = (v: unknown) => (Array.isArray(v) ? v : [v]).map((m) => String(obj(m).value ?? '')).filter(Boolean);
  /** new member list (managers stay managers); unknown ids are skipped */
  const setMembers = async (g: GroupRow, ids: string[]) => {
    const before = await store.groupMembers(g.id);
    const keepMgr = new Set(before.filter((m) => m.isManager).map((m) => m.userId));
    const real = [];
    for (const id of [...new Set(ids)]) { const u = await store.getUserById(id); if (u && !isGuestEmail(u.email)) real.push({ userId: id, isManager: keepMgr.has(id) }); }
    await store.setGroupMembers(g.id, real);
    bust({ kind: 'users', ids: [...before.map((m) => m.userId), ...real.map((m) => m.userId)] });
    return real.length;
  };
  r.get(BASE + '/Groups', scim(async (c) => {
    const f = parseFilter(c.query.get('filter'));
    const noMembers = /members/i.test(c.query.get('excludedAttributes') ?? '');
    let list = await store.listGroups();
    if (f) {
      if (f.attr === 'displayname') list = list.filter((g) => g.name.toLowerCase() === f.value.toLowerCase());
      else if (f.attr === 'id' || f.attr === 'externalid') list = list.filter((g) => g.id === f.value);
      else throw new ScimError(400, `Filtering on ${f.attr} is not supported`, 'invalidFilter');
    }
    const start = Math.max(1, Number(c.query.get('startIndex')) || 1), count = Math.max(0, Math.min(200, c.query.has('count') ? Number(c.query.get('count')) : 100));
    const page = list.slice(start - 1, start - 1 + count);
    return { schemas: [S_LIST], totalResults: list.length, startIndex: start, itemsPerPage: page.length, Resources: await Promise.all(page.map((g) => groupResource(c, g, !noMembers))) };
  }));
  r.get(BASE + '/Groups/:id', scim(async (c) => groupResource(c, await groupOr404(c.params.id), !/members/i.test(c.query.get('excludedAttributes') ?? ''))));
  r.post(BASE + '/Groups', scim(async (c) => {
    const b = obj(await json<Json>(c));
    const name = String(b.displayName ?? '').trim().slice(0, 60);
    if (!name) throw new ScimError(400, 'displayName is required', 'invalidValue');
    if ((await store.listGroups()).some((g) => g.name.toLowerCase() === name.toLowerCase())) throw new ScimError(409, 'A group with this name already exists', 'uniqueness');
    const g: GroupRow = { id: newId('g_'), name, data: { features: {}, limits: {} }, createdAt: now() };
    await store.saveGroup(g);
    const n = await setMembers(g, memberIds(b.members ?? []));
    await audit(c, 'group.scim_create', name, { members: n });
    return new Reply(201, await groupResource(c, g), { ...CT, Location: `${origin(c)}${BASE}/Groups/${g.id}` });
  }));
  r.put(BASE + '/Groups/:id', scim(async (c) => {
    const g = await groupOr404(c.params.id);
    const b = obj(await json<Json>(c));
    const name = typeof b.displayName === 'string' && b.displayName.trim() ? b.displayName.trim().slice(0, 60) : g.name;
    if (name !== g.name) await store.saveGroup({ ...g, name });
    const n = await setMembers({ ...g, name }, memberIds(b.members ?? []));
    await audit(c, 'group.scim_update', name, { members: n });
    return groupResource(c, { ...g, name });
  }));
  r.add('PATCH', BASE + '/Groups/:id', scim(async (c) => {
    const g = await groupOr404(c.params.id);
    const ops = patchOps(await json<Json>(c));
    let ids = (await store.groupMembers(g.id)).map((m) => m.userId), name = g.name;
    for (const op of ops) {
      const path = (op.path ?? '').toLowerCase();
      if (!path && op.op !== 'remove') {
        const v = obj(op.value);
        if (typeof v.displayName === 'string' && v.displayName.trim()) name = v.displayName.trim().slice(0, 60);
        if (v.members !== undefined) ids = op.op === 'add' ? [...ids, ...memberIds(v.members)] : memberIds(v.members);
      } else if (path === 'displayname') name = String(op.value ?? '').trim().slice(0, 60) || name;
      else if (path === 'members') {
        if (op.op === 'add') ids = [...ids, ...memberIds(op.value)];
        else if (op.op === 'replace') ids = memberIds(op.value);
        else { const gone = new Set(op.value === undefined ? ids : memberIds(op.value)); ids = ids.filter((x) => !gone.has(x)); }
      } else {
        const m = /^members\[value eq "([^"]+)"\]$/i.exec(op.path ?? '');
        if (m && op.op === 'remove') ids = ids.filter((x) => x !== m[1]);
      }
    }
    if (name !== g.name) await store.saveGroup({ ...g, name });
    const n = await setMembers({ ...g, name }, ids);
    await audit(c, 'group.scim_update', name, { members: n });
    return groupResource(c, { ...g, name });
  }));
  r.delete(BASE + '/Groups/:id', scim(async (c) => {
    const g = await groupOr404(c.params.id);
    const ids = (await store.groupMembers(g.id)).map((m) => m.userId);
    const reach = await store.projectsOfGroup(g.id); // v1.24: team projects go back to their owners
    for (const id of reach) await cache.del('proj:' + id);
    await store.deleteGroup(g.id);
    bust({ kind: 'users', ids });
    await audit(c, 'group.scim_delete', g.name, reach.length ? { projects: reach.length } : undefined);
    return new Reply(204);
  }));

  /* ------------------------------------------------------------ discovery */
  r.get(BASE + '/ServiceProviderConfig', scim(async () => ({
    schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
    documentationUri: 'https://datatracker.ietf.org/doc/html/rfc7644',
    patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 }, filter: { supported: true, maxResults: 200 },
    changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
    authenticationSchemes: [{ type: 'oauthbearertoken', name: 'API token', description: 'Authorization: Bearer idt_… (Admin → Integrations, SCIM scope)', primary: true }],
  })));
  r.get(BASE + '/ResourceTypes', scim(async () => ({ schemas: [S_LIST], totalResults: 2, Resources: [
    { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'User', name: 'User', endpoint: '/Users', schema: S_USER },
    { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'Group', name: 'Group', endpoint: '/Groups', schema: S_GROUP },
  ] })));
  r.get(BASE + '/Schemas', scim(async () => ({ schemas: [S_LIST], totalResults: 2, Resources: [
    { id: S_USER, name: 'User', attributes: ['userName', 'displayName', 'name', 'emails', 'active', 'externalId', 'groups'].map((name) => ({ name })) },
    { id: S_GROUP, name: 'Group', attributes: ['displayName', 'members'].map((name) => ({ name })) },
  ] })));
}

/** PatchOp body → operations with a lower-case op ("Replace" from Entra ID becomes "replace") */
function patchOps(b: Json): { op: 'add' | 'replace' | 'remove'; path?: string; value?: unknown }[] {
  if (!Array.isArray(b.schemas) || !b.schemas.includes(S_PATCH) || !Array.isArray(b.Operations)) throw new ScimError(400, 'Expected a PatchOp request with Operations', 'invalidSyntax');
  return b.Operations.map(obj).map((o) => {
    const op = String(o.op ?? '').toLowerCase();
    if (op !== 'add' && op !== 'replace' && op !== 'remove') throw new ScimError(400, `Unknown op ${String(o.op)}`, 'invalidSyntax');
    return { op, path: typeof o.path === 'string' ? o.path : undefined, value: o.value };
  });
}
