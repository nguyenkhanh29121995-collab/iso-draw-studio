/** Minimal router + helpers on node:http (no framework, so the server has two runtime deps: pg and ioredis). */
import { gzipSync, createGzip } from 'node:zlib';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';

export class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  method: string;
  path: string;
  query: URLSearchParams;
  params: Record<string, string>;
  ip: string;
  cookies: Record<string, string>;
  body: <T = unknown>() => Promise<T>;
  /** the raw request body (form posts: SAML ACS) */
  text?: () => Promise<string>;
  /** filled by the auth middleware */
  userId?: string;
  /** v1.38: the request came with a personal MCP token (Authorization: Bearer imcp_…): its id */
  mcpTokenId?: string;
  /** v1.22: the request came with an API token (Authorization: Bearer idt_…) instead of a session */
  token?: { id: string; name: string; scope: 'read' | 'admin' | 'scim' };
}
/** Non-200 or header-carrying response. */
export class Reply { constructor(readonly status: number, readonly body?: unknown, readonly headers: Record<string, string> = {}) {} }
/** v1.23: a response written as it is produced (backups): never held in memory as a whole.
 *  `gzip` compresses on the way (zlib, off the main thread). */
export class Streamed {
  constructor(readonly status: number, readonly source: AsyncIterable<string | Buffer>, readonly headers: Record<string, string> = {}, readonly gzip = false) {}
}
/** Stream a response with back-pressure; if the client goes away, the source is stopped (its finally runs). */
export async function sendStream(res: ServerResponse, s: Streamed) {
  res.writeHead(s.status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...s.headers });
  const src = Readable.from(s.source, { objectMode: false });
  if (s.gzip) await pipeline(src, createGzip({ level: 6 }), res);
  else await pipeline(src, res);
}

export type Handler = (c: Ctx) => Promise<unknown> | unknown;

interface Route { method: string; re: RegExp; keys: string[]; h: Handler }

export class Router {
  private routes: Route[] = [];
  add(method: string, pattern: string, h: Handler) {
    const keys: string[] = [];
    const re = new RegExp('^' + pattern.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    this.routes.push({ method, re, keys, h });
    return this;
  }
  get(p: string, h: Handler) { return this.add('GET', p, h); }
  post(p: string, h: Handler) { return this.add('POST', p, h); }
  put(p: string, h: Handler) { return this.add('PUT', p, h); }
  delete(p: string, h: Handler) { return this.add('DELETE', p, h); }
  match(method: string, path: string): { h: Handler; params: Record<string, string> } | 'method' | null {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.re.exec(path); if (!m) continue;
      pathMatched = true;
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      return { h: r.h, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
    }
    return pathMatched ? 'method' : null;
  }
}

export function parseCookies(h?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
  return out;
}

/** A request body up to `limit` bytes, received within `timeoutMs` (the server's own request timeout is
 *  off so that a large backup can be uploaded to its route; every other body is held to this). */
export function readBody(req: IncomingMessage, limit: number, timeoutMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks: Buffer[] = [];
    const timer = setTimeout(() => { reject(new HttpError(408, 'The request took too long to arrive')); req.destroy(); }, timeoutMs);
    timer.unref?.();
    req.on('data', (c: Buffer) => { size += c.length; if (size > limit) { clearTimeout(timer); reject(new HttpError(413, 'Request body too large')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
}

export function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) {
  if (res.headersSent) return;
  const isJson = body !== undefined && typeof body !== 'string' && !Buffer.isBuffer(body);
  let payload: string | Buffer = body === undefined ? '' : isJson ? JSON.stringify(body) : (body as string | Buffer);
  // diagrams are very repetitive JSON / binary: gzip anything sizeable the browser accepts gzipped
  const accepts = String((res as ServerResponse & { req?: IncomingMessage }).req?.headers['accept-encoding'] ?? '');
  const extra: Record<string, string> = {};
  if (payload.length > 1400 && /\bgzip\b/.test(accepts) && !headers['Content-Encoding'] && status !== 204 && status !== 304) {
    payload = gzipSync(payload, { level: 5 });
    extra['Content-Encoding'] = 'gzip'; extra.Vary = 'Accept-Encoding';
  }
  res.writeHead(status, { ...(isJson ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers, ...extra });
  res.end(payload);
}
