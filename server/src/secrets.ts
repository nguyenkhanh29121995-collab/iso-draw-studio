/** Secrets at rest (v1.21): the passwords and client secrets an admin types into the Admin panel
 *  (OIDC / SAML / OAuth / LDAP / backup storage / alert webhook) are stored encrypted with
 *  AES-256-GCM when SECRETS_KEY is set. Format: `enc:v1:<iv>:<tag>:<ciphertext>` (base64url).
 *
 *  The store is wrapped, so every path that reads or writes the settings document — the admin
 *  routes, the settings history, a restore from a backup — sees plain values in memory and the
 *  database (and therefore every backup) only ever holds ciphertext. Without SECRETS_KEY the
 *  values are stored as before and System status says so. */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import type { Store } from './store/types.js';
import { SECRET_PATHS } from './settings.js';

const PREFIX = 'enc:v1:';
export const isSealed = (v: unknown): v is string => typeof v === 'string' && v.startsWith(PREFIX);

export interface SecretBox {
  readonly enabled: boolean;
  seal(plain: string): string;
  /** null when the value cannot be opened (wrong or missing key) */
  open(sealed: string): string | null;
}

/** SECRETS_KEY: any passphrase (stretched with scrypt) or 32 random bytes in hex / base64. */
export function secretBox(raw: string | undefined): SecretBox {
  const material = (raw ?? '').trim();
  if (!material) {
    return { enabled: false, seal: (p) => p, open: (s) => (isSealed(s) ? null : s) };
  }
  const key = /^[0-9a-f]{64}$/i.test(material) ? Buffer.from(material, 'hex')
    : /^[A-Za-z0-9+/_-]{43}=?$/.test(material) && Buffer.from(material, 'base64').length === 32 ? Buffer.from(material, 'base64')
      : scryptSync(material, 'isodraw-secrets-v1', 32);
  return {
    enabled: true,
    seal(plain) {
      if (!plain || isSealed(plain)) return plain;
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return PREFIX + [iv, c.getAuthTag(), ct].map((b) => b.toString('base64url')).join(':');
    },
    open(sealed) {
      if (!isSealed(sealed)) return sealed;
      const [iv, tag, ct] = sealed.slice(PREFIX.length).split(':').map((p) => Buffer.from(p, 'base64url'));
      try {
        const d = createDecipheriv('aes-256-gcm', key, iv);
        d.setAuthTag(tag);
        return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
      } catch { return null; }
    },
  };
}

type Dict = Record<string, unknown>;
const isObj = (v: unknown): v is Dict => !!v && typeof v === 'object' && !Array.isArray(v);
const getAt = (o: unknown, path: string) => path.split('.').reduce<unknown>((x, k) => (isObj(x) ? x[k] : undefined), o);
const setAt = (o: Dict, path: string, v: unknown) => {
  const keys = path.split('.'); let x: Dict = o;
  for (const k of keys.slice(0, -1)) { if (!isObj(x[k])) return; x = x[k] as Dict; }
  x[keys[keys.length - 1]] = v;
};

/** What the last read found: values that could not be opened, values still stored in clear text. */
export interface SecretsReport { enabled: boolean; unreadable: string[]; plain: string[] }

function mapSecrets(data: unknown, fn: (v: string, path: string) => string): unknown {
  if (!isObj(data)) return data;
  const out = structuredClone(data) as Dict;
  for (const p of SECRET_PATHS) {
    const v = getAt(out, p);
    if (typeof v === 'string' && v) setAt(out, p, fn(v, p));
  }
  return out;
}

export function sealSettings(data: unknown, box: SecretBox): unknown {
  return box.enabled ? mapSecrets(data, (v) => box.seal(v)) : data;
}

/** Open every secret; one that cannot be opened becomes '' (the connector then shows as not set up). */
export function openSettings(data: unknown, box: SecretBox, report?: SecretsReport): unknown {
  return mapSecrets(data, (v, p) => {
    if (!isSealed(v)) { if (report && box.enabled) report.plain.push(p); return v; }
    const plain = box.open(v);
    if (plain === null) { report?.unreadable.push(p); return ''; }
    return plain;
  });
}

/** The store as the rest of the server sees it: settings in clear, database rows sealed. */
export function withSecrets<S extends Store>(store: S, box: SecretBox): S & { secretsReport(): SecretsReport; sealExisting(): Promise<number> } {
  let report: SecretsReport = { enabled: box.enabled, unreadable: [], plain: [] };
  const overrides: Partial<Store> & { secretsReport(): SecretsReport; sealExisting(): Promise<number> } = {
    async getSettings() {
      const raw = await store.getSettings();
      report = { enabled: box.enabled, unreadable: [], plain: [] };
      return raw === null ? null : openSettings(raw, box, report);
    },
    async saveSettings(data, by, now) { return store.saveSettings(sealSettings(data, box), by, now); },
    async addSettingsHistory(r) { return store.addSettingsHistory({ ...r, data: r.data === undefined ? undefined : sealSettings(r.data, box) }); },
    async listSettingsHistory(limit) {
      return (await store.listSettingsHistory(limit)).map((h) => (h.data === undefined ? h : { ...h, data: openSettings(h.data, box) }));
    },
    async getSettingsHistory(id) {
      const h = await store.getSettingsHistory(id);
      return h && h.data !== undefined ? { ...h, data: openSettings(h.data, box) } : h;
    },
    secretsReport: () => report,
    /** With a key: re-save settings still holding clear-text secrets (first start after SECRETS_KEY
     *  was added). Returns how many values were sealed. History rows keep what they had; they are
     *  masked in the panel and only the last 50 are kept. */
    async sealExisting() {
      if (!box.enabled) return 0;
      const raw = await store.getSettings();
      if (!isObj(raw)) return 0;
      let n = 0;
      for (const p of SECRET_PATHS) { const v = getAt(raw, p); if (typeof v === 'string' && v && !isSealed(v)) n++; }
      if (n) await store.saveSettings(sealSettings(raw, box), 'system', Date.now());
      return n;
    },
  };
  return new Proxy(store, {
    get(target, prop, receiver) {
      if (prop in overrides) return (overrides as Record<string | symbol, unknown>)[prop];
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  }) as S & { secretsReport(): SecretsReport; sealExisting(): Promise<number> };
}
