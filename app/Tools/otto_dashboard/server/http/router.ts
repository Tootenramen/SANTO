import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export class HttpError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) { super(message); this.status = status; this.code = code; this.details = details; }
}

export interface Ctx {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  body: unknown;
  query: URLSearchParams;
}

type Handler = (ctx: Ctx) => unknown | Promise<unknown>;
interface Route { method: string; re: RegExp; keys: string[]; handler: Handler }

export class Router {
  private routes: Route[] = [];
  add(method: string, pattern: string, handler: Handler): void {
    const keys: string[] = [];
    const re = new RegExp('^' + pattern.replace(/:([a-zA-Z_]+)(\*)?/g, (_m, k: string, star?: string) => { keys.push(k); return star ? '(.+)' : '([^/]+)'; }) + '/?$');
    this.routes.push({ method, re, keys, handler });
  }
  get(p: string, h: Handler) { this.add('GET', p, h); }
  post(p: string, h: Handler) { this.add('POST', p, h); }
  put(p: string, h: Handler) { this.add('PUT', p, h); }
  patch(p: string, h: Handler) { this.add('PATCH', p, h); }
  delete(p: string, h: Handler) { this.add('DELETE', p, h); }

  match(method: string, path: string): { handler: Handler; params: Record<string, string> } | null {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(path);
      if (!m) continue;
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { handler: r.handler, params };
    }
    return null;
  }
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(400, 'validation_failed', 'Request failed validation', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return r.data;
}

// ---------------------------------------------------------------- security

export const CSRF_TOKEN = randomBytes(24).toString('hex');

/**
 * Browser-origin defences for a localhost service:
 *  - Host must be exactly 127.0.0.1:<port> or localhost:<port>  (defeats DNS rebinding)
 *  - state-changing requests need a matching Origin (if sent) AND the per-process CSRF header
 *    (a cross-site page cannot read /api/bootstrap, so it cannot learn the token)
 */
export function checkRequest(req: IncomingMessage, port: number, skipCsrf = false): void {
  const host = (req.headers.host || '').toLowerCase();
  const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  const devHosts = process.env.OTTO_MC_DEV ? ['127.0.0.1:4718', 'localhost:4718'] : [];
  if (![...allowedHosts, ...devHosts].includes(host)) throw new HttpError(421, 'bad_host', 'Host header not allowed');
  const origin = req.headers.origin;
  const method = (req.method || 'GET').toUpperCase();
  if (origin) {
    const ok = [...allowedHosts, ...devHosts].some((h) => origin === `http://${h}`);
    if (!ok) throw new HttpError(403, 'bad_origin', 'Cross-origin request refused');
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !skipCsrf) {
    const tok = String(req.headers['x-project-csrf'] || '');
    const a = Buffer.from(tok);
    const b = Buffer.from(CSRF_TOKEN);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(403, 'csrf', 'Missing or invalid CSRF token');
    const fetchSite = req.headers['sec-fetch-site'];
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') throw new HttpError(403, 'cross_site', 'Cross-site request refused');
  }
}

export function securityHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
}

export async function readBody(req: IncomingMessage, limit = 2 * 1024 * 1024): Promise<unknown> {
  const method = (req.method || 'GET').toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS', 'DELETE'].includes(method)) return undefined;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new HttpError(413, 'too_large', 'Request body too large');
    chunks.push(c as Buffer);
  }
  if (!size) return undefined;
  const ct = String(req.headers['content-type'] || '');
  if (!ct.includes('application/json')) throw new HttpError(415, 'json_only', 'Only application/json bodies are accepted');
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'bad_json', 'Body is not valid JSON'); }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(s);
}
