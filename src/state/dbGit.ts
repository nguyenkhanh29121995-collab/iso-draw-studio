/**
 * A database page's code kept in a .dbml file of a GitHub or GitLab repository: pull the file into
 * the page, push the page's code back as a commit. The browser talks to the Git host's REST API
 * directly with the user's access token; the token stays in this browser (session storage, or
 * local storage when the user asks) and never goes into the document or to the editor's server.
 * A push states the version it was based on, so a file changed by someone else is not overwritten.
 */
import type { DbGitLink } from '../core/types';

type Fetch = typeof fetch;
export class GitError extends Error { constructor(message: string, readonly status = 0, readonly conflict = false) { super(message); } }

const utf8ToB64 = (s: string) => { const bytes = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(bin); };
const b64ToUtf8 = (b: string) => { const bin = atob(b.replace(/\s+/g, '')); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return new TextDecoder().decode(bytes); };

/** a short hash of the code, to tell whether it changed since the last sync */
export function codeHash(text: string) { let h = 2166136261; for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ':' + text.length; }

const host = (l: DbGitLink) => (l.baseUrl?.replace(/\/+$/, '') || (l.provider === 'github' ? 'https://github.com' : 'https://gitlab.com'));
const apiBase = (l: DbGitLink) => {
  const b = l.baseUrl?.replace(/\/+$/, '');
  if (l.provider === 'github') return b && !/^https:\/\/(www\.)?github\.com$/.test(b) ? `${b}/api/v3` : 'https://api.github.com';
  return `${b || 'https://gitlab.com'}/api/v4`;
};
/** where the file can be seen in the browser */
export function webUrl(l: DbGitLink) {
  return l.provider === 'github' ? `${host(l)}/${l.repo}/blob/${encodeURIComponent(l.branch)}/${l.path.split('/').map(encodeURIComponent).join('/')}`
    : `${host(l)}/${l.repo}/-/blob/${encodeURIComponent(l.branch)}/${l.path.split('/').map(encodeURIComponent).join('/')}`;
}

/** The admin may limit Git sync to the company's own hosts ("gitlab.mybank.vn github.com"); a listed
 *  host also allows its sub-domains. An empty list allows any host. */
export function gitHostOf(l: Pick<DbGitLink, 'provider' | 'baseUrl'>): string {
  try { return new URL(host(l as DbGitLink)).host.toLowerCase(); } catch { return ''; }
}
export function hostAllowed(l: Pick<DbGitLink, 'provider' | 'baseUrl'>, hosts: readonly string[]): boolean {
  if (!hosts.length) return true;
  const h = gitHostOf(l), bare = h.replace(/:\d+$/, '');
  return !!h && hosts.some((x) => h === x || bare === x || h.endsWith('.' + x) || bare.endsWith('.' + x));
}
export function checkHost(l: DbGitLink, hosts: readonly string[]) {
  if (!hostAllowed(l, hosts)) throw new GitError(`${gitHostOf(l) || 'This host'} is not one of the Git hosts your administrator allows (${hosts.join(', ')})`, 0);
}

/* ---------------------------------------------------------------- tokens */
const TOKEN_KEY = (l: DbGitLink) => `isodraw.gitToken.${l.provider}.${new URL(host(l)).host}`;
export function readToken(l: DbGitLink): string { try { return sessionStorage.getItem(TOKEN_KEY(l)) ?? localStorage.getItem(TOKEN_KEY(l)) ?? ''; } catch { return ''; } }
/** remember: keep it in this browser after it closes (local storage) instead of this tab's session */
export function saveToken(l: DbGitLink, token: string, remember: boolean) {
  try {
    sessionStorage.removeItem(TOKEN_KEY(l)); localStorage.removeItem(TOKEN_KEY(l));
    if (token) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY(l), token);
  } catch { /* storage blocked: the token lives as long as the dialog */ }
}
export function tokenRemembered(l: DbGitLink) { try { return !!localStorage.getItem(TOKEN_KEY(l)); } catch { return false; } }

/* ---------------------------------------------------------------- API */
async function call(f: Fetch, url: string, init: RequestInit, l: DbGitLink, token: string) {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> ?? {}) };
  if (l.provider === 'github') { headers.Accept = 'application/vnd.github+json'; if (token) headers.Authorization = `Bearer ${token}`; }
  else if (token) headers['PRIVATE-TOKEN'] = token;
  let res: Response;
  try { res = await f(url, { ...init, headers }); }
  catch { throw new GitError(`Cannot reach ${new URL(url).host} — check the address and your network (self-hosted GitLab must allow requests from this site)`); }
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try { body = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  return { res, body };
}
const why = (status: number, body: Record<string, unknown>) => {
  const msg = String(body.message ?? body.error ?? '').trim();
  if (status === 401) return 'The token was refused — check that it is valid and not expired';
  if (status === 403) return `No permission${msg ? `: ${msg}` : ''} — the token needs read (pull) or write (push) access to the repository's contents`;
  if (status === 404) return 'Not found — check the repository, branch and file path (a private repository needs a token)';
  return msg || `The Git host answered ${status}`;
};

export async function gitPull(l: DbGitLink, token: string, f: Fetch = fetch): Promise<{ text: string; sha: string }> {
  if (l.provider === 'github') {
    const url = `${apiBase(l)}/repos/${l.repo}/contents/${l.path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(l.branch)}`;
    const { res, body } = await call(f, url, { method: 'GET' }, l, token);
    if (!res.ok) throw new GitError(why(res.status, body), res.status);
    if (Array.isArray(body) || body.type === 'dir') throw new GitError('That path is a folder — give the path of the .dbml file');
    return { text: b64ToUtf8(String(body.content ?? '')), sha: String(body.sha ?? '') };
  }
  const url = `${apiBase(l)}/projects/${encodeURIComponent(l.repo)}/repository/files/${encodeURIComponent(l.path)}?ref=${encodeURIComponent(l.branch)}`;
  const { res, body } = await call(f, url, { method: 'GET' }, l, token);
  if (!res.ok) throw new GitError(why(res.status, body), res.status);
  return { text: b64ToUtf8(String(body.content ?? '')), sha: String(body.last_commit_id ?? body.blob_id ?? '') };
}

/** Commit `text` to the file. `base`: the version the code was pulled from (undefined: the file is new). */
export async function gitPush(l: DbGitLink, token: string, text: string, message: string, base: string | undefined, f: Fetch = fetch): Promise<{ sha: string }> {
  if (!token) throw new GitError('Pushing needs an access token with write access');
  if (l.provider === 'github') {
    const url = `${apiBase(l)}/repos/${l.repo}/contents/${l.path.split('/').map(encodeURIComponent).join('/')}`;
    // the file's version now: a push over someone else's change is refused
    let current: string | undefined;
    const head = await call(f, `${url}?ref=${encodeURIComponent(l.branch)}`, { method: 'GET' }, l, token);
    if (head.res.ok) current = String(head.body.sha ?? '');
    else if (head.res.status !== 404) throw new GitError(why(head.res.status, head.body), head.res.status);
    if (current && base !== current) throw new GitError('The file changed in the repository since your last pull — pull first, then push', 409, true);
    const { res, body } = await call(f, url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, content: utf8ToB64(text), branch: l.branch, ...(current ? { sha: current } : {}) }) }, l, token);
    if (res.status === 409 || res.status === 422 && /sha/i.test(String(body.message))) throw new GitError('The file changed in the repository since your last pull — pull first, then push', 409, true);
    if (!res.ok) throw new GitError(why(res.status, body), res.status);
    return { sha: String((body.content as Record<string, unknown> | undefined)?.sha ?? '') };
  }
  const url = `${apiBase(l)}/projects/${encodeURIComponent(l.repo)}/repository/files/${encodeURIComponent(l.path)}`;
  const exists = !!base;
  const payload = { branch: l.branch, content: text, encoding: 'text', commit_message: message, ...(exists ? { last_commit_id: base } : {}) };
  const { res, body } = await call(f, url, { method: exists ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }, l, token);
  if (!res.ok) {
    const msg = String(body.message ?? '');
    if (res.status === 400 && /changed since|last_commit_id|already exists/i.test(msg)) throw new GitError('The file changed in the repository since your last pull — pull first, then push', 409, true);
    throw new GitError(why(res.status, body), res.status);
  }
  // GitLab does not answer with the commit: read the file's last commit
  const after = await gitPull(l, token, f);
  return { sha: after.sha };
}

/** Parse what the user pastes: a repository or file URL, or owner/name. */
export function parseGitUrl(input: string): Partial<DbGitLink> | undefined {
  const s = input.trim();
  let m = /^https:\/\/(github\.com|[^/]+)\/([^/]+\/[^/]+?)(?:\.git)?\/blob\/([^/]+)\/(.+)$/.exec(s);
  if (m && !/\/-\//.test(s)) return { provider: m[1] === 'github.com' || /github/.test(m[1]) ? 'github' : 'gitlab', baseUrl: m[1] === 'github.com' ? undefined : `https://${m[1]}`, repo: m[2], branch: decodeURIComponent(m[3]), path: decodeURIComponent(m[4]) };
  m = /^https:\/\/([^/]+)\/(.+?)\/-\/blob\/([^/]+)\/(.+)$/.exec(s);
  if (m) return { provider: 'gitlab', baseUrl: m[1] === 'gitlab.com' ? undefined : `https://${m[1]}`, repo: m[2], branch: decodeURIComponent(m[3]), path: decodeURIComponent(m[4]) };
  m = /^https:\/\/(github\.com|gitlab\.com|[^/]+)\/(.+?)(?:\.git)?\/?$/.exec(s);
  if (m) return { provider: m[1] === 'github.com' ? 'github' : m[1] === 'gitlab.com' ? 'gitlab' : undefined, baseUrl: /^(github|gitlab)\.com$/.test(m[1]) ? undefined : `https://${m[1]}`, repo: m[2] };
  return undefined;
}
