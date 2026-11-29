// QA-3: mutation-minded check of the security stance (00_BIBLE.md). Each mutant deletes or weakens ONE security rule in a
// throwaway copy of the repo; the suite must then fail ("killed"). A mutant that survives is a rule no test enforces.
// The working tree is never touched: the copy lives in the OS temp dir and is deleted afterwards.
// Usage: node --disable-warning=ExperimentalWarning qa/mutation/mutate.ts [--only <id,id>] [--keep]
// Evidence: Saved/qa/mutation-<stamp>.json and .md. Exit 0 only if the baseline passes and every mutant is killed.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync, existsSync, globSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

// first: test files that kill the mutant quickly; tried alone before anything else (for a mutant that otherwise hangs a suite).
export type Mutant = { id: string; rule: string; file: string; edits: [find: string, replace: string][]; all?: boolean; first?: string[] };

// Rule numbers refer to 00_BIBLE.md "Security stance" (S1..S7) and "What it must never do" (N).
export const MUTANTS: Mutant[] = [
  { id: "ingress-auth", rule: "S1 deny by default: a bad signature is refused", file: "server/hooks/ingress.ts", edits: [["if (!v.ok) {", "if (false) {"]] },
  { id: "replay-window", rule: "S1 stale timestamps are refused", file: "server/security/signature.ts", edits: [["> REPLAY_WINDOW_SECONDS)", "> 1e12)"]], all: true },
  { id: "rate-limit", rule: "S1 per-hook rate limit", file: "server/hooks/ingress.ts", edits: [["if (!this.allow(h))", "if (false)"]] },
  { id: "body-limit", rule: "S1 oversize body is refused", file: "server/hooks/ingress.ts", edits: [["if (declared > h.max_body)", "if (false)"], ["if (n > h.max_body)", "if (false)"]] },
  { id: "idempotency", rule: "idempotent delivery: a repeated key is not re-run", file: "server/hooks/ingress.ts", edits: [["if (dup) return", "if (false) return"]] },
  { id: "unknown-step", rule: "S1 unknown step type is refused at save", file: "server/engine/engine.ts", edits: [["if (!(STEP_TYPES as readonly string[]).includes(s.type)) errs.push", "if (false) errs.push"]] },
  { id: "events-no-update", first: ["server/hooks/rotation.test.ts"], rule: "raw events are immutable: an UPDATE is refused", file: "server/store/db.ts", edits: [['db.exec("CREATE TRIGGER IF NOT EXISTS events_no_update', 'void ("CREATE TRIGGER IF NOT EXISTS events_no_update']] },
  { id: "events-no-delete", first: ["server/hooks/rotation.test.ts"], rule: "raw events are immutable: a DELETE is refused", file: "server/store/db.ts", edits: [['db.exec("CREATE TRIGGER IF NOT EXISTS events_no_delete', 'void ("CREATE TRIGGER IF NOT EXISTS events_no_delete']] },
  { id: "admin-loopback", rule: "admin never shares ingress's exposure: it binds loopback only", file: "server/main.ts", edits: [['admin.listen(adminPort, "127.0.0.1"', 'admin.listen(adminPort, "0.0.0.0"']] },
  { id: "vault-aad", rule: "S3 a sealed secret is bound to its name and version", file: "server/security/vault.ts", edits: [["const aad = (name: string, version: number) => `santo.secret/1|${name}|${version}`;", "const aad = (_name: string, _version: number) => `santo.secret/1`;"]] },
  { id: "taint-gate", rule: "S2 tainted values never reach http without approval", file: "server/engine/engine.ts", edits: [["if (t >= 0 && !ctx.approvals.some((a) => a > t)) throw", "if (false) throw"]] },
  { id: "taint-order", rule: "S2 the approval must come AFTER the AI step", file: "server/engine/engine.ts", edits: [["ctx.approvals.some((a) => a > t)", "ctx.approvals.length > 0"]] },
  { id: "taint-source", rule: "S2 AI output is marked tainted", file: "server/engine/engine.ts", edits: [["        ctx.taint[s.id] = idx; // before validation", "        // before validation"]] },
  {"id":"taint-agent","first":["server/ai/agent_engine.test.ts"],"rule":"S2 agent output is marked tainted","file":"server/engine/engine.ts","edits":[["        ctx.taint[s.id] = idx;\n        // The same last check as a plain triage","        // The same last check as a plain triage"]]},
  // No mutant for the set step's own `if (tainted) ctx.taint[s.id] = t`: it is equivalent (propagateTaint() taints every
  // step that reads tainted data, see taint-control), measured 2026-10-27: removing it alone survives.
  { id: "taint-propagation-vars", rule: "S2 a variable assigned from tainted data is tainted", file: "server/engine/engine.ts", edits: [["{ if (tainted) ctx.taint[`vars.${k}`] = t; else", "{ if (false) ctx.taint[`vars.${k}`] = t; else"]] },
  { id: "taint-control", rule: "S2 taint flows through control (when) and step inputs", file: "server/engine/engine.ts", edits: [["if (t >= 0) ctx.taint[s.id] = Math.max(", "if (false) ctx.taint[s.id] = Math.max("]] },
  { id: "pseudonymize", rule: "S2 AI never receives raw identifiers", file: "server/engine/engine.ts", edits: [["if (s.redact !== false) {", "if (false) {"]] },
  { id: "secret-mask", rule: "S3 secrets are masked in every recorded step", file: "server/engine/engine.ts", edits: [["    if (m.length < 4) continue;\n    const pct", "    continue;\n    const pct"]] },
  { id: "secrets-http-only", rule: "S3 secrets resolve only in http steps", file: "server/engine/expr.ts", edits: [["if (!this.c.secretsOk) throw", "if (false) throw"]] },
  { id: "ssrf-literal", rule: "S4 private IP literals are refused", file: "server/security/ssrf.ts", edits: [["if (!o.allowPrivate && net.isIP(literal) && isPrivateAddress(literal)) throw", "if (false) throw"]] },
  { id: "ssrf-dns", rule: "S4 names resolving to private addresses are refused at connect time", file: "server/security/ssrf.ts", edits: [["const bad = addrs.find((a) => isPrivateAddress(a.address));", "const bad = undefined as { address: string } | undefined;"]] },
  { id: "ssrf-range-loopback4", rule: "S4 127.0.0.0/8 is blocked", file: "server/security/ssrf.ts", edits: [['["127.0.0.0", 8], ', ""]] },
  { id: "ssrf-range-metadata", first: ["server/security/egress.test.ts"], rule: "S4 169.254.0.0/16 (cloud metadata) is blocked", file: "server/security/ssrf.ts", edits: [["[\"127.0.0.0\", 8], [\"169.254.0.0\", 16], ","[\"127.0.0.0\", 8], "]] },
  { id: "ssrf-range-10", rule: "S4 10.0.0.0/8 is blocked", file: "server/security/ssrf.ts", edits: [['["10.0.0.0", 8], ', ""]] },
  { id: "ssrf-range-172", rule: "S4 172.16.0.0/12 is blocked", file: "server/security/ssrf.ts", edits: [['["172.16.0.0", 12],', ""]] },
  { id: "ssrf-range-192", rule: "S4 192.168.0.0/16 is blocked", file: "server/security/ssrf.ts", edits: [['["192.168.0.0", 16], ', ""]] },
  { id: "ssrf-range-v6-unspec", rule: "S4 ::/96 (incl. ::1) is blocked", file: "server/security/ssrf.ts", edits: [['["::", 96], ', ""]] },
  { id: "ssrf-range-v6-ula", rule: "S4 fc00::/7 is blocked", file: "server/security/ssrf.ts", edits: [['["fc00::", 7], ', ""]] },
  { id: "ssrf-range-v6-linklocal", rule: "S4 fe80::/10 is blocked", file: "server/security/ssrf.ts", edits: [['["fe80::", 10], ', ""]] },
  { id: "redirect-cap", rule: "S4 redirects are capped", file: "server/security/ssrf.ts", edits: [["if (hop >= (o.maxRedirects ?? 3)) throw", "if (false) throw"]] },
  { id: "redirect-downgrade", rule: "S4 https -> http redirect is refused", file: "server/security/ssrf.ts", edits: [['if (u.protocol === "https:" && next.protocol === "http:") throw', "if (false) throw"]] },
  { id: "redirect-strip-headers", rule: "S3/S4 cross-origin redirect drops credentials", file: "server/security/ssrf.ts", edits: [["headers = Object.fromEntries(Object.entries(headers).filter(([k]) => CROSS_ORIGIN_SAFE_HEADERS.has(k.toLowerCase())));", ""]] },
  { id: "admin-host", rule: "S5 admin checks the Host header", file: "server/http/admin.ts", edits: [["if (!allowedHosts.includes(host)) return send(421", "if (false) return send(421"]] },
  { id: "admin-token", rule: "S5 admin requires the bearer token", file: "server/http/admin.ts", edits: [["if (bearer && safeEqual(bearer, token)) return noUsers() ? BOOTSTRAP : null;", "if (bearer) return noUsers() ? BOOTSTRAP : null;"]] },
  { id: "admin-bootstrap-retired", rule: "S5 the bootstrap token stops working once the first user exists", file: "server/http/admin.ts", edits: [["if (bearer && safeEqual(bearer, token)) return noUsers() ? BOOTSTRAP : null;", "if (bearer && safeEqual(bearer, token)) return BOOTSTRAP;"]] },
  { id: "audit-verify", rule: "S6 the audit chain verifier detects tampering", file: "server/store/db.ts", edits: [["if (r.prev_hash !== prev || r.entry_hash !== entryHash(v, prev, r.ts, r.actor, r.action, r.data_json)) return", "if (false) return"]] },
  { id: "audit-verify-content", rule: "S6 an edited audit entry is detected (not only a broken link)", file: "server/store/db.ts", edits: [["if (r.prev_hash !== prev || r.entry_hash !== entryHash(v, prev, r.ts, r.actor, r.action, r.data_json)) return", "if (r.prev_hash !== prev) return"]] },
  // Rules that landed after c6b89da (2026-10-27): pack provenance (A7), hook-secret rotation grace (SEC-15), sub-workflows,
  // pack action approvals, admin CSRF + role checks (SEC-1/13), offline receipt verification (PAR-5).
  { id: "pack-provenance", rule: "A7 a pack whose signature fails or whose publisher is untrusted is not loaded", file: "server/packs/packs.ts", edits: [["if (!mayLoad(pv, { allowUnsigned: policy.allowUnsigned })) errs.push(", "if (false) errs.push("]] },
  { id: "pack-unsigned-policy", rule: "A7 unsigned packs load only when the policy allows them", file: "server/security/packsign.ts", edits: [['(p.status === "unsigned" && opts.allowUnsigned === true)', '(p.status === "unsigned")']] },
  { id: "rotation-grace-expiry", rule: "SEC-15 the previous hook secret stops working when its grace window ends", file: "server/hooks/ingress.ts", edits: [["h.prev_secret_sealed && (h.prev_until ?? 0) > this.now()", "h.prev_secret_sealed"]] },
  { id: "subflow-taint", rule: "S2 AI-derived input to run_workflow needs a later approval", file: "server/engine/engine.ts", edits: [["        this.requireApprovalForTaint(refs, ctx);\n        const depth =", "        const depth ="]] },
  { id: "subflow-depth", rule: "sub-workflows cannot recurse without bound", file: "server/engine/engine.ts", edits: [["if (depth > LIMITS.callDepth) throw", "if (false) throw"]] },
  { id: "subflow-disabled", rule: "a disabled workflow cannot be started through run_workflow", file: "server/engine/engine.ts", edits: [["if (row.enabled !== 1) throw new Error(`run_workflow:", "if (false) throw new Error(`run_workflow:"]] },
  { id: "action-approval", rule: "S2 a pack action marked requires_approval needs an earlier human approval", file: "server/engine/engine.ts", edits: [["if (found.action.requires_approval && !ctx.approvals.some((a) => a < idx)) throw", "if (false) throw"]] },
  { id: "admin-csrf-origin", rule: "S5 a foreign Origin cannot drive the admin API", file: "server/http/admin.ts", edits: [["if (origin !== undefined && origin !== ", "if (false && origin !== undefined && origin !== "]] },
  { id: "admin-csrf-json", rule: "S5 admin bodies must be application/json (forces a CORS preflight)", file: "server/http/admin.ts", edits: [['!== "application/json") return send(415', '!== "application/json" && false) return send(415']] },
  { id: "admin-authz", rule: "S5 every admin route checks the caller's permission", file: "server/http/admin.ts", edits: [["if (!authorize(p, need)) return send(403", "if (false) return send(403"]] },
  { id: "token-revoked", rule: "S5 a revoked API token or session stops working at once", file: "server/security/authz.ts", edits: [["if (t.revoked_at !== null || t.expires_at <= this.now()) return null;", "if (t.expires_at <= this.now()) return null;"]] },
  { id: "token-expired", rule: "S5 an expired API token or session stops working", file: "server/security/authz.ts", edits: [["if (t.revoked_at !== null || t.expires_at <= this.now()) return null;", "if (t.revoked_at !== null) return null;"]] },
  // No mutant for authenticate()'s `u.disabled`: equivalent today (setDisabled revokes every token and no token can be issued
  // to a disabled user), measured 2026-10-27: removing it survives even tests/qa_rules.test.ts "user-disabled".
  { id: "token-scopes", rule: "S5 a narrowed token gets role AND scopes, never the whole role", file: "server/security/authz.ts", edits: [[".filter((p) => scopes.includes(p));", ".filter(() => true);"]] },
  { id: "login-throttle", rule: "S5 repeated failed logins are throttled", file: "server/security/authz.ts", edits: [["return f.length >= LOGIN_MAX_FAILURES;", "return false;"]] },
  // PAR-9 end-user tasks, action breaker, atomic decisions (core 4242e29, e5d88a5).
  { id: "task-token", rule: "S1 a task link only opens with its own token", file: "server/store/tasks.ts", edits: [["if (!ok || r.status !== \"pending\" ||", "if (r.status !== \"pending\" ||"]] },
  { id: "task-once", rule: "S1 a task is answered at most once", file: "server/store/tasks.ts", edits: [["UPDATE tasks SET status='answered', answered_at=?, answer_json=? WHERE id=? AND status='pending'", "UPDATE tasks SET status='answered', answered_at=?, answer_json=? WHERE id=?"], ["if (!ok || r.status !== \"pending\" ||", "if (!ok ||"]] },
  { id: "task-schema", rule: "S1 a task answer must match its form (no extra fields)", file: "server/store/tasks.ts", edits: [["if (errors.length) return { ok: false, error: \"invalid\"", "if (false) return { ok: false, error: \"invalid\""]] },
  { id: "action-breaker", rule: "S2 a workflow stops acting past limits.max_actions_per_hour", file: "server/engine/engine.ts", edits: [["    if (used >= cap) {", "    if (false) {"]] },
  // No mutant for decide()'s `AND status='pending'` UPDATE guard: equivalent in one process (decide is synchronous and
  // re-checks pending first; only two processes on one DB could race), measured 2026-10-27: removing it survives.
  // Approval binding (0b9ba97) and reversible actions (343289f).
  { id: "approval-binding", rule: "S2 what a human approved is what is sent: a changed request needs a fresh approval", file: "server/engine/engine.ts", edits: [["if (want !== undefined && want !== digest) throw new RebindNeeded([item()]);", "void want;"]] },
  { id: "approval-binding-group", rule: "S2 a bound foreach/parallel is re-checked as a whole before it runs", file: "server/engine/engine.ts", edits: [["if (changed.length) throw new RebindNeeded(sim.collect);", "if (false) throw new RebindNeeded(sim.collect);"]] },
  { id: "undo-recorded", rule: "S6 every reversible action records how to undo it", file: "server/engine/engine.ts", edits: [["if (action.undo && !where.dry && where.compensate !== false) {", "if (false) {"]] },
  // Break-glass elevation (4eb79fe) and case correlation scoping (5cc11ba).
  { id: "breakglass-session-only", rule: "S5 break-glass needs a normal signed-in session (not an API token, not a second elevation)", file: "server/security/authz.ts", edits: [["if (by.kind !== \"session\" || by.break_glass) throw new AuthError(\"forbidden\", \"break-glass needs", "if (false) throw new AuthError(\"forbidden\", \"break-glass needs"]] },
  { id: "breakglass-role", rule: "S5 only allowed roles can take break-glass", file: "server/security/authz.ts", edits: [["if (!BREAK_GLASS_ROLES.includes(by.role)) throw", "if (false) throw"]] },
  { id: "breakglass-ttl-cap", rule: "S5 a break-glass elevation lasts at most BREAK_GLASS_MAX_MS", file: "server/security/authz.ts", edits: [["const ttl = Math.min(Math.max(Math.round(ttlMs), 60_000), BREAK_GLASS_MAX_MS);", "const ttl = Math.max(Math.round(ttlMs), 60_000);"]] },
  { id: "correlation-scope","first":["server/security/case_correlation.test.ts"], rule: "S1 case correlation keys are scoped per workflow (no cross-workflow evidence planting)", file: "server/engine/engine.ts", edits: [["? `${wf.id}|${kstr.slice(0, 200)}` : \"\";", "? `${kstr.slice(0, 200)}` : \"\";"]] },
  { id: "correlation-missing-key","first":["server/security/case_correlation.test.ts"], rule: "S1 a missing correlation key never correlates (no \"undefined\" bucket)", file: "server/engine/engine.ts", edits: [["const ckey = kstr && kstr !== \"undefined\" && kstr !== \"null\" ?", "const ckey = true ?"]] },
  // Sealed capabilities (4de0a00) and elevated audit tagging (3058e17).
  { id: "caps-not-persisted", rule: "S3 a task-link token never reaches ctx_json in the clear", file: "server/engine/engine.ts", edits: [["(this.caps.get(runId) ?? []).forEach((tok, i) => { if (tok.length >= 16) j = j.split(tok).join(CAP_REF(i)); });", "void CAP_REF;"]] },
  { id: "audit-elevated-tag", rule: "S6 audit rows written under a break-glass request are tagged elevated", file: "server/store/db.ts", edits: [["const tagged = auditScope.getStore()?.elevated && data", "const tagged = false && data"]] },
  // PAR-8 mail parsing (7d0ffdf): untrusted MIME is bounded.
  { id: "mime-limits", rule: "S1 untrusted MIME is bounded (part count and nesting depth)", file: "server/hooks/mime.ts", edits: [["if (++acc.parts > MIME_LIMITS.parts || depth > MIME_LIMITS.depth) return;", "++acc.parts;"]] },
  // Mail authentication verdicts (55c7a58, fe7dbf2): a sender must not be able to forge dmarc=pass.
  { id: "mail-ar-first-header", rule: "S1 only the first (receiver-prepended) Authentication-Results header counts", file: "server/hooks/mime.ts", edits: [["if (first && first[k] === undefined) first[k] = v;", "if (first) first[k] = v;"]] },
  { id: "mail-ar-first-wins", rule: "S1 the first verdict per method wins (a later forged one is ignored)", file: "server/hooks/mime.ts", edits: [["if (m && verdicts[m[1]!] === undefined) verdicts[m[1]!] = m[2]!;", "if (m) verdicts[m[1]!] = m[2]!;"]] },
  { id: "mail-ar-quote-aware", rule: "S1 a quoted ';' in Authentication-Results does not start a resinfo", file: "server/hooks/mime.ts", edits: [["if (q) { cur += c; if (c === '\"') q = false; continue; }", "if (false) { cur += c; continue; }"]] },
  { id: "mail-ar-comment-aware", rule: "S1 a ';' inside an Authentication-Results comment does not start a resinfo", file: "server/hooks/mime.ts", edits: [["if (depth) { if (c === \"(\") depth++; else if (c === \")\") depth--; continue; }", "if (false) { continue; }"]] },
  // CORE-19 (acec296): with authserv_id set, only that receiver's Authentication-Results gives verdicts.
  { id: "mail-authserv-trusted", rule: "S1 a hook with authserv_id trusts verdicts only from that receiver", file: "server/hooks/mime.ts", edits: [["const trusted = !want || (infos[0] ?? \"\").trim().split(/\\s+/)[0] === want;", "const trusted = true;"]] },
  { id: "mail-authserv-replay", rule: "S1 replay (scopeOf) applies the hook's authserv_id like live ingest", file: "server/hooks/ingress.ts", edits: [["parseBody((r.content_type as string) ?? \"\", body, { authservId: this.hook(r.hook_id as string)?.authserv_id })", "parseBody((r.content_type as string) ?? \"\", body)"]] },
  { id: "mail-authserv-live", rule: "S1 live ingest applies the hook's authserv_id", file: "server/hooks/ingress.ts", edits: [["parseBody(p.contentType, p.body, { authservId: h.authserv_id })", "parseBody(p.contentType, p.body)"]] },
  { id: "tenant-url-traversal", rule: "S1 tenancy: a dot segment in the path is one 404, never routed", file: "server/security/tenancy.ts", edits: [["if (path.split(\"/\").some((s) => s === \".\" || s === \"..\")) return null;",""]] },
  { id: "tenant-url-encoded", rule: "S1 tenancy: an encoded slash or dot in the path is refused", file: "server/security/tenancy.ts", edits: [["/%(2f|5c|2e)/i.test(path)","false"]] },
  { id: "tenant-dir-escape", rule: "S1 tenancy: a tenant dir that is a link out of the tenants root is refused", file: "server/security/tenancy.ts", edits: [["if (real !== join(realBase, id)) throw","if (false) throw"]] },
  { id: "tenant-id-check", rule: "S1 tenancy: a malformed tenant id in a URL is refused", file: "server/security/tenancy.ts", edits: [["try { checkTenantId(m[1]); } catch { return null; }",""]] },
  { id: "tenant-rest-strip", rule: "S1 tenancy: the tenant prefix is stripped before the tenant's app sees the path", file: "server/tenant_runtime.ts", edits: [["req.url = r.rest;",""]], all: true },
  { id: "mail-authserv-validate", rule: "S1 authserv_id is validated before storage", file: "server/app.ts", edits: [["(typeof v !== \"string\" || !/^[A-Za-z0-9._:\\[\\]-]{1,255}$/.test(v))", "false"]] },
  { id: "admin-csp", rule: "S5 the console is served with a strict CSP (no inline script)", file: "server/http/admin.ts", edits: [["script-src 'self'; style-src", "script-src 'self' 'unsafe-inline'; style-src"]] },
  { id: "receipt-verify", rule: "S6 an altered signed run receipt fails offline verification (PAR-5)", file: "server/store/receipt.ts", edits: [["return ok ? { ok: true, errors: [] } :", "return true ? { ok: true, errors: [] } :"]] },
  // Master-key rotation (69ff50e) and key-age posture (296cf33).
  { id: "rotate-caps", rule: "S3 rotation re-seals task-link capabilities in parked runs", file: "server/security/rotatekey.ts", edits: [["for (const r of runs) db.prepare", "for (const r of [] as typeof runs) db.prepare"]] },
  { id: "rotate-hook-prev", rule: "S3 rotation re-seals the in-grace previous hook secret", file: "server/security/rotatekey.ts", edits: [["prev: h.prev_secret_sealed ? reseal(oldK, newK, h.prev_secret_sealed) : null", "prev: h.prev_secret_sealed"]] },
  { id: "rotate-same-key", rule: "S3 rotation refuses a new key equal to the old one", file: "server/security/rotatekey.ts", edits: [["newK.length !== 32 || newK.equals(oldK)", "newK.length !== 32"]] },
  { id: "rotate-rollback-cleanup", rule: "S3 a failed rotation changes nothing, key file included", file: "server/security/rotatekey.ts", edits: [["db.exec(\"ROLLBACK\"); rmSync(next, { force: true }); throw e;", "db.exec(\"ROLLBACK\"); throw e;"]] },
  { id: "posture-key-age", rule: "S6 posture flags a master key older than a year", file: "server/security/posture.ts", edits: [["days > POSTURE_LIMITS.masterKeyMaxAgeDays", "days < 0"]] },
  { id: "posture-tenant-keys", rule: "S6 posture checks key-file permissions inside tenants/<id>/", file: "server/security/posture.ts", edits: [["join(i.dataDir!, \"tenants\")", "join(i.dataDir!, \"tenants-none\")"]] },
  { id: "tenant-cap-dropped", rule: "PAR-10 each tenant app gets a run cap so one tenant cannot starve the host", file: "server/main.ts", edits: [["createApp({ dataDir: dir, maxConcurrent: Math.max(1, Number(process.env.SANTO_TENANT_MAX_CONCURRENT) || 2) })", "createApp({ dataDir: dir })"]] },
  { id: "tenant-cap-default", rule: "PAR-10 the per-tenant run cap defaults to 2", file: "server/main.ts", edits: [["SANTO_TENANT_MAX_CONCURRENT) || 2)", "SANTO_TENANT_MAX_CONCURRENT) || 8)"]] },
  { id: "celia-default-deny", rule: "CELIA default deny: no matching rule means deny", file: "server/security/celia/decide.ts", edits: [["if (!rule) return deny(\"default.deny\", \"no rule allows this\");","if (!rule) return { decision: \"allow\", rule: \"x\", reason: \"x\" };"]] },
  { id: "celia-deny-wins", rule: "CELIA a matching deny rule beats any other match", file: "server/security/celia/decide.ts", edits: [["const d = hits.find((r) => r.effect === \"deny\");","const d = undefined as Rule | undefined;"]] },
  { id: "celia-self-approval", rule: "CELIA proposer, approver and executor are three different parties", file: "server/security/celia/decide.ts", edits: [["if (g.approver.id === q.proposer.id || g.approver.id === q.executor.id) return deny(","if (false) return deny("]] },
  { id: "celia-human-approver", rule: "CELIA only a human may approve", file: "server/security/celia/decide.ts", edits: [["g.approver.kind !== \"human\"","false"]] },
  { id: "celia-grant-replay", rule: "CELIA a grant is single use by default", file: "server/security/celia/decide.ts", edits: [["if (c.uses(g.id) >= (g.maxUses ?? 1))","if (false)"]] },
  { id: "celia-grant-expiry", rule: "CELIA an expired grant is refused", file: "server/security/celia/decide.ts", edits: [["if (now >= g.expiresAt)","if (false)"]] },
  { id: "celia-grant-ttl", rule: "CELIA a grant lifetime above the policy maximum is refused", file: "server/security/celia/decide.ts", edits: [["if (g.expiresAt - g.issuedAt > p.maxGrantTtlMs)","if (false)"]] },
  { id: "celia-grant-revoked", rule: "CELIA a revoked grant is refused", file: "server/security/celia/decide.ts", edits: [["if (g.revoked)","if (false)"]] },
  { id: "celia-ssrf-trailing-dot", rule: "CELIA a trailing-dot host (localhost.) is still local", file: "server/security/celia/decide.ts", edits: [[".replace(/\\.+$/, \"\")",""]] },
  { id: "celia-traversal", rule: "CELIA encoded path tricks in a resource are a hard deny", file: "server/security/celia/decide.ts", edits: [["/%2e|%2f|%5c|%00/i.test(q.resource) ||",""]] },
  { id: "celia-role-approver", rule: "CELIA F22: a confirm rule only accepts an approver holding an allowed role", file: "server/security/celia/decide.ts", edits: [["if (!held.some((x) => rule.approvers!.includes(x)))","if (false)"]] },
  { id: "celia-agent-self-exec", rule: "CELIA an agent may not execute its own proposal", file: "server/security/celia/decide.ts", edits: [["q.proposer.id === q.executor.id && q.proposer.kind !== \"human\"","false"]] },
  { id: "celia-wildcard-grant", rule: "CELIA a grant for action * is refused", file: "server/security/celia/decide.ts", edits: [["g.action === \"*\" || ",""]] },
  { id: "celia-fail-closed", rule: "CELIA an error inside the gate is a deny", file: "server/security/celia/decide.ts", edits: [["return deny(\"fail.closed\", `error in gate: ${(e as Error).message}`);","return { decision: \"allow\", rule: \"x\", reason: \"x\" };"]] },
  { id: "celia-gate-audit-fail", rule: "CELIA if the audit write fails the answer is deny", file: "server/security/celia/gate.ts", edits: [["d = { decision: \"deny\", rule: \"fail.closed\", reason: `audit failed:","void { decision: \"deny\", rule: \"fail.closed\", reason: `audit failed:"]] },
  { id: "celia-gate-uses", rule: "CELIA the gate counts a grant use when it allows", file: "server/security/celia/gate.ts", edits: [["this.used.set(q.grantId, (this.used.get(q.grantId) ?? 0) + 1);",""]] },
  { id: "celia-restore-revoke", rule: "CELIA restore replays revocations from the audit file", file: "server/security/celia/gate.ts", edits: [["if (g) g.revoked = true;",""]] },
  { id: "celia-audit-prev", rule: "CELIA audit verify detects a removed or reordered line", file: "server/security/celia/audit.ts", edits: [["if (o.prev !== prev)","if (false)"]] },
  { id: "celia-audit-hash", rule: "CELIA audit verify detects an edited line", file: "server/security/celia/audit.ts", edits: [["if (o.hash !== hashOf(prev, o))","if (false)"]] },
  { id: "celia-audit-truncated", rule: "CELIA audit verify detects a truncated last line", file: "server/security/celia/audit.ts", edits: [["text.length && !text.endsWith(\"\\n\")","false"]] },
  { id: "celia-anchor-truncate", rule: "CELIA anchor detects truncation below the anchored line", file: "server/security/celia/anchor.ts", edits: [["if (v.count < a.line)","if (false)"]] },
  { id: "celia-anchor-head", rule: "CELIA anchor detects a consistent full-file rewrite", file: "server/security/celia/anchor.ts", edits: [["return at === a.head ? { ok: true }","return true ? { ok: true }"]] },
  { id: "celia-anchor-kid", rule: "CELIA anchor made by a different key is refused", file: "server/security/celia/anchor.ts", edits: [["if (keyInfo(pk).kid !== a.kid)","if (false)"]] },
  { id: "celia-anchor-sig", rule: "CELIA a forged anchor signature is refused", file: "server/security/celia/anchor.ts", edits: [["if (!verify(null, message(a), pk, Buffer.from(a.sig, \"base64url\")))","if (false)"]] },
  { id: "celia-lint-shadow", rule: "CELIA lint reports a shadowed rule", file: "server/security/celia/lint.ts", edits: [["if (r.effect !== \"deny\" && by)","if (false)"]] },
  { id: "celia-lint-wide", rule: "CELIA lint reports an allow rule with a wildcard", file: "server/security/celia/lint.ts", edits: [["if (r.effect === \"allow\" && (r.actions.includes(\"*\") || r.resources.includes(\"*\")))","if (false)"]] },
  { id: "celia-lint-unheld", rule: "CELIA lint reports an approver role nobody holds", file: "server/security/celia/lint.ts", edits: [["if (!held.has(role))","if (false)"]] },
  { id: "celia-lint-ttl", rule: "CELIA lint reports a grant TTL over 24 hours", file: "server/security/celia/lint.ts", edits: [["p.maxGrantTtlMs > 24 * 3600_000","false"]] },
  { id: "celia-posture-audit", rule: "CELIA posture flags a broken decision audit (critical)", file: "server/security/posture.ts", edits: [["if (!v.ok) findings.push({ id: \"celia.audit_broken\"","if (false) findings.push({ id: \"celia.audit_broken\""]] },
  { id: "celia-posture-wide", rule: "CELIA posture flags a wide allow rule", file: "server/security/posture.ts", edits: [["if (wide.length) findings.push","if (false) findings.push"]] },
  { id: "celia-posture-wide-family", rule: "CELIA posture flags an action family on every resource", file: "server/security/posture.ts", edits: [["r.actions.some((a) => a.endsWith(\".*\")) && r.resources.includes(\"*\")","false"]] },
  { id: "celia-posture-lone", rule: "CELIA posture flags a confirm rule with no approvers", file: "server/security/posture.ts", edits: [["if (lone.length) findings.push","if (false) findings.push"]] },
  { id: "celia-posture-invalid", rule: "CELIA posture flags an unusable policy", file: "server/security/posture.ts", edits: [["if (bad) findings.push({ id: \"celia.policy_invalid\"","if (false) findings.push({ id: \"celia.policy_invalid\""]] },
  { id: "case-escalate-status", rule: "A resolved or closed case cannot be escalated", file: "server/store/cases.ts", edits: [["if (![\"open\", \"triage\", \"in_progress\"].includes(r.status)) throw new CaseError(\"transition\", `cannot escalate","if (false) throw new CaseError(\"transition\", `cannot escalate"]] },
  { id: "case-escalate-reason", rule: "An escalation needs a reason", file: "server/store/cases.ts", edits: [["if (!reason) throw new CaseError(\"invalid\", \"an escalation needs a reason\");",""]] },
  { id: "case-escalate-cap", rule: "Escalating a critical case keeps it critical", file: "server/store/cases.ts", edits: [["Math.min(sevs.length - 1, Math.max(0, sevs.indexOf(r.severity)) + 1)","Math.max(0, sevs.indexOf(r.severity)) + 1"]] },
  { id: "case-escalate-sla", rule: "Escalation never loosens the SLA (sooner of old and new)", file: "server/store/cases.ts", edits: [["Math.min(r.sla_due_at ?? Infinity, this.now() + SLA_MS[to]!)","this.now() + SLA_MS[to]!"]] },
  { id: "case-queue-order", rule: "The queue lists breached cases first", file: "server/store/cases.ts", edits: [["rank[a.sla_state as keyof typeof rank] - rank[b.sla_state as keyof typeof rank] ||",""]] },
  { id: "case-queue-unassigned", rule: "queue assignee=none lists unassigned cases only", file: "server/store/cases.ts", edits: [["f.assignee === \"none\" ? c.assignee === null","f.assignee === \"none\" ? true"]] },
  { id: "case-queue-atrisk", rule: "queue marks a case at_risk under a quarter of its window", file: "server/store/cases.ts", edits: [["remaining < window / 4 ? \"at_risk\"","false ? \"at_risk\""]] },
  { id: "ana-proposer-fixed", rule: "ANA requests always carry proposer ana/agent (body cannot claim another identity)", file: "server/http/admin.ts", edits: [["proposer: { id: \"ana\", kind: \"agent\" as const }", "proposer: { id: String(body.proposer ?? \"ana\"), kind: \"human\" as any }"]] },
  { id: "ana-executed-false", rule: "ANA request never reports executed:true", file: "server/http/admin.ts", edits: [["executed: false }); // `executed:false`", "executed: d.decision === \"allow\" }); // `executed:false`"]] },
  { id: "celia-posture-no-anchor", rule: "CELIA posture hints when a non-empty audit has no anchor", file: "server/security/posture.ts", edits: [["else if (!existsSync(join(i.dataDir, \"celia_anchor.json\"))", "else if (false"]] },
  { id: "handoff-session-only", rule: "SANTO-EXP-4 the on-call handoff note is readable and writable only by a human session", file: "server/http/admin.ts", edits: [["if (p.kind !== \"session\" || p === BOOTSTRAP) return send(403, { error: \"human_session_required\" });\n        if (req.method === \"GET\")", "if (req.method === \"GET\")"]] },
  { id: "handoff-length-cap", rule: "SANTO-EXP-4 the handoff note is at most 4000 characters", file: "server/http/admin.ts", edits: [["body.text.length > 4000", "false"]] },
  { id: "handoff-audited", rule: "SANTO-EXP-4 a handoff update is written to the audit chain", file: "server/http/admin.ts", edits: [["audit.append(actor, \"handoff.updated\", { by: p.name, chars: note.text.length });", ""]] },
  { id: "celia-lint-missing-policy", rule: "EXP-2 a missing celia_policy.json is reported as a finding, not as a clean lint", file: "server/http/admin.ts", edits: [["pol === null ? [{ id: \"policy.missing\"", "pol === null ? [] || [{ id: \"policy.missing\""]] },
  { id: "celia-grants-session", rule: "CELIA grant issue/revoke refuse a non-session (api) token", file: "server/http/admin.ts", edits: [["p.kind !== \"session\" || ",""]], all: true },
  { id: "celia-grants-ttl-bounds", rule: "CELIA grant ttl_ms must be 1000..3600000", file: "server/http/admin.ts", edits: [["ttl < 1000 || ttl > 3600000","false"]] },
  { id: "celia-grants-approver", rule: "CELIA the grant approver is the signed-in user, not a body field", file: "server/http/admin.ts", edits: [["approver: { id: p.name, kind: \"human\" as const }","approver: { id: String(body.proposer), kind: \"human\" as const }"]] },
  { id: "celia-restore-wired", rule: "CELIA the admin gate restores grants and use counts after a restart", file: "server/http/admin.ts", edits: [["g.restore(join(info.data_dir, \"celia_audit.jsonl\"));","void 0;"]] },
  { id: "celia-verify-route", rule: "CELIA /audit/verify really verifies the file", file: "server/http/admin.ts", edits: [["return send(200, verifyFile(join(info.data_dir, \"celia_audit.jsonl\")));","return send(200, { ok: true, count: 0, head: \"0\".repeat(64) });"]] },
  { id: "celia-authz-verify", rule: "CELIA audit verify needs audit.export", file: "server/security/authz.ts", edits: [["if (path === \"/api/celia/audit/verify\") return \"audit.export\";","if (path === \"/api/celia/audit/verify\") return \"read\";"]] },
  { id: "celia-authz-grants", rule: "CELIA grants need approvals.decide", file: "server/security/authz.ts", edits: [["revoke)?$/, \"approvals.decide\"]", "revoke)?$/, \"cases.write\"]"]] },
  // AI wiring (core 67ddfd6): budgets (AI-8, AI-15), automatic hunt bounds and analyst-only reads (AI-16, AI-11), honest approval rationale (AI-19).
  { id: "ai-budget-malformed", rule: "a malformed daily budget never means no cap", file: "server/app.ts", edits: [["if (budget !== undefined && !(Number.isFinite(budget) && budget >= 0)) throw","if (false) throw"]] },
  { id: "ai-budget-restart-env", rule: "a restart does not reset the daily budget (env-built router)", file: "server/app.ts", edits: [["{ onCall: recordCost, now: o.now, spentSince });","{ onCall: recordCost, now: o.now });"]] },
  { id: "ai-budget-restart-injected", rule: "a restart does not reset the daily budget (injected router)", file: "server/app.ts", edits: [["o.ai.spentSince ??= spentSince;",""]] },
  { id: "wfbudget-validate", rule: "an unreadable per-workflow cap is refused at save", file: "server/engine/engine.ts", edits: [["if ((s.type === \"ai\" || s.type === \"agent\") && s.budget_usd_per_day !== undefined && ","if (false && s.budget_usd_per_day !== undefined && "]] },
  { id: "wfbudget-enforced", rule: "a capped workflow stops using the paid model", file: "server/engine/engine.ts", edits: [["if (typeof s.budget_usd_per_day !== \"number\") return this.d.ai;","return this.d.ai;"]] },
  { id: "wfbudget-unknown-spend", rule: "unknown workflow spend fails closed", file: "server/ai/wfbudget.ts", edits: [["catch { return Number.POSITIVE_INFINITY; }","catch { return 0; }"]] },
  { id: "wfbudget-nan", rule: "NaN spend counts as capped", file: "server/ai/wfbudget.ts", edits: [["return !(s < o.limitUsd); };","return s >= o.limitUsd; };"]] },
  { id: "hunt-rate-limit", rule: "alerts cannot schedule synchronous hunts without bound (rate)", file: "server/engine/engine.ts", edits: [["if (this.now() - this.lastAutoHunt < AUTO_HUNT.minIntervalMs) return","if (false) return"]] },
  { id: "hunt-size-bound", rule: "alerts cannot schedule synchronous hunts without bound (size)", file: "server/engine/engine.ts", edits: [["retroHunt(this.d.db, eventId, { now: this.now(), maxBytes: AUTO_HUNT.maxBytes })","retroHunt(this.d.db, eventId, { now: this.now() })"]] },
  // Equivalent, so not listed: the viewer checks INSIDE the hunt and noise handlers (admin.ts). authz.ts already requires
  // cases.write for both routes (mutant authz-hunt-noise), so no request can observe the handler check being removed
  // (hunt-viewer-refused survived the full suite on f608d34, 2026-11-26). They stay in the code as defence in depth.
  { id: "rationale-honest", rule: "S2 an approval never claims a proposal is what will be sent when no previewed request matches", file: "server/engine/engine.ts", edits: [["if (!asProposed) lines[lines.length - 1] =","if (false) lines[lines.length - 1] ="]] },
  { id: "noise-rejection", rule: "one rejected approval disqualifies a noise suggestion", file: "server/ai/noise.ts", edits: [[" || r.rejected || c < minConf) a.bad = true;"," || c < minConf) a.bad = true;"]] },
  { id: "noise-escalation", rule: "one escalation disqualifies a noise suggestion", file: "server/ai/noise.ts", edits: [[" || out.escalate === true || r.rejected"," || r.rejected"]] },
  { id: "authz-hunt-noise", rule: "S5 the store-wide hunt and noise routes need cases.write at route level", file: "server/security/authz.ts", edits: [["if (/^\\/api\\/events\\/[^/]+\\/hunt$/.test(path) || path === \"/api/ai/noise\") return \"cases.write\";",""]] },
  { id: "authz-agent-replay", rule: "S5 replaying an agent record writes an audit entry: it needs runs.replay, not read", file: "server/security/authz.ts", edits: [["steps\\/[^/]+\\/replay$/, \"runs.replay\"],","steps\\/[^/]+\\/replay$/, \"read\"],"]] },
  { id: "hunt-alert-size-auto", rule: "one large alert cannot stall ingress through the automatic hunt", file: "server/engine/engine.ts", edits: [["if ((own?.n ?? 0) > AUTO_HUNT.maxAlertBytes) return","if (false) return"]] },
  { id: "hunt-alert-size-click", rule: "one large alert cannot stall ingress through the on-demand hunt", file: "server/http/admin.ts", edits: [["if ((size?.n ?? 0) > HUNT_MAX_ALERT_BYTES) return","if (false) return"]] },
  { id: "replay-audit-actor", rule: "S6 the audit chain names the user who replayed an agent record", file: "server/engine/engine.ts", edits: [["this.d.audit.append(`user:${byRaw.replace(/[|\\x00-\\x1f\\x7f]/g, \"_\").slice(0, 60)}`, \"agent.replayed\"","this.d.audit.append(\"engine\", \"agent.replayed\""]] },
  { id: "import-no-redirect", rule: "S4 a signed import row goes only to the address the operator typed (no redirects)", file: "templates/import.ts", edits: [["body, redirect: \"error\" });","body, redirect: \"follow\" });"]] },
  { id: "import-unknown-flag", rule: "a mistyped flag never turns a rehearsal into a real send", file: "templates/import.ts", edits: [[" || rest.length > 2 || rest.some((a) => a.startsWith(\"--\")))",")"]] },
  { id: "expr-missing-eq-null", rule: "a missing field equals null", file: "server/engine/expr.ts", edits: [["return (l ?? null) === (r ?? null);","return l === r;"]] },
  { id: "expr-missing-ne-null", rule: "`!= null` never fires on a missing field", file: "server/engine/expr.ts", edits: [["return (l ?? null) !== (r ?? null);","return l !== r;"]] },
  { id: "labase-default-off", rule: "S2 LABASE routes nothing unless enabled is literally true", file: "server/ai/labase.ts", edits: [["const enabled = r.enabled === true;","const enabled = r.enabled !== false;"]] },
  { id: "labase-private-only", rule: "N alert text never leaves the private network through LABASE", file: "server/ai/labase.ts", edits: [["if (!spec.hostOk(h)) problems.push","if (false) problems.push"]] },
  { id: "labase-baseurl-checked", rule: "N the address LABASE dials (base_url) is checked, not only host", file: "server/ai/labase.ts", edits: [["new Set(urlHost ? [host, urlHost] : [host])","new Set([host])"]] },
  { id: "labase-same-machine", rule: "N a LABASE config naming two machines is refused", file: "server/ai/labase.ts", edits: [["if (urlHost && dialHost(urlHost) !== dialHost(host)) problems.push","if (false) problems.push"]] },
  { id: "labase-names-refused", rule: "N a *.local name is not proof of a private address", file: "server/ai/labase.ts", edits: [["if (h === \"localhost\" || h === \"::1\") return true;","if (h === \"localhost\" || h === \"::1\" || h.endsWith(\".local\")) return true;"]] },
  { id: "labase-localhost-pin", rule: "N localhost in base_url is pinned to 127.0.0.1, never resolved", file: "server/ai/labase.ts", edits: [["if (origin?.hostname === \"localhost\") origin.hostname","if (false) origin!.hostname"]] },
  { id: "labase-no-redirect", rule: "N a redirect cannot carry a LABASE prompt to another host", file: "server/ai/labase.ts", edits: [["timeoutMs: cfg.timeout_ms, maxRedirects: 0 });","timeoutMs: cfg.timeout_ms });"]] },
  { id: "local-redirect-passthrough", rule: "N the OpenAI-compatible adapter honours its redirect limit", file: "server/ai/provider.ts", edits: [["allowPrivate: true, maxRedirects: this.maxRedirects,","allowPrivate: true,"]] },
  { id: "oneline-breaks", rule: "S2 untrusted one-line text cannot start a new line", file: "server/ai/harden.ts", edits: [[".text.replace(LINE_OR_CONTROL, \" \");",".text;"]] },
  { id: "brief-oneline", rule: "S2 untrusted text cannot add lines to the case brief", file: "server/ai/brief.ts", edits: [["const t = oneLine(String(s ?? \"\")); ","const t = String(s ?? \"\").replace(/\\r?\\n/g, \" \"); "]] },
  { id: "report-oneline", rule: "S2 untrusted text cannot add lines to the investigation report", file: "server/ai/investigation.ts", edits: [["=> oneLine(s).replace(","=> s.replace(/\\r?\\n/g, \" \").replace("]] },
  { id: "rationale-oneline", rule: "S2 untrusted text cannot add lines to the approval rationale", file: "server/ai/rationale.ts", edits: [["const t = oneLine(typeof s === \"string\" ? s : JSON.stringify(s ?? null)); ","const t = (typeof s === \"string\" ? s : JSON.stringify(s ?? null)).replace(/\\r?\\n/g, \" \"); "]] },
  { id: "redact-cred-linear", rule: "A one event cannot stall the process in pseudonymize (CRED)", file: "server/ai/redact.ts", edits: [["/(?=[^\\s\"'\\\\,;&}]{4})(?<=","/(?<="]] },
  { id: "redact-email-linear", rule: "A one event cannot stall the process in pseudonymize (EMAIL)", file: "server/ai/redact.ts", edits: [["/(?<![\\p{L}\\p{N}._%+-])(?<![\\p{L}\\p{N}._%+-]')","/"]] },
  { id: "redact-jwt-linear", rule: "A one event cannot stall the process in pseudonymize (JWT)", file: "server/ai/redact.ts", edits: [["/(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*?eyJ[A-Za-z0-9_-]{5})[A-Za-z0-9_-]+\\.","/\\beyJ[A-Za-z0-9_-]{5,}\\."]] },
  { id: "hunt-byte-budget", rule: "A one hunt reads a bounded number of bytes", file: "server/ai/hunt.ts", edits: [["if (bytes > maxBytes) break;","if (false) break;"]] },
  { id: "hunt-partial-said", rule: "a partial hunt says it was partial", file: "server/ai/hunt.ts", edits: [["summary: summary + partial };","summary };"]] },
  { id: "hunt-hostname-linear", rule: "A the hostname pattern cannot go quadratic", file: "server/ai/hunt.ts", first: ["tests/qa_hunt_linear.test.ts"], edits: [[".){1,32}[a-z]{2,24}",".)+[a-z]{2,24}"]] },
  { id: "indicator-token-boundary", rule: "an indicator is not seen inside a longer one", file: "server/ai/correlate.ts", edits: [["return new RegExp(`(?<![A-Za-z0-9_@.-])${","return new RegExp(`${"],["}(?![A-Za-z0-9_-]|\\\\.[A-Za-z0-9])`, \"i\");","}`, \"i\");"]] },
  { id: "preview-body-masked", rule: "S3 the approval preview never shows a secret or task link in a request body", file: "server/engine/engine.ts", edits: [["const t = maskTaskLinks(maskText(typeof body === \"string\" ? body : JSON.stringify(body) ?? \"\", masks));","const t = typeof body === \"string\" ? body : JSON.stringify(body) ?? \"\";"]] },
  { id: "preview-body-capped", rule: "a huge request body cannot swamp the approval record", file: "server/engine/engine.ts", edits: [["return t.length > PREVIEW_BODY_MAX ? ","return false ? "]] },
  { id: "labase-refusal-audited", rule: "a refused LABASE config is on the audit chain, not silent", file: "server/app.ts", edits: [["audit.append(\"system\", \"ai.labase_refused\", { problems, hosted_fallback: !!process.env.ANTHROPIC_API_KEY });",""]] },
  { id: "labase-wiring-routes", rule: "an enabled LABASE config is tried before any other route", file: "server/app.ts", edits: [["new RoutedProvider(local!.routes(fallbacks), ","new RoutedProvider(fallbacks, "]] },
  { id: "tenant-ingress-base", first: ["server/tenant_runtime.test.ts"], rule: "S6 a tenant's admin never points hook URLs at the default install", file: "server/tenant_runtime.ts", edits: [["o.makeAdmin(app, token, dir, base)","o.makeAdmin(app, token, dir, o.ingressBase)"]] },
  { id: "stripfence-linear", rule: "A a model reply cannot stall the process while its fence is stripped", file: "server/ai/structured.ts", edits: [["return t.endsWith(\"```\") ? t.slice(0, -3).trimEnd() : t;","return t.replace(/\\s*```$/g, \"\");"]] },
  { id: "extract-early-stop", rule: "A indicator extraction stops once the list is full", file: "server/ai/hunt.ts", edits: [["if (++added >= MAX_INDICATORS) break;","added++;"]] },
  { id: "shape-capped", rule: "A one wide event cannot make shape learning unbounded", file: "server/hooks/ingress.ts", edits: [["if (paths >= SHAPE_MAX_PATHS) return;","if (false) return;"],["{ if (paths >= SHAPE_MAX_PATHS) break; if (path.length","{ if (path.length"]] },
  { id: "start-recover-after-bind", rule: "a second start never touches the live instance's stored runs", file: "server/main.ts", edits: [["ingress.listen(ingressPort, ingressHost, () => admin.listen(","app.engine.recover();\ningress.listen(ingressPort, ingressHost, () => admin.listen("]] },
  { id: "answer-unread-never-benign", rule: "an event that was not fully read is never called benign", file: "server/answer.ts", edits: [["const verdict: Verdict = unread && a.verdict === \"benign\" ? \"unknown\" : a.verdict;","const verdict: Verdict = a.verdict;"]] },
  { id: "answer-worse-reading", rule: "what parsing drops cannot soften the answer (the worse reading wins)", file: "server/answer.ts", edits: [["const a = worse > 0 ? rawReading : parsedReading;","const a = parsedReading;"]] },
  { id: "answer-repeated-key", rule: "a repeated key that hides a value makes the reading incomplete", file: "server/answer.ts", edits: [["return writtenPairs(raw) === pairs ? \"\" : \"a repeated key hides an earlier value\";","return \"\";"]] },
  { id: "answer-title-oneline", rule: "S2 event text in the answer title cannot start a new line", file: "server/answer.ts", edits: [["const t = oneLine(v.slice(0, 400)).trim();","const t = v.slice(0, 400).trim();"]] },
  { id: "case-from-event-once", rule: "one event gets one case from a person's click", file: "server/answer.ts", edits: [["if (had) return { case_id: had.id, created: false };",""]] },
  { id: "shape-path-chars", rule: "A one long key cannot multiply into a huge learned shape", file: "server/hooks/ingress.ts", edits: [["if (path.length + 1 + k.length <= SHAPE_MAX_PATH_CHARS) walk(","walk("]] },
  { id: "shape-repair", rule: "an oversized stored shape is repaired by the next event", file: "server/hooks/ingress.ts", edits: [["for (const k of Object.keys(into)) if (k.length > SHAPE_MAX_PATH_CHARS + 16) delete into[k];",""]] },
  { id: "failed-step-output-bare", rule: "S2 a tolerated failure exposes no message or response body to later steps", file: "server/engine/engine.ts", edits: [["? { status: e.status } : {}) } : null;","? { status: e.status } : {}), message: (e as Error).message } : null;"]] },
  { id: "severity-replaced-audited", rule: "S6 a replaced case severity is on the audit chain", file: "server/engine/engine.ts", edits: [["if (!sevKnown && !ctx.dry) this.d.audit.append(","if (false) this.d.audit.append("]] },
  { id: "answer-invisible-stripped", rule: "invisible characters cannot hide an attack from the event answer", file: "server/answer.ts", edits: [["const parsedReading = assess(shown.text);","const parsedReading = assess(text);"],["assess(asSent.text);","assess(sent.slice(0, ANSWER_MAX_CHARS));"]] },
  { id: "answer-invisible-incomplete", rule: "an event with invisible characters is never called routine", file: "server/answer.ts", edits: [["if (!unread && (shown.invisible || asSent.invisible)) unread =","if (false) unread ="]] },
  {"id":"scope-unknown-id","first":["server/secret_scopes.test.ts"],"rule":"a limit naming a workflow or source that does not exist is refused","file":"server/secret_scopes.ts","edits":[["return unknown.length ? {","return false ? {"]]},
  {"id":"scope-empty-limit","first":["server/secret_scopes.test.ts"],"rule":"a limit that names nothing is refused, not read as a clear","file":"server/secret_scopes.ts","edits":[["if (!scopes.workflows && !scopes.packs) return","if (false) return"]]},
  {"id":"scope-clear-strict","first":["server/secret_scopes.test.ts"],"rule":"only clear: true, alone, removes a limit","file":"server/secret_scopes.ts","edits":[["o.clear === true && keys.length === 1 ?","o.clear !== null ?"]]},
  {"id":"scope-unknown-key","first":["server/secret_scopes.test.ts"],"rule":"a misspelt key refuses the whole request","file":"server/secret_scopes.ts","edits":[["keys.some((k) => k !== \"workflows\" && k !== \"packs\") || ",""]]},
  {"id":"scope-deleted-secret","first":["server/secret_scopes.test.ts"],"rule":"a limit on an unknown secret is 404, not silently accepted","file":"server/http/admin.ts","edits":[["if (!app.secrets.vault.list().some((r) => r.name === x![1])) return send(404","if (false) return send(404"]]},
  {"id":"memory-write-human","first":["server/memory_store.test.ts"],"rule":"a fact is written only by a signed-in person: no API token, no api.token","file":"server/http/admin.ts","edits":[["if (p.kind !== \"session\" || p === BOOTSTRAP) return send(403, { error: \"human_session_required\" });\n        const made = addFact","if (false) return send(403, { error: \"human_session_required\" });\n        const made = addFact"]]},
  {"id":"memory-delete-human","first":["server/memory_store.test.ts"],"rule":"a fact is removed only by a signed-in person","file":"server/http/admin.ts","edits":[["if (p.kind !== \"session\" || p === BOOTSTRAP) return send(403, { error: \"human_session_required\" });\n        return removeFact","if (false) return send(403, { error: \"human_session_required\" });\n        return removeFact"]]},
  {"id":"memory-cap","first":["server/memory_store.test.ts"],"rule":"the number of facts is bounded","file":"server/memory_store.ts","edits":[["if (!same && (db.prepare","if (false && (db.prepare"]]},
  {"id":"memory-reconfirm-in-place","first":["server/memory_store.test.ts"],"rule":"confirming the same fact again replaces the row","file":"server/memory_store.ts","edits":[["const id = same?.id ?? `fct_","const id = `fct_"]]},
  {"id":"memory-removal-audited","first":["server/memory_store.test.ts"],"rule":"removing a fact is in the audit chain","file":"server/memory_store.ts","edits":[["audit.append(by.user, \"memory.removed\"","void (by.user, \"memory.removed\""]]},
  {"id":"bool-unclear-is-null","first":["server/engine/expr_bool.test.ts"],"rule":"bool() calls an unclear value neither true nor false","file":"server/engine/expr.ts","edits":[["w === \"0\" ? false : null;","w === \"0\" ? false : false;"]]},
  {"id":"bool-text-false","first":["server/engine/expr_bool.test.ts"],"rule":"bool() reads the text false as no","file":"server/engine/expr.ts","edits":[["w === \"false\" || ",""]]},
  {"id":"bool-case-and-space","first":["server/engine/expr_bool.test.ts"],"rule":"bool() ignores case and surrounding space","file":"server/engine/expr.ts","edits":[["x.trim().toLowerCase() : x;\n  return w === true","x : x;\n  return w === true"]]},
  {"id":"unjudged-number-ransomware","first":["templates/missing_fields.test.ts"],"rule":"a confidence that is not a number opens the NOT judged case","file":"templates/ransomware-containment.json","edits":[["\"!(num(default(event.body.confidence, 'n/a')) >= 0)\"","\"false\""]]},
  {"id":"unjudged-number-mfa","first":["templates/missing_fields.test.ts"],"rule":"a push count that is not a number opens the NOT judged case","file":"templates/mfa-fatigue.json","edits":[["\"!(num(default(event.body.push_denials, 'n/a')) >= 0)\"","\"false\""]]},
  {"id":"serverless-versioned-name","first":["templates/gallery.test.ts"],"rule":"CloudTrail's versioned function event names still start the workflow","file":"templates/serverless-function-backdoor.json","edits":[["\"when\": \"startswith(lower(event.body.eventName), 'createfunction') || ","\"when\": \"lower(event.body.eventName) == 'createfunction' || "]]},
  {"id":"serverless-session-exempt","first":["templates/gallery.test.ts"],"rule":"the deploy role is recognised in its assumed-role session shape","file":"templates/serverless-function-backdoor.json","edits":[["|| event.body.userIdentity.arn contains ':assumed-role/deploy-pipeline/') }}",") }}"]]},
  {"id":"gate-any-key","first":["server/engine/ai_floor.test.ts"],"rule":"a condition on any key of a model's reply counts as the model deciding who looks","file":"server/engine/engine.ts","edits":[["return wf.steps.some(decides);","return false;"]]},
  {"id":"gate-through-set","first":["server/engine/ai_floor.test.ts"],"rule":"a reply copied by a set step counts as deciding","file":"server/engine/engine.ts","edits":[["(s.type === \"set\" && someRead(s, reply)) ||",""]]},
  {"id":"gate-in-parallel","first":["server/engine/ai_floor.test.ts"],"rule":"a gate inside a parallel branch counts","file":"server/engine/engine.ts","edits":[["(s.type === \"parallel\" && (s.branches as Step[]).some(decides)) || ",""]]},
  {"id":"gate-in-foreach","first":["server/engine/ai_floor.test.ts"],"rule":"a gate or item list inside foreach counts","file":"server/engine/engine.ts","edits":[["|| (s.type === \"foreach\" && (decides(s.do as Step) || someRead(s.items, reply)))",""]]},
  {"id":"act-target-whole","first":["server/ai/sources.test.ts","tests/qa_agent_target.test.ts"],"rule":"an action is not aimed at a piece of a longer value","file":"server/ai/agent.ts","edits":[["some((root) => occurs(root, v));\n  const seenInData","some((root) => String(JSON.stringify(root ?? null)).toLowerCase().includes(v.toLowerCase()));\n  const seenInData"]]},
  {"id":"read-whole-email","first":["server/ai/sources.test.ts","tests/qa_agent_target.test.ts"],"rule":"a lookup of an email or IPv4 address is of a whole one","file":"server/ai/agent.ts","edits":[["const WHOLE_ONLY = new Set([\"email\", \"ipv4\"]);","const WHOLE_ONLY = new Set<string>();"]]},
  {"id":"ipv4-after-at","first":["server/ai/sources.test.ts","tests/qa_agent_target.test.ts"],"rule":"root@10.0.0.1 holds the address 10.0.0.1","file":"server/ai/sources.ts","edits":[["if (IPV4_SHAPE.test(value)) return \"(?<![A-Za-z0-9_.+%-])\";",""]]},
  {"id":"url-carries-on","first":["server/ai/sources.test.ts","tests/qa_agent_target.test.ts"],"rule":"a shorter URL is not the longer one in the data","file":"server/ai/sources.ts","edits":[["${/^https?:/i.test(value) ? URL_GOES_ON : \"\"}",""]]},
  {"id":"redact-after-line-break","first":["server/ai/redact_lines.test.ts"],"rule":"S: a value at the start of a line in a JSON event is hidden from the model","file":"server/ai/redact.ts","edits":[["let out = json ? apply(hideEscapes(text), showEscapes) : apply(text, (s) => s);","let out = apply(text, (s) => s);"]]},
  {"id":"redact-map-keeps-text","first":["server/ai/redact_lines.test.ts","server/ai/redact_overlap.test.ts"],"rule":"a placeholder maps back to the text as it was sent","file":"server/ai/redact.ts","edits":[["return keep + hide(label, show(written));","return keep + hide(label, written);"]]},
  {"id":"redact-own-backslash","first":["server/ai/redact_lines.test.ts"],"rule":"a letter after an even number of backslashes is the sender's own","file":"server/ai/redact.ts","edits":[[".replace(/(?<!\\\\)((?:\\\\\\\\)*)\\\\([bfnrt])/g",".replace(/()\\\\([bfnrt])/g"]]},
  {"id":"draft-yes-no-compared","first":["server/ai/author_refs.test.ts","server/ai/author.test.ts","server/readiness_refs.test.ts"],"rule":"a draft comparing true or false with a field that arrives as text goes back","file":"server/ai/author.ts","edits":[["if (compared || (alone","if ((alone"]]},
  {"id":"draft-yes-no-quoted","first":["server/ai/author_refs.test.ts","server/ai/author.test.ts","server/readiness_refs.test.ts"],"rule":"a draft comparing quoted true with a real boolean goes back","file":"server/ai/author.ts","edits":[["if (types.includes(\"boolean\") && (/^[=!]","if (false && (/^[=!]"]]},
  {"id":"draft-yes-no-sent-back","first":["server/ai/author_refs.test.ts","server/ai/author.test.ts","server/readiness_refs.test.ts"],"rule":"the yes/no gaps send a model draft back","file":"server/ai/author.ts","edits":[["...yesNoGaps(wf, o.shape), ",""]]},
  {"id":"draft-no-condition-said","first":["server/ai/author_refs.test.ts","server/ai/author.test.ts","server/readiness_refs.test.ts"],"rule":"a draft that drops a named condition says it runs on every event","file":"server/ai/author.ts","edits":[["return named && !when &&","return false && named && !when &&"]]},
  {"id":"redact-nested-json","first":["server/ai/redact_lines.test.ts"],"rule":"S: a line break in JSON kept as a string inside JSON is read too","file":"server/ai/redact.ts","edits":[["|\\\\{2,}[bfnrtuxe0/])",")"]]},
  {"id":"redact-apostrophe-name","first":["server/ai/redact_names.test.ts"],"rule":"S: a name with an apostrophe is hidden whole","file":"server/ai/redact.ts","edits":[["+(?:'[\\p{L}\\p{N}._%+-]+)*(?:#","+(?:#"]]},
  {"id":"redact-entra-guest","first":["server/ai/redact_names.test.ts"],"rule":"S: an Entra guest sign-in name is hidden","file":"server/ai/redact.ts","edits":[["(?:#[Ee][Xx][Tt]#)?@","@"]]},
  {"id":"target-name-other-alphabet","first":["server/ai/sources.test.ts"],"rule":"a name does not start after a letter and an apostrophe","file":"server/ai/sources.ts","edits":[["(?<![\\\\p{L}\\\\p{N}]')",""]]},
  {"id":"redact-apostrophe-linear","first":["server/ai/redact_cost.test.ts","tests/qa_redact_linear.test.ts"],"rule":"A a name run before an apostrophe is scanned once","file":"server/ai/redact.ts","edits":[["(?<![\\p{L}\\p{N}._%+-]')[","(?<![\\p{L}\\p{N}]')["]]},
  {"id":"redact-private-key","first":["server/ai/redact_secrets.test.ts"],"rule":"S: a PEM private key is hidden whole","file":"server/ai/redact.ts","edits":[["[\"SECRET\", /-----BEGIN [A-Z ]{0,40}PRIVATE KEY","[\"SECRET\", /-----NEVER [A-Z ]{0,40}PRIVATE KEY"]]},
  {"id":"redact-basic-auth","first":["server/ai/redact_secrets.test.ts"],"rule":"S: a Basic authorization value is hidden","file":"server/ai/redact.ts","edits":[["[\"BEARER\", /\\b[Bb][Aa][Ss][Ii][Cc]\\s+","[\"BEARER\", /\\bNEVERBASIC\\s+"]]},
  {"id":"redact-basic-english","first":["server/ai/redact_secrets.test.ts"],"rule":"the word basic before an English word stays readable","file":"server/ai/redact.ts","edits":[[" || (label === \"BEARER\" && !isBasic(m));",";"]]},
  {"id":"redact-no-rewrap","first":["server/ai/redact_secrets.test.ts","server/ai/redact_overlap.test.ts"],"rule":"a placeholder is never wrapped again, so it maps back whole","file":"server/ai/redact.ts","edits":[["if (held && onlyOurs(secret)) return m;",""]]},
  {"id":"num-blank-boolean","first":["server/engine/expr_bool.test.ts","tests/qa_blank_number.test.ts"],"rule":"blank text and true or false are not numbers","file":"server/engine/expr.ts","edits":[["typeof x === \"number\" ? x : typeof x === \"string\" && x.trim() !== \"\" ? Number(x) : NaN);","typeof x === \"string\" || typeof x === \"number\" || typeof x === \"boolean\" ? Number(x) : NaN);"]]},
  {"id":"domain-after-at","first":["server/ai/sources.test.ts","tests/qa_agent_target.test.ts"],"rule":"a sender's domain can be acted on though the event holds only the address","file":"server/ai/sources.ts","edits":[["${DOMAIN_SHAPE.test(value) ? \"\" : \"@\"}","@"]]},
  {"id":"only-domain-after-at","first":["server/ai/sources.test.ts","tests/qa_agent_target.test.ts"],"rule":"only a domain is whole after an @","file":"server/ai/sources.ts","edits":[["${DOMAIN_SHAPE.test(value) ? \"\" : \"@\"}",""]]},
  {"id":"gate-whole-step-map","first":["server/engine/ai_floor.test.ts","server/engine/expr_paths.test.ts"],"rule":"reading the whole step map or step, which holds the reply, counts as reading it","file":"server/engine/engine.ts","edits":[["(p.length === 1 || (p[1] === id","(false || (p[1] === id"]]},
  {"id":"gate-bracket-spelling","first":["server/engine/ai_floor.test.ts","server/engine/expr_paths.test.ts"],"rule":"a rating read through brackets is the same read","file":"server/engine/expr.ts","edits":[["else if (p(i + 1, \"[\") && (t[i + 2]?.k === \"str\" || t[i + 2]?.k === \"num\") && p(i + 3, \"]\"))","else if (false)"]]},
  {"id":"redact-second-reading","first":["server/ai/redact.test.ts","server/ai/redact_context.test.ts","server/ai/redact_cost.test.ts","server/ai/redact_encoded.test.ts","server/ai/redact_lines.test.ts","server/ai/redact_names.test.ts","server/ai/redact_secrets.test.ts","server/ai/redact_overlap.test.ts"],"rule":"S: a value behind a percent or backslash encoding is hidden from the model","file":"server/ai/redact.ts","edits":[["out = readDecoded(out);",""]]},
  {"id":"chat-workflow-escape","first":["server/packs/escape.test.ts"],"rule":"event text in a workflow's chat message cannot ping or hide a link","file":"server/engine/engine.ts","edits":[["if (!chat) return resolve(raw, base);","if (chat !== null) return resolve(raw, base);"]]},
  {"id":"chat-agent-escape","first":["server/packs/escape.test.ts"],"rule":"an agent's chat message is escaped whole","file":"server/engine/engine.ts","edits":[["const x = await this.invokeAction(tool, chat ? escapeFields(args, chat) : args,","const x = await this.invokeAction(tool, args,"]]},
  {"id":"chat-whole-template","first":["server/packs/escape.test.ts"],"rule":"an input that is one template as a whole is escaped","file":"server/engine/engine.ts","edits":[["return escapeFields(resolve(raw, base), chat);","return resolve(raw, base);"]]},
  {"id":"chat-pack-misspelt-field","first":["server/packs/escape.test.ts"],"rule":"a pack naming an escape field it does not have is refused","file":"server/packs/packs.ts","edits":[["if (!Object.hasOwn(fields, k)) errs.push(","if (false) errs.push("]]},
  {"id":"set-needs-vars","first":["server/packs/escape.test.ts"],"rule":"a set step without an object of vars is refused at save","file":"server/engine/engine.ts","edits":[["if (s.type === \"set\" && (!s.vars","if (false && (!s.vars"]]},
  {"id":"chat-slack-ampersand","first":["server/packs/escape.test.ts"],"rule":"Slack's ampersand is escaped before its angle brackets","file":"server/packs/escape.ts","edits":[["s.replace(/&/g, \"&amp;\").replace","s.replace"]]},
  {"id":"chat-mention-broken","first":["tests/qa_late_rules.test.ts","server/packs/escape.test.ts"],"rule":"a mention in event text does not ping","file":"server/packs/escape.ts","edits":[[".replace(/(?<![\\p{L}\\p{N}_])@(?=[\\p{L}\\p{N}_])/gu, `@${ZWSP}`)",""]]},
  {"id":"chat-room-mention","first":["server/packs/escape.test.ts"],"rule":"@everyone and its like are broken even after a letter or dot","file":"server/packs/escape.ts","edits":[[".replace(/@(?=(?:all|channel|here|everyone)",".replace(/@(?=(?:nothing_at_all)"]]},
  {"id":"url-path-dots","first":["server/engine/url_path.test.ts"],"rule":"a value that makes a path segment . or .. is refused","file":"server/engine/url_path.ts","edits":[["(DOTS.test(t) || (seg.mustName && t === \"\"))","(seg.mustName && t === \"\")"]]},
  {"id":"url-path-empty","first":["server/engine/url_path.test.ts"],"rule":"a value that leaves a path segment empty is refused","file":"server/engine/url_path.ts","edits":[["(DOTS.test(t) || (seg.mustName && t === \"\"))","(DOTS.test(t))"]]},
  {"id":"url-path-encoded-dot","first":["server/engine/url_path.test.ts"],"rule":"%2e is a dot","file":"server/engine/url_path.ts","edits":[["const DOTS = /^(?:\\.|%2e){1,2}$/i;","const DOTS = /^\\.{1,2}$/;"]]},
  {"id":"redact-kept-name","first":["server/ai/redact.test.ts","server/ai/redact_context.test.ts","server/ai/redact_cost.test.ts","server/ai/redact_encoded.test.ts","server/ai/redact_lines.test.ts","server/ai/redact_names.test.ts","server/ai/redact_secrets.test.ts","server/ai/redact_overlap.test.ts"],"rule":"the name in front of a hidden secret stays readable","file":"server/ai/redact.ts","edits":[["return keep + hide(label, show(written));","return hide(label, show(written));"]]},
  {"id":"url-value-cut","first":["server/engine/url_path.test.ts","server/security/url_cut.test.ts"],"rule":"a value in a URL path may not bring ? or #","file":"server/engine/url_path.ts","edits":[["if (by !== undefined) moved ??= by;",""]]},
  {"id":"slack-pack-escape-declared","rule":"the shipped Slack pack declares its message as a chat field","file":"packs/slack.json","edits":[["\"escape\": { \"text\": \"slack\" },",""]]},
  {"id":"instance-lock-off","rule":"one running app per data directory: a second one never runs the first one's stored work","file":"server/main.ts","edits":[["try { instance.exec(\"PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE\"); }","try { }"]]},
  {"id":"briefing-byte-budget","rule":"the briefing reads a bounded number of new bytes per call","file":"server/briefing.ts","edits":[["if (fresh && spent + bytes > allowed) continue;","if (false) continue;"]]},
  {"id":"briefing-first-always-read","rule":"one event larger than the budget cannot stop the briefing for good","file":"server/briefing.ts","edits":[["if (fresh && spent + bytes > allowed) continue;","if (spent + bytes > allowed) continue;"]]},
  {"id":"briefing-unread-said","rule":"events the briefing did not reach are counted, never silently dropped","file":"server/briefing.ts","edits":[["const not_read = received - read;","const not_read = 0;"]]},
  {"id":"briefing-event-limit","rule":"only the newest events are read, a bounded number","file":"server/briefing.ts","edits":[[".all(since, BRIEFING_MAX_EVENTS)",".all(since, -1)"]]},
  {"id":"briefing-window-clamp","rule":"the window is between 1 and 168 hours","file":"server/briefing.ts","edits":[["Math.min(Math.max(o.hours!, 1), 168)","o.hours!"]]},
  {"id":"briefing-markdown-inert","rule":"event text cannot become markup in the briefing","file":"server/briefing.ts","edits":[["const inert = (s: string) => oneLine(s).replace(","const inert = (s: string) => s || oneLine(s).replace("]]},
  {"id":"briefing-unknown-needs-you","rule":"an event the rules cannot call still needs a person","file":"server/briefing.ts","edits":[["if (r.verdict !== \"benign\" && !(","if (r.verdict !== \"benign\" && r.verdict !== \"unknown\" && !("]]},
  {"id":"rules-invisible-fields","rule":"invisible characters cannot hide a value from the field rules","file":"server/ai/analyst.ts","edits":[["list.push(typeof v === \"string\" ? visible(v).toLowerCase() : v);","list.push(typeof v === \"string\" ? v.toLowerCase() : v);"]]},
  {"id":"rules-invisible-text","rule":"invisible characters cannot hide an attack from the text rules","file":"server/ai/analyst.ts","edits":[["visible(text.replace(ESCAPED_INVISIBLE, \"\"))","text.replace(ESCAPED_INVISIBLE, \"\")"]]},
  {"id":"rules-escaped-invisible","rule":"an invisible character written as a JSON escape cannot blind the rules","file":"server/ai/analyst.ts","edits":[["text.replace(ESCAPED_INVISIBLE, \"\")","text"]]},
  {"id":"floor-triage-never-lowers","rule":"the rules floor never lowers a model's severity","file":"server/ai/floor.ts","edits":[["raise_to: raise ? f.severity : model_severity","raise_to: f.severity"]]},
  {"id":"ai-floor-step-wired","rule":"a model alone never ranks an alert down in an ai step","file":"server/engine/engine.ts","edits":[["const floored = this.raiseToFloor(json, s, wf, runId, ctx);","const floored: { json: unknown; floor?: Record<string, unknown> } = { json };"]]},
  {"id":"ai-floor-critical-needs-schema","rule":"'critical' is written only when the step's schema names it, so a == 'high' gate still holds","file":"server/engine/engine.ts","edits":[["t.raise_to === \"critical\" && Array.isArray(names) && names.includes(\"critical\") ? \"critical\"","t.raise_to === \"critical\" ? \"critical\""]]},
  {"id":"ai-floor-engine-never-lowers","first":["tests/qa_trust_open.test.ts"],"rule":"the floor never lowers the severity later steps see","file":"server/engine/engine.ts","edits":[["const severity = raised ? word : (json as { severity: unknown }).severity;","const severity = word;"]]},
  {"id":"ai-floor-verdict-enum","first":["server/engine/ai_floor.test.ts","server/security/trust_rule.test.ts"],"rule":"an escalated verdict is only a word the step's schema allows","file":"server/engine/engine.ts","edits":[["escalationWord(allowed, target);","target;"]]},
  {"id":"floor-escalates-in-own-words","first":["server/engine/ai_floor.test.ts","server/security/trust_rule.test.ts"],"rule":"a verdict list in other words is escalated in its own words, not left dismissed","file":"server/engine/engine.ts","edits":[["for (const want of [target, ...ESCALATIONS]) {","for (const want of [target]) {"]]},
  {"id":"floor-escalation-unknown-last","first":["server/engine/ai_floor.test.ts","server/security/trust_rule.test.ts"],"rule":"'unknown' is the last word tried: a gate written for the others would not match it","file":"server/engine/engine.ts","edits":[["const ESCALATIONS = [\"suspicious\", ","const ESCALATIONS = [\"unknown\", \"suspicious\", "]]},
  {"id":"ai-floor-only-benign-changes","rule":"only a benign verdict is ever changed, none is invented","file":"server/engine/engine.ts","edits":[["const verdictWord = !benign ? undefined :","const verdictWord = typeof said !== \"string\" ? undefined :"]]},
  {"id":"ai-floor-audited","rule":"every floor change is on the audit chain","file":"server/engine/engine.ts","edits":[["if ((raised || verdictWord) && !ctx.dry) this.d.audit.append(","if (false) this.d.audit.append("]]},
  {"id":"temp-path-service-title","rule":"a service installed from a temp folder is seen when only the title says installed","file":"server/ai/analyst.ts","edits":[[", \"title\", \"eventname\", \"name\")), severity: \"high\"",", \"nokey\")), severity: \"high\""]]},
  {"id":"verde-loopback-only","rule":"VERDE takes this machine's loopback address only","file":"server/ai/labase.ts","edits":[["hostOk: isLoopbackHost","hostOk: isPrivateHost"]]},
  {"id":"local-token-echo-masked","rule":"a server that sends the token back cannot get it into any record","file":"server/ai/labase.ts","edits":[["return token ? text.split(token).join(\"[token removed]\") : text;","return text;"]]},
  {"id":"local-file-credential-refused","rule":"a credential in a local-model config file is refused","file":"server/ai/labase.ts","edits":[["if (Object.keys(r).some((k) => SECRET_KEY.test(","if (false && Object.keys(r).some((k) => SECRET_KEY.test("]]},
  {"id":"local-default-needs-token","rule":"N a shipped config is never used unless the operator saved that server's token","file":"server/ai/labase.ts","edits":[["if (file === undefined && o.autoDefaults && env[spec.tokenEnv]?.trim()) {","if (file === undefined && o.autoDefaults) {"]]},
  {"id":"local-default-real-app-only","rule":"N tenants and embedders never pick up a local model by themselves","file":"server/app.ts","first":["tests/qa_late_rules.test.ts"],"edits":[["{ autoDefaults: !!o.autoLocalModels }","{ autoDefaults: true }"]]},
  {"id":"local-same-server-refused","rule":"two configs naming one server never send a token to the wrong one","file":"server/ai/labase.ts","edits":[["if (a?.enabled && b?.enabled && endpoint(a) === endpoint(b)) {","if (false) {"]]},
  {"id":"floor-disagreement-hunts","rule":"a model's benign cannot switch off the search for scope when the rules disagree","file":"server/engine/engine.ts","edits":[[" || (!!r.floor?.disagreements.length && bad(r.floor.verdict))",""]]},
  {"id":"briefing-alike-grouped","rule":"a noisy rule cannot push other alerts off the briefing list","file":"server/briefing.ts","edits":[["const key = JSON.stringify([","const key = i.event_id + JSON.stringify(["]]},
  {"id":"briefing-no-dismissal-by-group","rule":"a case on one event dismisses none of its look-alikes","file":"server/briefing.ts","first":["tests/qa_late_rules.test.ts"],"edits":[["i.complete, i.simulated, i.case_id, i.runs > 0,","i.complete, i.simulated, i.runs > 0,"]]},
  {"id":"routine-headline-only","rule":"one sentence in a note or command line cannot turn an unknown event into routine","file":"server/ai/analyst.ts","edits":[["BENIGN_RULES.filter((r) => fires(r, own, f));","BENIGN_RULES.filter((r) => fires(r, t, f));"]]},
  {"id":"routine-nested-not-headline","rule":"a routine phrase under a field that is not a headline or container is not read","file":"server/ai/analyst.ts","first":["tests/qa_late_rules.test.ts"],"edits":[["if (HEADLINE_KEY.test(key) || CONTAINER_KEY.test(key)) { const inner","if (true) { const inner"]]},
  {"id":"bulk-pseudonymized","rule":"a bulk prompt is pseudonymized before a model sees it","file":"server/ai/bulk.ts","edits":[["const sent = job.redact === false ? { text: job.prompt, count: 0 } : pseudonymize(job.prompt, salt);","const sent = { text: job.prompt, count: 0 };"]]},
  {"id":"bulk-redact-only-explicit","rule":"only an explicit redact: false skips pseudonymization","file":"server/ai/bulk.ts","edits":[["const sent = job.redact === false ?","const sent = !job.redact ?"]]},
  {"id":"posture-cleartext-model","rule":"a model reached over the network without TLS is a finding","file":"server/security/posture.ts","edits":[["if (clear.length) findings.push({ id: \"models.cleartext_network\"","if (false) findings.push({ id: \"models.cleartext_network\""]]},
  {"id":"posture-hosted-fallback","rule":"a hosted fallback behind a local model is a finding","file":"server/security/posture.ts","edits":[["if (local.enabled.length && env.ANTHROPIC_API_KEY) findings.push","if (false) findings.push"]]},
  {"id":"floor-unconfirmed-benign-escalates","rule":"a model's benign the rules cannot confirm goes to a person","file":"server/ai/floor.ts","edits":[["if (final.verdict === \"benign\" && a.verdict === \"unknown\") out.disagreements.push(UNCONFIRMED);",""]]},
  {"id":"floor-plain-sent-benign-reported","rule":"a benign verdict a plain ai step sent is never left to the model alone","file":"server/ai/floor.ts","edits":[["if (said !== \"benign\") f.disagreements","f.disagreements"]]},
  {"id":"routine-clipped-event-unread","rule":"a clipped or prefixed JSON event never reads as routine","file":"server/ai/analyst.ts","edits":[["? \"\" : text);","? text : text);"]]},
  {"id":"routine-message-beside-title","rule":"a message next to a title is body text, not a headline","file":"server/ai/analyst.ts","edits":[["if (titled && typeof x === \"string\" && BODY_KEY.test(key)) continue;",""]]},
  {"id":"correlate-byte-budget","rule":"one correlation lookup reads a bounded number of bytes on the listener's thread","file":"server/ai/correlate.ts","edits":[["if (bytes > maxBytes) break;",""]]},
  {"id":"correlate-partial-said","rule":"a partial correlation search says it was partial","file":"server/ai/correlate.ts","edits":[["scanned, truncated: scanned < inWindow,","scanned, truncated: false,"]]},
  {"id":"correlate-claim-partial","rule":"a search that stopped early never claims a first sighting","file":"server/ai/offline_agent.ts","edits":[["if (seen !== undefined && /\"truncated\":true/.test(s)) {","if (false) {"]]},
  {"id":"web-home-partial-not-quiet","rule":"Home never says all quiet while events are unread","file":"web/src/20_home.js","edits":[[": brief.not_read ? ",": false ? "]]},
  {"id":"web-home-failed-not-quiet","rule":"a briefing that failed to load is never read as nothing needs a person","file":"web/src/20_home.js","edits":[["!brief ? \"The briefing could not be loaded, so what needs a person is not known.\"","!brief ? \"Nothing from the last 24 hours needs a person.\""]]},
  {"id":"web-floor-verdict-said","rule":"a model verdict the rules did not accept is never left unsaid","file":"web/src/88_insight.js","edits":[["if (f.model_verdict !== undefined) out.push(","if (false) out.push("]]},
  {"id":"web-floor-loop-items","rule":"inside a loop, an answer the rules changed is still said","file":"web/src/88_insight.js","edits":[["const entries = Array.isArray(out && out.items) ?","const entries = false ?"]]},
  {"id":"template-failed-lookup-not-clean","rule":"a failed reputation lookup never passes for a clean address","file":"templates/ioc-enrichment.json","edits":[["\"when\": \"!vars.malicious && vars.unchecked\"","\"when\": \"false\""]]},
  {"id":"memory-extra-keys","rule":"a request body cannot supply who confirmed a fact, or anything else","file":"server/ai/memory.ts","edits":[["if (extra.length) return","if (false) return"]]},
  {"id":"memory-role-fits","rule":"a fact's role must fit its subject","file":"server/ai/memory.ts","edits":[[" || !ROLES[o.role]!.subjects.includes(subject)) return",") return"]]},
  {"id":"memory-strict-value","rule":"no free text can be stored as a fact","file":"server/ai/memory.ts","edits":[["if (!VALUE[subject](value)) return","if (!value) return"]]},
  {"id":"memory-days-bound","rule":"a fact cannot stand longer than the maximum","file":"server/ai/memory.ts","edits":[[" || days > MAX_FACT_DAYS) return",") return"]]},
  {"id":"memory-needs-person","rule":"a fact needs the signed-in person who confirms it","file":"server/ai/memory.ts","edits":[["if (!user) return","if (false) return"]]},
  {"id":"memory-expiry","rule":"an expired fact gives no note","file":"server/ai/memory.ts","edits":[["if (!(typeof f.expires_at === \"number\" && f.expires_at > now) ||","if ("]]},
  {"id":"memory-stored-value","rule":"a stored row is checked again: a value of the wrong form is ignored","file":"server/ai/memory.ts","edits":[[" || !VALUE[f.subject](f.value)) continue;",") continue;"]]},
  {"id":"memory-nested-kind","rule":"a nested identity counts only under an object of its own kind","file":"server/ai/memory.ts","edits":[[" || !SUBJECT_KEYS[subject].includes(plainKey(k))) continue;",") continue;"]]},
  {"id":"memory-walk-bound","rule":"a hostile body cannot make the memory walk go far","file":"server/ai/memory.ts","edits":[["todo.length && n < MAX_NODES;","todo.length;"]]},
  {"id":"memory-not-benign","rule":"a confirmed fact adds nothing to a routine reading","file":"server/ai/priority.ts","edits":[["  if (i.verdict === \"benign\") return { score: total(parts), parts };\n  if (i.important?.length) add(IMPORTANT_POINTS, `it involves ${i.important[0]} you confirmed`);","  if (i.important?.length) add(IMPORTANT_POINTS, `it involves ${i.important[0]} you confirmed`);\n  if (i.verdict === \"benign\") return { score: total(parts), parts };"]]},
  {"id":"readable-types","rule":"a field is not claimed readable when its type cannot be read","file":"server/ai/readable.ts","edits":[["if (WORD_KEYS.has(l.key)) return l.types.includes(\"string\");","if (WORD_KEYS.has(l.key)) return true;"]]},
  {"id":"readable-body-headline","rule":"a message beside a title is not counted as a routine headline","file":"server/ai/readable.ts","edits":[["!(BODY_NAMES.test(l.key) && titled.has(parent(l.path)))","true"]]},
  {"id":"readable-trigger-all","rule":"a template is listed only when every trigger field was seen","file":"server/ai/readable.ts","edits":[["!trigger.every(has)","!trigger.some(has)"]]},
  {"id":"readable-oneline","rule":"sender-chosen field names are shown on one bounded line","file":"server/ai/readable.ts","edits":[["paths.slice(0, 8).map((p) => oneLine(p).slice(0, 120))","paths.slice(0, 8)"]]},
  {"id":"detect-browser-excluded","rule":"a browser reading its own password store is not flagged","file":"server/ai/analyst.ts","edits":[[" && !f.has(BROWSER, ...PROCESS_KEYS)",""]]},
  {"id":"detect-store-needs-process","rule":"a store file with no process named is not called theft","file":"server/ai/analyst.ts","edits":[["&& f.has(/./, ...PROCESS_KEYS) ",""]]},
  {"id":"detect-beacon-jitter","rule":"irregular traffic is not a beacon","file":"server/ai/analyst.ts","edits":[["?? 100) <= 10 &&","?? 100) <= 100 &&"]]},
  {"id":"floor-unknown-raised","first":["tests/qa_rules.test.ts"],"rule":"a benign the rules rate higher is never softened to unknown","file":"server/engine/engine.ts","edits":[[" && !t.steering && !raised && "," && !t.steering && "]]},
  {"id":"floor-unknown-named-only","first":["server/engine/ai_floor.test.ts","tests/qa_trust_open.test.ts"],"rule":"'unknown' is written only when the step's schema names it","file":"server/engine/engine.ts","edits":[["Array.isArray(allowed) && allowed.includes(\"unknown\") && personSeesUnknown","(!Array.isArray(allowed) || allowed.includes(\"unknown\")) && personSeesUnknown"]]},
  {"id":"case-title-fallback","first":["server/engine/step_outcomes.test.ts"],"rule":"a case title never reads undefined","file":"server/engine/engine.ts","edits":[["return (t.trim() ? t : titleOf(ev.body, `Event ${ev.id}`)).slice(0, 200);","return String(v).slice(0, 200);"]]},
  {"id":"preview-ai-marked","first":["server/engine/preview_case.test.ts"],"rule":"the approval preview marks a case that comes from AI output","file":"server/engine/engine.ts","edits":[["ai_derived: this.taintOf(refs, sim) >= 0","ai_derived: false"]]},
  {"id":"preview-taint-through-step","first":["tests/qa_rules.test.ts"],"rule":"AI output stays marked in the preview after passing through another step's output","file":"server/engine/engine.ts","edits":[["this.propagateTaint(s, refs, sim); // so what is derived","// so what is derived"]]},
  {"id":"canary-admin-only","rule":"only users.manage is told which hooks are decoys","file":"server/http/admin.ts","edits":[["(authorize(p, \"users.manage\") ? \"h.canary,\" : \"\")","\"h.canary,\""]]},
  {"id":"pack-config-admin-only","rule":"only users.manage reads back a pack's saved config","file":"server/http/admin.ts","edits":[["...(authorize(p, \"users.manage\") && app.packConfig(k.id)?.config ?","...(app.packConfig(k.id)?.config ?"]]},
  {"id":"briefing-do-first-focus","rule":"Do first names only the top share, not every row","file":"server/briefing.ts","edits":[[".filter((r) => r.focus).slice(0, BRIEFING_DO_FIRST)",".slice(0, BRIEFING_DO_FIRST)"]]},
  {"id":"briefing-do-first-cap","rule":"Do first is capped","file":"server/briefing.ts","edits":[[".filter((r) => r.focus).slice(0, BRIEFING_DO_FIRST)",".filter((r) => r.focus)"]]},
  {"id":"web-no-case-only-when-read","rule":"'no case' is never claimed from a list that was cut short","file":"web/src/88_insight.js","edits":[["return mine ? mine.id : rows.length >= 500 ? undefined : null;","return mine ? mine.id : null;"]]},
  {"id":"web-action-waiting-said","rule":"a run waiting for a person is said to be waiting","file":"web/src/88_insight.js","edits":[["if (waiting) return","if (false) return"]]},
  {"id":"web-pack-host-lookalike","rule":"a look-alike host is not an allowed host","file":"web/src/80_more.js","edits":[["if (!hosts.includes(u.host) && !hosts.includes(u.hostname)) return","if (!hosts.some((h) => value.includes(h))) return"]]},
  {"id":"web-requeue-acted-named","rule":"steps that will act a second time are named before a retry","file":"web/src/60_runs.js","edits":[["[\"http\", \"action\", \"case\", \"foreach\", \"agent\"].includes(s.type)","[\"http\", \"action\"].includes(s.type)"]]},
  {"id":"web-requeue-old-version","rule":"a retry says it runs the old version, not the newer one","file":"web/src/60_runs.js","edits":[["current && current !== run.workflow_version ?","false ?"]]},
  {"id":"pack-unsuspend-gated","first":["packs/rollback.test.ts"],"rule":"giving a suspended account its access back needs a person","file":"packs/okta.json","edits":[["\"description\": \"POST /api/v1/users/{id}/lifecycle/unsuspend. Requires an approval: it gives a suspended account its access back.\",\n      \"requires_approval\": true,","\"description\": \"POST /api/v1/users/{id}/lifecycle/unsuspend. Requires an approval: it gives a suspended account its access back.\",\n      \"requires_approval\": false,"]]},
  {"id":"pack-no-leaked-key-rollback","first":["packs/rollback.test.ts"],"rule":"a rollback never re-activates a deactivated (possibly leaked) access key","file":"packs/aws_iam.json","edits":[["call activate_access_key yourself.\",\n","call activate_access_key yourself.\",\n      \"undo\": {\"action\":\"activate_access_key\",\"input\":{}},\n"]]},
  {"id":"pack-undo-created-rule-only","first":["packs/rollback.test.ts"],"rule":"a rollback deletes the rule this call created, by the id in the reply","file":"packs/cloudflare.json","edits":[["\"rule_id\":\"{{ response.body.result.id }}\"","\"rule_id\":\"00000000000000000000000000000000\""]]},
  // 2d0239b: a 200 reply without the expected data is not an answer. The gallery's fixtures and SAID rows pin it.
  {"id":"template-empty-reply-entra","first":["templates/gallery.test.ts"],"rule":"an Entra reply with no risk level opens an UNKNOWN case","file":"templates/entra-risky-user-response.json","edits":[["\"when\":\"event.body.user_id != '' && !exists(steps.live.output.risk_level)\"","\"when\":\"false\""]]},
  {"id":"template-empty-reply-elastic","first":["templates/gallery.test.ts"],"rule":"a search reply with no hit count opens an UNKNOWN case","file":"templates/ioc-sweep-elastic.json","edits":[["\"when\":\"!exists(steps.sweep.output.total)\"","\"when\":\"false\""]]},
  {"id":"template-empty-reply-shodan","first":["templates/gallery.test.ts"],"rule":"a Shodan reply with no port list counts as unchecked, not as no exposure","file":"templates/new-public-ip-exposure.json","edits":[["\"unchecked\": \"{{ !exists(steps.lookup.output.ports) && steps.lookup.output.status != 404 }}\"","\"unchecked\": \"{{ steps.lookup.output.failed == true && steps.lookup.output.status != 404 }}\""]]},
  {"id":"template-empty-reply-two-source","first":["templates/gallery.test.ts"],"rule":"an OTX or MISP reply with no counts is unchecked, not a clean source","file":"templates/ioc-two-source-incident.json","edits":[["\"unchecked\": \"{{ !exists(steps.otx.output.pulses) || !exists(steps.misp.output.attributes) }}\"","\"unchecked\": \"{{ steps.otx.output.failed == true || steps.misp.output.failed == true }}\""]]},
  {"id":"containment-partial-directory","first":["tests/qa_containment_confirm.test.ts"],"rule":"a 202 that lists an error is not confirmed, even when it also accepts a device","file":"templates/directory-enumeration.json","edits":[["len(steps.contain.output.errors) > 0 || ",""]]},
  {"id":"containment-partial-endpoint","first":["tests/qa_containment_confirm.test.ts"],"rule":"a 202 that lists an error is not confirmed, even when it also accepts a device","file":"templates/endpoint-isolation.json","edits":[["len(steps.contain.output.errors) > 0 || ",""]]},
  {"id":"containment-partial-lateral","first":["tests/qa_containment_confirm.test.ts"],"rule":"a 202 that lists an error is not confirmed, even when it also accepts a device","file":"templates/lateral-movement-fanout.json","edits":[["len(steps.contain.output.errors) > 0 || ",""]]},
  {"id":"containment-partial-ransomware","first":["tests/qa_containment_confirm.test.ts"],"rule":"a 202 that lists an error is not confirmed, even when it also accepts a device","file":"templates/ransomware-containment.json","edits":[["len(steps.contain.output.errors) > 0 || ",""]]},
  {"id":"floor-verdict-only","first":["server/ai/floor.test.ts"],"rule":"a benign with no severity the rules know is still re-read","file":"server/ai/floor.ts","edits":[["if (!known && !quietWord && said !== \"benign\" && !DISMISSALS.has(said)) return undefined;","if (!known) return undefined;"]]},
  {"id":"floor-own-band-kept","first":["server/ai/floor.test.ts"],"rule":"a severity word the rules do not know (the author's own band) is never overwritten","file":"server/ai/floor.ts","edits":[["const raise = (known || quiet) && RANK[f.severity] > RANK[model_severity];","const raise = RANK[f.severity] > RANK[model_severity];"]]},
  {"id":"floor-quiet-word","first":["server/ai/floor.test.ts"],"rule":"a severity word that only means quiet is compared as low and may be raised","file":"server/ai/floor.ts","edits":[["const quiet = quietWord || j.severity === undefined || j.severity === null;","const quiet = j.severity === undefined || j.severity === null;"]]},
  {"id":"floor-unseen-attack-shown","first":["server/engine/ai_floor.test.ts"],"rule":"an attack the rules read is never left with nothing in front of a person","file":"server/engine/engine.ts","edits":[["    if (shown) return;","    return;"]]},
  {"id":"floor-alarm-acted-after-only","first":["server/engine/ai_floor.test.ts"],"rule":"only what the run did after the alarm counts as acting on it","file":"server/engine/engine.ts","edits":[["if (rating && typeof rating.said === \"string\" && rating.alarms.has(plainWord(rating.said).replace(/[_-]+/g, \" \"))) ctx.alarmed ??= { step: s.id, ...this.lastChange() };","if (rating && typeof rating.said === \"string\" && rating.alarms.has(plainWord(rating.said).replace(/[_-]+/g, \" \"))) ctx.alarmed ??= { step: s.id, irreversible: 0, compensations: 0 };"]]},
  {"id":"floor-severity-only-triage","first":["tests/qa_trust_open.test.ts"],"rule":"a triage that sends a severity and no verdict is held like one that sends a verdict","file":"server/engine/engine.ts","edits":[["return Object.hasOwn(o, \"severity\") ? { said: o.severity, alarms: HIGH_RATINGS } : undefined;","return undefined;"]]},
  {"id":"draft-address-walk-unbounded","first":["server/ai/author_refs.test.ts"],"rule":"every web address a model chose is replaced, however large the draft","file":"server/ai/author.ts","edits":[["  while (stack.length) {","  for (let n = 0; stack.length && n < 500; n++) {"]]},
  {"id":"failed-run-last-check","first":["server/engine/ai_floor.test.ts"],"rule":"a run that ends failed still cannot leave a recognised attack in front of nobody","file":"server/engine/engine.ts","edits":[["if (!carriesOn(s)) { noteFailedTriage(s, wf, ctx); this.lastCheck(wf, runId, ctx); ","if (!carriesOn(s)) { noteFailedTriage(s, wf, ctx); "]]},
  {"id":"deadline-run-last-check","first":["tests/qa_deadline_check.test.ts"],"rule":"a run stopped by its deadline still gets the last check","file":"server/engine/engine.ts","edits":[["{ this.lastCheck(wf, runId, ctx); this.setRun(runId, \"failed\", idx, ctx, afterEarlier(ctx.failures, \"run deadline exceeded\"));","{ this.setRun(runId, \"failed\", idx, ctx, afterEarlier(ctx.failures, \"run deadline exceeded\"));"]]},
  {"id":"deep-body-bounded","first":["server/hooks/deep_body.test.ts"],"rule":"a sender's nesting depth cannot make a stored event impossible to run","file":"server/hooks/ingress.ts","edits":[["try { return boundDepth(JSON.parse(text)); }","try { return JSON.parse(text); }"]]},
  {"id":"deep-body-redacted","first":["server/hooks/deep_body.test.ts"],"rule":"the depth limit holds for a body that was redacted on the way in","file":"server/hooks/ingress.ts","edits":[["const parsed = red ? boundDepth(red.parsed) :","const parsed = red ? red.parsed :"]]},
  {"id":"deep-poll-item","first":["server/hooks/deep_body.test.ts"],"rule":"one deeply nested polled item does not block its source","file":"server/hooks/sources.ts","edits":[["try { return JSON.stringify(item); } catch { return JSON.stringify(boundDepth(item)); }","return JSON.stringify(item);"]]},
  {"id":"secret-scope-enforced","first":["server/security/vault.test.ts"],"rule":"a limited secret opens only for the workflows and packs it lists","file":"server/security/vault.ts","edits":[["    if (!row.scopes_json) return true;","    return true;"]]},
  {"id":"agent-act-value-known","first":["server/ai/agent.test.ts"],"rule":"an action cannot be aimed at a value nobody gave the agent","file":"server/ai/agent.ts","edits":[["t.kind === \"act\" ? isKnown : undefined","undefined"]]},
  {"id":"agent-act-tool-not-offered","first":["server/ai/agent.test.ts"],"rule":"an action with nothing to be aimed at is not offered to the model","file":"server/ai/agent.ts","edits":[["  return (t.required ?? []).every((k) => {","  if (t.kind !== \"read\") return true;\n  return (t.required ?? []).every((k) => {"]]},
  {"id":"recovery-run-last-check","first":["server/engine/ai_floor.test.ts"],"rule":"a run ended by boot recovery still gets the last check","file":"server/engine/engine.ts","edits":[["        this.lastCheckStored(r.id);\n",""]]},
  {"id":"internal-error-last-check","first":["tests/qa_late_rules.test.ts"],"rule":"a run ended by an internal error still gets the last check","file":"server/engine/engine.ts","edits":[["        if (ended.changes) this.lastCheckStored(runId);\n",""]]},
  {"id":"briefing-important-row-apart","first":["server/memory_store.test.ts"],"rule":"an event naming something important is not folded into a row that does not","file":"server/briefing.ts","edits":[["i.case_id, i.runs > 0, i.important ?? []]","i.case_id, i.runs > 0]"]]},
  {"id":"briefing-important-roles-only","first":["server/memory_store.test.ts"],"rule":"only a confirmed role that means important marks an event","file":"server/briefing.ts","edits":[[" && ROLES[f.role]!.important);",");"]]},
  {"id":"failed-run-on-case","first":["tests/qa_draft_path.test.ts"],"rule":"a run that fails after opening a case says so on the case","file":"server/store/cases.ts","edits":[["for (const c of linked) this.log(c.id, \"run_failed\"","for (const c of [] as typeof linked) this.log(c.id, \"run_failed\""]]},
  {"id":"pack-partial-reply","first":["tests/qa_rollback_reply.test.ts"],"rule":"an undo whose reply names fewer hosts than were asked for is not done","file":"packs/crowdstrike.json","edits":[["len(output.resources) >= len(input.device_ids)","len(output.resources) > 0"]],"all":true},
  {"id":"floor-dismissal-words","first":["server/ai/floor.test.ts"],"rule":"a verdict that dismisses the alert in another word is re-read too","file":"server/ai/floor.ts","edits":[["said !== \"benign\" && !DISMISSALS.has(said)) return undefined;","said !== \"benign\") return undefined;"]]},
  {"id":"floor-unknown-person-step","first":["server/engine/ai_floor.test.ts","tests/qa_trust_open.test.ts"],"rule":"a branch that no person sees (a log) does not count for 'unknown'","file":"server/engine/engine.ts","edits":[["(x.type === \"case\" || x.type === \"approval\") && typeof x.when","typeof x.when"]]},
  {"id":"floor-unknown-later-step","first":["tests/qa_trust_open.test.ts"],"rule":"only a step after the model's can put its 'unknown' in front of a person","file":"server/engine/engine.ts","edits":[["steps.slice(at + 1).some(","steps.some("]]},
  {"id":"floor-unknown-whole-arm","first":["server/engine/ai_floor.test.ts","tests/qa_trust_open.test.ts"],"rule":"an 'unknown' test joined to another condition does not count","file":"server/engine/engine.ts","edits":[["orArms(x.when).some((arm) => wanted.has(text(arm)))","orArms(x.when).some((arm) => [...wanted].some((w) => text(arm).includes(w)))"]]},
  {"id":"floor-dismissal-held","first":["server/engine/ai_floor.test.ts","tests/qa_trust_open.test.ts"],"rule":"a dismissal in other words is held like 'benign'","file":"server/engine/engine.ts","edits":[["const benign = dismissal !== undefined;","const benign = typeof said === \"string\" && said.trim().toLowerCase() === \"benign\";"]]},
  {"id":"floor-plain-word-invisible","first":["server/engine/ai_floor.test.ts","tests/qa_trust_open.test.ts"],"rule":"an invisible character does not hide a dismissal","file":"server/engine/engine.ts","edits":[["v.replace(/\\p{Cf}/gu, \"\").trim()","v.trim()"]]},
  {"id":"floor-plain-word-stop","first":["server/engine/ai_floor.test.ts","tests/qa_trust_open.test.ts"],"rule":"a closing full stop does not hide a dismissal","file":"server/engine/engine.ts","edits":[[".toLowerCase().replace(/[.!]+$/, \"\").trim();",".toLowerCase();"]]},
  {"id":"floor-unknown-needs-branch","first":["server/engine/ai_floor.test.ts","tests/qa_trust_open.test.ts"],"rule":"a listed 'unknown' alone does not walk a benign past a suspicious-or-malicious gate","file":"server/engine/engine.ts","edits":[[" && personSeesUnknown(wf.steps, s.id);",";"]]},
  {"id":"floor-unknown-same-step","first":["server/engine/ai_floor.test.ts","tests/qa_trust_open.test.ts"],"rule":"another step's 'unknown' test does not count for this one","file":"server/engine/engine.ts","edits":[["orArms(x.when).some((arm) => wanted.has(text(arm)))","orArms(x.when).some((arm) => /^steps \\. \\S+ \\. output \\. json \\. verdict == \"unknown\"$/.test(text(arm)))"]]},
  {"id":"briefing-tick-failed-run","first":["server/briefing.test.ts"],"rule":"a schedule tick whose run failed or waits is still listed","file":"server/briefing.ts","edits":[["&& !c && !stuckOf.get(e.id)) { quiet++;","&& !c) { quiet++;"]]},
  {"id":"briefing-tick-waiting","first":["server/briefing.test.ts"],"rule":"a schedule tick waiting for approval is still listed","file":"server/briefing.ts","edits":[["AND (r.status = 'waiting_approval' OR (","AND (0 OR ("]]},
  {"id":"briefing-tick-rerun-settled","first":["server/briefing.test.ts"],"rule":"only a failed run nobody ran again keeps its tick listed","file":"server/briefing.ts","edits":[[" AND NOT EXISTS (SELECT 1 FROM dead_letters d WHERE d.run_id = r.id AND d.requeued_run IS NOT NULL)",""]]},
  {"id":"briefing-tick-open-case","first":["server/briefing.test.ts"],"rule":"a schedule tick with an open case is still listed","file":"server/briefing.ts","edits":[["&& !c && !stuckOf.get(e.id)) { quiet++;","&& !stuckOf.get(e.id)) { quiet++;"]]},
  {"id":"briefing-tick-counted","first":["server/briefing.test.ts"],"rule":"ticks left out are counted","file":"server/briefing.ts","edits":[["{ quiet++; continue; }","{ continue; }"]]},
  {"id":"unseen-joined-case-counts","first":["server/engine/requeue_case.test.ts"],"rule":"a run that joined a case has shown the event","file":"server/engine/engine.ts","edits":[[" UNION ALL SELECT 1 FROM case_links WHERE kind='run' AND ref=? LIMIT 1\").get(runId, runId, runId, runId);"," LIMIT 1\").get(runId, runId, runId);"]]},
  {"id":"rerun-resolved-case-left","first":["server/engine/requeue_case.test.ts"],"rule":"a case a person resolved is not reopened by a re-run","file":"server/store/cases.ts","edits":[["AND title=? AND status IN ('open','triage','in_progress')","AND title=?"]]},
  {"id":"rerun-once-per-run","first":["server/engine/requeue_case.test.ts"],"rule":"each case is joined once per run, so two case steps keep two cases","file":"server/store/cases.ts","edits":[["AND NOT EXISTS (SELECT 1 FROM case_links l WHERE l.case_id=c.id AND l.kind='run' AND l.ref=?) ORDER BY created_at, rowid LIMIT 1`);","AND ? IS NOT NULL ORDER BY created_at, rowid LIMIT 1`);"]]},
  {"id":"rerun-chain","first":["server/engine/requeue_case.test.ts"],"rule":"a re-run of a re-run still finds the first try's case","file":"server/store/cases.ts","edits":[["      at = prev;","      break;"]]},
  {"id":"rerun-raises-severity","first":["tests/qa_rerun_severity.test.ts","server/engine/requeue_case.test.ts"],"rule":"a re-run that reads worse raises the case","file":"server/store/cases.ts","edits":[["const r = this.raise(found.id, a.severity);","const r = this.raise(found.id, undefined);"]]},
  {"id":"rerun-keeps-key","first":["tests/qa_rerun_severity.test.ts","server/engine/requeue_case.test.ts"],"rule":"a rejoined case keeps its correlation key for later alerts","file":"server/engine/engine.ts","edits":[["          if (ckey) this.d.cases!.setCorrelationKey(again.case_id, ckey);\n          return { output: { case_id: again.case_id","          return { output: { case_id: again.case_id"]]},
  {"id":"github-issue-escape","first":["templates/ticket_text.test.ts"],"rule":"event text in a GitHub issue cannot ping or hide a link","file":"packs/github.json","edits":[["\"escape\": { \"body\": \"any\" },\n      \"clip\": [\"title\", \"body\"],\n","\"clip\": [\"title\", \"body\"],\n"]]},
  {"id":"gitlab-issue-escape","first":["templates/ticket_text.test.ts"],"rule":"event text in a GitLab issue cannot ping or hide a link","file":"packs/gitlab.json","edits":[["\"escape\": { \"description\": \"gitlab\" },",""]]},
  {"id":"linear-issue-escape","first":["templates/ticket_text.test.ts"],"rule":"event text in a Linear issue cannot ping or hide a link","file":"packs/linear.json","edits":[["\"escape\": { \"description\": \"any\" },",""]]},
  {"id":"redact-overlap-union","first":["tests/qa_redact_rules.test.ts","server/ai/redact_overlap.test.ts"],"rule":"S: matches that overlap are hidden as one, all of both","file":"server/ai/redact.ts","edits":[["      last.to = Math.max(last.to, f.to);\n",""]]},
  {"id":"redact-overlap-credential-rank","first":["tests/qa_redact_rules.test.ts"],"rule":"S: a credential's label wins over another's where they overlap","file":"server/ai/redact.ts","edits":[["const rankHere = CREDENTIAL.has(label) ? rank : rank + RULES.length;","const rankHere = rank;"]]},
  // No mutant for the second reading's `held && !CREDENTIAL.has(f.label) ? "CRED"`: no non-credential rule accepts "[" or "]",
  // so with today's rules none can take in a placeholder. It guards a rule added later. (Searched: 520,000 inputs, no change.)
  {"id":"redact-scheme-word","first":["server/ai/redact_overlap.test.ts","server/ai/redact_secrets.test.ts"],"rule":"S: after access_token the scheme word goes with the credential","file":"server/ai/redact.ts","edits":[["(?:(?:bearer|basic|token|api-?key|ssws|oauth)[ \\t]{1,8}(?=[^\\s\"'\\\\,;&}]{8}))?",""]]},
  {"id":"github-comment-escape","first":["templates/ticket_text.test.ts","server/packs/escape.test.ts"],"rule":"event text in a GitHub comment cannot ping or hide a link","file":"packs/github.json","edits":[["\"escape\": { \"body\": \"any\" },\n      \"clip\": [\"body\"],\n","\"clip\": [\"body\"],\n"]]},
  {"id":"redact-bearer-free","first":["tests/qa_redact_rules.test.ts"],"rule":"S: a Bearer value in free text is hidden","file":"server/ai/redact.ts","edits":[["  [\"BEARER\", /\\bBearer\\s+[A-Za-z0-9._~+/=-]{8,}/g],",""]]},
  {"id":"redact-bearer-any-case","first":["tests/qa_redact_rules.test.ts"],"rule":"S: a bearer value written in another case is hidden","file":"server/ai/redact.ts","edits":[["  [\"BEARER\", /\\b(?:bearer|BEARER)\\s+(?=[A-Za-z._~+/=-]{0,200}\\d)[A-Za-z0-9._~+/=-]{8,}/g],",""]]},
  {"id":"redact-jwt","first":["tests/qa_redact_rules.test.ts"],"rule":"S: a JWT on its own is hidden","file":"server/ai/redact.ts","edits":[["  [\"JWT\", /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*?eyJ[A-Za-z0-9_-]{5})[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{5,}\\.[A-Za-z0-9_-]{5,}\\b/g],",""]]},
  {"id":"chat-reference-definition","first":["server/packs/escape.test.ts"],"rule":"a Markdown reference definition in event text cannot make a hidden link","file":"server/packs/escape.ts","edits":[[".replace(/\\]:(?!\\d)/g, `]${ZWSP}:`)",""]]},
  {"id":"briefing-tick-timed-out","first":["tests/qa_schedule_expired.test.ts","server/briefing.test.ts"],"rule":"a schedule tick whose approval the clock refused is still listed","file":"server/briefing.ts","edits":[["AND a.decided_by = 'system-timeout'","AND 0"]]},
  {"id":"briefing-tick-person-refusal","first":["tests/qa_schedule_expired.test.ts","server/briefing.test.ts"],"rule":"a person's refusal settles a schedule tick","file":"server/briefing.ts","edits":[["AND a.decided_by = 'system-timeout'",""]]},
  {"id":"dlp-exempt-whole-host","first":["templates/exemption.test.ts"],"rule":"an upload address with a path or query cannot borrow the company's domain ending","file":"templates/dlp-large-upload.json","edits":[["!(str(event.body.destination) contains '/' || str(event.body.destination) contains '?' || str(event.body.destination) contains '#')","true"]],"all":true},
  {"id":"phishing-own-whole-host","first":["templates/exemption.test.ts"],"rule":"an outside address ending in the own domain is not exempt","file":"templates/phishing-url-block.json","edits":[["!(lower(event.body.domain) contains '/' || lower(event.body.domain) contains '?' || lower(event.body.domain) contains '#')","true"]]},
  {"id":"bucket-tag-whole","first":["templates/exemption.test.ts"],"rule":"a tag that only contains public-website does not exempt a bucket","file":"templates/public-storage-bucket.json","edits":[["str(event.body.tags) contains '\\\"public-website\\\"'","event.body.tags contains 'public-website'"]]},
  {"id":"clip-half-character","first":["server/packs/clip.test.ts"],"rule":"a cut never leaves half a character","file":"server/packs/clip.ts","edits":[["  if (/[\\uD800-\\uDBFF]$/.test(head)) head = head.slice(0, -1); // never half of a character",""]]},
  {"id":"clip-bare-ping","first":["server/packs/clip.test.ts"],"rule":"a cut never leaves a word that pings everyone","file":"server/packs/clip.ts","edits":[["${head.replace(BARE_PING, \"\")}","${head}"]]},
  {"id":"clip-url-field","first":["server/packs/clip.test.ts"],"rule":"a field in the web address is never cut","file":"server/packs/clip.ts","edits":[["if (inUrl.some((p) => p.length === 1 || p[1] === k)) return","if (false) return"]]},
  {"id":"clip-fixed-values","first":["server/packs/clip.test.ts"],"rule":"a field with a format or fixed values is never cut","file":"server/packs/clip.ts","edits":[["if (f.format !== undefined || f.enum !== undefined || f.const !== undefined) return","if (false) return"]]},
  {"id":"escape-jira-link","first":["server/packs/escape.test.ts","server/packs/escape_formats.test.ts"],"rule":"event text cannot make a Jira link or mention","file":"server/packs/escape.ts","edits":[[".replace(/\\[/g, \"\\uff3b\")",""]]},
  {"id":"escape-jira-macro","first":["server/packs/escape.test.ts","server/packs/escape_formats.test.ts"],"rule":"event text cannot open a Jira macro","file":"server/packs/escape.ts","edits":[[".replace(/\\{/g, \"\\uff5b\")",""]]},
  {"id":"escape-jira-image","first":["server/packs/escape.test.ts","server/packs/escape_formats.test.ts"],"rule":"event text cannot embed a Jira image","file":"server/packs/escape.ts","edits":[[".replace(/!(?=[^\\s!=][^!\\r\\n]*!)/g, \"\\u01c3\")",""]]},
  {"id":"escape-gitlab-command","first":["server/packs/escape.test.ts","server/packs/escape_formats.test.ts"],"rule":"event text cannot start a GitLab quick action","file":"server/packs/escape.ts","edits":[["gitlab: (s: string): string => any(s).replace(","gitlab: (s: string): string => any(s) || s.replace("]]},
  {"id":"escape-servicenow-code","first":["server/packs/escape.test.ts","server/packs/escape_formats.test.ts"],"rule":"event text cannot open a ServiceNow [code] block","file":"server/packs/escape.ts","edits":[["servicenow: (s: string): string => s.replace(","servicenow: (s: string): string => s || s.replace("]]},
  {"id":"dry-placeholder-never-live","first":["tests/qa_dry_placeholder.test.ts"],"rule":"a live run never sends the dry run's placeholder for a reply it did not get","file":"server/engine/engine.ts","edits":[["const unknown = ctx.replyless ? unfilled(s.input, input) : undefined;","const unknown = unfilled(s.input, input);"]]},
  {"id":"escape-servicenow-linear","first":["tests/qa_escape_cost.test.ts"],"rule":"an escape's cost grows with the length, not its square","file":"server/packs/escape.ts","edits":[["  servicenow: (s: string): string => s.replace(/\\[(?=\\s*(?:\\/\\s*)?code\\b)/gi, `[${ZWSP}`),","  servicenow: (s: string): string => s.replace(/\\[(?=\\s*\\/?\\s*code\\b)/gi, `[${ZWSP}`),"]]},
  {"id":"dedup-deletion-fallback","first":["templates/dedup_key.test.ts"],"rule":"a key built from a missing event field is not shared by every such alert (PagerDuty)","file":"templates/mass-cloud-deletion.json","edits":[["\"dedup_key\": \"deletion-{{ fit_key(default(event.body.principal, event.id), 246) }}\"","\"dedup_key\": \"deletion-{{ fit_key(event.body.principal, 246) }}\""]]},
  {"id":"dedup-siem-fallback","first":["templates/dedup_key.test.ts"],"rule":"a SIEM alert with no id still gets its own paging key","file":"templates/siem-alert-paging.json","edits":[["\"dedup_key\": \"{{ fit_key(default(event.body.alert_id, event.id), 255) }}\"","\"dedup_key\": \"{{ fit_key(event.body.alert_id, 255) }}\""]]},
  {"id":"page-siem-source-default","first":["templates/dedup_key.test.ts"],"rule":"a page is not refused because the alert names no source","file":"templates/siem-alert-paging.json","edits":[["\"source\": \"{{ str(default(event.body.source, 'not in the event')) }}\"","\"source\": \"{{ str(event.body.source) }}\""]]},
  {"id":"dedup-scanner-sourceref","first":["templates/dedup_key.test.ts"],"rule":"a TheHive alert with no alert id does not share one sourceRef","file":"templates/scanner-noise-triage.json","edits":[["{{ fit_key(default(event.body.alert_id, event.id), 128) }}","{{ fit_key(event.body.alert_id, 128) }}"]]},
  {"id":"advisory-no-patch-words","first":["templates/advisory_text.test.ts"],"rule":"an advisory with no patched version says so instead of ending in nothing","file":"templates/dependency-advisory.json","edits":[["{{ default(event.body.alert.security_vulnerability.first_patched_version.identifier, 'none named in the alert') }}","{{ event.body.alert.security_vulnerability.first_patched_version.identifier }}"]]},
  {"id":"readiness-condition-warnings","first":["server/readiness_refs.test.ts"],"rule":"readiness names a condition that would misread a yes or no, before the workflow runs","file":"server/app.ts","edits":[["...(conditions.length ? { condition_warnings: conditions } : {})",""]]},
  {"id":"ssrf-azure-platform","first":["server/security/egress.test.ts"],"rule":"S4 the Azure platform address is refused although it is in public space","file":"server/security/ssrf.ts","edits":[["BLOCKED.addAddress(\"168.63.129.16\", \"ipv4\");",""]]},
  {"id":"ssrf-metadata-nat64","first":["server/security/egress.test.ts"],"rule":"S4 link-local written through NAT64 stays refused when private ranges are allowed","file":"server/security/ssrf.ts","edits":[["for (const prefix of [\"64:ff9b::\", \"64:ff9b:1::\", \"::\"])","for (const prefix of [\"64:ff9b:1::\", \"::\"])"]]},
  {"id":"ssrf-metadata-alibaba","first":["server/security/egress.test.ts"],"rule":"S4 Alibaba's metadata address stays refused when private ranges are allowed","file":"server/security/ssrf.ts","edits":[["[\"100.100.100.200\", 32], ",""]]},
  {"id":"ssrf-metadata-oracle","first":["server/security/egress.test.ts"],"rule":"S4 Oracle's metadata address stays refused when private ranges are allowed","file":"server/security/ssrf.ts","edits":[[", [\"192.0.0.192\", 32]",""]]},
  {"id":"ssrf-metadata-azure","first":["server/security/egress.test.ts"],"rule":"S4 the Azure platform address stays refused when private ranges are allowed","file":"server/security/ssrf.ts","edits":[["[\"168.63.129.16\", 32], ",""]]},
  {"id":"type-siem-dedup-text","first":["templates/dedup_key.test.ts"],"rule":"a numeric or list alert id is sent as text, not refused by the pager","file":"templates/siem-alert-paging.json","edits":[["\"dedup_key\": \"{{ fit_key(default(event.body.alert_id, event.id), 255) }}\"","\"dedup_key\": \"{{ default(event.body.alert_id, event.id) }}\""]]},
  {"id":"type-scanner-sourceref-text","first":["templates/dedup_key.test.ts"],"rule":"a numeric or list alert id is sent to TheHive as text","file":"templates/scanner-noise-triage.json","edits":[["{{ fit_key(default(event.body.alert_id, event.id), 128) }}","{{ default(event.body.alert_id, event.id) }}"]]},
  {"id":"type-deletion-source-text","first":["templates/dedup_key.test.ts"],"rule":"a numeric account is sent as a page's source in text","file":"templates/mass-cloud-deletion.json","edits":[["\"source\": \"{{ str(default(event.body.account_name, 'not in the event')) }}\"","\"source\": \"{{ default(event.body.account_name, 'not in the event') }}\""]]},
  {"id":"clip-preview-said","first":["server/packs/clip.test.ts","server/engine/accepted_when.test.ts"],"rule":"an approval preview says which fields of a pack call were cut, before anyone approves","file":"server/engine/engine.ts","edits":[["action: ref, input, ...(clipped.length ? { clipped } : {}) }));","action: ref, input }));"]]},
  {"id":"loop-keeps-cut-calls","first":["server/packs/clip.test.ts","server/engine/accepted_when.test.ts"],"rule":"a loop's record lists the calls whose text was cut","file":"server/engine/engine.ts","edits":[["if (!x || (x.confirmed !== false && !(Array.isArray(x.clipped) && x.clipped.length))) continue;","if (!x || x.confirmed !== false) continue;"]]},
  {"id":"loop-counts-apart","first":["tests/qa_loop_notes.test.ts"],"rule":"cut calls cannot crowd an unconfirmed call out of a loop's record","file":"server/engine/engine.ts","edits":[["if (into.filter((y) => unsure(y) === unsure(x)).length < 20) into.push(carried(x));","if (into.length < 20) into.push(carried(x));"]]},
  {"id":"loop-carries-short","first":["server/packs/clip.test.ts","server/engine/accepted_when.test.ts"],"rule":"a loop's record stays small enough to be kept: long calls are carried without their text","file":"server/engine/engine.ts","edits":[["if (x.confirmed === false && JSON.stringify(x).length <= MAX_CARRIED) return x;","if (x.confirmed === false) return x;"]]},
  {"id":"loop-keeps-short-ask","first":["server/packs/clip.test.ts","server/engine/accepted_when.test.ts"],"rule":"a short unconfirmed call in a loop still shows what was asked","file":"server/engine/engine.ts","edits":[["  if (x.confirmed === false && JSON.stringify(x).length <= MAX_CARRIED) return x;",""]]},
  {"id":"fit-key-hashes-all","first":["server/engine/fit_key.test.ts"],"rule":"two long keys that differ only at the end stay two keys","file":"server/engine/expr.ts","edits":[["createHash(\"sha256\").update(s, \"utf8\")","createHash(\"sha256\").update(s.slice(0, max), \"utf8\")"]]},
  {"id":"fit-key-short-unchanged","first":["server/engine/fit_key.test.ts"],"rule":"a key at its limit is left as it is","file":"server/engine/expr.ts","edits":[["if (s.length <= max) return s;","if (s.length < max) return s;"]]},
  {"id":"fit-key-no-secrets","first":["server/engine/fit_key.test.ts"],"rule":"a secret is never shortened: part of one would not be masked","file":"server/engine/expr.ts","edits":[["if (x.v === \"fit_key\" && this.secretsRead !== secretsBefore) throw new ExprError(\"fit_key: not for secrets\");",""]]},
  {"id":"fit-key-whole-characters","first":["server/engine/fit_key.test.ts"],"rule":"a shortened key never holds half a character","file":"server/engine/expr.ts","edits":[[".replace(/[\\uD800-\\uDBFF]$/, \"\")",""]]},
  {"id":"fit-key-length-floor","first":["server/engine/fit_key.test.ts"],"rule":"a length too short to keep keys apart is refused","file":"server/engine/expr.ts","edits":[["max < 48 || max > 4096","max > 4096"]]},
  {"id":"redact-netuse-stop-needs-space","first":["server/ai/redact_commands.test.ts","server/ai/redact_cost.test.ts"],"rule":"S: a second 'net use' stops the gap only where it can reach the same password itself","file":"server/ai/redact.ts","edits":[["upTo(200, String.raw`net1?(?:\\.exe)?[ \\t]{1,8}use(?=[ \\t])`)","upTo(200, String.raw`net1?(?:\\.exe)?[ \\t]{1,8}use`)"]]},
  {"id":"redact-gap-stops-at-mention","first":["server/ai/redact_commands.test.ts","server/ai/redact_cost.test.ts"],"rule":"A: an event that repeats a program's name does not pay the whole gap at every mention","file":"server/ai/redact.ts","edits":[["String.raw`(?:(?!\\b${program}(?:\\.exe)?\\b)[^\\r\\n]){0,${max}}?`","String.raw`[^\\r\\n]{0,${max}}?`"]]},
  {"id":"redact-cache-by-label","first":["tests/qa_redact_rules.test.ts"],"rule":"a value cached under one label is not handed out under another","file":"server/ai/redact.ts","edits":[["const of = label + original;","const of = original;"]]},
  {"id":"blank-lookup-entra","first":["tests/qa_blank_lookup.test.ts"],"rule":"a blank or missing lookup input opens a case that says what was not read, not only a failed run","file":"templates/entra-risky-user-response.json","edits":[["\"id\": \"unasked\", \"type\": \"case\", \"when\": \"event.body.user_id == ''\"","\"id\": \"unasked\", \"type\": \"case\", \"when\": \"false\""]]},
  {"id":"blank-lookup-lost-device","first":["tests/qa_blank_lookup.test.ts"],"rule":"a blank or missing lookup input opens a case that says what was not read, not only a failed run","file":"templates/lost-device-lock.json","edits":[["\"id\": \"nameless\", \"type\": \"case\", \"when\": \"!vars.named\"","\"id\": \"nameless\", \"type\": \"case\", \"when\": \"false\""]]},
  {"id":"blank-lookup-m365","first":["tests/qa_blank_lookup.test.ts"],"rule":"a blank or missing lookup input opens a case that says what was not read, not only a failed run","file":"templates/m365-phish-quarantine.json","edits":[["\"id\": \"unread\", \"type\": \"case\", \"when\": \"!vars.actionable && exists(event.body.message_id)\"","\"id\": \"unread\", \"type\": \"case\", \"when\": \"false\""]]},
  {"id":"long-siem-dedup-fits","first":["templates/dedup_key.test.ts"],"rule":"a very long alert id does not get the page refused","file":"templates/siem-alert-paging.json","edits":[["\"dedup_key\": \"{{ fit_key(default(event.body.alert_id, event.id), 255) }}\"","\"dedup_key\": \"{{ str(default(event.body.alert_id, event.id)) }}\""]]},
  {"id":"long-scanner-sourceref-fits","first":["templates/dedup_key.test.ts"],"rule":"a very long alert id does not get the TheHive alert refused","file":"templates/scanner-noise-triage.json","edits":[["{{ fit_key(default(event.body.alert_id, event.id), 128) }}","{{ str(default(event.body.alert_id, event.id)) }}"]]},
  {"id":"long-pager-source-clipped","first":["templates/dedup_key.test.ts"],"rule":"a very long source name is cut instead of refusing the page","file":"packs/pagerduty.json","edits":[["\"clip\": [\"summary\", \"source\"],","\"clip\": [\"summary\"],"]]},
  {"id":"pull-setup-errors-stop","first":["packs/crowdstrike_pull.test.ts"],"rule":"a wrong hook secret, a rate limit or a server error never steps over an alert","file":"scripts/crowdstrike_pull.ts","edits":[["new Set([400, 413, 422]);","new Set([400, 401, 403, 404, 413, 422, 429, 500, 503]);"]]},
  {"id":"pull-refused-skipped","first":["packs/crowdstrike_pull.test.ts"],"rule":"one alert SANTO refuses does not hold every newer alert back","file":"scripts/crowdstrike_pull.ts","edits":[["if (!(e instanceof HttpError) || !ABOUT_THE_ALERT.has(e.status)) throw e;","throw e;"]]},
  {"id":"ssrf-metadata-nat64-local","first":["server/security/egress.test.ts"],"rule":"S4 metadata through the local-use NAT64 prefix stays refused when private ranges are allowed","file":"server/security/ssrf.ts","edits":[["for (const prefix of [\"64:ff9b::\", \"64:ff9b:1::\", \"::\"])","for (const prefix of [\"64:ff9b::\", \"::\"])"]]},
  {"id":"ssrf-metadata-v4compat","first":["server/security/egress.test.ts"],"rule":"S4 metadata written IPv4-compatible stays refused when private ranges are allowed","file":"server/security/ssrf.ts","edits":[["for (const prefix of [\"64:ff9b::\", \"64:ff9b:1::\", \"::\"])","for (const prefix of [\"64:ff9b::\", \"64:ff9b:1::\"])"]]},
  {"id":"ssrf-metadata-6to4","first":["server/security/egress.test.ts"],"rule":"S4 metadata written as 6to4 stays refused when private ranges are allowed","file":"server/security/ssrf.ts","edits":[["  METADATA.addSubnet(`2002:${w}${x}:${y}${z}::`, 16 + p, \"ipv6\");\n",""]]},
  {"id":"ssrf-metadata-google6","first":["server/security/egress.test.ts"],"rule":"S4 Google's IPv6 metadata address stays refused when private ranges are allowed","file":"server/security/ssrf.ts","edits":[["METADATA.addAddress(\"fd20:ce::254\", \"ipv6\");",""]]},
  {"id":"pull-stopped-keeps-progress","first":["packs/crowdstrike_pull.test.ts"],"rule":"a pass stopped by a rate limit keeps the time of what it handed over","file":"scripts/crowdstrike_pull.ts","edits":[["throw Object.assign(e as Error, { progress: progress() });","throw e;"]]},
  // No mutant for main()'s `if (stopped) report(stopped);`, which saves a stopped pass: main() never allows a local stand-in,
  // so no test can run it without contacting CrowdStrike. Removing the line leaves every test green (2026-11-29).
  {"id":"tenant-replaced-token","first":["server/tenant_runtime.test.ts"],"rule":"S1 tenancy: a tenant provisioned again under the same id does not open to the old token","file":"server/tenant_runtime.ts","edits":[[" && readFileSync(join(t.dir, \"api.token\"), \"utf8\").trim() === t.token",""]]},
  {"id":"tenant-gone-stays-out","first":["server/tenant_runtime.test.ts"],"rule":"S1 tenancy: once a tenant was seen removed, the app in memory is not served again","file":"server/tenant_runtime.ts","edits":[["    if (t.gone) return false;\n",""]]},
  {"id":"tenant-gone-not-served","first":["server/tenant_runtime.test.ts"],"rule":"S1 tenancy: a removed tenant's app in memory serves no request","file":"server/tenant_runtime.ts","edits":[["if (!r || !current(r.app)) return notFound(res);","if (!r) return notFound(res);"]],"all":true},
  {"id":"tenant-gone-not-ticked","first":["server/tenant_runtime.test.ts"],"rule":"S1 tenancy: a removed tenant's schedules stop","file":"server/tenant_runtime.ts","edits":[["if (current(t)) t.app.tick();","t.app.tick();"]]},
  {"id":"tenant-unreadable-refused","first":["tests/qa_tenant_unreadable.test.ts"],"rule":"S1 tenancy: a tenant file that cannot be read refuses, it does not serve","file":"server/tenant_runtime.ts","edits":[["} catch (e) { if ((e as NodeJS.ErrnoException).code !== \"ENOENT\") return false; }","} catch (e) { if ((e as NodeJS.ErrnoException).code !== \"ENOENT\") return true; }"]]},
];

const root = join(import.meta.dirname, "..", "..");
const SKIP_DIRS = new Set(["node_modules", ".git", "Saved", "data", "Tools", ".otto_locks", "dist", "reports"]);
// The typecheck test needs node_modules and judges types, not behaviour; a mutant failing it would be a false kill.
// The browser gate (QA-5) judges the console, not the server rules, and takes minutes per run.
const SKIP_TESTS = ["tests/typecheck.test.ts", "tests/browser_gate.test.ts"];
// The globs of `npm test`, except docs/**: one of those tests needs a .git directory, which neither the copy nor an export
// has, so the baseline would be red. tests/mutants.test.ts is where a missing glob would otherwise go unnoticed.
const TEST_GLOBS = ["tests/*.test.ts", "templates/*.test.ts", "packs/*.test.ts", "server/**/*.test.ts", "web/*.test.ts"];

function copyRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "santo-mut-"));
  cpSync(root, dir, { recursive: true, filter: (src) => {
    const rel = relative(root, src);
    if (!rel) return true;
    const top = rel.split(sep)[0]!;
    return !SKIP_DIRS.has(top) && !SKIP_TESTS.includes(rel.split(sep).join("/"));
  } });
  // Tools/ is skipped (agent tooling), but a test parses the two shipped local-model configs.
  mkdirSync(join(dir, "Tools"), { recursive: true });
  for (const f of ["santo_labase.json", "santo_verde.json"]) if (existsSync(join(root, "Tools", f))) cpSync(join(root, "Tools", f), join(dir, "Tools", f));
  return dir;
}

// The whole suite took over 240 s on this machine once the gallery reached 81 templates and other lanes were busy.
// The suite takes 8 minutes alone (templates/gallery.test.ts is the long part); beside another lane's run it passed 10.
const SUITE_TIMEOUT_MS = 1_200_000;

/** The test files that import the mutated module. The gallery is left to the full run: it alone takes minutes. */
function relatedTests(dir: string, file: string): string[] {
  const name = file.split("/").pop()!;
  return TEST_GLOBS.flatMap((g) => globSync(g, { cwd: dir }))
    .filter((t) => {
      if (t.endsWith("gallery.test.ts")) return false;
      const s = readFileSync(join(dir, t), "utf8");
      return s.includes(`/${name}"`) || (file.startsWith("web/") && s.includes(`"${name}"`));
    });
}

/** The tests beside the mutated file, plus tests/ (many of which drive the whole app through helpers and so import no
 *  module by name). A middle step between the related tests and the full suite: the other folders are left out. */
function neighbourTests(dir: string, file: string): string[] {
  if (!file.startsWith("server/")) return [];
  return globSync([`${file.slice(0, file.lastIndexOf("/"))}/*.test.ts`, "tests/*.test.ts"], { cwd: dir });
}

/** The parent environment without anything that turns on a real local model server: the suite starts the app, and the app
 *  would call LABASE or VERDE when their variables are set. Tests that need one set their own. */
function hermeticEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_OPTIONS: "" };
  for (const k of ["ANTHROPIC_API_KEY", "SANTO_LABASE_TOKEN", "SANTO_VERDE_TOKEN", "SANTO_LABASE_CONFIG", "SANTO_VERDE_CONFIG"]) delete env[k];
  return env;
}

export type Outcome = "passed" | "failed" | "timeout" | "not run";

/** What one test run proves. Only "failed" and "timeout" catch a mutant: an exit code alone does not, because a run that
 *  never started (or printed no result) also exits non-zero, and was once recorded as a kill. */
export function suiteOutcome(status: number | null, errorCode: string | undefined, output: string): Outcome {
  if (errorCode === "ETIMEDOUT") return "timeout";
  if (status === 0) return "passed";
  const count = (name: string) => Number(new RegExp(`^(?:ℹ|#) ${name} (\\d+)`, "m").exec(output)?.[1] ?? 0);
  return status !== null && count("fail") + count("cancelled") > 0 ? "failed" : "not run";
}

function runSuite(dir: string, only?: string[]): { outcome: Outcome; why: string; code: number; pass: string; fail: string; ms: number; failed: string[] } {
  const t = Date.now();
  const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--test", "--test-concurrency=4", ...(only ?? TEST_GLOBS.filter((g) => !g.startsWith("templates") || existsSync(join(dir, "templates"))))],
    { cwd: dir, encoding: "utf8", timeout: SUITE_TIMEOUT_MS, env: hermeticEnv() });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  // TAP ("not ok N - name") or the default spec reporter ("✖ name (12ms)"), deduplicated.
  const failed = [...new Set([...out.matchAll(/^\s*not ok \d+ - (.+)$|^\s*✖ (?!failing tests)(.+?)(?: \([\d.]+m?s\))?$/gm)].map((m) => (m[1] ?? m[2])!.trim()))].slice(0, 20);
  const errorCode = (r.error as NodeJS.ErrnoException | undefined)?.code;
  const outcome = suiteOutcome(r.status, errorCode, out);
  return { outcome, why: outcome === "not run" ? `exit ${r.status}, ${errorCode ?? "no spawn error"}: ${out.trim().slice(-300)}` : "", failed, code: r.status ?? -1, pass: /ℹ pass (\d+)/.exec(out)?.[1] ?? "?", fail: /ℹ fail (\d+)/.exec(out)?.[1] ?? "?", ms: Date.now() - t };
}

/** Apply a mutant; returns an error string when the source no longer matches (the mutant itself needs updating). */
export function applyMutant(src: string, m: Mutant): string | { out: string } {
  let out = src;
  for (const [find, rep] of m.edits) {
    const n = out.split(find).length - 1;
    if (n === 0) return `pattern not found: ${JSON.stringify(find.slice(0, 80))}`;
    if (n > 1 && !m.all) return `pattern is ambiguous (${n} matches): ${JSON.stringify(find.slice(0, 80))}`;
    out = out.split(find).join(rep);
  }
  return out === src ? "mutation changed nothing" : { out };
}

async function main() {
  const onlyIdx = process.argv.indexOf("--only");
  const only = onlyIdx > 0 ? new Set(process.argv[onlyIdx + 1]!.split(",")) : null;
  const dup = MUTANTS.map((m) => m.id).filter((id, i, a) => a.indexOf(id) !== i);
  if (dup.length) throw new Error(`duplicate mutant ids: ${dup.join(", ")}`);
  const mutants = MUTANTS.filter((m) => !only || only.has(m.id));
  const dir = copyRepo();
  const results: Record<string, unknown>[] = [];
  let baseline: ReturnType<typeof runSuite> | null = null;
  try {
    baseline = runSuite(dir);
    console.log(`baseline: exit ${baseline.code} pass ${baseline.pass} fail ${baseline.fail} (${baseline.ms} ms)`);
    if (baseline.code !== 0) console.log(`baseline failures:\n  ${baseline.failed.join("\n  ")}`);
    if (baseline.code !== 0) throw new Error("baseline suite is red in the copy: mutation results would be meaningless");
    // MUTATE_PAUSE_FILE: while that file exists the run waits between two mutants with no child process alive, so another
    // lane can have the machine (release the build lock, take it back, delete the file) without losing the baseline.
    const pauseFile = process.env.MUTATE_PAUSE_FILE;
    for (const m of mutants) {
      if (pauseFile && existsSync(pauseFile)) {
        console.log(`paused before ${m.id}`);
        while (existsSync(pauseFile)) await new Promise((r) => setTimeout(r, 2000));
        console.log("resumed");
      }
      const path = join(dir, m.file);
      const orig = readFileSync(path, "utf8");
      const a = applyMutant(orig, m);
      if (typeof a === "string") { results.push({ id: m.id, rule: m.rule, file: m.file, status: "STALE", detail: a }); console.log(`STALE    ${m.id}: ${a}`); continue; }
      writeFileSync(path, a.out);
      // Cheapest first. A narrower step can only report a kill: SURVIVED is declared by the full suite alone.
      const stages: [string, string[] | undefined][] = ([["its own test", m.first ?? []], ["related tests", relatedTests(dir, m.file)],
        ["neighbour tests", neighbourTests(dir, m.file)]] as [string, string[]][]).filter(([, files]) => files.length > 0);
      stages.push(["full suite", undefined]);
      let r!: ReturnType<typeof runSuite>, stage = "";
      for (const [name, files] of stages) {
        r = runSuite(dir, files); stage = name;
        if (r.outcome === "failed" || r.outcome === "timeout") break;
        if (r.outcome === "not run") console.log(`           ${name} did not run (${r.why.replace(/\s+/g, " ")})`);
      }
      writeFileSync(path, orig);
      // A suite that hangs until the timeout does catch the mutant, but only slowly: reported apart so it gets a fast test.
      // "NOT RUN": the full suite gave no result, so nothing is known about this mutant.
      const status = r.outcome === "passed" ? "SURVIVED" : r.outcome === "timeout" ? "killed (timeout)" : r.outcome === "failed" ? "killed" : "NOT RUN";
      results.push({ id: m.id, rule: m.rule, file: m.file, status, stage, pass: r.pass, fail: r.fail, ms: r.ms, failed: r.failed.slice(0, 3) });
      console.log(`${status.padEnd(8)} ${m.id}  (${stage}, fail ${r.fail}, ${r.ms} ms)  ${m.rule}`);
      if (status.startsWith("killed")) console.log(`           by: ${r.failed.slice(0, 2).join(" | ")}`);
    }
  } catch (e) {
    console.error(String((e as Error).message));
  } finally {
    // A process a test left behind can hold the copy (EPERM). That must never cost the evidence written below.
    if (process.argv.includes("--keep")) console.log(`kept ${dir}`);
    else try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (e) { console.error(`could not remove ${dir}: ${(e as Error).message}`); }
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
  const outDir = join(root, "Saved", "qa");
  mkdirSync(outDir, { recursive: true });
  const killed = results.filter((r) => String(r.status).startsWith("killed")).length;
  const bad = results.filter((r) => !String(r.status).startsWith("killed"));
  const ok = baseline?.code === 0 && bad.length === 0 && results.length === mutants.length;
  writeFileSync(join(outDir, `mutation-${stamp}.json`), JSON.stringify({ baseline, results }, null, 2));
  const md = [`# QA-3 mutation check: ${ok ? "GREEN" : "RED"}`, "", `baseline: exit ${baseline?.code} pass ${baseline?.pass}; killed ${killed}/${mutants.length}`, "",
    "| mutant | rule | status |", "|---|---|---|", ...results.map((r) => `| ${r.id} | ${r.rule} | ${r.status}${r.detail ? ` (${r.detail})` : ""} |`), ""].join("\n");
  writeFileSync(join(outDir, `mutation-${stamp}.md`), md);
  console.log(`killed ${killed}/${mutants.length}; evidence Saved/qa/mutation-${stamp}.md`);
  process.exitCode = ok ? 0 : 1;
}

if (import.meta.main) await main();
