// SANTO-CORE-2 (F12 hardening, offline half): connector generation from an OpenAPI 3.x document.
//   openApiToExamples(doc) -> one synthetic curl example per operation (+ honest skips)
//   generateFromOpenApi(doc) -> generatePack() over those examples, with the operation count and wall time
// Nothing new is trusted: every operation goes through generate.ts, so the pack rules hold by construction (credentials become secret NAMES,
// one host, closed input schemas, non-GET needs approval, verified:false). We never fetch anything: local #/ refs only, JSON only.
// Refused, with a reason per operation and never guessed: Swagger 2.0, relative/variable-less servers, cookie / mutualTLS auth, an
// apiKey whose name the credential detector would not recognise (it would be stored as a literal), multipart and binary bodies, external $refs.
import { generatePack, CRED_NAME } from "./generate.ts";
import type { Example, Generated } from "./generate.ts";

type J = Record<string, any>;
export type OpenApiResult = { examples: Example[]; skipped: { op: string; reason: string }[]; errors: string[]; title?: string };
export type OpenApiGenerated = Generated & { operations: number; examples_built: number; openapi_skipped: { op: string; reason: string }[]; ms: number };

const METHODS = ["get", "post", "put", "patch", "delete"];
const MAX_OPS = 40; // generatePack's own cap

function resolve(doc: J, node: any, depth = 0): any {
  let n = node, hops = 0;
  while (n && typeof n === "object" && typeof n.$ref === "string") {
    if (++hops > 16 || depth > 16) throw new Error("$ref chain too deep (or cyclic)");
    if (!n.$ref.startsWith("#/")) throw new Error(`external $ref ${n.$ref.slice(0, 60)} is not fetched`);
    let t: any = doc;
    for (const part of n.$ref.slice(2).split("/")) { t = t?.[part.replace(/~1/g, "/").replace(/~0/g, "~")]; if (t === undefined) throw new Error(`unresolved $ref ${n.$ref.slice(0, 60)}`); }
    n = t;
  }
  return n;
}

/** A plausible example value for a schema (example > default > enum > by type). Bounded depth; cycles end at depth 5. */
/** Per-document node budget: allOf fan-out over self-refs is N^depth, so cap total work (reset per openApiToExamples call). */
let budget = 5000;
function sample(doc: J, schema: any, depth = 0): unknown {
  if (--budget < 0) return "example";
  const s: any = resolve(doc, schema); // throws on an external or unresolved $ref: the operation is skipped with that reason
  if (!s || typeof s !== "object" || depth > 5) return "example";
  if (s.example !== undefined) return s.example;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  if (Array.isArray(s.allOf)) { const out: J = {}; for (const p of s.allOf.slice(0, 6)) { const v = sample(doc, p, depth + 1); if (v && typeof v === "object" && !Array.isArray(v)) Object.assign(out, v); } return out; }
  for (const k of ["oneOf", "anyOf"]) if (Array.isArray(s[k]) && s[k].length) return sample(doc, s[k][0], depth + 1);
  const type = s.type ?? (s.properties ? "object" : s.items ? "array" : "string");
  switch (type) {
    case "integer": return typeof s.minimum === "number" ? s.minimum : 1;
    case "number": return typeof s.minimum === "number" ? s.minimum : 1.5;
    case "boolean": return true;
    case "array": return [sample(doc, s.items ?? {}, depth + 1)];
    case "object": {
      const out: J = {};
      for (const [k, v] of Object.entries<any>(s.properties ?? {}).slice(0, 12)) out[k] = sample(doc, v, depth + 1);
      return out;
    }
    default: {
      const f = s.format;
      return f === "date-time" ? "2026-01-01T00:00:00Z" : f === "date" ? "2026-01-01" : f === "email" ? "user@example.com" : f === "uuid" ? "123e4567-e89b-12d3-a456-426614174000" : f === "uri" ? "https://example.com/x" : "example";
    }
  }
}

const q = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

function serverBase(doc: J): string {
  const s = Array.isArray(doc.servers) && doc.servers.length ? doc.servers[0] : null;
  if (!s || typeof s.url !== "string") throw new Error("no servers[0].url: the pack needs the API's base URL");
  const url = s.url.replace(/\{([^}]+)\}/g, (_m: string, k: string) => {
    const d = s.variables?.[k]?.default;
    if (typeof d !== "string") throw new Error(`server variable {${k}} has no default`);
    return d;
  });
  if (!/^https?:\/\/[^/\s]+/i.test(url)) throw new Error(`servers[0].url "${url.slice(0, 80)}" is not an absolute http(s) URL`);
  return url.replace(/\/+$/, "");
}

export function openApiToExamples(input: unknown): OpenApiResult {
  budget = 5000;
  const r: OpenApiResult = { examples: [], skipped: [], errors: [] };
  let doc: J;
  try { doc = typeof input === "string" ? JSON.parse(input) : (input as J); } catch { r.errors.push("not JSON (YAML is not parsed: convert it to JSON first)"); return r; }
  if (!doc || typeof doc !== "object") { r.errors.push("not an OpenAPI document"); return r; }
  if (doc.swagger) { r.errors.push(`Swagger ${String(doc.swagger).slice(0, 8)} is not supported: convert to OpenAPI 3`); return r; }
  if (typeof doc.openapi !== "string" || !doc.openapi.startsWith("3.")) { r.errors.push("missing or unsupported `openapi` version (3.x only)"); return r; }
  if (!doc.paths || typeof doc.paths !== "object") { r.errors.push("no `paths`"); return r; }
  r.title = typeof doc.info?.title === "string" ? doc.info.title.slice(0, 80) : undefined;
  let base: string;
  try { base = serverBase(doc); } catch (e) { r.errors.push((e as Error).message); return r; }
  const basePath = new URL(base).pathname.replace(/\/+$/, "");
  const origin = new URL(base).origin;
  const schemes: J = doc.components?.securitySchemes ?? {};

  for (const [path, item0] of Object.entries<any>(doc.paths)) {
    let item: J;
    try { item = resolve(doc, item0); } catch (e) { r.skipped.push({ op: path, reason: (e as Error).message }); continue; }
    for (const method of METHODS) {
      if (!item?.[method]) continue;
      const op = `${method.toUpperCase()} ${path}`;
      if (r.examples.length >= MAX_OPS) { r.skipped.push({ op, reason: `over the ${MAX_OPS}-operation cap per pack: generate again with a trimmed spec` }); continue; }
      try { r.examples.push(buildExample(doc, schemes, item, method, path, base, origin, basePath)); }
      catch (e) { r.skipped.push({ op, reason: (e as Error).message }); }
    }
  }
  if (!r.examples.length && !r.errors.length) r.errors.push("no operation could be turned into an example: " + r.skipped.slice(0, 5).map((s) => `${s.op}: ${s.reason}`).join("; "));
  return r;
}

function buildExample(doc: J, schemes: J, item: J, method: string, path: string, _base: string, origin: string, basePath: string): Example {
  const op = item[method] as J;
  const params: J[] = [];
  for (const p of [...(item.parameters ?? []), ...(op.parameters ?? [])]) {
    const rp = resolve(doc, p);
    const i = params.findIndex((x) => x.name === rp.name && x.in === rp.in);
    if (i >= 0) params[i] = rp; else params.push(rp); // operation-level overrides path-level
  }
  const headers: string[] = [];
  let user: string | undefined;
  // security: the operation's own requirement list wins over the document's; the first requirement's first scheme is used.
  const reqs: J[] = Array.isArray(op.security) ? op.security : Array.isArray(doc.security) ? doc.security : [];
  const first = reqs.find((x) => x && Object.keys(x).length);
  const query: string[] = [];
  if (first) {
    const name = Object.keys(first)[0]!;
    const sc = resolve(doc, schemes[name]);
    if (!sc) throw new Error(`security scheme ${name} is not defined`);
    if (sc.type === "http" && /^bearer$/i.test(sc.scheme)) headers.push("Authorization: Bearer $TOKEN");
    else if (sc.type === "http" && /^basic$/i.test(sc.scheme)) headers.push("Authorization: Basic $BASIC_B64");
    else if (sc.type === "oauth2" || sc.type === "openIdConnect") headers.push("Authorization: Bearer $TOKEN");
    else if (sc.type === "apiKey" && (sc.in === "header" || sc.in === "query")) {
      if (typeof sc.name !== "string" || !CRED_NAME.test(sc.name)) throw new Error(`apiKey parameter "${String(sc.name).slice(0, 40)}" is not recognised as a credential name, so it would be stored literally`);
      if (sc.in === "header") headers.push(`${sc.name}: $API_KEY`); else query.push(`${encodeURIComponent(sc.name)}=$API_KEY`);
    } else throw new Error(`security scheme type ${sc.type}${sc.in ? " in " + sc.in : ""} is not supported (no cookie or mutual-TLS login in the pack format)`);
  }
  for (const p of params) {
    if (p.in === "path" || (p.in === "query" && p.required)) {
      const v = String(sample(doc, p.schema ?? { type: "string" }));
      if (p.in === "query") query.push(`${encodeURIComponent(p.name)}=${encodeURIComponent(v)}`);
    } else if (p.in === "header" && p.required && !/^(accept|content-type|authorization)$/i.test(p.name)) headers.push(`${p.name}: ${String(sample(doc, p.schema ?? { type: "string" }))}`);
    else if (p.in === "cookie" && p.required) throw new Error(`required cookie parameter ${String(p.name).slice(0, 40)}: cookie auth is not supported`);
  }
  // body
  let bodyArg = "";
  if (op.requestBody) {
    const rb = resolve(doc, op.requestBody);
    const content: J = rb?.content ?? {};
    const json = Object.keys(content).find((k) => /^application\/(.+\+)?json/i.test(k));
    const form = Object.keys(content).find((k) => /^application\/x-www-form-urlencoded/i.test(k));
    if (json) {
      const v = sample(doc, content[json].schema ?? {});
      headers.push("Content-Type: application/json");
      bodyArg = ` -d ${q(JSON.stringify(v).replace(/'/g, "\\u0027"))}`;
    } else if (form) {
      const v = sample(doc, content[form].schema ?? {});
      if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("form body is not an object");
      const body = Object.entries(v as J).map(([k, x]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(x))}`).join("&");
      headers.push("Content-Type: application/x-www-form-urlencoded");
      bodyArg = ` -d ${q(body)}`;
    } else if (rb?.required !== false || Object.keys(content).length) throw new Error(`request body type ${Object.keys(content)[0] ?? "(none)"} is not supported (JSON and form only)`);
  }
  const url = origin + basePath + (path.startsWith("/") ? path : "/" + path) + (query.length ? "?" + query.join("&") : "");
  // The example reply (for output mapping and the mock): first 2xx JSON example/schema.
  let response: unknown;
  for (const [code, rsp0] of Object.entries<any>(op.responses ?? {})) {
    if (!/^2\d\d$/.test(code)) continue;
    try {
      const rsp = resolve(doc, rsp0);
      const c = rsp?.content?.["application/json"];
      if (c) { response = c.example ?? sample(doc, c.schema ?? {}); break; }
    } catch { /* no response example */ }
  }
  const curl = `curl -X ${method.toUpperCase()} ${q(url)}${headers.map((h) => ` -H ${q(h)}`).join("")}${user ? ` -u ${q(user)}` : ""}${bodyArg}`;
  return { curl, ...(response !== undefined && response !== null && typeof response === "object" ? { response } : {}) };
}

export function generateFromOpenApi(input: unknown, opts: { id?: string; name?: string } = {}): OpenApiGenerated {
  const t0 = performance.now();
  const ex = openApiToExamples(input);
  const empty: OpenApiGenerated = { ok: false, cases: [], notes: [], errors: [...ex.errors], secrets_needed: [], skipped: [], operations: ex.examples.length + ex.skipped.length, examples_built: ex.examples.length, openapi_skipped: ex.skipped, ms: 0 };
  if (ex.errors.length) { empty.ms = performance.now() - t0; return empty; }
  const g = generatePack(ex.examples, { name: ex.title, ...opts });
  return { ...g, operations: ex.examples.length + ex.skipped.length, examples_built: ex.examples.length, openapi_skipped: ex.skipped, ms: performance.now() - t0 };
}
