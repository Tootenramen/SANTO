// Admin API + UI. Bearer-token authenticated (header, not cookie, so there is no CSRF surface), host-header checked
// (DNS-rebinding defense), strict CSP. Bind it to loopback; expose only the ingress port.
// Authn/z (SEC-1): every /api request is authenticated afresh (never cached, so demotion and revocation take effect at
// once) and authorized by `permissionFor(method, path)`. The bootstrap api.token is a break-glass admin ONLY while no
// user exists; after that, people sign in (POST /api/login) or use their own scoped API tokens.
import { parseJsonExact } from "../hooks/exact_json.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { App } from "../app.ts";
import { safeEqual } from "../security/secrets.ts";
import { permissionFor, authorize, AuthError, PERMISSIONS } from "../security/authz.ts";
import type { Principal } from "../security/authz.ts";
import { CaseError } from "../store/cases.ts";
import { TableError } from "../store/tables.ts";
import { computeMetrics, metricsCsv } from "../store/metrics.ts";
import { explainRunFromDb, explainTrigger } from "../ai/explain.ts";
import { investigationReport } from "../ai/investigation.ts";
import { retroHunt } from "../ai/hunt.ts";

/** On demand an analyst waits for it, so the limit is looser than the automatic one (worst measured: 2.5 s at 1 MB). Hooks may
 *  accept bodies up to 10 MB, and a click must not stall ingress for that long. */
export const HUNT_MAX_ALERT_BYTES = 1_048_576;
import { noiseSuggestions } from "../ai/noise.ts";
import { caseBrief } from "../ai/brief.ts";
import { answerFor, caseFromEvent } from "../answer.ts";
import { watchBriefing } from "../briefing.ts";
import { ROLES as FACT_ROLES, notesFor } from "../ai/memory.ts";
import { addFact, listFacts, removeFact } from "../memory_store.ts";
import { secretScopes } from "../secret_scopes.ts";
import { packSummary } from "../security/packsign.ts";
import { openApiToExamples } from "../packs/openapi.ts";
import { posture } from "../security/posture.ts";
import { FileAudit, verifyFile } from "../security/celia/audit.ts";
import { Gate } from "../security/celia/gate.ts";
import { lint as celiaLint } from "../security/celia/lint.ts";
import { recentDecisions, grantList } from "./celia_views.ts";
import { loadAgents, DEFAULT_AGENTS_DIR } from "../ai/agent_files.ts";
import { auditScope } from "../store/db.ts";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web");
const FILES: Record<string, [string, string]> = { "/": ["index.html", "text/html; charset=utf-8"], "/ui.js": ["ui.js", "text/javascript; charset=utf-8"], "/ui.css": ["ui.css", "text/css; charset=utf-8"] };
/** The two brand assets, by exact path: nothing from the request is ever joined into a file name. */
const BRAND: Record<string, [string, string]> = { "/brand/jewel.mp4": ["jewel.mp4", "video/mp4"], "/brand/poster.jpg": ["poster.jpg", "image/jpeg"] };
const FONT_RE = /^\/fonts\/([A-Za-z0-9_-]{1,64}\.woff2)$/;
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; media-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

/** A run row as the API gives it: the stored mark as a yes or no. */
const marked = (r: unknown) => { const row = r as { unconfirmed?: unknown }; return { ...row, unconfirmed: !!row.unconfirmed }; };

/** One `bytes=` range (video players ask for them). null: send the whole file (no header, several ranges, or nonsense). */
export function byteRange(header: string | undefined, size: number): [number, number] | "unsatisfiable" | null {
  const m = /^bytes=([0-9]{0,15})-([0-9]{0,15})$/.exec(header ?? "");
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) { const n = Number(m[2]); return n && size ? [Math.max(0, size - n), size - 1] : "unsatisfiable"; }
  const from = Number(m[1]), to = m[2] ? Number(m[2]) : size - 1;
  if (m[2] && to < from) return null;
  return from < size ? [from, Math.min(to, size - 1)] : "unsatisfiable";
}

/** claude_url: the local "Claude Code in SANTO" bridge (otto/claude), if the operator runs one. Only a loopback address is accepted. */
export type AdminInfo = { ingress_base?: string; ingress_host?: string; data_dir?: string; claude_url?: string; mission_control_url?: string };
const MAX_STREAMS = 20;
let STREAM_BEAT_MS = 15_000;
/** Test seam: shorten the SSE heartbeat (re-authentication) interval. */
export function setStreamBeat(ms: number) { STREAM_BEAT_MS = ms; }

export function makeAdmin(app: App, token: string, allowedHosts: string[], info: AdminInfo = {}) {
  const { db, audit, engine, ingress, auth } = app;
  const rows = (sql: string, ...p: (string | number)[]) => db.prepare(sql).all(...p);
  const one = (sql: string, ...p: (string | number)[]) => db.prepare(sql).get(...p);
  const noUsers = () => (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n === 0;
  const streams = new Set<ServerResponse>();
  // Off unless set. With it, the console page may frame that one address and nothing else changes.
  const claudeUrl = /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(info.claude_url ?? "") ? info.claude_url! : null;
  const missionUrl = /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(info.mission_control_url ?? "") ? info.mission_control_url! : null;
  // CELIA (SANTO-CELIA-4): policy = <data_dir>/celia_policy.json, decisions = <data_dir>/celia_audit.jsonl. No data dir, no policy,
  // unreadable policy or a broken audit file all leave the gate denying everything (fail closed).
  let celiaGate: Gate | undefined;
  const celia = (): Gate => celiaGate ??= (() => {
    let policy: unknown = null, sink: FileAudit | null = null;
    try { if (info.data_dir) policy = JSON.parse(readFileSync(join(info.data_dir, "celia_policy.json"), "utf8")); } catch { policy = null; }
    try { if (info.data_dir) sink = new FileAudit(join(info.data_dir, "celia_audit.jsonl")); } catch { sink = null; }
    const g = new Gate(policy, sink);
    // Grants, revocations and use counts survive a restart (the file was just opened by FileAudit, which verified the chain).
    try { if (info.data_dir && sink && existsSync(join(info.data_dir, "celia_audit.jsonl"))) g.restore(join(info.data_dir, "celia_audit.jsonl")); } catch { /* unreadable audit: the sink is already null/denying */ }
    return g;
  })();
  const BOOTSTRAP: Principal = { user_id: "bootstrap", name: "bootstrap", role: "admin", permissions: [...PERMISSIONS], token_id: "api.token", kind: "api" };

  /** Bearer -> principal, on every request. */
  function principal(bearer: string): Principal | null {
    if (bearer && safeEqual(bearer, token)) return noUsers() ? BOOTSTRAP : null;
    return auth.authenticate(bearer);
  }

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (code: number, obj: unknown, extra: Record<string, string> = {}) => {
      res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": CSP, ...extra });
      res.end(JSON.stringify(obj));
    };
    const host = String(req.headers.host ?? "");
    if (!allowedHosts.includes(host)) return send(421, { error: "bad_host" });
    // CORE-12: an unparseable target ("//", "http://[") is a 400, never an exception (GETs are reachable from any web page).
    let u: URL;
    try { u = new URL(req.url ?? "/", "http://x"); } catch { return send(400, { error: "bad_request" }); }
    const path = u.pathname;
    const head = { "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };

    if (req.method === "GET" && FILES[path]) {
      const [f, type] = FILES[path]!;
      const framing = claudeUrl && type.startsWith("text/html") ? { "content-security-policy": `${CSP}; frame-src 'self' ${claudeUrl}` } : {};
      res.writeHead(200, { "content-type": type, "cache-control": "no-store", ...head, ...framing });
      return void res.end(readFileSync(join(WEB, f)));
    }
    // The console frames its own path; where it leads is the operator's setting, checked above, never page or event data.
    if (claudeUrl && req.method === "GET" && path === "/claude-frame") { res.writeHead(302, { location: claudeUrl + "/", "cache-control": "no-store", ...head }); return void res.end(); }
    if (missionUrl && req.method === "GET" && path === "/mission-control") { res.writeHead(302, { location: missionUrl + "/", "cache-control": "no-store", ...head }); return void res.end(); }
    if (req.method === "GET" && Object.hasOwn(BRAND, path)) {
      const [f, type] = BRAND[path]!;
      const file = join(WEB, "brand", f);
      if (!existsSync(file)) return send(404, { error: "not_found" });
      const bytes = readFileSync(file);
      const common = { "content-type": type, "accept-ranges": "bytes", "cache-control": "public, max-age=86400", ...head };
      const want = byteRange(req.headers.range, bytes.length);
      if (want === "unsatisfiable") { res.writeHead(416, { ...common, "content-range": `bytes */${bytes.length}`, "content-length": "0", "cache-control": "no-store" }); return void res.end(); }
      const part = want ? bytes.subarray(want[0], want[1] + 1) : bytes;
      res.writeHead(want ? 206 : 200, { ...common, "content-length": String(part.length), ...(want ? { "content-range": `bytes ${want[0]}-${want[1]}/${bytes.length}` } : {}) });
      return void res.end(part);
    }
    const font = req.method === "GET" ? FONT_RE.exec(path) : null;
    if (font) {
      const f = join(WEB, "fonts", font[1]!);
      if (!existsSync(f)) return send(404, { error: "not_found" });
      res.writeHead(200, { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable", ...head });
      return void res.end(readFileSync(f));
    }
    if (!path.startsWith("/api/")) return send(404, { error: "not_found" });

    let body: Record<string, unknown> = {};
    if (req.method !== "GET") {
      // Cross-site defenses (a page the operator visits must not be able to drive this API, e.g. lock out logins):
      // a foreign Origin is refused, and a body must be application/json, which forces a CORS preflight we never approve.
      const origin = req.headers.origin;
      if (origin !== undefined && origin !== `http://${host}` && origin !== `https://${host}`) return send(403, { error: "cross_origin" });
      const chunks: Buffer[] = []; let n = 0;
      for await (const c of req) { n += (c as Buffer).length; if (n > 262_144) return send(413, { error: "too_large" }); chunks.push(c as Buffer); }
      if (chunks.length && String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase() !== "application/json") return send(415, { error: "content_type_must_be_application_json" });
      // A long id typed into an approval, a table row or a workflow literal stays its own digits (a number field refuses them).
      try { body = chunks.length ? parseJsonExact(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown> : {}; } catch { return send(400, { error: "bad_json" }); }
      if (body === null || typeof body !== "object" || Array.isArray(body)) return send(400, { error: "body_must_be_object" }); // CORE-12: null.name threw pre-auth
    }

    // The only unauthenticated route: password login (throttled per name and per client address inside Auth).
    if (path === "/api/login" && req.method === "POST") {
      try { return send(200, auth.login(String(body.name ?? ""), String(body.password ?? ""), String(req.socket.remoteAddress ?? "unknown"))); } catch (e) {
        if (e instanceof AuthError) return send(e.code === "throttled" ? 429 : 401, { error: e.code }, e.code === "throttled" ? { "retry-after": "900" } : {});
        throw e;
      }
    }
    const a = String(req.headers.authorization ?? "");
    const bearer = a.startsWith("Bearer ") ? a.slice(7) : "";
    const p = principal(bearer);
    if (!p) return send(401, { error: "unauthorized" });
    if (path === "/api/logout" && req.method === "POST") { auth.logout(bearer); return send(200, { ok: true }); }
    const need = permissionFor(req.method ?? "GET", path);
    if (!authorize(p, need)) return send(403, { error: "forbidden", need });
    const actor = `user:${p.name}`;
    // Break-glass: every audit row this request causes (here or deep in the engine) carries elevated: true.
    auditScope.enterWith(p.break_glass ? { elevated: true } : {});

    const limit = Math.min(Math.max(Number(u.searchParams.get("limit") ?? 100), 1), 500);
    const m = (re: RegExp) => re.exec(path);
    try {
      let x: RegExpExecArray | null;
      if (path === "/api/health") return send(200, { ok: true, audit: (await audit.verifyYielding()).ok });
      if (path === "/api/stream" && req.method === "GET") {
        // Server-sent events over an authenticated fetch (header auth; no cookies, no query tokens). One event per audit row.
        if (streams.size >= MAX_STREAMS) return send(503, { error: "too_many_streams" }, { "retry-after": "5" });
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": CSP, connection: "keep-alive" });
        res.write(`retry: 3000\n\n`);
        const listener = (e: { seq: number; ts: number; actor: string; action: string; data_json: string }) => { res.write(`id: ${e.seq}\nevent: audit\ndata: ${JSON.stringify({ seq: e.seq, ts: e.ts, actor: e.actor, action: e.action, data: JSON.parse(e.data_json) })}\n\n`); };
        // Re-authenticated on every heartbeat: a revoked session or a demoted user loses the stream within 15 s.
        const beat = setInterval(() => { const q = principal(bearer); if (!q || !authorize(q, "read")) { done(); res.end(); } else res.write(`: keep-alive\n\n`); }, STREAM_BEAT_MS);
        beat.unref();
        audit.listeners.add(listener); streams.add(res);
        const done = () => { clearInterval(beat); audit.listeners.delete(listener); streams.delete(res); };
        req.on("close", done); res.on("close", done);
        return;
      }
      if (path === "/api/me") return send(200, { name: p.name, role: p.role, permissions: p.permissions, bootstrap: p === BOOTSTRAP, ...(p.break_glass ? { break_glass: p.break_glass } : {}) }); // present only while elevated
      // Break-glass (security IDEAS #3): a short, reasoned, audited elevation; Auth enforces who may and for how long.
      if (path === "/api/break-glass" && req.method === "POST") return send(201, auth.breakGlass(p, body.reason, typeof body.ttl_ms === "number" ? body.ttl_ms : undefined));
      if ((x = m(/^\/api\/break-glass\/([a-z0-9]{16})$/)) && req.method === "DELETE") { auth.endBreakGlass(p, x[1]!); return send(200, { ok: true }); }
      if (path === "/api/info") return send(200, { ingress_base: info.ingress_base ?? null, ai_provider: app.ai.name, packs: app.packs.list().length, users: !noUsers(), ana_chat: app.anaChat.servers, ...(missionUrl ? { mission_control: true } : {}), ...(claudeUrl ? { claude_url: claudeUrl } : {}) });
      // SEC-14: the security "doctor" (read-only, deterministic): every weakened stance setting with its severity and exact fix.
      if (path === "/api/posture" && req.method === "GET") return send(200, posture({ db, env: process.env, ingressHost: info.ingress_host, dataDir: info.data_dir, now: Date.now(), chain: await audit.verifyYielding() }));
      if (path === "/api/celia/decide" && req.method === "POST") {
        // The caller is authenticated and recorded; the parties named in the request are the caller's assertion about who proposed/executes.
        const d = celia().decide(body);
        return send(200, { ...d, caller: p.name });
      }
      // SANTO-CORE-1: the ANA gate. ANA proposes; CELIA decides; nothing here executes. The proposer is FIXED to ana (the body cannot
      // claim another identity or "human"), the executor is the santo service, so separation of duties always applies.
      if (path === "/api/ana/chat" && req.method === "POST") {
        const r = await app.anaChat.ask(body);
        // who asked and which model answered; never the words
        app.audit.append(`user:${p.name}`, "ana.asked", { ok: r.ok, ...(r.ok ? { server: r.server } : { error: r.error }) });
        return send(r.ok ? 200 : r.status, r);
      }
      if (path === "/api/ana/request" && req.method === "POST") {
        const rq = { id: typeof body.id === "string" && body.id ? body.id : "ana_" + randomBytes(6).toString("hex"), proposer: { id: "ana", kind: "agent" as const }, executor: { id: "santo", kind: "service" as const }, action: body.action, resource: body.resource, ...(typeof body.grantId === "string" ? { grantId: body.grantId } : {}) };
        const d = celia().decide(rq);
        return send(200, { ...d, request_id: rq.id, caller: p.name, executed: false }); // `executed:false` always: the caller acts only on allow, and only through its own audited path
      }
      // Grants: only an interactive session is a human; the bootstrap token and API tokens are refused. The approver is the signed-in user.
      if (path === "/api/celia/grants" && req.method === "POST") {
        if (p.kind !== "session" || p === BOOTSTRAP) return send(403, { error: "human_session_required" });
        const ttl = body.ttl_ms;
        if (typeof ttl !== "number" || !Number.isInteger(ttl) || ttl < 1000 || ttl > 3600000) return send(422, { error: "invalid", detail: "ttl_ms must be an integer 1000..3600000" });
        for (const k of ["proposer", "executor", "action", "resource"]) if (typeof body[k] !== "string" || !body[k]) return send(422, { error: "invalid", detail: `${k} required` });
        const mx = body.max_uses;
        if (mx !== undefined && (!Number.isInteger(mx) || (mx as number) < 1)) return send(422, { error: "invalid", detail: "max_uses must be a positive integer" });
        const now = Date.now();
        const grant = { id: "gr_" + randomBytes(8).toString("hex"), proposer: String(body.proposer), executor: String(body.executor), action: String(body.action), resource: String(body.resource), approver: { id: p.name, kind: "human" as const }, issuedAt: now, expiresAt: now + ttl, ...(mx !== undefined ? { maxUses: mx as number } : {}) };
        try { celia().issue(grant); } catch { return send(503, { error: "audit_unavailable" }); }
        return send(201, grant);
      }
      if ((x = m(/^\/api\/celia\/grants\/(gr_[a-f0-9]{16})\/revoke$/)) && req.method === "POST") {
        if (p.kind !== "session" || p === BOOTSTRAP) return send(403, { error: "human_session_required" });
        return celia().revoke(x[1]!, p.name) ? send(200, { ok: true }) : send(404, { error: "not_found" });
      }
      // Read views for the console (SANTO-EXP-2): derived from the audit file, never from caller input.
      if (path === "/api/celia/decisions" && req.method === "GET") return send(200, info.data_dir ? recentDecisions(join(info.data_dir, "celia_audit.jsonl"), Number(new URL(req.url ?? "/", "http://x").searchParams.get("limit") ?? 50)) : []);
      if (path === "/api/celia/grants" && req.method === "GET") return send(200, info.data_dir ? grantList(join(info.data_dir, "celia_audit.jsonl")) : []);
      if (path === "/api/celia/lint" && req.method === "GET") {
        let pol: unknown = null;
        try { if (info.data_dir) pol = JSON.parse(readFileSync(join(info.data_dir, "celia_policy.json"), "utf8")); } catch { pol = null; }
        return send(200, pol === null ? [{ id: "policy.missing", message: "no readable celia_policy.json: the gate denies everything" }] : celiaLint(pol));
      }
      // SANTO-EXP-4: one shared on-call handoff note (plain text, rendered as text by the console). Human sessions only, both ways.
      if (path === "/api/handoff" && (req.method === "GET" || req.method === "PUT")) {
        if (p.kind !== "session" || p === BOOTSTRAP) return send(403, { error: "human_session_required" });
        if (req.method === "GET") { const r = one("SELECT v FROM meta WHERE k='handoff'") as { v: string } | undefined; return send(200, r ? JSON.parse(r.v) : { text: "", by: null, at: null }); }
        if (typeof body.text !== "string" || body.text.length > 4000) return send(422, { error: "invalid", detail: "text must be a string of at most 4000 characters" });
        const note = { text: body.text, by: p.name, at: Date.now() };
        db.prepare("INSERT INTO meta (k,v) VALUES ('handoff',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(JSON.stringify(note));
        audit.append(actor, "handoff.updated", { by: p.name, chars: note.text.length });
        return send(200, note);
      }
      if (path === "/api/celia/audit/verify" && req.method === "GET") {
        if (!info.data_dir || !existsSync(join(info.data_dir, "celia_audit.jsonl"))) return send(200, { ok: true, count: 0, head: "0".repeat(64) });
        return send(200, verifyFile(join(info.data_dir, "celia_audit.jsonl")));
      }
      if (path === "/api/users" && req.method === "POST") return send(201, auth.createUser(p, { name: String(body.name ?? ""), role: body.role as never, password: body.password === undefined ? undefined : String(body.password) }));
      if (path === "/api/users" && req.method === "GET") return send(200, rows("SELECT id,name,role,disabled,created_at FROM users ORDER BY name"));
      if ((x = m(/^\/api\/users\/(usr_[a-f0-9]+)$/)) && req.method === "PATCH") {
        if (body.role !== undefined) auth.setRole(p, x[1]!, body.role as never);
        if (body.disabled !== undefined) auth.setDisabled(p, x[1]!, body.disabled === true);
        return send(200, one("SELECT id,name,role,disabled,created_at FROM users WHERE id=?", x[1]!));
      }
      // API tokens: the plaintext is returned ONCE (no-store); afterwards only metadata is listed.
      if (path === "/api/tokens" && req.method === "GET") return send(200, p === BOOTSTRAP ? [] : auth.listTokens(p).map((t) => ({ ...(t as object), scopes: JSON.parse((t as { scopes_json: string }).scopes_json), scopes_json: undefined })));
      if (path === "/api/tokens" && req.method === "POST") {
        if (p === BOOTSTRAP) return send(409, { error: "bootstrap_cannot_mint", message: "create a user and sign in first" });
        return send(201, auth.createToken(p, { name: String(body.name ?? "api"), scopes: Array.isArray(body.scopes) ? (body.scopes as never) : undefined, ttl_ms: typeof body.ttl_ms === "number" ? body.ttl_ms : undefined, user_id: typeof body.user_id === "string" ? body.user_id : undefined }));
      }
      if ((x = m(/^\/api\/tokens\/([a-f0-9]+)$/)) && req.method === "DELETE") { auth.revokeToken(p, x[1]!); return send(200, { ok: true }); }
      if (path === "/api/sources" && req.method === "GET") return send(200, rows("SELECT id,hook_id,def_json,enabled,next_at,fails,last_status,created_at FROM sources ORDER BY created_at DESC").map((r) => ({ ...(r as object), def: JSON.parse((r as { def_json: string }).def_json), def_json: undefined })));
      if (path === "/api/sources" && req.method === "POST") { const r = app.sources.create(body as never, p.name); return send(r.ok ? 201 : 422, r); }

      if (path === "/api/hooks" && req.method === "GET")
        // Which hooks are decoys is told only to users.manage; for anyone else the field is absent, never a false "no".
        return send(200, rows("SELECT h.id,h.name,h.auth,h.enabled,h.rate_per_min,h.max_body,h.idempotency_path,h.redact_paths,h.form_json,h.authserv_id,h.shape_json,h.created_at," + (authorize(p, "users.manage") ? "h.canary," : "") + "(SELECT COUNT(*) FROM events e WHERE e.hook_id=h.id) AS events FROM hooks h ORDER BY h.created_at DESC")
          .map((r) => ({ ...(r as object), refused: app.ingress.refusalsOf((r as { id: string }).id), ...("canary" in (r as object) ? { canary: !!(r as { canary: number }).canary } : {}), shape: JSON.parse((r as { shape_json: string }).shape_json), shape_json: undefined, redact_paths: JSON.parse((r as { redact_paths: string | null }).redact_paths ?? "[]"), form: JSON.parse((r as { form_json: string | null }).form_json ?? "null"), form_json: undefined })));
      if (path === "/api/hooks" && req.method === "POST") return send(201, app.createHook(body as never));
      if ((x = m(/^\/api\/hooks\/([a-z0-9_]+)$/)) && req.method === "PATCH") {
        if (body.redact_paths !== undefined) app.setHookRedaction(x[1]!, body.redact_paths, p.name);
        if (body.authserv_id !== undefined) app.setHookAuthservId(x[1]!, body.authserv_id, p.name);
        if (body.form !== undefined) app.setHookForm(x[1]!, body.form, p.name);
        if (body.enabled !== undefined) { db.prepare("UPDATE hooks SET enabled=? WHERE id=?").run(body.enabled ? 1 : 0, x[1]!); audit.append(actor, "hook.enabled", { hook: x[1], enabled: !!body.enabled }); }
        return send(200, { ok: true });
      }
      if ((x = m(/^\/api\/hooks\/([a-z0-9_]+)\/rotate$/)) && req.method === "POST") return send(200, app.rotateHookSecret(x[1]!, body.grace_s === undefined ? undefined : Number(body.grace_s), p.name));
      if ((x = m(/^\/api\/hooks\/([a-z0-9_]+)\/test$/)) && req.method === "POST") {
        const h = ingress.hook(x[1]!); if (!h) return send(404, { error: "no_such_hook" });
        const payload = typeof body.body === "string" ? body.body : JSON.stringify(body.body ?? {});
        return send(202, ingress.ingest(h, { method: "POST", contentType: String(body.contentType ?? "application/json"), query: {}, headers: {}, body: Buffer.from(payload), authReason: "operator-test", source: "operator-test" }));
      }
      // "SANTO builds it for you": what SANTO proposes for a hook, a dry run of one draft, and the approval that turns them on.
      if ((x = m(/^\/api\/hooks\/([a-z0-9_]+)\/drafts$/)) && req.method === "GET") {
        const picked = (u.searchParams.get("pack") ?? "").split(",").filter(Boolean).slice(0, 20);
        const n = Number(u.searchParams.get("limit") ?? NaN);
        const r = app.drafted.list(x[1]!, picked, Number.isFinite(n) ? n : undefined, { recent: u.searchParams.get("recent") === "1" });
        return r ? send(200, r) : send(404, { error: "no_such_hook" });
      }
      if ((x = m(/^\/api\/hooks\/([a-z0-9_]+)\/drafts\/([a-z0-9_-]+)\/try$/)) && req.method === "POST") {
        const r = await app.tryDraft(x[1]!, x[2]!, typeof body.fixture === "string" ? body.fixture : undefined);
        return send(r.ok ? 200 : r.errors[0] === "not_found" ? 404 : 422, r);
      }
      if ((x = m(/^\/api\/hooks\/([a-z0-9_]+)\/drafts\/approve$/)) && req.method === "POST") {
        // Turning automations on is a person's act: never an API token, never the bootstrap token.
        if (p.kind !== "session" || p === BOOTSTRAP) return send(403, { error: "human_session_required" });
        const r = app.drafted.approve(x[1]!, body.drafts, p.name);
        return send(r.ok ? 200 : r.status, r);
      }
      if (path === "/api/events" && req.method === "GET") {
        const hook = u.searchParams.get("hook");
        const q = u.searchParams.get("q");
        if (q !== null) {
          // Substring search over the stored raw bodies (an indicator, a user, an alert id), newest first, bounded to the last
          // 20k events so a search can never scan an unbounded table. LIKE wildcards in the query are matched literally.
          if (q.length < 2 || q.length > 200) return send(422, { error: "q must be 2..200 characters" });
          const pat = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
          return send(200, rows(`SELECT seq,id,hook_id,received_at,method,content_type,body_sha256,auth_reason,source,length(body) AS bytes FROM
            (SELECT * FROM events ${hook ? "WHERE hook_id=?" : ""} ORDER BY seq DESC LIMIT 20000) WHERE CAST(body AS TEXT) LIKE ? ESCAPE '\\' ORDER BY seq DESC LIMIT ?`, ...(hook ? [hook] : []), pat, limit));
        }
        return send(200, hook ? rows("SELECT seq,id,hook_id,received_at,method,content_type,body_sha256,auth_reason,source,length(body) AS bytes FROM events WHERE hook_id=? ORDER BY seq DESC LIMIT ?", hook, limit)
          : rows("SELECT seq,id,hook_id,received_at,method,content_type,body_sha256,auth_reason,source,length(body) AS bytes FROM events ORDER BY seq DESC LIMIT ?", limit));
      }
      if ((x = m(/^\/api\/events\/(evt_[a-f0-9]+)$/)) && req.method === "GET") {
        const s = ingress.scopeOf(x[1]!); if (!s) return send(404, { error: "not_found" });
        const raw = one("SELECT body FROM events WHERE id=?", x[1]!) as { body: Uint8Array };
        // `memory` stands beside the reading and never inside it: what a person confirmed about things named in the event.
        return send(200, { ...s, answer: answerFor(s, raw.body), memory: notesFor(s.body, listFacts(db), Date.now()), raw_text: Buffer.from(raw.body).toString("utf8").slice(0, 200_000), runs: rows("SELECT id,workflow_id,status,unconfirmed,checked_by,checked_at FROM runs WHERE event_id=?", x[1]!).map(marked) });
      }
      if ((x = m(/^\/api\/events\/(evt_[a-f0-9]+)\/replay$/)) && req.method === "POST") {
        const s = ingress.scopeOf(x[1]!); if (!s) return send(404, { error: "not_found" });
        audit.append(actor, "event.replayed", { event: x[1] });
        return send(202, { runs: engine.onEvent(s, p.name) });
      }
      if (path === "/api/workflows" && req.method === "GET") return send(200, rows("SELECT id,name,enabled,version,updated_at,json FROM workflows ORDER BY updated_at DESC").map((r) => ({ ...(r as object), workflow: JSON.parse((r as { json: string }).json), json: undefined })));
      if (path === "/api/workflows" && req.method === "POST") { const r = app.saveWorkflowGated(body, p.name); return send(r.ok ? 201 : 422, r); }
      if (path === "/api/workflows/dry-run" && req.method === "POST") {
        const r = await app.dryRun(typeof body.workflow_id === "string" ? body.workflow_id : body.workflow, String(body.event_id ?? ""));
        return send(r.ok ? 200 : 422, r);
      }
      if (path === "/api/ai/draft-workflow" && req.method === "POST") {
        const r = await app.draftWorkflowFromText(String(body.text ?? ""), String(body.hook_id ?? ""), p.name);
        return send(r.ok ? 201 : r.status, r);
      }
      if ((x = m(/^\/api\/workflows\/([a-z0-9_-]+)\/versions$/)) && req.method === "GET") return send(200, app.workflowVersions(x[1]!));
      if ((x = m(/^\/api\/workflows\/([a-z0-9_-]+)\/rollback$/)) && req.method === "POST") { const r = app.rollbackWorkflow(x[1]!, Number(body.version), p.name); return send(r.ok ? 200 : r.status, r); }
      if (path === "/api/workflows/simulate" && req.method === "POST") { const r = await app.simulate(body.workflow, { limit: typeof body.limit === "number" ? body.limit : undefined }); return send(r.ok ? 200 : 422, r); }
      if ((x = m(/^\/api\/workflows\/([a-z0-9_-]+)$/)) && req.method === "PATCH") { const r = app.setWorkflowEnabled(x[1]!, body.enabled === true, p.name); return send(r.ok ? 200 : r.error === "not_found" ? 404 : 409, r); }
      if ((x = m(/^\/api\/workflows\/([a-z0-9_-]+)\/readiness$/)) && req.method === "GET") { const r = one("SELECT json FROM workflows WHERE id=?", x[1]!) as { json: string } | undefined; return r ? send(200, app.workflowReadiness(JSON.parse(r.json))) : send(404, { error: "not_found" }); }
      // PAR-6 data tables. Rows written here are human-entered, so they are untainted (a run that wrote AI data marked it tainted).
      if (path === "/api/tables" && req.method === "GET") return send(200, app.tables.list());
      if (path === "/api/tables" && req.method === "POST") return send(201, app.tables.create(body.name, String(body.description ?? ""), p.name));
      if ((x = m(/^\/api\/tables\/([a-z0-9_]+)$/)) && req.method === "GET") return send(200, { name: x[1], rows: app.tables.rows(x[1]!, limit, Math.max(Number(u.searchParams.get("offset") ?? 0) || 0, 0)) });
      if ((x = m(/^\/api\/tables\/([a-z0-9_]+)\/rows$/)) && req.method === "POST") {
        // Bulk edit: { rows: [{ key, value, ttl_s? }], delete: [key] }, at most 1000 entries, applied in one transaction.
        const up = Array.isArray(body.rows) ? (body.rows as { key: unknown; value: unknown; ttl_s?: number }[]) : [];
        const del = Array.isArray(body.delete) ? body.delete : [];
        if (up.length + del.length > 1000) return send(413, { error: "too_many_rows", max: 1000 });
        const upserted: string[] = [], deleted: string[] = [];
        db.exec("BEGIN");
        try {
          for (const r of up) upserted.push(app.tables.upsert(x[1]!, r?.key, r?.value, { tainted: false, ttl_s: r?.ttl_s, by: p.name }).key);
          for (const k of del) if (app.tables.remove(x[1]!, k, p.name)) deleted.push(String(k));
          // One attributable record per API write (keys only, never values): a quiet suppression-list edit is visible.
          audit.append(actor, "table.rows_written", { table: x[1], upserted, deleted, by: p.name });
          db.exec("COMMIT");
        } catch (e) { db.exec("ROLLBACK"); throw e; }
        return send(200, { upserted: upserted.length, deleted: deleted.length });
      }
      // Template gallery (PAR-3 files): browse with a readiness checklist, try against a fixture (dry run), install DISABLED.
      if (path === "/api/templates" && req.method === "GET") return send(200, { templates: app.templates.list().map((t) => ({ id: t.id, title: t.title, summary: t.summary, category: t.category, tags: t.tags, attack: t.attack, packs: t.packs, secrets: t.secrets, egress_hosts: t.egress_hosts, fixtures: t.fixtures.map((f) => f.name), installed: rows("SELECT id FROM workflows WHERE id=? OR json_extract(json,'$.from_template.id')=?", t.id, t.id).map((w) => (w as { id: string }).id), readiness: app.workflowReadiness(t.workflow, t.packs) })), errors: app.templates.errors });
      if ((x = m(/^\/api\/templates\/([a-z0-9_-]+)$/)) && req.method === "GET") { const t = app.templates.get(x[1]!); return t ? send(200, { ...t, readiness: app.workflowReadiness(t.workflow, t.packs) }) : send(404, { error: "not_found" }); }
      if ((x = m(/^\/api\/templates\/([a-z0-9_-]+)\/try$/)) && req.method === "POST") { const r = await app.tryTemplate(x[1]!, typeof body.fixture === "string" ? body.fixture : undefined); return send(r.ok ? 200 : 422, r); }
      if ((x = m(/^\/api\/templates\/([a-z0-9_-]+)\/install$/)) && req.method === "POST") {
        const r = app.installTemplate(x[1]!, { hook_id: typeof body.hook_id === "string" ? body.hook_id : undefined, workflow_id: typeof body.workflow_id === "string" ? body.workflow_id : undefined }, p.name);
        return send(r.ok ? 201 : r.status, r.ok ? r : { error: r.error, message: (r as { message?: string }).message, errors: (r as { errors?: string[] }).errors });
      }
      if (path === "/api/runs" && req.method === "GET") {
        // ?unconfirmed=1 is asked of the whole table, not of the newest page: the run to check may be an old one.
        const st = u.searchParams.get("status"), where = [...(st ? ["status=?"] : []), ...(u.searchParams.get("unconfirmed") === "1" ? ["unconfirmed=1"] : [])];
        return send(200, rows(`SELECT id,workflow_id,event_id,status,error,created_at,finished_at,unconfirmed,checked_by,checked_at FROM runs${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT ?`, ...(st ? [st] : []), limit).map(marked));
      }
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)$/)) && req.method === "GET") { const r = one("SELECT id,workflow_id,workflow_version,event_id,status,cursor,error,created_at,started_at,finished_at,triggered_by,wake_at,unconfirmed,checked_by,checked_at FROM runs WHERE id=?", x[1]!); if (!r) return send(404, { error: "not_found" }); return send(200, { ...marked(r), steps: rows("SELECT idx,step_id,type,status,input_json,output_json,error,started_at,finished_at FROM run_steps WHERE run_id=? ORDER BY idx", x[1]!), not_undone: engine.notUndone(x[1]!) }); }
      // AI-6: deterministic "why" (no model call); every line cites the step/approval/field it rests on.
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)\/explain$/)) && req.method === "GET") { const w = explainRunFromDb(db, x[1]!); return w ? send(200, w) : send(404, { error: "not_found" }); }
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)\/steps\/([a-z0-9_-]+)\/report$/)) && req.method === "GET") {
        // PAR-4: the investigation report (headline, decision, findings with citations, timeline, markdown) for an agent step.
        const st = one("SELECT type, output_json FROM run_steps WHERE run_id=? AND step_id=?", x[1]!, x[2]!) as { type: string; output_json: string | null } | undefined;
        if (!st) return send(404, { error: "not_found" });
        if (st.type !== "agent" || !st.output_json) return send(422, { error: "not an agent step with output" });
        return send(200, investigationReport(JSON.parse(st.output_json)));
      }
      // AI-18: replay a recorded agent step with no model and no tool calls; answers whether the engine's decisions follow from it.
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)\/steps\/([a-z0-9_-]+)\/replay$/)) && req.method === "POST") { const r = await engine.replayStep(x[1]!, x[2]!, p.name); return r.ok ? send(200, { identical: r.identical, diffs: r.diffs }) : send(r.error === "not_found" ? 404 : 422, { error: r.error, detail: r.detail }); }
      // PAR-9: a run's end-user tasks (status only, never tokens) and withdrawing an open one.
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)\/tasks$/)) && req.method === "GET") return send(200, app.tasks.list(x[1]!));
      if ((x = m(/^\/api\/tasks\/(tsk_[a-f0-9]{16})\/cancel$/)) && req.method === "POST") { const r = engine.cancelTask(x[1]!, p.name); return send(r.ok ? 200 : 409, r); }
      // Reversible actions: what a run can undo, and the rollback itself (undos newest-first; stops at the first failure).
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)\/compensations$/)) && req.method === "GET") {
        const held = engine.sharedUndos(x[1]!);
        return send(200, (rows("SELECT seq,step_id,action,undo_action,input_json,status,created_at,done_at,done_by,error FROM compensations WHERE run_id=? ORDER BY seq", x[1]!) as { seq: number }[])
          .map((c) => ({ ...c, shared_with: held.filter((h) => h.seq === c.seq).slice(0, 20).map((h) => h.run) })));
      }
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)\/rollback$/)) && req.method === "POST") { const r = await engine.rollbackRun(x[1]!, p.name, String(body.note ?? ""), body.shared_ok === true); return send(r.ok ? 200 : r.error === "not_found" ? 404 : 409, r); }
      // "I checked": it lets a warning be put away, so it takes a person's own session. No API token, no api.token.
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)\/checked$/)) && req.method === "POST") {
        if (p.kind !== "session" || p === BOOTSTRAP) return send(403, { error: "human_session_required" });
        if (body.note !== undefined && typeof body.note !== "string") return send(422, { error: "invalid", detail: "note must be text" });
        const r = engine.markChecked(x[1]!, p.name, body.note as string | undefined);
        return send(r.ok ? 200 : r.error === "not_found" ? 404 : 409, r);
      }
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)\/receipt$/)) && req.method === "GET") { const rc = app.receipt(x[1]!); return rc ? send(200, rc) : send(404, { error: "not_found" }); }
      if ((x = m(/^\/api\/runs\/(run_[a-f0-9]+)\/costs$/)) && req.method === "GET") {
        const calls = rows("SELECT provider,model,ok,ms,input_tokens,output_tokens,cost_usd,estimated,at FROM run_costs WHERE run_id=? ORDER BY seq", x[1]!) as { input_tokens: number; output_tokens: number; cost_usd: number }[];
        return send(200, { calls, input_tokens: calls.reduce((a, c) => a + c.input_tokens, 0), output_tokens: calls.reduce((a, c) => a + c.output_tokens, 0), cost_usd: calls.reduce((a, c) => a + c.cost_usd, 0) });
      }
      if ((x = m(/^\/api\/events\/(evt_[a-f0-9]+)\/explain$/)) && req.method === "GET") {
        const s = ingress.scopeOf(x[1]!); if (!s) return send(404, { error: "not_found" });
        const wf = one("SELECT json,enabled FROM workflows WHERE id=?", u.searchParams.get("workflow") ?? "") as { json: string; enabled: number } | undefined;
        if (!wf) return send(404, { error: "no_such_workflow" });
        return send(200, explainTrigger(JSON.parse(wf.json), s as never, wf.enabled === 1));
      }
      // APP-11, ANA memory. Admins only, the list too: it is a map of the network. Both writes are a person confirming, so
      // they demand that person's own session (no API token, no api.token), and the name stored comes from it.
      if (path === "/api/memory" && req.method === "GET") {
        if (!authorize(p, "users.manage")) return send(403, { error: "forbidden", need: "users.manage" });
        return send(200, { facts: listFacts(db), roles: FACT_ROLES });
      }
      if (path === "/api/memory" && req.method === "POST") {
        if (p.kind !== "session" || p === BOOTSTRAP) return send(403, { error: "human_session_required" });
        const made = addFact(db, audit, body, { user: p.name }, Date.now());
        return "error" in made ? send(422, { error: "invalid", detail: made.error }) : send(201, made);
      }
      if ((x = m(/^\/api\/memory\/(fct_[a-f0-9]{16})$/)) && req.method === "DELETE") {
        if (p.kind !== "session" || p === BOOTSTRAP) return send(403, { error: "human_session_required" });
        return removeFact(db, audit, x[1]!, { user: p.name }) ? send(200, { ok: true }) : send(404, { error: "not_found" });
      }
      if (path === "/api/briefing" && req.method === "GET") return send(200, watchBriefing(db, (e) => ingress.scopeOf(e), { now: Date.now(), hours: u.searchParams.has("hours") ? Number(u.searchParams.get("hours")) : undefined }));
      if (path === "/api/metrics" && req.method === "GET") {
        // PAR-7: ?days=1..365 (default 30) or ?since=&until= (ms); ?format=csv for a per-workflow export.
        const until = Number(u.searchParams.get("until") ?? Date.now());
        const days = Math.min(Math.max(Number(u.searchParams.get("days") ?? 30) || 30, 1), 365);
        const since = Number(u.searchParams.get("since") ?? until - days * 86_400_000);
        if (!Number.isFinite(since) || !Number.isFinite(until) || since >= until) return send(422, { error: "since must be before until" });
        const mx = computeMetrics(db, since, until);
        if (u.searchParams.get("format") === "csv") {
          res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="santo-metrics-${new Date(until).toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store", "x-content-type-options": "nosniff" });
          return void res.end(metricsCsv(mx));
        }
        return send(200, mx);
      }
      if (path === "/api/waiting" && req.method === "GET") return send(200, engine.waiting(limit)); // the "waiting on" inbox: approvals, end-user tasks, timers
      if (path === "/api/queue" && req.method === "GET") return send(200, { backlog: engine.backlog(), active: engine.active, queued: engine.queue.length, oldest_queued_ms: engine.oldestQueuedMs(), saturated: engine.saturated(), waiting_timer: (one("SELECT COUNT(*) AS n FROM runs WHERE status='waiting_timer'") as { n: number }).n });
      if (path === "/api/dead-letters" && req.method === "GET") return send(200, engine.deadLetters(limit));
      if ((x = m(/^\/api\/dead-letters\/(run_[a-f0-9]+)\/requeue$/)) && req.method === "POST") { const r = engine.requeue(x[1]!, p.name); return send(r.ok ? 202 : 409, r); }
      if (path === "/api/approvals" && req.method === "GET") { const st = u.searchParams.get("status") ?? "pending"; return send(200, rows("SELECT * FROM approvals WHERE status=? ORDER BY requested_at DESC LIMIT ?", st, limit).map((r) => { const ap = r as { run_id: string; step_idx: number }; const form = engine.formOf(ap.run_id, ap.step_idx); return form ? { ...ap, form } : ap; })); }
      if ((x = m(/^\/api\/approvals\/(apr_[a-f0-9]+)$/)) && req.method === "POST") {
        const d = body.decision; if (d !== "approved" && d !== "rejected") return send(422, { error: "decision must be approved or rejected" });
        // The approver is the authenticated principal, never a name from the request body (separation of duties relies on it).
        const r = engine.decide(x[1]!, d, p.name, String(body.note ?? ""), body.input); return send(r.ok ? 200 : r.error === "form_invalid" ? 422 : 409, r);
      }
      // AI-16 + AI-11: analyst work (they scan the whole store), so a viewer is refused here even though the route is a read.
      if ((x = m(/^\/api\/events\/(evt_[a-f0-9]+)\/hunt$/)) && req.method === "GET") {
        if (!authorize(p, "cases.write")) return send(403, { error: "analyst_role_required" });
        // The sweep is synchronous and grows with the one alert: a crafted event must not be able to stall ingress on a click.
        const size = one("SELECT LENGTH(body) AS n FROM events WHERE id=?", x[1]!) as { n: number | null } | undefined;
        if ((size?.n ?? 0) > HUNT_MAX_ALERT_BYTES) return send(422, { error: "alert_too_large_to_sweep", max_bytes: HUNT_MAX_ALERT_BYTES });
        const h = retroHunt(db, x[1]!, { now: Date.now(), windowDays: Number(u.searchParams.get("days") ?? 30) || 30 });
        return "error" in h ? send(404, { error: "not_found" }) : send(200, h);
      }
      if (path === "/api/ai/noise" && req.method === "GET") {
        if (!authorize(p, "cases.write")) return send(403, { error: "analyst_role_required" });
        return send(200, noiseSuggestions(db, { now: Date.now(), windowDays: Number(u.searchParams.get("days") ?? 14) || 14 })); // suggestions only: nothing is suppressed
      }
      // AI-17: the handover brief for a case, built from the store with no model.
      if ((x = m(/^\/api\/cases\/(case_[a-f0-9]+)\/brief$/)) && req.method === "GET") { const b = caseBrief(db, x[1]!, Date.now()); return "error" in b ? send(404, { error: "not_found" }) : send(200, b); }
      if (path === "/api/cases" && req.method === "POST") {
        const s = ingress.scopeOf(String(body.event_id ?? "")); if (!s) return send(404, { error: "no_such_event" });
        const r = caseFromEvent(db, app.cases, s, p.name);
        return send(r.created ? 201 : 200, r);
      }
      if (path === "/api/cases" && req.method === "GET") return send(200, rows("SELECT * FROM cases ORDER BY created_at DESC LIMIT ?", limit));
      if (path === "/api/schedules" && req.method === "GET") return send(200, app.scheduler.list());
      if (path === "/api/cases/queue" && req.method === "GET") return send(200, app.cases.queue({ assignee: u.searchParams.get("assignee") ?? undefined, limit }));
      if ((x = m(/^\/api\/cases\/(case_[a-f0-9]+)\/escalate$/)) && req.method === "POST") { app.cases.escalate(x[1]!, p.name, { to: body.to === undefined || body.to === null ? null : String(body.to), reason: String(body.reason ?? "") }); return send(200, app.cases.get(x[1]!)); }
      if ((x = m(/^\/api\/cases\/(case_[a-f0-9]+)$/)) && req.method === "GET") return send(200, app.cases.get(x[1]!));
      if ((x = m(/^\/api\/cases\/(case_[a-f0-9]+)$/)) && req.method === "PATCH") {
        if (body.status !== undefined) app.cases.setStatus(x[1]!, String(body.status), p.name, String(body.note ?? ""));
        if (body.assignee !== undefined) app.cases.assign(x[1]!, body.assignee === null ? null : String(body.assignee), p.name);
        return send(200, app.cases.get(x[1]!));
      }
      if ((x = m(/^\/api\/cases\/(case_[a-f0-9]+)\/comments$/)) && req.method === "POST") { app.cases.comment(x[1]!, String(body.text ?? ""), p.name); return send(201, app.cases.get(x[1]!)); }
      if ((x = m(/^\/api\/cases\/(case_[a-f0-9]+)\/evidence$/)) && req.method === "POST") { app.cases.addEvidence(x[1]!, String(body.event_id ?? ""), p.name, String(body.note ?? "")); return send(201, app.cases.get(x[1]!)); }
      if ((x = m(/^\/api\/cases\/(case_[a-f0-9]+)\/links$/)) && req.method === "POST") { app.cases.link(x[1]!, String(body.case ?? ""), p.name); return send(201, app.cases.get(x[1]!)); }
      if ((x = m(/^\/api\/cases\/(case_[a-f0-9]+)\/merge$/)) && req.method === "POST") { app.cases.merge(x[1]!, String(body.into ?? ""), p.name); return send(200, app.cases.get(String(body.into))); }
      if (path === "/api/agents" && req.method === "GET") return send(200, loadAgents(DEFAULT_AGENTS_DIR, app.packs));
      if (path === "/api/packs" && req.method === "GET") return send(200, {
        packs: app.packs.list().map((k) => ({ id: k.id, name: k.name, version: k.version, description: k.description, vendor: k.vendor, category: k.category, verified: k.verified === true, docs_url: k.docs_url,
          sha256: k.sha256, file: k.file, provenance: k.provenance ?? null, secrets: k.secrets ?? [], egress_hosts: app.packConfig(k.id)?.egress_hosts ?? k.egress_hosts, configured: !!app.packConfig(k.id),
          // The operator's saved (non-secret) values, so the settings dialog can show them: only to who may change them.
          ...(authorize(p, "users.manage") && app.packConfig(k.id)?.config ? { config: app.packConfig(k.id)!.config } : {}),
          actions: Object.fromEntries(Object.entries(k.actions).map(([n, act]) => [n, { title: act.title, description: act.description, input_schema: act.input_schema, requires_approval: act.requires_approval === true }])) })),
        errors: app.packs.errors,
      });
      if ((x = m(/^\/api\/packs\/([a-z0-9_]+)\/config$/)) && req.method === "PUT") { const r = app.configurePack(x[1]!, body as never); return send(r.ok ? 200 : 422, r); }
      if ((x = m(/^\/api\/packs\/([a-z0-9_]+)$/)) && req.method === "GET") {
        // Review before enabling (A7): where the pack can send data, which secrets it reads, which actions act without a gate.
        const k = app.packs.byId.get(x[1]!); if (!k) return send(404, { error: "not_found" });
        return send(200, { pack: k, summary: packSummary(k, { status: k.provenance?.status ?? "unsigned", pack_id: k.id, sha256: k.sha256, publisher: k.provenance?.publisher, kid: k.provenance?.kid, detail: "" }) });
      }
      if ((x = m(/^\/api\/packs\/([a-z0-9_]+)\/repin$/)) && req.method === "POST") return send(200, app.repinPack(x[1]!, String(body.kid ?? ""), p.name));
      // FR33 Bible F12. Generate = preview + mock proof (writes nothing, like a dry run); install writes the pack file: admin only.
      if (path === "/api/packs/generate" && req.method === "POST" && body.openapi !== undefined) { // SANTO-CORE-2: an OpenAPI 3 document instead of curl examples
        const o = openApiToExamples(body.openapi);
        if (o.errors.length) return send(422, { ok: false, errors: o.errors, skipped: o.skipped });
        const r = await app.generatePackFromExamples(o.examples, { id: typeof body.id === "string" ? body.id : undefined, name: typeof body.name === "string" ? body.name : o.title }, p.name);
        return send(r.ok ? 200 : 422, { ...r, openapi_skipped: o.skipped });
      }
      if (path === "/api/packs/generate" && req.method === "POST") { const r = await app.generatePackFromExamples(Array.isArray(body.examples) ? body.examples : [], { id: typeof body.id === "string" ? body.id : undefined, name: typeof body.name === "string" ? body.name : undefined }, p.name); return send(r.ok ? 200 : 422, r); }
      if (path === "/api/packs/install" && req.method === "POST") { const r = app.installGeneratedPack(body.pack, p.name); return send(r.ok ? 201 : 422, r); }
      if (path === "/api/packs/reload" && req.method === "POST") { const r = app.packs.reload(); audit.append(actor, "packs.reloaded", { packs: r.packs.length, rejected: r.errors.length }); return send(200, { packs: r.packs.length, errors: r.errors }); }
      if (path === "/api/audit" && req.method === "GET") return send(200, rows("SELECT seq,ts,actor,action,data_json,entry_hash FROM audit ORDER BY seq DESC LIMIT ?", limit));
      if (path === "/api/audit/export" && req.method === "GET") {
        const x = app.auditExport(p.name);
        res.writeHead(200, { "content-type": "application/json", "content-disposition": `attachment; filename="santo-audit-${x.checkpoint.seq}.json"`, "cache-control": "no-store", "x-content-type-options": "nosniff" });
        return void res.end(JSON.stringify(x));
      }
      if (path === "/api/audit/verify" && req.method === "GET") return send(200, await audit.verifyYielding());
      if (path === "/api/secrets" && req.method === "GET") return send(200, app.secrets.names());
      // Canary (decoy) secrets: admin-only both ways (authz pins the GET to users.manage: listing them would reveal the decoys).
      if (path === "/api/secrets/canaries" && req.method === "GET") return send(200, app.secrets.vault.canaries());
      if ((x = m(/^\/api\/secrets\/([A-Za-z0-9_]{1,64})\/canary$/)) && req.method === "POST") { app.secrets.vault.markCanary(x[1]!, `user:${p.name}`); return send(200, { ok: true }); }
      // What each limit is, so the console can start its dialog from it: names and scopes, never a value or a version. The
      // list says what uses what, so it is the admins' alone, checked here too (an unknown GET defaults to `read`).
      if (path === "/api/secrets/limits" && req.method === "GET") {
        if (!authorize(p, "users.manage")) return send(403, { error: "forbidden", need: "users.manage" });
        return send(200, app.secrets.vault.list().map((r) => ({ name: r.name, scopes: r.scopes })));
      }
      // SEC-4's limits: which workflows, poll sources (source:<id>) and packs may use a secret. Admin-only (the default).
      if ((x = m(/^\/api\/secrets\/([A-Za-z0-9_]{1,64})\/scopes$/)) && req.method === "POST") {
        const made = secretScopes(db, body);
        if ("error" in made) return send(422, { error: "invalid", detail: made.error });
        // A deleted secret keeps its rows, so the vault would "limit" it and say nothing.
        if (!app.secrets.vault.list().some((r) => r.name === x![1])) return send(404, { error: "not_found", detail: `unknown secret ${x[1]}` });
        app.secrets.vault.setScopes(x[1]!, made.scopes, `user:${p.name}`);
        return send(200, { ok: true, name: x[1], scopes: made.scopes });
      }
      if (path === "/api/secrets" && req.method === "POST") { app.secrets.set(String(body.name ?? ""), String(body.value ?? "")); audit.append(actor, "secret.set", { name: body.name }); return send(200, { ok: true }); }
      return send(404, { error: "not_found" });
    } catch (e) {
      if (e instanceof TableError) return send(e.code === "not_found" ? 404 : e.code === "conflict" ? 409 : e.code === "limit" ? 413 : 422, { error: e.code, message: e.message });
      if (e instanceof CaseError) return send(e.code === "not_found" ? 404 : 409, { error: e.code, message: e.message });
      if (e instanceof AuthError) return send(e.code === "forbidden" ? 403 : e.code === "not_found" ? 404 : e.code === "conflict" || e.code === "last_admin" ? 409 : 422, { error: e.code, message: e.message });
      audit.append("admin", "error", { path, error: (e as Error).message });
      return send(400, { error: (e as Error).message });
    }
  };
}
