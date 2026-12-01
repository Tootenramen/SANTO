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
  engine: { recover: () => { resumed: unknown[]; interrupted: unknown[] }; halt: () => void };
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
  type T = { app: A; admin: Handler; id: string; dir: string; token: string; gone?: boolean };
  const loaded = new Map<string, T>();
  const host = new TenantHost<T>({
    root: o.dataDir,
    factory: (dir, id) => {
      const app = o.create(dir);
      app.engine.recover();
      const base = `${o.ingressBase}/t/${id}`;
      app.setPublicUrl(base);
      const token = tenantToken(dir);
      const t: T = { app, admin: o.makeAdmin(app, token, dir, base), id, dir, token };
      loaded.set(id, t);
      return t;
    },
  });
  /** Is the app in memory still this tenant's? Offboarding is another process: without this look, a removed tenant's token,
   *  data, key and schedules would live on under its id, also after the id is provisioned again. Once its marker or token
   *  file is gone, or the token differs, it stays out until a restart. A file that cannot be read refuses this once only. */
  const current = (t: T): boolean => {
    if (t.gone) return false;
    try {
      if (existsSync(join(t.dir, ".tenant")) && readFileSync(join(t.dir, "api.token"), "utf8").trim() === t.token) return true;
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") return false; }
    t.gone = true;
    t.app.engine.halt(); // its queued runs would still send
    console.error(`tenant ${t.id} was removed or replaced while the server ran: it is not served until a restart`);
    return false;
  };
  const notFound = (res: http.ServerResponse) => { res.writeHead(NOT_FOUND.status, NOT_FOUND.headers); res.end(NOT_FOUND.body); };
  const crash = (res: http.ServerResponse) => () => { if (!res.headersSent) res.writeHead(500); res.end(); };

  /** Resumes every provisioned tenant's parked runs at boot (a tenant is otherwise only built on its first request). */
  const loadAll = () => host.list().map((id) => host.get(id)).filter(Boolean).length;

  const ingress: http.RequestListener = (req, res) => {
    const s = splitTenantPath(req.url ?? "/");
    if (!s) return notFound(res);
    if (s.tenant === null) return void o.defaultApp.ingress.handle(req, res).catch(crash(res));
    const r = host.route(req.url ?? "/");
    if (!r || !current(r.app)) return notFound(res);
    req.url = r.rest;
    r.app.app.ingress.handle(req, res).catch(crash(res));
  };

  const admin: http.RequestListener = (req, res) => {
    const s = splitTenantPath(req.url ?? "/");
    if (!s) return notFound(res);
    if (s.tenant === null) return void Promise.resolve(o.defaultAdmin(req, res)).catch(crash(res));
    const r = host.route(req.url ?? "/");
    if (!r || !current(r.app)) return notFound(res);
    req.url = r.rest;
    Promise.resolve(r.app.admin(req, res)).catch(crash(res));
  };

  /** One scheduler beat for every loaded tenant; one tenant's failure never stops the others. */
  const tick = () => { for (const t of loaded.values()) { try { if (current(t)) t.app.tick(); } catch { /* isolated */ } } };

  return { host, ingress, admin, tick, loadAll, loaded };
}
