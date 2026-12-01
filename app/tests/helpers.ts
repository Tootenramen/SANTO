import "../templates/own_tmp.ts"; // first: temp folders go inside one that is removed when the process ends
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createApp } from "../server/app.ts";
import type { AppOpts } from "../server/app.ts";
import { sign } from "../server/security/signature.ts";
import { makeAdmin } from "../server/http/admin.ts";

export function tmp(): string { return mkdtempSync(join(tmpdir(), "santo-")); }

// A database a test never closed keeps its file locked on Windows, so its folder could not be removed. Closed just before
// the folder goes (hence prepend). Weakly held: a test that makes thousands of apps must not keep them all alive.
const opened: WeakRef<{ close(): void }>[] = [];
process.prependListener("exit", () => { for (const ref of opened) { try { ref.deref()?.close(); } catch { /* the test closed it */ } } });

export function makeApp(o: Partial<AppOpts> = {}) {
  const app = createApp({ dataDir: tmp(), allowPrivate: true, ...o });
  opened.push(new WeakRef(app.db));
  return app;
}

export function listen(handler: http.RequestListener): Promise<{ url: string; port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, "127.0.0.1", () => {
      const port = (s.address() as AddressInfo).port;
      resolve({ url: `http://127.0.0.1:${port}`, port, close: () => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); }) });
    });
  });
}

export async function startIngress(app: ReturnType<typeof makeApp>) {
  return listen((req, res) => { app.ingress.handle(req, res).catch(() => { res.writeHead(500); res.end(); }); });
}

export async function startAdmin(app: ReturnType<typeof makeApp>, token: string) {
  let hosts: string[] = [];
  const s = await listen((req, res) => { makeAdmin(app, token, hosts)(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  return s;
}

export async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: raw });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

export function signedHeaders(secret: string, body: unknown, ts = Math.floor(Date.now() / 1000)) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return { "x-santo-signature": sign(secret, raw, ts) };
}
