// PAR-10 multi-tenancy, security lane: the isolation primitive. Design (docs/security/TENANCY.md): a tenant is a whole app
// instance with its OWN data dir: own SQLite file, own master key (so its secrets and receipts are sealed under a key no other
// tenant's process state ever touches), own audit chain, own users and tokens. Nothing is filtered by a tenant_id column, so
// there is no query that can forget the filter. Shared: code, the read-only packs and templates directories.
// This module owns the three places a tenant boundary is decided:
//   1. ids: strict, lowercase, reserved words refused (an id is a path segment and a directory name);
//   2. storage: the tenant's dir is resolved under <root>/tenants/<id> and must stay there (no traversal, no symlink escape);
//   3. routing: `/t/<id>/<rest>` is split strictly; an unknown tenant answers exactly like an unknown hook (no enumeration).
// Wiring (core): main.ts builds a TenantHost whose factory calls createApp({ dataDir }), and the ingress/admin listeners
// dispatch through `route()`. Single-tenant installs keep working: with no `/t/` prefix the request goes to the default tenant.
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

export const TENANT_ID_RE = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/;
export const RESERVED_TENANT_IDS = new Set(["api", "hook", "hooks", "t", "admin", "default", "system", "static", "assets", "fonts", "tenants", "root", "null", "undefined"]);
export const MAX_TENANTS = 500;
/** Key material in a data dir (secrets.ts master key, auditexport.ts signing key): destroyed first on offboarding. */
export const KEY_FILES = ["master.key", "audit_ed25519.pem"];

export class TenantError extends Error {
  code: "invalid" | "reserved" | "escape" | "limit" | "not_found" | "leftover" | "incomplete";
  constructor(code: TenantError["code"], message: string) { super(message); this.code = code; }
}

export function checkTenantId(id: unknown): string {
  if (typeof id !== "string" || !TENANT_ID_RE.test(id) || id.includes("--")) throw new TenantError("invalid", "tenant id must be 3-32 chars of [a-z0-9-], start with a letter, no '--'");
  if (RESERVED_TENANT_IDS.has(id)) throw new TenantError("reserved", `tenant id "${id}" is reserved`);
  return id;
}

/** The tenant's data dir, guaranteed to be a direct child of <root>/tenants, also after resolving symlinks. */
export function tenantDir(root: string, id: string): string {
  const base = resolve(root, "tenants");
  const dir = resolve(base, checkTenantId(id));
  if (!dir.startsWith(base + sep) || dir.slice(base.length + 1).includes(sep)) throw new TenantError("escape", "tenant dir escapes the tenants root");
  if (existsSync(dir)) {
    const real = realpathSync(dir), realBase = realpathSync(base);
    if (real !== join(realBase, id)) throw new TenantError("escape", "tenant dir is a link out of the tenants root");
  }
  return dir;
}

/** What a listener answers when `route()` is null: byte-identical to ingress's unknown-hook answer (no tenant enumeration). */
export const NOT_FOUND = { status: 404, headers: { "content-type": "application/json", "x-content-type-options": "nosniff", "cache-control": "no-store" }, body: JSON.stringify({ error: "not_found" }) };

export type Split = { tenant: string | null; rest: string };
/**
 * `/t/<id>/<rest>` -> { tenant: id, rest: "/<rest>" }; any other path -> { tenant: null, rest: path } (the default tenant).
 * Returns null (answer 404) for anything ambiguous: a bad or reserved id, an encoded separator or dot segment anywhere in the
 * path, a backslash, or `//`. Query strings are kept on `rest` untouched.
 */
export function splitTenantPath(url: string): Split | null {
  const q = url.indexOf("?");
  const path = q < 0 ? url : url.slice(0, q), query = q < 0 ? "" : url.slice(q);
  if (!path.startsWith("/") || path.includes("//") || path.includes("\\") || /%(2f|5c|2e)/i.test(path)) return null;
  if (path.split("/").some((s) => s === "." || s === "..")) return null;
  if (path !== "/t" && !path.startsWith("/t/")) return { tenant: null, rest: url };
  const m = /^\/t\/([^/]+)(\/.*)?$/.exec(path);
  if (!m) return null;
  try { checkTenantId(m[1]); } catch { return null; }
  return { tenant: m[1]!, rest: (m[2] ?? "/") + query };
}

/**
 * Holds one app per tenant, created on first use from the tenant's own dir. `route()` is the only lookup the listeners use:
 * it returns the app and the path to hand it, or null, and null is the SAME answer for an unknown tenant, a malformed path,
 * and (inside the app) an unknown hook, so a caller cannot tell which tenants exist.
 */
export class TenantHost<A> {
  root: string; factory: (dataDir: string, tenant: string) => A; defaultTenant: string | null;
  private apps = new Map<string, A>();
  constructor(o: { root: string; factory: (dataDir: string, tenant: string) => A; defaultTenant?: string | null }) {
    this.root = o.root; this.factory = o.factory; this.defaultTenant = o.defaultTenant === undefined ? null : o.defaultTenant;
    mkdirSync(join(this.root, "tenants"), { recursive: true });
  }

  /** Ids of provisioned tenants (a dir with a provisioned marker). */
  list(): string[] {
    return readdirSync(join(this.root, "tenants"), { withFileTypes: true })
      .filter((d) => d.isDirectory() && TENANT_ID_RE.test(d.name) && !RESERVED_TENANT_IDS.has(d.name) && existsSync(join(this.root, "tenants", d.name, ".tenant")))
      .map((d) => d.name).sort();
  }

  /** Creates the tenant's dir (operator action; the caller audits it). Idempotent. */
  provision(id: string): string {
    const dir = tenantDir(this.root, id);
    if (!existsSync(join(dir, ".tenant"))) {
      // Files without a marker are what an unfinished shred leaves: a new tenant under that id would open the old one's database.
      if (existsSync(dir) && readdirSync(dir).length) throw new TenantError("leftover", `tenants/${id} holds files but is not a tenant (a removal that did not finish?): run shred ${id} first`);
      if (this.list().length >= MAX_TENANTS) throw new TenantError("limit", `at most ${MAX_TENANTS} tenants`);
    }
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, ".tenant"), JSON.stringify({ id }), { flag: "a" });
    return dir;
  }

  /** The app of a provisioned tenant; never creates one implicitly (an unknown id must not mint a data dir). */
  get(id: string): A | undefined {
    const dir = tenantDir(this.root, id);
    if (!existsSync(join(dir, ".tenant"))) return undefined;
    let a = this.apps.get(id);
    if (!a) { a = this.factory(dir, id); this.apps.set(id, a); }
    return a;
  }

  route(url: string): { tenant: string; app: A; rest: string } | null {
    const s = splitTenantPath(url);
    if (!s) return null;
    const id = s.tenant ?? this.defaultTenant;
    if (!id) return null;
    let app: A | undefined;
    try { app = this.get(id); } catch { return null; }
    return app ? { tenant: id, app, rest: s.rest } : null;
  }

  /**
   * Offboarding: the marker goes first (from then on the tenant is not listed or served), then the key files, so what was
   * sealed under them cannot be opened, then the rest of the dir. Events, cases and the audit are NOT sealed: only removing
   * the files removes them. So a removal that stops partway says so, and running it again finishes it (it asks for the
   * folder, not the marker). The caller must have closed the tenant's app (`close` is called if given).
   */
  shred(id: string, close?: (app: A) => void): void {
    const dir = tenantDir(this.root, id);
    if (!existsSync(dir)) throw new TenantError("not_found", `no tenant ${id}`);
    const app = this.apps.get(id);
    if (app && close) close(app);
    this.apps.delete(id);
    try {
      for (const f of [".tenant", ...KEY_FILES]) rmSync(join(dir, f), { force: true });
      rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      throw new TenantError("incomplete", `tenant ${id} is NOT fully removed (${(e as NodeJS.ErrnoException).code ?? "error"}): what is left in ${dir} may still hold its events and cases in readable form. Stop the server, then run shred ${id} again`);
    }
  }
}
