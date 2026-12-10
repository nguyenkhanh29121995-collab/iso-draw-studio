import { defaultConfig, type AppConfig } from './app.js';

const bool = (v: string | undefined, d: boolean) => (v == null || v === '' ? d : /^(1|true|yes)$/i.test(v));
const int = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

export interface ServerEnv { port: number; host: string; databaseUrl?: string; redisUrl?: string; store: 'postgres' | 'memory'; cache: 'redis' | 'memory'; app: AppConfig }

export function loadEnv(env = process.env): ServerEnv {
  const store = env.STORE === 'memory' || !env.DATABASE_URL ? 'memory' : 'postgres';
  const aiKey = env.AI_API_KEY || env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY || '';
  const aiProvider = (env.AI_PROVIDER === 'openai' || env.AI_PROVIDER === 'anthropic') ? env.AI_PROVIDER : (env.OPENAI_API_KEY && !env.ANTHROPIC_API_KEY ? 'openai' : 'anthropic');
  const ai = aiKey ? { provider: aiProvider as 'anthropic' | 'openai', apiKey: aiKey, model: env.AI_MODEL || undefined, baseUrl: env.AI_BASE_URL || undefined } : undefined;
  const oauthClient = (id?: string, secret?: string) => (id && secret ? { clientId: id, clientSecret: secret } : undefined);
  const oauth = {
    ...(oauthClient(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET) ? { google: oauthClient(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET)! } : {}),
    ...(oauthClient(env.FACEBOOK_CLIENT_ID, env.FACEBOOK_CLIENT_SECRET) ? { facebook: oauthClient(env.FACEBOOK_CLIENT_ID, env.FACEBOOK_CLIENT_SECRET)! } : {}),
    ...(oauthClient(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET) ? { github: oauthClient(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET)! } : {})
  };
  const cache = env.CACHE === 'memory' || !env.REDIS_URL ? 'memory' : 'redis';
  return {
    port: int(env.PORT, 8787), host: env.HOST ?? '0.0.0.0', databaseUrl: env.DATABASE_URL, redisUrl: env.REDIS_URL, store, cache,
    app: defaultConfig({
      allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      cookieSecure: bool(env.COOKIE_SECURE, env.NODE_ENV === 'production'),
      sessionDays: int(env.SESSION_DAYS, 30), autoVersionMinutes: int(env.AUTO_VERSION_MINUTES, 10), keepVersions: int(env.KEEP_VERSIONS, 100), trashDays: int(env.TRASH_DAYS, 30),
      maxBodyBytes: int(env.MAX_BODY_MB, 15) * 1024 * 1024, publicUrl: (env.PUBLIC_URL ?? '').replace(/\/$/, ''), staticDir: env.STATIC_DIR || undefined, trustProxy: bool(env.TRUST_PROXY, false), oauth, smtpUrl: env.SMTP_URL || undefined, mailFrom: env.MAIL_FROM || undefined, adminEmails: (env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean), ai, metricsToken: env.METRICS_TOKEN || undefined, secretsKey: env.SECRETS_KEY || undefined, adminIpsOff: bool(env.ADMIN_IPS_OFF, false), backupDir: env.BACKUP_DIR || undefined, disableCsp: bool(env.DISABLE_CSP, false)
    })
  };
}
