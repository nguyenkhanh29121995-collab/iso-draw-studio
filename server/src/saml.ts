/** SAML 2.0 company sign-in (v1.21): ADFS, Microsoft Entra ID, Okta, Keycloak, Shibboleth …
 *  This server is the Service Provider: it sends people to the IdP (HTTP-Redirect), receives the
 *  signed response at the ACS URL (HTTP-POST), checks signature, audience, time window and that it
 *  answers a request this server made (InResponseTo, kept in the cache for 10 minutes, used once).
 *  Requests are not signed; the IdP certificate is public and pasted into the Admin panel. */
import { SAML, ValidateInResponseTo, type CacheProvider, type Profile } from '@node-saml/node-saml';
import type { Cache } from './cache/types.js';
import type { AppSettings } from './settings.js';

export type SamlSettings = AppSettings['saml'];
export interface SamlUser { subject: string; email: string | null; name: string | null; groups: string[] }

const pem = (body: string) => `-----BEGIN CERTIFICATE-----\n${body.match(/.{1,64}/g)?.join('\n') ?? body}\n-----END CERTIFICATE-----`;
export const spEntityId = (s: SamlSettings, origin: string) => s.spEntityId || `${origin}/api/auth/saml/metadata`;
export const acsUrl = (origin: string) => `${origin}/api/auth/saml/acs`;

/** InResponseTo bookkeeping in the shared cache, so any instance can finish a sign-in another began. */
function cacheProvider(cache: Cache): CacheProvider {
  const TTL = 600;
  return {
    async saveAsync(key, value) {
      if (await cache.get('saml:req:' + key)) return null;
      await cache.set('saml:req:' + key, JSON.stringify({ value, createdAt: Date.now() }), TTL);
      return { value, createdAt: Date.now() };
    },
    async getAsync(key) { const raw = await cache.get('saml:req:' + key); return raw ? (JSON.parse(raw) as { value: string }).value : null; },
    async removeAsync(key) {
      if (!key) return null;
      const raw = await cache.get('saml:req:' + key);
      await cache.del('saml:req:' + key);
      return raw ? (JSON.parse(raw) as { value: string }).value : null;
    },
  };
}

export function samlClient(s: SamlSettings, origin: string, cache: Cache): SAML {
  const issuer = spEntityId(s, origin);
  return new SAML({
    entryPoint: s.entryPoint, issuer, callbackUrl: acsUrl(origin), audience: issuer,
    idpCert: pem(s.idpCert), ...(s.idpIssuer ? { idpIssuer: s.idpIssuer } : {}),
    // the response or the assertion must carry a valid signature (node-saml refuses neither)
    wantAssertionsSigned: false, wantAuthnResponseSigned: false,
    validateInResponseTo: ValidateInResponseTo.always, requestIdExpirationPeriodMs: 10 * 60e3,
    cacheProvider: cacheProvider(cache),
    identifierFormat: null, disableRequestedAuthnContext: true,
    acceptedClockSkewMs: 2 * 60e3, maxAssertionAgeMs: 10 * 60e3,
  });
}

/** attribute by its configured name, or one of the usual names IdPs send */
const EMAIL_NAMES = ['email', 'mail', 'emailaddress', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress', 'urn:oid:0.9.2342.19200300.100.1.3'];
const NAME_NAMES = ['displayName', 'name', 'cn', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name', 'http://schemas.microsoft.com/identity/claims/displayname', 'urn:oid:2.16.840.1.113730.3.1.241'];
const GROUP_NAMES = ['groups', 'memberOf', 'http://schemas.microsoft.com/ws/2008/06/identity/claims/groups', 'http://schemas.xmlsoap.org/claims/Group', 'urn:oid:1.3.6.1.4.1.5923.1.5.1.1'];
function attr(p: Profile, names: string[]): unknown {
  const bag = { ...(p as Record<string, unknown>), ...((p.attributes as Record<string, unknown> | undefined) ?? {}) };
  const lower = new Map(Object.keys(bag).map((k) => [k.toLowerCase(), k]));
  for (const n of names) { const k = lower.get(n.toLowerCase()); if (k && bag[k] !== undefined && bag[k] !== null && bag[k] !== '') return bag[k]; }
  return undefined;
}
const first = (v: unknown): string | null => (Array.isArray(v) ? first(v[0]) : typeof v === 'string' ? v.trim() || null : null);

export function samlUser(p: Profile, s: SamlSettings): SamlUser {
  const looks = (v: string | null) => (v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v.toLowerCase() : null);
  const email = looks(first(attr(p, [s.emailAttr, ...EMAIL_NAMES]))) ?? looks(p.nameID ?? null);
  const name = first(attr(p, [s.nameAttr, ...NAME_NAMES].filter(Boolean)));
  const g = attr(p, [s.groupsAttr, ...GROUP_NAMES].filter(Boolean));
  const groups = (Array.isArray(g) ? g : g === undefined ? [] : [g]).map((x) => String(x).trim()).filter(Boolean).slice(0, 500);
  return { subject: `${p.issuer ?? ''}|${p.nameID ?? email ?? ''}`, email, name, groups };
}
