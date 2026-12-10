/** OAuth 2.0 sign-in (authorization-code flow) for Google, Facebook and GitHub.
 * No SDKs: plain fetch against each provider's token + profile endpoints.
 * Endpoints can be overridden per provider (used by tests to point at a fake provider). */

export type OAuthProviderName = 'google' | 'facebook' | 'github';

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
  /** test/debug overrides; production uses the provider defaults below */
  authUrl?: string;
  tokenUrl?: string;
  userUrl?: string;
  emailsUrl?: string; // GitHub only
}

export interface OAuthProfile { subject: string; email: string | null; emailVerified: boolean; name: string }

const DEFAULTS: Record<OAuthProviderName, { authUrl: string; tokenUrl: string; userUrl: string; emailsUrl?: string; scope: string }> = {
  google: {
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    userUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid email profile'
  },
  facebook: {
    authUrl: 'https://www.facebook.com/v19.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v19.0/oauth/access_token',
    userUrl: 'https://graph.facebook.com/v19.0/me?fields=id,name,email',
    scope: 'email public_profile'
  },
  github: {
    authUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    userUrl: 'https://api.github.com/user',
    emailsUrl: 'https://api.github.com/user/emails',
    scope: 'read:user user:email'
  }
};

export const isOAuthProvider = (p: string): p is OAuthProviderName => p === 'google' || p === 'facebook' || p === 'github';

export function authorizeUrl(provider: OAuthProviderName, client: OAuthClient, redirectUri: string, state: string): string {
  const d = DEFAULTS[provider];
  const u = new URL(client.authUrl ?? d.authUrl);
  u.searchParams.set('client_id', client.clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', d.scope);
  u.searchParams.set('state', state);
  if (provider === 'google') { u.searchParams.set('access_type', 'online'); u.searchParams.set('prompt', 'select_account'); }
  return u.toString();
}

async function getJson(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(url, { ...init, headers: { Accept: 'application/json', 'User-Agent': 'iso-draw-studio', ...init?.headers } });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try { data = text ? JSON.parse(text) : {}; } catch { /* some providers answer form-encoded on errors */ }
  if (!res.ok) throw new Error(`${url.split('?')[0]} answered ${res.status}: ${String(data.error_description ?? data.error ?? text).slice(0, 200)}`);
  return data;
}

async function exchangeCode(provider: OAuthProviderName, client: OAuthClient, redirectUri: string, code: string): Promise<string> {
  const d = DEFAULTS[provider];
  const url = client.tokenUrl ?? d.tokenUrl;
  const params = new URLSearchParams({ client_id: client.clientId, client_secret: client.clientSecret, code, redirect_uri: redirectUri, grant_type: 'authorization_code' });
  const data = provider === 'facebook'
    ? await getJson(url + (url.includes('?') ? '&' : '?') + params.toString())
    : await getJson(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString() });
  const token = data.access_token;
  if (typeof token !== 'string' || !token) throw new Error('Provider returned no access token');
  return token;
}

/** Exchanges the authorization code and reads the user's profile. */
export async function fetchProfile(provider: OAuthProviderName, client: OAuthClient, redirectUri: string, code: string): Promise<OAuthProfile> {
  const token = await exchangeCode(provider, client, redirectUri, code);
  const d = DEFAULTS[provider];
  const me = await getJson(client.userUrl ?? d.userUrl, { headers: { Authorization: 'Bearer ' + token } });
  if (provider === 'google') {
    return { subject: String(me.sub ?? ''), email: typeof me.email === 'string' ? me.email : null, emailVerified: me.email_verified === true || me.email_verified === 'true', name: String(me.name ?? me.email ?? 'Google user') };
  }
  if (provider === 'facebook') {
    // Facebook only returns emails it has verified.
    return { subject: String(me.id ?? ''), email: typeof me.email === 'string' ? me.email : null, emailVerified: typeof me.email === 'string', name: String(me.name ?? 'Facebook user') };
  }
  // github
  let email = typeof me.email === 'string' && me.email ? me.email : null;
  let verified = email !== null; // the public profile email is one the user chose to show
  if (!email) {
    try {
      const list = await getJson(client.emailsUrl ?? d.emailsUrl!, { headers: { Authorization: 'Bearer ' + token } }) as unknown as { email?: string; primary?: boolean; verified?: boolean }[];
      const rows = Array.isArray(list) ? list : [];
      const primary = rows.find((e) => e.primary && e.verified) ?? rows.find((e) => e.verified);
      if (primary?.email) { email = primary.email; verified = true; }
    } catch { /* fine — fall back to a placeholder address below */ }
  }
  return { subject: String(me.id ?? ''), email, emailVerified: verified, name: String(me.name ?? me.login ?? 'GitHub user') };
}
