// PAR-10 wiring (core): dispatches ingress and admin requests to the right tenant app through security's TenantHost.
// Design and boundary: docs/security/TENANCY.md. A request under `/t/<id>/...` goes to that tenant's own app (own DB, key, audit
// chain, users, api.token); any other path goes to the default app (the data dir itself), so single-tenant installs are unchanged.
// Anything ambiguous, unknown or unprovisioned answers the one NOT_FOUND. A bearer is only ever checked against the routed
// tenant's own users and token, never tried against several tenants.
import type http from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { NOT_FOUND, splitTenantPath, TenantHost } from "./security/tenancy.ts";

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> | void;
export type TenantParts = {
  ingress: { handle: (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void> };
  tick: () => unknown;
  engine: { recover: () => { resumed: unknown[]; interrupted: unknown[] } };
  setPublicUrl: (u: string) => void;
};

export function tenantToken(dataDir: string): string {
  const p = join(dataDir, "api.token");
  if (!existsSync(p)) writeFileSync(p, randomBytes(24).toString("hex"), { mode: 0o600 });
  return readFileSync(p, "utf8").trim();
}

export function makeTenantRuntime<A extends TenantParts>(o: {
  dataDir: string;
  ingressBase: string;
  defaultApp: A;
  create: (dataDir: string) => A;
  /** `ingressBase` is THIS tenant's (".../t/<id>"): the admin's /api/info must not point hook URLs at the default install. */
  makeAdmin: (app: A, token: string, dataDir: string, ingressBase: string) => Handler;
  defaultAdmin: Handler;
}) {
  type T = { app: A; admin: Handler };
  const loaded = new Map<string, T>();
  const host = new TenantHost<T>({
    root: o.dataDir,
    factory: (dir, id) => {
      const app = o.create(dir);
      app.engine.recover();
      const base = `${o.ingressBase}/t/${id}`;
      app.setPublicUrl(base);
      const t = { app, admin: o.makeAdmin(app, tenantToken(dir), dir, base) };
      loaded.set(id, t);
      return t;
    },
  });
  const notFound = (res: http.ServerResponse) => { res.writeHead(NOT_FOUND.status, NOT_FOUND.headers); res.end(NOT_FOUND.body); };
  const crash = (res: http.ServerResponse) => () => { if (!res.headersSent) res.writeHead(500); res.end(); };

  /** Resumes every provisioned tenant's parked runs at boot (a tenant is otherwise only built on its first request). */
  const loadAll = () => host.list().map((id) => host.get(id)).filter(Boolean).length;

  const ingress: http.RequestListener = (req, res) => {
    const s = splitTenantPath(req.url ?? "/");
    if (!s) return notFound(res);
    if (s.tenant === null) return void o.defaultApp.ingress.handle(req, res).catch(crash(res));
    const r = host.route(req.url ?? "/");
    if (!r) return notFound(res);
    req.url = r.rest;
    r.app.app.ingress.handle(req, res).catch(crash(res));
  };

  const admin: http.RequestListener = (req, res) => {
    const s = splitTenantPath(req.url ?? "/");
    if (!s) return notFound(res);
    if (s.tenant === null) return void Promise.resolve(o.defaultAdmin(req, res)).catch(crash(res));
    const r = host.route(req.url ?? "/");
    if (!r) return notFound(res);
    req.url = r.rest;
    Promise.resolve(r.app.admin(req, res)).catch(crash(res));
  };

  /** One scheduler beat for every loaded tenant; one tenant's failure never stops the others. */
  const tick = () => { for (const t of loaded.values()) { try { t.app.tick(); } catch { /* isolated */ } } };

  return { host, ingress, admin, tick, loadAll, loaded };
}
