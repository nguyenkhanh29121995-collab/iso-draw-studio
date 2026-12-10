/** Sign-in against LDAP / Active Directory (ldapts client): the service account finds the person,
 *  a second connection binds as them with the typed password, then their e-mail, name and groups
 *  are read. Nothing is stored except what the app keeps for any account. */
import { Client, InvalidCredentialsError, NoSuchObjectError, type ClientOptions } from 'ldapts';
import type { AppSettings } from './settings.js';

export type LdapSettings = AppSettings['ldap'];
export interface LdapUser { dn: string; username: string; email: string | null; name: string; groups: string[] }
/** wrong user name or password (the person's fault) — anything else is the directory's */
export class LdapAuthError extends Error {}

/** RFC 4515: a value placed inside a filter cannot change the filter */
export const escapeFilter = (v: string) => v.replace(/[\\*()\0]/g, (c) => '\\' + c.charCodeAt(0).toString(16).padStart(2, '0'));
const one = (v: unknown): string | null => {
  const x = Array.isArray(v) ? v[0] : v;
  if (x === undefined || x === null) return null;
  return Buffer.isBuffer(x) ? x.toString('utf8') : String(x);
};
const many = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]).map((x) => (Buffer.isBuffer(x) ? x.toString('utf8') : String(x)));
/** servers spell attribute names as they like (memberOf / memberof): look them up case-blind */
const get = (entry: Record<string, unknown>, name: string) => {
  if (name in entry) return entry[name];
  const k = Object.keys(entry).find((x) => x.toLowerCase() === name.toLowerCase());
  return k ? entry[k] : undefined;
};
/** "CN=LOS Team,OU=Groups,DC=bank" → "LOS Team" */
export const firstRdn = (dn: string) => /^[^=,]+=((?:\\.|[^,])+)/.exec(dn)?.[1]?.replace(/\\(.)/g, '$1').trim() ?? dn;

async function open(c: LdapSettings, timeout: number): Promise<Client> {
  const tlsOptions = { rejectUnauthorized: c.verifyTls };
  // TLS options only for ldaps:// — given for a plain ldap:// address, the client would start TLS anyway
  const opts: ClientOptions = { url: c.url, timeout, connectTimeout: timeout, strictDN: false, ...(c.url.startsWith('ldaps://') ? { tlsOptions } : {}) };
  const client = new Client(opts);
  if (c.startTls && c.url.startsWith('ldap://')) await client.startTLS(tlsOptions);
  return client;
}
const close = async (client: Client | null) => { try { await client?.unbind(); } catch { /* already gone */ } };

/** The service account's view of the directory: connect (+StartTLS), bind, find the person. */
async function findUser(c: LdapSettings, client: Client, username: string) {
  if (c.bindDn) await client.bind(c.bindDn, c.bindPassword);
  const filter = c.userFilter.split('{username}').join(escapeFilter(username));
  // every user attribute, plus the groups attribute by name (memberOf is operational on OpenLDAP)
  const attributes = ['*', ...(c.groupsAttr ? [c.groupsAttr] : [])];
  const { searchEntries } = await client.search(c.baseDn, { scope: 'sub', filter, attributes, sizeLimit: 2 });
  return searchEntries;
}

async function groupsOf(c: LdapSettings, client: Client, entry: Record<string, unknown>, username: string): Promise<string[]> {
  const dns = c.groupsAttr ? many(get(entry, c.groupsAttr)) : [];
  if (c.groupBaseDn) {
    const filter = c.groupFilter.split('{dn}').join(escapeFilter(String(entry.dn))).split('{username}').join(escapeFilter(username));
    try {
      const { searchEntries } = await client.search(c.groupBaseDn, { scope: 'sub', filter, attributes: ['dn', 'cn'], sizeLimit: 500 });
      for (const g of searchEntries) dns.push(String(g.dn));
    } catch (e) { console.error('[ldap] group search', (e as Error).message); }
  }
  // each group both by its full DN and by its name, so the map may use either
  const out = new Set<string>();
  for (const dn of dns) { out.add(dn); out.add(firstRdn(dn)); }
  return [...out];
}

/** Check a user name + password. Throws LdapAuthError for wrong credentials (or an unknown user). */
export async function ldapAuthenticate(c: LdapSettings, username: string, password: string, timeout = 8000): Promise<LdapUser> {
  // an empty password is an "unauthenticated bind" that many servers accept: never let it through
  if (!username.trim() || !password) throw new LdapAuthError('Enter your user name and password');
  let svc: Client | null = null, me: Client | null = null;
  try {
    svc = await open(c, timeout);
    const found = await findUser(c, svc, username.trim());
    if (found.length !== 1) throw new LdapAuthError('Wrong user name or password');
    const entry = found[0] as Record<string, unknown> & { dn: string };
    me = await open(c, timeout);
    try { await me.bind(entry.dn, password); }
    catch (e) { if (e instanceof InvalidCredentialsError) throw new LdapAuthError('Wrong user name or password'); throw e; }
    const groups = await groupsOf(c, c.bindDn ? svc : me, entry, username.trim());
    const login = one(get(entry, 'sAMAccountName')) ?? one(get(entry, 'uid')) ?? username.trim();
    const looks = (v: string | null) => (v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v.toLowerCase() : null);
    const email = looks(one(get(entry, c.emailAttr))) ?? looks(one(get(entry, 'userPrincipalName'))) ?? (c.emailDomain ? `${login.toLowerCase()}@${c.emailDomain}` : null);
    const name = (one(get(entry, c.nameAttr)) ?? one(get(entry, 'cn')) ?? login).slice(0, 60);
    return { dn: entry.dn, username: login, email, name, groups };
  } finally { await close(me); await close(svc); }
}

const NET = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ECONNRESET|timeout|socket/i;
const CERT = /CERT|certificate|self[- ]signed|UNABLE_TO_VERIFY|ALTNAME/i;
/** what a directory error means, in words an admin can act on */
export function explainLdapError(e: unknown, c: Pick<LdapSettings, 'url' | 'baseDn'>, step = ''): string {
  const err = e as Error & { code?: string | number };
  const msg = `${err?.message ?? ''} ${typeof err?.code === 'string' ? err.code : ''}`;
  const host = c.url.replace(/^ldaps?:\/\//, '');
  if (e instanceof InvalidCredentialsError) return step === 'bind' ? 'The service account DN or password is wrong' : 'Wrong user name or password';
  if (e instanceof NoSuchObjectError) return `The base DN does not exist on the server: ${c.baseDn}`;
  if (/ECONNREFUSED/.test(msg)) return `Cannot connect to ${host}: nothing answers on that port`;
  if (/ENOTFOUND|EAI_AGAIN/.test(msg)) return `The host name in ${c.url} is not known (DNS)`;
  if (CERT.test(msg)) return `The server's TLS certificate is not trusted (${err.code ?? err.message}) — give Node the company CA (NODE_EXTRA_CA_CERTS) or turn off certificate checking`;
  if (NET.test(msg)) return `${host} did not answer in time — check the address, the port and the firewall`;
  return err?.message?.trim() || 'The directory did not answer';
}

export interface LdapCheck { ok: boolean; steps: { step: 'connect' | 'bind' | 'search' | 'login'; ok: boolean; ms: number; detail?: string }[]; user?: LdapUser; error?: string }
/** For the Admin panel: connect, bind with the service account, look for the person (and, with a
 *  password, sign them in) — each step reported, nothing created. */
export async function ldapCheck(c: LdapSettings, username = '', password = ''): Promise<LdapCheck> {
  const steps: LdapCheck['steps'] = [];
  let connected = false;
  const time = async <T>(step: LdapCheck['steps'][number]['step'], f: () => Promise<T>, detail?: (v: T) => string) => {
    const at = performance.now();
    try {
      const v = await f();
      // the client connects on its first request: report the connection as its own step
      if (!connected && step !== 'connect') { connected = true; steps.push({ step: 'connect', ok: true, ms: 0, detail: c.url + (c.startTls ? ' + StartTLS' : '') }); }
      steps.push({ step, ok: true, ms: Math.round(performance.now() - at), detail: detail?.(v) }); return v;
    } catch (e) {
      const why = explainLdapError(e, c, step), net = NET.test(String((e as Error).message) + String((e as { code?: unknown }).code ?? '')) || CERT.test(String((e as Error).message));
      if (!connected && (net || step === 'connect')) steps.push({ step: 'connect', ok: false, ms: Math.round(performance.now() - at), detail: why });
      else {
        // the server answered (with a refusal): the connection itself worked
        if (!connected) { connected = true; steps.push({ step: 'connect', ok: true, ms: 0, detail: c.url + (c.startTls ? ' + StartTLS' : '') }); }
        steps.push({ step, ok: false, ms: Math.round(performance.now() - at), detail: why });
      }
      throw Object.assign(new Error(why), { explained: true });
    }
  };
  let client: Client | null = null;
  try {
    client = await open(c, 6000);
    if (c.startTls && c.url.startsWith('ldap://')) connected = true; // StartTLS already talked to the server
    if (c.bindDn) await time('bind', () => client!.bind(c.bindDn, c.bindPassword), () => c.bindDn);
    if (username) {
      const found = await time('search', () => findUser({ ...c, bindDn: '' }, client!, username), (r) => `${r.length} ${r.length === 1 ? 'entry' : 'entries'}`);
      if (found.length !== 1) return { ok: false, steps, error: found.length ? 'More than one entry matches — make the user filter stricter' : 'No entry matches this user name' };
      if (password) {
        const user = await time('login', () => ldapAuthenticate(c, username, password), (u) => u.dn);
        return { ok: true, steps, user };
      }
      const e = found[0] as Record<string, unknown> & { dn: string };
      return { ok: true, steps, user: { dn: e.dn, username, email: one(get(e, c.emailAttr)), name: one(get(e, c.nameAttr)) ?? one(get(e, 'cn')) ?? username, groups: await groupsOf(c, client, e, username) } };
    }
    await time('search', () => client!.search(c.baseDn, { scope: 'base', filter: '(objectClass=*)', attributes: ['dn'] }), () => c.baseDn);
    return { ok: true, steps };
  } catch (e) {
    return { ok: false, steps, error: e instanceof LdapAuthError || (e as { explained?: boolean }).explained ? (e as Error).message : explainLdapError(e, c) };
  } finally { await close(client); }
}

/** Directory clean-up: is each of these entries (DNs, as stored for linked accounts) still there,
 *  inside the base DN, and not disabled (Active Directory userAccountControl bit 2)? Read with the
 *  service account, one base-scope lookup per entry. Network trouble throws: then nothing is known. */
export async function ldapDirectoryStatus(c: LdapSettings, dns: string[], timeout = 8000): Promise<Map<string, 'ok' | 'gone' | 'disabled'>> {
  const out = new Map<string, 'ok' | 'gone' | 'disabled'>();
  const base = c.baseDn.trim().toLowerCase().replace(/\s*,\s*/g, ',');
  let client: Client | null = null;
  try {
    client = await open(c, timeout);
    if (c.bindDn) await client.bind(c.bindDn, c.bindPassword);
    for (const dn of dns) {
      const norm = dn.toLowerCase().replace(/\s*,\s*/g, ',');
      if (base && !(norm === base || norm.endsWith(',' + base))) { out.set(dn, 'gone'); continue; }
      try {
        const { searchEntries } = await client.search(dn, { scope: 'base', filter: '(objectClass=*)', attributes: ['*', 'nsAccountLock', 'pwdAccountLockedTime'], sizeLimit: 1 }); // userAccountControl comes with '*'
        const e = searchEntries[0] as Record<string, unknown> | undefined;
        if (!e) { out.set(dn, 'gone'); continue; }
        const uac = Number(one(get(e, 'userAccountControl')) ?? 0);
        const locked = (uac & 2) === 2 || String(one(get(e, 'nsAccountLock')) ?? '').toLowerCase() === 'true' || !!one(get(e, 'pwdAccountLockedTime'));
        out.set(dn, locked ? 'disabled' : 'ok');
      } catch (e) {
        if (e instanceof NoSuchObjectError) { out.set(dn, 'gone'); continue; }
        throw e;
      }
    }
    return out;
  } finally { await close(client); }
}
