// Connector generation (FR33 Bible F12): "paste an example API call, get a pack". Pure functions, no I/O.
//   parseCurl(text)         -> a curl command as data (method, url, headers, body, user)
//   generatePack(examples)  -> a declarative pack (packs/<id>.json shape) + the mock-test cases that prove it + honest notes
// The result is ALWAYS verified:false and DATA (never code). The security rules of the pack format are kept by construction:
//   * a credential found in an example call is NEVER written to the pack: it becomes a declared secret name (its value is ignored);
//   * every URL starts with {{ config.base_url }}; the only egress host is the example's host;
//   * input schemas are closed and bounded; anything that is not a plain read requires an approval;
//   * a call we cannot express honestly (cookie auth, raw bodies, a second host) is refused with a reason, not guessed.
import { validatePack } from "./packs.ts";
import type { Pack, PackAction } from "./packs.ts";
import type { Schema } from "./schema.ts";

export type Example = { curl: string; response?: unknown };
export type Case = { action: string; input: unknown; response?: { status?: number; body?: unknown };
  expect?: { method: string; url: string; headers?: Record<string, string>; body?: unknown };
  expect_error?: string };
export type Generated = { ok: boolean; pack?: Pack; cases: Case[]; notes: string[]; errors: string[]; secrets_needed: string[]; skipped: { index: number; reason: string }[] };
export type Parsed = { method: string; url: string; headers: [string, string][]; body?: string; user?: string; notes: string[] };

// ---------- curl parsing ----------
function tokenize(s: string): string[] {
  const out: string[] = [];
  const src = s.replace(/\\\r?\n/g, " ").replace(/\^\r?\n/g, " "); // line continuations (sh and cmd)
  let cur = "", has = false, i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === "'") { const j = src.indexOf("'", i + 1); if (j < 0) throw new Error("unterminated single quote"); cur += src.slice(i + 1, j); has = true; i = j + 1; continue; }
    if (c === '"') {
      let j = i + 1, v = "";
      while (j < src.length && src[j] !== '"') { if (src[j] === "\\" && j + 1 < src.length && /["\\$`]/.test(src[j + 1]!)) { v += src[j + 1]; j += 2; } else v += src[j++]; }
      if (j >= src.length) throw new Error("unterminated double quote");
      cur += v; has = true; i = j + 1; continue;
    }
    if (/\s/.test(c)) { if (has) { out.push(cur); cur = ""; has = false; } i++; continue; }
    if (c === "\\" && i + 1 < src.length) { cur += src[i + 1]; has = true; i += 2; continue; }
    cur += c; has = true; i++;
  }
  if (has) out.push(cur);
  return out;
}

export function parseCurl(text: string): Parsed {
  const t = tokenize(text.trim());
  if (!t.length || !/^curl(\.exe)?$/i.test(t[0]!)) throw new Error("must start with curl");
  const p: Parsed = { method: "", url: "", headers: [], notes: [] };
  const bodies: string[] = [];
  let get = false;
  const VALUE_FLAGS = new Set(["-X", "--request", "-H", "--header", "-d", "--data", "--data-raw", "--data-binary", "--data-urlencode", "--json", "-u", "--user", "--url", "-A", "--user-agent", "-e", "--referer", "--connect-timeout", "-m", "--max-time", "-o", "--output", "--cacert", "--proxy", "-x", "--retry"]);
  for (let i = 1; i < t.length; i++) {
    let a = t[i]!, v: string | undefined;
    const eq = /^(--[a-z-]+)=(.*)$/s.exec(a);
    if (eq) { a = eq[1]!; v = eq[2]!; }
    if (!a.startsWith("-") || a === "-") { if (!p.url && /^https?:\/\//i.test(a)) p.url = a; else if (!p.url && !a.startsWith("-")) p.url = a; continue; }
    if (VALUE_FLAGS.has(a) && v === undefined) { v = t[++i]; if (v === undefined) throw new Error(`${a} needs a value`); }
    switch (a) {
      case "-X": case "--request": p.method = v!.toUpperCase(); break;
      case "-H": case "--header": { const k = v!.indexOf(":"); if (k < 1) throw new Error(`bad header "${v}"`); p.headers.push([v!.slice(0, k).trim(), v!.slice(k + 1).trim()]); break; }
      case "-d": case "--data": case "--data-raw": case "--data-binary": bodies.push(v!); break;
      case "--data-urlencode": bodies.push(v!); p.notes.push("--data-urlencode: values used as given"); break;
      case "--json": bodies.push(v!); p.headers.push(["content-type", "application/json"]); p.headers.push(["accept", "application/json"]); break;
      case "-u": case "--user": p.user = v; break;
      case "--url": p.url = v!; break;
      case "-G": case "--get": get = true; break;
      case "-A": case "--user-agent": break;
      case "-k": case "--insecure": p.notes.push("-k (skip TLS verification) was ignored: connectors always verify TLS"); break;
      default: if (VALUE_FLAGS.has(a)) break; /* -s -L -v -i --compressed ... have no effect on the request shape */
    }
  }
  if (!p.url) throw new Error("no URL found");
  if (bodies.length) p.body = bodies.join("&");
  if (get && p.body) { p.url += (p.url.includes("?") ? "&" : "?") + p.body; p.body = undefined; }
  if (!p.method) p.method = p.body !== undefined ? "POST" : "GET";
  return p;
}

// ---------- naming helpers ----------
const slug = (s: string, max = 40) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, max);
export const CRED_NAME =/(api[-_]?key|apikey|auth|token|secret|password|passwd|bearer|credential|signature|^key$|[-_]key$)/i;
const SKIP_HEADERS = new Set(["host", "content-length", "user-agent", "accept-encoding", "connection", "expect", "accept-language"]);
const isEnvRef = (v: string) => /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(v.trim()) || /^<[^>]+>$/.test(v.trim()) || /^\{\{.*\}\}$/.test(v.trim());
const typeOfValue = (v: unknown): Schema["type"] => v === null ? "string" : Array.isArray(v) ? "array" : typeof v === "number" ? (Number.isInteger(v) ? "integer" : "number") : typeof v === "boolean" ? "boolean" : typeof v === "object" ? "object" : "string";
const SAFE_LITERAL = /^[A-Za-z0-9._~-]*$/;

function packIdFromHost(host: string): string {
  const h = host.replace(/:\d+$/, "").toLowerCase();
  if (/^[\d.]+$/.test(h) || h.includes(":")) return "custom_api";
  const labels = h.split(".").filter(Boolean).filter((l) => !["api", "www", "rest", "apis", "app", "example", "com", "net", "org", "io", "co", "dev", "test", "invalid", "local", "localhost"].includes(l));
  return slug(labels.join("_") || h, 30) || "custom_api";
}

type Built = { name: string; action: PackAction; test: { input: Record<string, unknown>; method: string; path: string; headers: Record<string, string>; body?: unknown; bodyIsForm?: boolean; response: Case["response"] }; secrets: string[]; notes: string[] };

function actionName(method: string, segs: string[], used: Set<string>): string {
  const verb = { GET: "get", HEAD: "head", POST: "create", PUT: "update", PATCH: "update", DELETE: "delete" }[method] ?? "call";
  const words = segs.filter((s) => !/^\{\{/.test(s) && !/^v\d+$/i.test(s) && !/^[0-9]+$/.test(s)).slice(-2).map((s) => slug(s, 14)).filter(Boolean);
  let v = verb;
  const last = segs[segs.length - 1] ?? "";
  if (method === "GET" && last && !/^\{\{/.test(last)) v = "list"; // GET /things (no trailing id) reads a collection
  if (method === "POST" && /search|query|lookup|check|find/i.test(last)) v = "search";
  let base = slug([v, ...words].join("_"), 34) || "call";
  if (!/^[a-z0-9]/.test(base)) base = "a_" + base;
  let n = base, i = 2;
  while (used.has(n)) n = `${base.slice(0, 36)}_${i++}`;
  used.add(n);
  return n;
}

function buildAction(ex: Example, parsed: Parsed, prefix: string, used: Set<string>, secrets: Map<string, string>): Built {
  const notes: string[] = [...parsed.notes];
  const method = parsed.method;
  // path params: {id} and :id become inputs. Anything else in the path stays literal (we cannot know a literal is an id).
  const raw = parsed.url.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, "__PP_$1__");
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error("not a valid URL"); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("only http(s) URLs");
  const props: Record<string, Schema> = {};
  const required: string[] = [];
  const test: Built["test"] = { input: {}, method, path: "", headers: {}, response: ex.response === undefined ? { status: 200, body: {} } : { status: 200, body: ex.response } };
  const addInput = (k0: string, schema: Schema, req: boolean, testVal: unknown): string => {
    let k = slug(k0, 30) || "value", n = k, i = 2;
    while (props[n]) n = `${k}_${i++}`;
    props[n] = schema; if (req) required.push(n); test.input[n] = testVal;
    return n;
  };
  const segTpl: string[] = [], segTest: string[] = [];
  for (const seg of u.pathname.split("/").filter((x) => x !== "")) {
    const pp = /^__PP_(.+)__$/.exec(seg) ?? /^:([A-Za-z_][A-Za-z0-9_]*)$/.exec(decodeURIComponent(seg));
    if (pp) { const n = addInput(pp[1]!, { type: "string", minLength: 1, maxLength: 128, description: `Path parameter ${pp[1]}` }, true, "example-1"); segTpl.push(`{{ input.${n} }}`); segTest.push("example-1"); }
    else { segTpl.push(seg); segTest.push(seg); }
  }
  const headers: Record<string, string> = {};
  const reqSecret = (suffix: string, why: string): string => {
    const name = `${prefix}_${suffix}`.toUpperCase().replace(/[^A-Z0-9_]/g, "_").slice(0, 60);
    if (!secrets.has(name)) secrets.set(name, why);
    return name;
  };
  const fake = (name: string) => `fake-${name.toLowerCase()}-0123456789`;
  // query
  const qTpl: string[] = [], qTest: string[] = [];
  for (const [k, v] of u.searchParams.entries()) {
    const enc = encodeURIComponent(k);
    if (CRED_NAME.test(k)) {
      const s = reqSecret(k.replace(/[^A-Za-z0-9]/g, "_"), `query parameter ${k}`);
      qTpl.push(`${enc}={{ secrets.${s} }}`); qTest.push(`${enc}=${fake(s)}`);
      if (!isEnvRef(v)) notes.push(`A credential was in the query string (${k}). It was not stored: set the secret ${s} instead.`);
      continue;
    }
    const pp = /^__PP_(.+)__$/.exec(v);
    if (pp || isEnvRef(v)) { const n = addInput(pp ? pp[1]! : k, { type: "string", minLength: 1, maxLength: 256 }, true, "example"); qTpl.push(`${enc}={{ input.${n} }}`); qTest.push(`${enc}=example`); continue; }
    const type = /^-?\d+$/.test(v) ? "integer" : /^-?\d+\.\d+$/.test(v) ? "number" : /^(true|false)$/.test(v) ? "boolean" : "string";
    const schema: Schema = type === "string" ? { type, maxLength: 256, examples: [v] } : { type, examples: [type === "boolean" ? v === "true" : Number(v)] };
    const n = addInput(k, schema, false, undefined);
    delete test.input[n];
    if (SAFE_LITERAL.test(v) && v !== "") { qTpl.push(`${enc}={{ default(input.${n}, ${type === "string" ? `'${v}'` : v}) }}`); qTest.push(`${enc}=${v}`); }
    else { required.push(n); props[n]!.examples = undefined; delete props[n]!.examples; test.input[n] = v; qTpl.push(`${enc}={{ input.${n} }}`); qTest.push(`${enc}=${encodeURIComponent(v)}`); }
  }
  // headers
  const auth = parsed.headers.find(([k]) => k.toLowerCase() === "authorization");
  const addAuth = (value: string, scheme: string, suffix: string, label: string) => {
    const s = reqSecret(suffix, label);
    headers["Authorization"] = scheme ? `${scheme} {{ secrets.${s} }}` : `{{ secrets.${s} }}`;
    test.headers["authorization"] = scheme ? `${scheme} ${fake(s)}` : fake(s);
    if (!isEnvRef(value)) notes.push(`A credential was in the Authorization header. It was not stored: set the secret ${s}.`);
  };
  if (auth) {
    const m = /^(Bearer|Basic|Token|Splunk|ApiKey|Api-Key|SSWS|Key)\s+(.*)$/i.exec(auth[1]);
    if (m && m[1]!.toLowerCase() === "basic") { addAuth(m[2]!, "Basic", "BASIC_B64", "Authorization Basic"); notes.push(`Basic auth: store base64(user:password) as the secret ${prefix.toUpperCase()}_BASIC_B64.`); }
    else if (m) addAuth(m[2]!, m[1]!, m[1]!.toLowerCase() === "bearer" ? "TOKEN" : "TOKEN", "Authorization " + m[1]);
    else addAuth(auth[1], "", "TOKEN", "Authorization");
  } else if (parsed.user !== undefined) {
    addAuth(parsed.user, "Basic", "BASIC_B64", "-u user:password");
    notes.push(`-u user:password: the password was not stored. Store base64(user:password) as the secret ${prefix.toUpperCase()}_BASIC_B64.`);
  }
  for (const [k, v] of parsed.headers) {
    const lk = k.toLowerCase();
    if (lk === "authorization" || SKIP_HEADERS.has(lk)) continue;
    if (lk === "cookie") throw new Error("cookie / session auth is not supported yet (the pack format has no login step)");
    if (CRED_NAME.test(k)) { const s = reqSecret(k.replace(/[^A-Za-z0-9]/g, "_"), `header ${k}`); headers[k] = `{{ secrets.${s} }}`; test.headers[lk] = fake(s); if (!isEnvRef(v)) notes.push(`A credential was in the ${k} header. It was not stored: set the secret ${s}.`); }
    else if (["content-type", "accept"].includes(lk)) headers[k] = v;
    else { headers[k] = v; notes.push(`Header ${k} is sent as written; remove it if it is not needed.`); }
  }
  // body
  let body: unknown, bodyEncoding: "json" | "form" | undefined;
  const ct = (parsed.headers.find(([k]) => k.toLowerCase() === "content-type") ?? ["", ""])[1].toLowerCase();
  if (parsed.body !== undefined) {
    let j: unknown, isJson = false;
    try { j = JSON.parse(parsed.body); isJson = true; } catch { /* maybe form */ }
    if (isJson && j && typeof j === "object" && !Array.isArray(j)) {
      const out: Record<string, unknown> = {}, tb: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(j as Record<string, unknown>)) {
        if (CRED_NAME.test(k) && typeof val === "string") { const s = reqSecret(k, `body field ${k}`); out[k] = `{{ secrets.${s} }}`; tb[k] = fake(s); if (!isEnvRef(val)) notes.push(`A credential was in the body (${k}). It was not stored: set the secret ${s}.`); continue; }
        const type = typeOfValue(val);
        const schema: Schema = type === "string" ? { type, maxLength: 4000 } : { type };
        if (type === "array") schema.maxItems = 1000;
        const n = addInput(k, schema, true, val);
        out[k] = `{{ input.${n} }}`; tb[k] = val;
      }
      body = out; test.body = tb; bodyEncoding = "json";
      if (!ct) headers["Content-Type"] = "application/json";
    } else if (isJson) {
      const n = addInput("body", { type: typeOfValue(j) }, true, j);
      body = `{{ input.${n} }}`; test.body = j; bodyEncoding = "json";
    } else if (/^[^=&\s]+=[^&]*(&[^=&\s]+=[^&]*)*$/.test(parsed.body) && !ct.includes("json")) {
      const out: Record<string, string> = {}, tb: Record<string, string> = {};
      for (const [k, val] of new URLSearchParams(parsed.body).entries()) {
        if (CRED_NAME.test(k)) { const s = reqSecret(k, `form field ${k}`); out[k] = `{{ secrets.${s} }}`; tb[k] = fake(s); if (!isEnvRef(val)) notes.push(`A credential was in the form body (${k}). It was not stored: set the secret ${s}.`); continue; }
        const n = addInput(k, { type: "string", maxLength: 2000 }, true, val);
        out[k] = `{{ input.${n} }}`; tb[k] = val;
      }
      body = out; test.body = tb; test.bodyIsForm = true; bodyEncoding = "form";
    } else throw new Error("this body is neither JSON nor form fields; raw bodies are not supported yet");
  }
  const path = "/" + segTpl.join("/"), tpath = "/" + segTest.join("/");
  test.path = tpath + (qTest.length ? "?" + qTest.join("&") : "");
  const http: PackAction["http"] = { method, url: `{{ config.base_url }}${path}${qTpl.length ? "?" + qTpl.join("&") : ""}`, ...(Object.keys(headers).length ? { headers } : {}), ...(body !== undefined ? { body, ...(bodyEncoding === "form" ? { body_encoding: "form" as const } : {}) } : {}) };
  const readOnly = method === "POST" && /(search|query|lookup|check|find|list)$/i.test(segTpl[segTpl.length - 1] ?? "");
  const name = actionName(method, segTpl, used);
  const plain = ["GET", "HEAD"].includes(method);
  const action: PackAction & { read_only?: boolean } = {
    title: `${method} ${path.replace(/\{\{ input\.([a-z0-9_]+) \}\}/g, "{$1}")}`.slice(0, 120),
    description: `${method} ${path.replace(/\{\{ input\.([a-z0-9_]+) \}\}/g, "{$1}")} on the host from your example call. Generated by POWER: review before use.`,
    ...(plain ? {} : readOnly ? { read_only: true } : { requires_approval: true }),
    input_schema: { type: "object", additionalProperties: false, ...(required.length ? { required } : {}), properties: props },
    http,
  };
  if (!plain && !readOnly) notes.push(`${method} changes data on their side, so this action requires an approval. If it only reads, set read_only instead.`);
  if (ex.response && typeof ex.response === "object" && !Array.isArray(ex.response)) {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(ex.response as Record<string, unknown>)) {
      if (Object.keys(out).length >= 8) break;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
      if (v === null || ["string", "number", "boolean"].includes(typeof v)) out[k.toLowerCase()] = `{{ response.body.${k} }}`;
    }
    if (Object.keys(out).length) action.output = out;
  }
  return { name, action, test, secrets: [...secrets.keys()], notes };
}

/** Examples -> pack + proof cases. Never throws: refusals are reported per example. */
export function generatePack(examples: Example[], opts: { id?: string; name?: string } = {}): Generated {
  const res: Generated = { ok: false, cases: [], notes: [], errors: [], secrets_needed: [], skipped: [] };
  if (!Array.isArray(examples) || !examples.length) { res.errors.push("give at least one example call"); return res; }
  if (examples.length > 40) { res.errors.push("at most 40 example calls at a time"); return res; }
  const parsed: { i: number; ex: Example; p: Parsed }[] = [];
  examples.forEach((ex, i) => {
    try {
      if (typeof ex?.curl !== "string" || ex.curl.length > 20_000) throw new Error("curl must be a string under 20 KB");
      parsed.push({ i, ex, p: parseCurl(ex.curl) });
    } catch (e) { res.skipped.push({ index: i, reason: (e as Error).message }); }
  });
  if (!parsed.length) { res.errors.push("no usable example call: " + res.skipped.map((s) => `#${s.index + 1}: ${s.reason}`).join("; ")); return res; }
  let origin: URL;
  try { origin = new URL(parsed[0]!.p.url.replace(/\{[^}]*\}/g, "x")); } catch { res.errors.push("first example has no valid URL"); return res; }
  const id = opts.id !== undefined ? opts.id : packIdFromHost(origin.host);
  const prefix = id.toUpperCase();
  const used = new Set<string>(), secrets = new Map<string, string>();
  const actions: Record<string, PackAction> = {};
  const built: Built[] = [];
  for (const { i, ex, p } of parsed) {
    try {
      const o = new URL(p.url.replace(/\{[^}]*\}/g, "x"));
      if (o.host !== origin.host || o.protocol !== origin.protocol) throw new Error(`a different host (${o.host}); one pack talks to one host, so make a second pack for it`);
      const b = buildAction(ex, p, prefix, used, secrets);
      actions[b.name] = b.action; built.push(b);
    } catch (e) { res.skipped.push({ index: i, reason: (e as Error).message }); }
  }
  if (!built.length) { res.errors.push("no example could be turned into an action: " + res.skipped.map((s) => `#${s.index + 1}: ${s.reason}`).join("; ")); return res; }
  const name = opts.name?.trim() || origin.host;
  const pack: Pack & { read_only?: never } = {
    id, name, version: "0.1.0", vendor: name, category: "generic", verified: false,
    description: `Generated by POWER from ${built.length} example call${built.length === 1 ? "" : "s"} to ${origin.host}. Unverified: it is proven against a local mock only, never against the live service. Review every action before use.`,
    secrets: [...secrets.keys()], egress_hosts: [origin.host], config: { base_url: origin.origin },
    config_schema: { type: "object", additionalProperties: false, required: ["base_url"], properties: { base_url: { type: "string", format: "uri" } } },
    actions,
  };
  const errs = validatePack(pack);
  if (errs.length) { res.errors.push(...errs.map((e) => `generated pack is invalid: ${e}`)); return res; }
  for (const b of built) {
    res.notes.push(...b.notes.map((n) => `${b.name}: ${n}`));
    const ok: Case = { action: b.name, input: b.test.input, response: b.test.response,
      expect: { method: b.test.method, url: b.test.path, ...(Object.keys(b.test.headers).length ? { headers: b.test.headers } : {}), ...(b.test.body !== undefined ? { body: b.test.bodyIsForm ? new URLSearchParams(b.test.body as Record<string, string>).toString() : b.test.body } : {}) } };
    res.cases.push(ok, { action: b.name, input: { ...b.test.input, __unexpected__: "x" }, expect_error: "input" });
  }
  for (const [s, why] of secrets) res.secrets_needed.push(`${s} (${why})`);
  res.pack = pack; res.ok = true;
  res.skipped.sort((a, b) => a.index - b.index);
  return res;
}
