// Security posture check (security lane). Reads an install (its database, environment and data directory) and reports every
// configuration that weakens the stance, each with a severity, the threat-model case it maps to and the exact fix. Read-only and
// deterministic: no network, no model. CLI: node --disable-warning=ExperimentalWarning server/security/posture.ts [data] [--ingress-host h] [--json]
// Exit code 0 = no critical/high finding, 1 = at least one, 2 = could not read the install.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { policyProblem } from "./celia/decide.ts";
import { verifyFile as verifyCelia } from "./celia/audit.ts";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Audit } from "../store/db.ts";
import { loadLocalModels, isLoopbackHost, LOCAL_SPECS } from "../ai/labase.ts";

export type Severity = "critical" | "high" | "medium" | "low";
export type Finding = { id: string; severity: Severity; title: string; detail: string; fix: string; threat: string; subjects?: string[] };
export type PostureInput = {
  db: DatabaseSync;
  env?: Record<string, string | undefined>;
  /** Address the ingress listener binds (main.ts --ingress-host). Anything but loopback counts as exposed. */
  ingressHost?: string;
  dataDir?: string;
  now?: number;
  platform?: string;
  /** A chain walk the caller already did without blocking (Audit.verifyYielding). Absent: posture walks it here, synchronously. */
  chain?: { ok: boolean; brokenAt?: number; reason?: string };
};
export type Posture = { ok: boolean; findings: Finding[]; checked: string[]; skipped: { id: string; why: string }[] };

const DAY = 86_400_000;
export const POSTURE_LIMITS = { tokenMaxLifeDays: 90, tokenStaleDays: 30, hookSecretMaxAgeDays: 180, masterKeyMaxAgeDays: 365 } as const;
const RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost", "[::1]"]);

type Step = { type?: string; do?: Step; branches?: Step[] };
/** Raw http steps anywhere in a workflow, including inside foreach.do and parallel.branches (pack actions are always allowlisted). */
function hasRawHttp(steps: Step[] | undefined): boolean {
  return (steps ?? []).some((s) => s?.type === "http" || (s?.do ? hasRawHttp([s.do]) : false) || hasRawHttp(s?.branches));
}

type Sent = Step & { url?: unknown; headers?: unknown; body?: unknown };
/** An address written with plain http:// that does not stay on this machine. */
function plainHttpElsewhere(url: unknown): boolean {
  if (typeof url !== "string" || !/^\s*http:\/\//i.test(url)) return false;
  try { return !isLoopbackHost(new URL(url.replace(/\{\{[^{}]*\}\}/g, "x").trim()).hostname.replace(/^\[|\]$/g, "")); } catch { return true; }
}
/** A request written with plain http:// to another machine, whose address, headers or body name a stored secret. Only the
 *  written scheme can be read: posture opens no secret, so an address that comes whole from one is not judged. */
function secretInClear(r: { url?: unknown; headers?: unknown; body?: unknown }): boolean {
  return plainHttpElsewhere(r.url) && /\{\{[^{}]*\bsecrets\b/.test(JSON.stringify([r.url, r.headers ?? null, r.body ?? null]));
}
/** Whether a pack's manifest (installed, else shipped) declares a credential. One that cannot be read counts as holding one. */
function packHoldsSecrets(id: string, dataDir?: string): boolean {
  if (!/^[a-z0-9_]+$/.test(id)) return true;
  for (const dir of [...(dataDir ? [join(dataDir, "installed_packs")] : []), join(import.meta.dirname, "..", "..", "packs")]) {
    try { return ((JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8")) as { secrets?: unknown[] }).secrets?.length ?? 0) > 0; } catch { /* try the next place */ }
  }
  return true;
}
function stepsSendInClear(steps: Sent[] | undefined): boolean {
  return (steps ?? []).some((s) => (s?.type === "http" && secretInClear(s)) || (s?.do ? stepsSendInClear([s.do]) : false) || stepsSendInClear(s?.branches));
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !== undefined;
}

export function posture(i: PostureInput): Posture {
  const { db } = i;
  const env = i.env ?? {};
  const now = i.now ?? Date.now();
  const findings: Finding[] = [];
  const checked: string[] = [];
  const skipped: { id: string; why: string }[] = [];
  const all = <T>(sql: string, ...p: (string | number)[]) => db.prepare(sql).all(...p) as T[];
  const exposed = !LOOPBACK.has((i.ingressHost ?? "127.0.0.1").toLowerCase());

  checked.push("audit.chain");
  const v = i.chain ?? new Audit(db).verify();
  if (!v.ok) findings.push({ id: "audit.chain_broken", severity: "critical", threat: "A9", title: "The audit chain does not verify",
    detail: `broken at seq ${v.brokenAt ?? "?"}: ${v.reason ?? "hash mismatch"}`, fix: "Treat as an incident: stop the service, preserve data/, compare with the last signed export (docs/security/OPERATIONS.md)." });

  checked.push("users");
  const users = tableExists(db, "users") ? all<{ id: string; name: string; role: string; disabled: number }>("SELECT id,name,role,disabled FROM users") : [];
  const active = users.filter((u) => !u.disabled);
  if (active.length === 0) findings.push({ id: "users.none", severity: "high", threat: "A8", title: "No user exists: the bootstrap token is still the only credential",
    detail: "Anyone who can read data/api.token has full admin, and approvals cannot be attributed to a person.",
    fix: "Open the console with the bootstrap link and create an admin user; the bootstrap token stops working once a user exists." });
  else {
    const admins = active.filter((u) => u.role === "admin");
    if (admins.length === 1) findings.push({ id: "users.single_admin", severity: "low", threat: "A8", title: "Only one active admin", subjects: admins.map((u) => u.name),
      detail: "If that account is lost, nobody can manage users, tokens or packs.", fix: "Create a second admin (break-glass) and keep its password offline." });
  }

  checked.push("approvals.separation_of_duties");
  const workflows = all<{ id: string; json: string; enabled: number }>("SELECT id,json,enabled FROM workflows").flatMap((w) => {
    try { return [{ id: w.id, enabled: !!w.enabled, def: JSON.parse(w.json) as { steps?: Step[]; egress?: { allow?: string[] }; separation_of_duties?: boolean } }]; } catch { return []; }
  }).filter((w) => w.enabled);
  const deciders = active.filter((u) => u.role === "approver" || u.role === "admin");
  const sod = workflows.filter((w) => w.def.separation_of_duties);
  if (active.length > 0 && sod.length > 0 && deciders.length < 2) findings.push({ id: "approvals.single_decider", severity: "medium", threat: "A8",
    title: "Separation-of-duties workflows have only one person who can approve", subjects: sod.map((w) => w.id),
    detail: `${deciders.length} active approver/admin user(s); if that person authored or triggered the run, its approval can never be decided.`,
    fix: "Give a second person the approver role." });

  checked.push("ingress.transport");
  const tls = !!(env.SANTO_TLS_CERT && env.SANTO_TLS_KEY);
  if (exposed && !tls) findings.push({ id: "ingress.exposed_without_tls", severity: "high", threat: "A1", title: "Ingress listens beyond loopback without TLS",
    detail: `--ingress-host ${i.ingressHost}: hook secrets, bearer tokens and event bodies cross the network in clear text.`,
    fix: "Put a TLS reverse proxy in front and bind ingress to 127.0.0.1, or set SANTO_TLS_CERT and SANTO_TLS_KEY." });

  checked.push("hooks.auth");
  const hooks = all<{ id: string; name: string; auth: string; enabled: number; created_at: number }>("SELECT id,name,auth,enabled,created_at FROM hooks").filter((h) => h.enabled);
  const open = hooks.filter((h) => h.auth === "none");
  if (open.length) findings.push({ id: "hooks.unauthenticated", severity: exposed ? "high" : "medium", threat: "A1", subjects: open.map((h) => h.id),
    title: `${open.length} enabled hook(s) accept unauthenticated events`,
    detail: `Anyone who can reach ${exposed ? "the exposed listener" : "the listener"} can start these workflows: ${open.map((h) => `${h.name} (${h.id})`).join(", ")}.`,
    fix: "Recreate the hook with a signature scheme (santo, github, slack) or bearer auth, or disable it." });

  checked.push("hooks.secret_age");
  const rotated = new Map<string, number>();
  for (const r of all<{ ts: number; data_json: string }>("SELECT ts,data_json FROM audit WHERE action='hook.secret_rotated'")) {
    try { const h = (JSON.parse(r.data_json) as { hook?: string }).hook; if (h) rotated.set(h, Math.max(rotated.get(h) ?? 0, r.ts)); } catch { /* unreadable row: verify() reports it */ }
  }
  const old = hooks.filter((h) => h.auth !== "none" && now - Math.max(h.created_at, rotated.get(h.id) ?? 0) > POSTURE_LIMITS.hookSecretMaxAgeDays * DAY);
  if (old.length) findings.push({ id: "hooks.secret_old", severity: "low", threat: "A1", subjects: old.map((h) => h.id),
    title: `${old.length} hook secret(s) older than ${POSTURE_LIMITS.hookSecretMaxAgeDays} days`, detail: "A long-lived shared secret has had more chances to leak.",
    fix: "Rotate it (Hooks -> rotate, or POST /api/hooks/<id>/rotate) and update the sender." });

  checked.push("egress.allowlist");
  if ((env.SANTO_EGRESS ?? "").toLowerCase() !== "allowlist") {
    const loose = workflows.filter((w) => hasRawHttp(w.def.steps) && !(w.def.egress?.allow?.length));
    if (loose.length) findings.push({ id: "egress.open", severity: "medium", threat: "A6", subjects: loose.map((w) => w.id),
      title: `${loose.length} enabled workflow(s) may send http to any public host`,
      detail: "Without egress.allow, an approved request (or a compromised workflow edit) can reach any public address, including an attacker's.",
      fix: "Add egress.allow with the hosts each workflow needs, or set SANTO_EGRESS=allowlist to make an allowlist mandatory." });
  }

  checked.push("egress.cleartext");
  const sources = tableExists(db, "sources") ? all<{ id: string; def_json: string }>("SELECT id,def_json FROM sources WHERE enabled=1 ORDER BY id") : [];
  // A pack builds its addresses (base_url, a login address) from the operator's config, and sends its credential to them.
  const packRows = tableExists(db, "pack_configs") ? all<{ pack_id: string; json: string }>("SELECT pack_id,json FROM pack_configs ORDER BY pack_id") : [];
  const clearSends = [
    ...workflows.filter((w) => stepsSendInClear(w.def.steps)).map((w) => w.id),
    ...sources.filter((r) => { try { return secretInClear(JSON.parse(r.def_json)); } catch { return false; } }).map((r) => r.id),
    ...packRows.filter((r) => { try { return Object.values((JSON.parse(r.json) as { config?: Record<string, unknown> }).config ?? {}).some(plainHttpElsewhere) && packHoldsSecrets(r.pack_id, i.dataDir); } catch { return false; } }).map((r) => `pack:${r.pack_id}`),
  ];
  if (clearSends.length) findings.push({ id: "egress.secret_cleartext", severity: "high", threat: "A6", subjects: clearSends,
    title: `${clearSends.length} workflow(s), poll source(s) or pack setting(s) send a stored secret over plain HTTP`,
    detail: "Anyone who can watch the network between this machine and that host can read the secret and use it.",
    fix: "Change the address to https://. If the other end has no TLS, put it behind a TLS proxy, then replace the secret." });

  checked.push("tokens");
  if (tableExists(db, "tokens")) {
    const live = all<{ id: string; name: string; user_id: string; created_at: number; expires_at: number; last_used_at: number | null }>(
      "SELECT id,name,user_id,created_at,expires_at,last_used_at FROM tokens WHERE kind='api' AND revoked_at IS NULL AND expires_at > ?", now);
    const long = live.filter((t) => t.expires_at - t.created_at > POSTURE_LIMITS.tokenMaxLifeDays * DAY);
    if (long.length) findings.push({ id: "tokens.long_lived", severity: "low", threat: "A8", subjects: long.map((t) => t.id),
      title: `${long.length} API token(s) live longer than ${POSTURE_LIMITS.tokenMaxLifeDays} days`, detail: long.map((t) => `${t.name} expires ${new Date(t.expires_at).toISOString().slice(0, 10)}`).join(", "),
      fix: "Mint shorter-lived tokens (ttl_ms) narrowed to the scopes the integration needs, then revoke these." });
    const stale = live.filter((t) => now - (t.last_used_at ?? t.created_at) > POSTURE_LIMITS.tokenStaleDays * DAY);
    if (stale.length) findings.push({ id: "tokens.unused", severity: "low", threat: "A8", subjects: stale.map((t) => t.id),
      title: `${stale.length} API token(s) unused for ${POSTURE_LIMITS.tokenStaleDays}+ days`, detail: stale.map((t) => t.name).join(", "),
      fix: "Revoke tokens nobody uses (DELETE /api/tokens/<id>)." });
    if (tableExists(db, "break_glass")) {
      const bg = all<{ token_id: string; name: string; reason: string; expires_at: number }>(
        "SELECT b.token_id, u.name, b.reason, b.expires_at FROM break_glass b JOIN tokens t ON t.id=b.token_id JOIN users u ON u.id=b.user_id WHERE t.revoked_at IS NULL AND t.expires_at > ? AND u.disabled=0 AND u.role IN ('analyst','approver')", now);
      if (bg.length) findings.push({ id: "auth.break_glass_active", severity: "high", threat: "A8", subjects: bg.map((b) => b.token_id),
        title: `${bg.length} break-glass elevation(s) active`, detail: bg.map((b) => `${b.name} until ${new Date(b.expires_at).toISOString().slice(11, 16)} UTC: ${b.reason.slice(0, 120)}`).join("; "),
        fix: "Confirm each with its holder; end it early when the incident is over (it expires within an hour either way)." });
    }
  } else skipped.push({ id: "tokens", why: "no tokens table (authz not initialised)" });

  // Where alert text can go (A3c). Loaded the way main.ts loads it: a saved token variable means the shipped config for that server.
  checked.push("models.routes");
  const local = loadLocalModels(env, { autoDefaults: true });
  const label = (n: (typeof local.enabled)[number]) => LOCAL_SPECS[n].label;
  const clear = local.enabled.filter((n) => { const u = new URL(local.loads[n].config!.base_url); return u.protocol === "http:" && !isLoopbackHost(u.hostname.replace(/^\[|\]$/g, "")); });
  if (clear.length) findings.push({ id: "models.cleartext_network", severity: "medium", threat: "A3c", subjects: clear.map(label),
    title: "A local model is reached over the network without TLS",
    detail: `${clear.map(label).join(", ")}: its API token and the event text sent to it can be read by anyone who can watch that network.`,
    fix: "Put TLS or an encrypted tunnel in front of the model server and use that address, or accept this on a network you trust." });
  if (local.enabled.length && env.ANTHROPIC_API_KEY) findings.push({ id: "models.hosted_fallback", severity: "medium", threat: "A3c", subjects: local.enabled.map(label),
    title: "When the local models fail, the same request goes to the hosted provider",
    detail: "A local model is configured and ANTHROPIC_API_KEY is set: a timeout or a stopped local server sends that event's text off your network.",
    fix: "If event text must never leave your network, unset ANTHROPIC_API_KEY; the offline analyst is then the fallback." });

  checked.push("secrets.scopes");
  if (tableExists(db, "vault")) {
    const unscoped = all<{ name: string }>("SELECT name FROM vault WHERE retired_at IS NULL AND sealed IS NOT NULL AND scopes_json IS NULL GROUP BY name");
    if (unscoped.length) findings.push({ id: "secrets.unscoped", severity: "low", threat: "A12", subjects: unscoped.map((s) => s.name),
      title: `${unscoped.length} secret(s) usable by every workflow and pack`, detail: unscoped.map((s) => s.name).join(", "),
      fix: "Limit each secret to what needs it. As an admin: Settings, Secrets, Limit; or POST/api/secrets/<NAME>/scopes with {\"workflows\": [ids], \"packs\": [ids]} (a poll source is source:<id>). With the service stopped, server/security/scopesecret.ts does the same." });
  } else skipped.push({ id: "secrets.scopes", why: "no vault table" });

  // Key age (IDEAS round 2 #4): a rotation (server/security/rotatekey.ts) rewrites master.key, so its mtime is the key's age.
  if (i.env?.SANTO_KEY) skipped.push({ id: "master_key.age", why: "the master key comes from SANTO_KEY; its age is not visible here" });
  else if (!i.dataDir) skipped.push({ id: "master_key.age", why: "no data directory given" });
  else {
    let mtime: number | undefined;
    try { mtime = statSync(join(i.dataDir, "master.key")).mtimeMs; } catch { skipped.push({ id: "master_key.age", why: "no master.key in the data directory" }); }
    if (mtime !== undefined) {
      checked.push("master_key.age");
      const days = Math.floor((now - mtime) / DAY);
      if (days > POSTURE_LIMITS.masterKeyMaxAgeDays) findings.push({ id: "master_key.old", severity: "low", threat: "A12", title: `The master key is ${days} days old`,
        detail: `data/master.key was last written ${new Date(mtime).toISOString().slice(0, 10)}; every backup since then opens with it.`,
        fix: "Rotate it offline (docs/security/OPERATIONS.md 4b): stop the service, node server/security/rotatekey.ts <dataDir>." });
    }
  }
  if (!i.dataDir) skipped.push({ id: "datadir.permissions", why: "no data directory given" });
  else if ((i.platform ?? process.platform) === "win32") skipped.push({ id: "datadir.permissions", why: "Windows ACLs are not inspected; keep data\\ in your user profile" });
  else {
    checked.push("datadir.permissions");
    // Tenant data dirs (tenancy.ts) hold their own copies of the same key files; a loose one there is as bad as in the root.
    const dirs = [".", ...(() => { try { return readdirSync(join(i.dataDir!, "tenants"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join("tenants", d.name)); } catch { return []; } })()];
    const loose = dirs.flatMap((d) => ["master.key", "api.token", "audit_ed25519.pem"].map((f) => join(d, f)))
      .filter((f) => { try { return (statSync(join(i.dataDir!, f)).mode & 0o077) !== 0; } catch { return false; } }).map((f) => f.replace(/^\.[\\/]/, ""));
    if (loose.length) findings.push({ id: "datadir.key_permissions", severity: "high", threat: "A12", subjects: loose,
      title: "Key material is readable by other local users", detail: `${loose.join(", ")} in ${i.dataDir} have group/other permission bits.`,
      fix: `chmod 600 ${loose.map((f) => join(i.dataDir!, f)).join(" ")}` });
  }

  // CELIA (SANTO gate): only inspected once an install has started using it (a policy or an audit file exists).
  if (i.dataDir) {
    const pol = join(i.dataDir, "celia_policy.json"), aud = join(i.dataDir, "celia_audit.jsonl");
    if (!existsSync(pol) && !existsSync(aud)) skipped.push({ id: "celia", why: "CELIA is not configured (no celia_policy.json)" });
    else {
      checked.push("celia");
      let parsed: unknown = null;
      try { parsed = JSON.parse(readFileSync(pol, "utf8")); } catch { /* reported below */ }
      const bad = parsed === null ? "celia_policy.json is missing or not JSON" : policyProblem(parsed);
      if (bad) findings.push({ id: "celia.policy_invalid", severity: "high", threat: "A8", title: "The CELIA policy is unusable: every request is denied",
        detail: bad, fix: `Repair ${pol} (docs/security/CELIA.md). Until then CELIA fails closed, which is safe but blocks all gated work.` });
      else {
        const rules = (parsed as { rules: { id: string; effect: string; actions: string[]; resources: string[]; approvers?: string[] }[] }).rules;
        const wide = rules.filter((r) => r.effect === "allow" && (r.actions.includes("*") || (r.actions.some((a) => a.endsWith(".*")) && r.resources.includes("*")))).map((r) => r.id);
        if (wide.length) findings.push({ id: "celia.allow_wide", severity: "high", threat: "A8", subjects: wide, title: "A CELIA allow rule covers every action or a whole action family on every resource",
          detail: `${wide.join(", ")} allow without a human in the loop.`, fix: "Narrow the action and resource patterns, or change the effect to confirm." });
        const lone = rules.filter((r) => r.effect === "confirm" && !r.approvers).map((r) => r.id);
        if (lone.length) findings.push({ id: "celia.confirm_any_human", severity: "low", threat: "A8", subjects: lone, title: "A CELIA confirm rule accepts approval from any human",
          detail: `${lone.join(", ")} have no approvers list.`, fix: "Add approvers: [role] and map people to roles under policy.roles." });
      }
      if (existsSync(aud)) {
        const v = verifyCelia(aud);
        if (!v.ok) findings.push({ id: "celia.audit_broken", severity: "critical", threat: "A9", title: "The CELIA decision audit does not verify",
          detail: `broken at line ${v.brokenAtLine}: ${v.reason}`, fix: "Treat as an incident: preserve celia_audit.jsonl, compare with your last anchored head (docs/security/CELIA.md). CELIA refuses to write to a broken file." });
        else if (!existsSync(join(i.dataDir, "celia_anchor.json")) && readFileSync(aud, "utf8").trim() !== "")
          findings.push({ id: "celia.no_anchor", severity: "low", threat: "A9", title: "The CELIA audit has never been anchored: a consistent full-file rewrite would go unnoticed",
            detail: "No celia_anchor.json in the data directory. A hash chain alone cannot detect a rewrite of the whole file.",
            fix: `node --disable-warning=ExperimentalWarning server/security/celia/anchor.ts make ${i.dataDir} ${join(i.dataDir, "celia_anchor.json")}, then copy the anchor and the public key somewhere this machine cannot change.` });
      }
    }
  }

  findings.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.id.localeCompare(b.id));
  return { ok: !findings.some((f) => f.severity === "critical" || f.severity === "high"), findings, checked, skipped };
}

export function formatPosture(p: Posture): string {
  const lines = [`posture: ${p.ok ? "OK" : "ACTION NEEDED"} (${p.findings.length} finding(s), ${p.checked.length} checks)`];
  for (const f of p.findings) lines.push(`  [${f.severity.toUpperCase()}] ${f.id} (${f.threat}): ${f.title}`, `      ${f.detail}`, `      fix: ${f.fix}`);
  for (const s of p.skipped) lines.push(`  [skipped] ${s.id}: ${s.why}`);
  return lines.join("\n");
}

if (import.meta.main) {
  const { existsSync } = await import("node:fs");
  const { openDb } = await import("../store/db.ts");
  const args = process.argv.slice(2);
  const flag = (n: string) => { const k = args.indexOf(`--${n}`); return k >= 0 ? args[k + 1] : undefined; };
  const dataDir = args.find((a, k) => !a.startsWith("--") && args[k - 1] !== "--ingress-host") ?? "data";
  const dbPath = join(dataDir, "santo.db");
  if (!existsSync(dbPath)) { console.error(`no install at ${dataDir} (missing santo.db)`); process.exit(2); }
  const p = posture({ db: openDb(dbPath), env: process.env, ingressHost: flag("ingress-host") ?? "127.0.0.1", dataDir });
  console.log(args.includes("--json") ? JSON.stringify(p, null, 2) : formatPosture(p));
  process.exit(p.ok ? 0 : 1);
}
