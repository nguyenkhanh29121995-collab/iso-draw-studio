/** Company sign-in over OpenID Connect (Microsoft Entra ID, Keycloak, Okta, Google Workspace, ADFS …).
 *  Authorization-code flow with PKCE, state and nonce; the ID token's signature is checked against the
 *  provider's published keys (JWKS) with node:crypto — no SDK. Discovery and keys are cached. */
import { createHash, createPublicKey, constants, verify as verifySig, type JsonWebKey } from 'node:crypto';

export interface OidcConfig { issuer: string; clientId: string; clientSecret: string; scopes: string }
interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; end_session_endpoint?: string }
export interface OidcClaims { sub: string; iss: string; email: string | null; emailVerified: boolean; name: string; groups: string[]; raw: Record<string, unknown> }

const b64url = (b: Buffer) => b.toString('base64url');
export const pkceChallenge = (verifier: string) => b64url(createHash('sha256').update(verifier).digest());

/** https only, except a local issuer (development and tests) */
export function issuerOk(issuer: string): boolean {
  try {
    const u = new URL(issuer);
    return u.protocol === 'https:' || ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && u.protocol === 'http:');
  } catch { return false; }
}

const discoCache = new Map<string, { at: number; d: Discovery }>();
const jwksCache = new Map<string, { at: number; keys: (JsonWebKey & { kid?: string; alg?: string })[] }>();

async function getJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal, headers: { Accept: 'application/json', ...init?.headers } });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try { data = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
    if (!res.ok) throw new Error(`${url.split('?')[0]} answered ${res.status}: ${String(data.error_description ?? data.error ?? text).slice(0, 200)}`);
    return data;
  } finally { clearTimeout(t); }
}

export async function discover(issuer: string, now = Date.now()): Promise<Discovery> {
  const key = issuer.replace(/\/+$/, '');
  const hit = discoCache.get(key);
  if (hit && now - hit.at < 3600e3) return hit.d;
  if (!issuerOk(key)) throw new Error('The issuer must be an https:// address');
  const d = await getJson(key + '/.well-known/openid-configuration') as unknown as Discovery;
  if (!d.authorization_endpoint || !d.token_endpoint || !d.jwks_uri) throw new Error('The provider\'s discovery document is incomplete');
  discoCache.set(key, { at: now, d });
  return d;
}

export function authorizeUrl(d: Discovery, c: OidcConfig, redirectUri: string, state: string, nonce: string, verifier: string): string {
  const u = new URL(d.authorization_endpoint);
  u.searchParams.set('client_id', c.clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', c.scopes || 'openid email profile');
  u.searchParams.set('state', state);
  u.searchParams.set('nonce', nonce);
  u.searchParams.set('code_challenge', pkceChallenge(verifier));
  u.searchParams.set('code_challenge_method', 'S256');
  return u.toString();
}

async function keys(jwksUri: string, refresh = false, now = Date.now()) {
  const hit = jwksCache.get(jwksUri);
  if (hit && !refresh && now - hit.at < 3600e3) return hit.keys;
  const data = await getJson(jwksUri);
  const list = Array.isArray(data.keys) ? data.keys as (JsonWebKey & { kid?: string; alg?: string })[] : [];
  jwksCache.set(jwksUri, { at: now, keys: list });
  return list;
}

const ALGS: Record<string, { hash: string; kind: 'rsa' | 'pss' | 'ec' }> = {
  RS256: { hash: 'sha256', kind: 'rsa' }, RS384: { hash: 'sha384', kind: 'rsa' }, RS512: { hash: 'sha512', kind: 'rsa' },
  PS256: { hash: 'sha256', kind: 'pss' }, PS384: { hash: 'sha384', kind: 'pss' }, PS512: { hash: 'sha512', kind: 'pss' },
  ES256: { hash: 'sha256', kind: 'ec' }, ES384: { hash: 'sha384', kind: 'ec' }, ES512: { hash: 'sha512', kind: 'ec' },
};

/** The ID token's claims after checking its signature, issuer, audience, expiry and nonce. */
export async function verifyIdToken(idToken: string, d: Discovery, c: OidcConfig, nonce: string, now = Date.now()): Promise<Record<string, unknown>> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('The ID token is not a JWT');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { alg?: string; kid?: string };
  const alg = ALGS[header.alg ?? ''];
  if (!alg) throw new Error(`Unsupported ID token algorithm ${header.alg}`);
  const data = Buffer.from(parts[0] + '.' + parts[1]), sig = Buffer.from(parts[2], 'base64url');
  const check = (list: (JsonWebKey & { kid?: string })[]) => {
    for (const jwk of list.filter((k) => !header.kid || k.kid === header.kid)) {
      try {
        const key = createPublicKey({ key: jwk, format: 'jwk' });
        const ok = alg.kind === 'pss'
          ? verifySig(alg.hash, data, { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST }, sig)
          : alg.kind === 'ec' ? verifySig(alg.hash, data, { key, dsaEncoding: 'ieee-p1363' }, sig) : verifySig(alg.hash, data, key, sig);
        if (ok) return true;
      } catch { /* wrong key type, try the next */ }
    }
    return false;
  };
  // keys rotate: one refresh when the kid is not known yet
  if (!check(await keys(d.jwks_uri, false, now)) && !check(await keys(d.jwks_uri, true, now))) throw new Error('The ID token signature does not match the provider\'s keys');
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (String(claims.iss ?? '').replace(/\/+$/, '') !== d.issuer.replace(/\/+$/, '')) throw new Error('The ID token comes from another issuer');
  if (!aud.includes(c.clientId)) throw new Error('The ID token is for another application');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < now - 60_000) throw new Error('The ID token has expired');
  if (claims.nonce !== nonce) throw new Error('The ID token does not belong to this sign-in');
  return claims;
}

export async function exchangeCode(d: Discovery, c: OidcConfig, code: string, redirectUri: string, verifier: string, nonce: string, now = Date.now()): Promise<Record<string, unknown>> {
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: c.clientId, code_verifier: verifier });
  if (c.clientSecret) body.set('client_secret', c.clientSecret);
  const tok = await getJson(d.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  if (typeof tok.id_token !== 'string') throw new Error('The provider sent no ID token (is "openid" in the scopes?)');
  return verifyIdToken(tok.id_token, d, c, nonce, now);
}

/** email: `email`, else an address-looking `preferred_username` / `upn` (Entra ID, Keycloak) */
export function claimsOf(raw: Record<string, unknown>, groupsClaim = 'groups'): OidcClaims {
  const looks = (v: unknown) => (typeof v === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v.toLowerCase() : null);
  const email = looks(raw.email) ?? looks(raw.preferred_username) ?? looks(raw.upn);
  const g = raw[groupsClaim] ?? raw.groups ?? raw.roles;
  const groups = Array.isArray(g) ? g.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/^\//, '')) : typeof g === 'string' ? [g] : [];
  const name = [raw.name, [raw.given_name, raw.family_name].filter(Boolean).join(' '), raw.preferred_username].find((x) => typeof x === 'string' && x.trim()) as string | undefined;
  return { sub: String(raw.sub ?? ''), iss: String(raw.iss ?? ''), email, emailVerified: raw.email_verified !== false, name: (name ?? email ?? 'User').slice(0, 60), groups, raw };
}
