// SANTO-LABASE-1 / AI-1. LABASE is the Director's second machine: an LM Studio (OpenAI-compatible) server on his own
// network. This module is configuration plus an honest doctor, nothing else: it adds a route to the existing
// RoutedProvider (router.ts), which already owns fallback order, timeouts, the circuit breaker and the token ledger.
//
// Rules this file enforces:
//  - Default OFF. LABASE is used only when a config file says `"enabled": true`. No file, no route.
//  - Private network only. host and base_url must be a loopback, RFC1918 or unique-local IP literal (or localhost), and
//    redirects are refused: "your data stays yours" means alert text never leaves the Director's own network this way.
//    VERDE (this machine, the second local route) is held to loopback.
//  - Each server's API token comes from its own environment variable and from nowhere else. A config file holding one is
//    refused. The token goes only to that server's validated address, and is masked out of anything the server sends back.
//  - Model output is untrusted data, like any provider's. This adapter returns text; the engine's taint tracking and
//    CELIA decide what text may do.
//  - The doctor never throws and never claims more than it measured.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { OpenAICompatProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";
import type { Route } from "./router.ts";
import { safeFetch, isMetadataAddress } from "../security/ssrf.ts";

export type LabaseConfig = {
  enabled: boolean;
  host: string;
  port: number;
  base_url: string;
  model: string;
  timeout_ms: number;
  max_tokens: number;
};

export type LabaseLoad = { config: LabaseConfig | null; problems: string[]; source: string | null };

const DEFAULTS = { timeout_ms: 120_000, max_tokens: 4096 };

/** True for loopback, RFC1918 and unique-local (fc00::/7) IP literals, and "localhost". Names (including *.local) are
 *  refused: a name's spelling says nothing about where it resolves. Link-local and metadata addresses are refused. */
export function isPrivateHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1") return true;
  if (isMetadataAddress(h)) return false;
  if (net.isIPv4(h)) {
    const [a, b] = h.split(".").map(Number) as [number, number];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return net.isIPv6(h) && /^f[cd][0-9a-f]{2}:/.test(h);
}

/** The host as a URL normalizes it, unbracketed, with "localhost" pinned to 127.0.0.1 so no name is ever resolved. */
function dialHost(host: string): string {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost") return "127.0.0.1";
  try { return new URL(`http://${h.includes(":") ? `[${h}]` : h}`).hostname.replace(/^\[|\]$/g, ""); } catch { return h; }
}

/** True only for this machine: 127.0.0.0/8, ::1 and "localhost". */
export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "::1" || (net.isIPv4(h) && h.startsWith("127."));
}

/** The two local model servers, in routing order. */
export type LocalName = "labase" | "verde";
type LocalSpec = { label: string; configEnv: string; tokenEnv: string; defaultFile: string; hostOk: (h: string) => boolean; refusal: string };
export const LOCAL_SPECS: Record<LocalName, LocalSpec> = {
  labase: { label: "LABASE", configEnv: "SANTO_LABASE_CONFIG", tokenEnv: "SANTO_LABASE_TOKEN", defaultFile: "santo_labase.json",
    hostOk: isPrivateHost, refusal: "is not on a private network (a private IP address or localhost is required); LABASE routes never leave the Director's network" },
  verde: { label: "VERDE", configEnv: "SANTO_VERDE_CONFIG", tokenEnv: "SANTO_VERDE_TOKEN", defaultFile: "santo_verde.json",
    hostOk: isLoopbackHost, refusal: "is not this machine (VERDE takes a loopback address or localhost only)" },
};

/** Keys that would put a credential in a file. "max_tokens" is not one: only the singular endings count. */
const SECRET_KEY = /(?:token|apikey|auth|authorization|bearer|secret|password|headers)$/;

type Token = { value?: string; problem?: string };
/** The server's token from its own variable: never another one, never a file. The problem text never repeats the value. */
function tokenFor(name: LocalName, env: NodeJS.ProcessEnv): Token {
  const v = env[LOCAL_SPECS[name].tokenEnv]?.trim();
  if (!v) return {};
  return /^[\x21-\x7e]{1,4096}$/.test(v) ? { value: v } : { problem: `${LOCAL_SPECS[name].tokenEnv} holds spaces or characters that cannot be sent in a header; it is not used` };
}

/** Parse and validate a config object. Pure: no file, no network. enabled stays false unless it is literally true. */
export function parseLabaseConfig(raw: unknown, name: LocalName = "labase"): { config: LabaseConfig | null; problems: string[] } {
  const spec = LOCAL_SPECS[name];
  const problems: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { config: null, problems: ["config is not a JSON object"] };
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).some((k) => SECRET_KEY.test(k.toLowerCase().replace(/[^a-z]/g, "")))) {
    problems.push(`a credential is in the config file: remove it; the ${spec.label} token is read only from the ${spec.tokenEnv} environment variable`);
  }
  const enabled = r.enabled === true;
  let host = typeof r.host === "string" ? r.host.trim() : "";
  let port = Number(r.port);
  const baseUrl = typeof r.base_url === "string" ? r.base_url.trim() : "";
  let urlHost = "";
  if (baseUrl) {
    try {
      const u = new URL(baseUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") problems.push("base_url must be http or https");
      if (u.username || u.password) problems.push(`base_url must not carry a user name or password; the ${spec.label} token is read only from ${spec.tokenEnv}`);
      urlHost = u.hostname;
      host = host || u.hostname;
      if (!Number.isFinite(port) || port <= 0) port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
    } catch { problems.push("base_url is not a valid URL"); }
  }
  if (!host) problems.push("host is missing");
  else {
    // base_url is what gets dialled, so it is checked too, not only `host`.
    for (const h of new Set(urlHost ? [host, urlHost] : [host])) {
      if (!spec.hostOk(h)) problems.push(`host ${h} ${spec.refusal}`);
    }
    if (urlHost && dialHost(urlHost) !== dialHost(host)) problems.push(`host ${host} and base_url host ${urlHost} name different machines`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("port must be 1-65535");
  const model = typeof r.model === "string" ? r.model.trim() : "";
  if (!model) problems.push("model is missing");
  const timeout_ms = Number.isFinite(Number(r.timeout_ms)) && Number(r.timeout_ms) > 0 ? Number(r.timeout_ms) : DEFAULTS.timeout_ms;
  const max_tokens = Number.isFinite(Number(r.max_tokens)) && Number(r.max_tokens) > 0 ? Number(r.max_tokens) : DEFAULTS.max_tokens;
  if (problems.length) return { config: null, problems };
  const origin = baseUrl ? new URL(baseUrl) : null;
  if (origin?.hostname === "localhost") origin.hostname = "127.0.0.1";
  const dial = dialHost(host);
  const base = origin ? `${origin.protocol}//${origin.host}${origin.pathname.replace(/\/+$/, "")}` : `http://${dial.includes(":") ? `[${dial}]` : dial}:${port}/v1`;
  return { config: { enabled, host, port, base_url: base, model, timeout_ms, max_tokens }, problems: [] };
}

/** Load the config named by `file` or SANTO_LABASE_CONFIG. A BOM (PowerShell 5.1 writes one) is stripped.
 *  Missing path or missing file means LABASE is simply not configured: config null, no problems. */
export function loadLabaseConfig(file?: string, env: NodeJS.ProcessEnv = process.env, name: LocalName = "labase"): LabaseLoad {
  const path = file ?? env[LOCAL_SPECS[name].configEnv];
  if (!path) return { config: null, problems: [], source: null };
  if (!existsSync(path)) return { config: null, problems: [`config file not found: ${path}`], source: path };
  try {
    const text = readFileSync(path, "utf8").replace(/^﻿/, "");
    let json: unknown;
    // A parse error quotes the file, which may hold a pasted token: say what is wrong without repeating any of it.
    try { json = JSON.parse(text); } catch { return { config: null, problems: ["config unreadable: not valid JSON"], source: path }; }
    const { config, problems } = parseLabaseConfig(json, name);
    return { config, problems, source: path };
  } catch (e) { return { config: null, problems: [`config unreadable: ${String((e as Error)?.message ?? e).slice(0, 120)}`], source: path }; }
}

/** The provider name in the ledger. Unique, so it can sit beside "local-openai-compat" or "anthropic". */
export const LABASE_PROVIDER_NAME = "labase";
export const VERDE_PROVIDER_NAME = "verde";

/** A hostile or careless server can send the Authorization header back. Whatever it returns is masked before anything
 *  (run output, ledger, doctor, console) can keep it. */
function masked(text: string, token: string | undefined): string {
  return token ? text.split(token).join("[token removed]") : text;
}

export function createLocalProvider(name: LocalName, cfg: LabaseConfig, env: NodeJS.ProcessEnv = process.env): AIProvider {
  const token = tokenFor(name, env).value;
  const inner = new OpenAICompatProvider({ model: cfg.model, baseUrl: cfg.base_url, apiKey: token, maxTokens: cfg.max_tokens, timeoutMs: cfg.timeout_ms, maxRedirects: 0 });
  const send = inner.complete.bind(inner);
  inner.complete = async (req) => {
    try {
      const c = await send(req);
      return { ...c, provider: name, text: masked(c.text, token), model: masked(String(c.model), token) };
    } catch (e) {
      const err = e as Error;
      throw new Error(masked(String(err?.message ?? err), token));
    }
  };
  inner.name = name;
  return inner;
}

export function createLabaseProvider(cfg: LabaseConfig, env: NodeJS.ProcessEnv = process.env): AIProvider {
  return createLocalProvider("labase", cfg, env);
}

/** One route. Local compute is priced at $0 (tokens are still counted); a daily dollar budget would be meaningless. */
function localRoute(name: LocalName, cfg: LabaseConfig, env: NodeJS.ProcessEnv): Route {
  return { provider: createLocalProvider(name, cfg, env), timeout_ms: cfg.timeout_ms, price: { input_per_mtok: 0, output_per_mtok: 0 } };
}

/** The route list: LABASE first when it is enabled, then the fallbacks (normally Anthropic then offline). When LABASE is
 *  off the fallbacks are returned untouched, so turning it off is exactly the old behaviour. */
export function withLabaseRoute(fallbacks: Route[], cfg: LabaseConfig | null, env: NodeJS.ProcessEnv = process.env): Route[] {
  if (!cfg || !cfg.enabled) return fallbacks;
  return [localRoute("labase", cfg, env), ...fallbacks];
}

export type LocalModels = {
  loads: Record<LocalName, LabaseLoad>;
  /** Servers that will get jobs, in routing order. */
  enabled: LocalName[];
  /** One line per refused config, naming the server. Never contains a token. */
  problems: string[];
  /** LABASE, then VERDE, then whatever is passed in. With nothing enabled the fallbacks come back untouched. */
  routes(fallbacks: Route[]): Route[];
};

/** Both local servers as the app should use them. Each config comes from its SANTO_*_CONFIG variable. With
 *  autoDefaults (the real app, not tests or embedders) an unset variable also means Tools/santo_<name>.json, but only
 *  when that server's token variable is set: saving the token is the operator saying "this setup has that server". A
 *  checkout on anyone else's machine therefore never sends events to an address it merely shipped with. Setting a
 *  SANTO_*_CONFIG variable to an empty string turns that server off. */
export function loadLocalModels(env: NodeJS.ProcessEnv = process.env, o: { autoDefaults?: boolean; toolsDir?: string } = {}): LocalModels {
  const toolsDir = o.toolsDir ?? fileURLToPath(new URL("../../Tools", import.meta.url));
  const load = (name: LocalName): LabaseLoad => {
    const spec = LOCAL_SPECS[name];
    let file = env[spec.configEnv];
    if (file === undefined && o.autoDefaults && env[spec.tokenEnv]?.trim()) {
      const d = join(toolsDir, spec.defaultFile);
      if (existsSync(d)) file = d;
    }
    const got: LabaseLoad = file ? loadLabaseConfig(file, env, name) : { config: null, problems: [], source: null };
    const bad = got.config?.enabled ? tokenFor(name, env).problem : undefined;
    return bad ? { config: null, problems: [bad], source: got.source } : got;
  };
  const loads = { labase: load("labase"), verde: load("verde") };
  // "Never swap them": if both configs name one server, one of the two tokens would be sent to the wrong one.
  const a = loads.labase.config, b = loads.verde.config;
  if (a?.enabled && b?.enabled && endpoint(a) === endpoint(b)) {
    loads.labase = { config: null, problems: ["the LABASE and VERDE configs name the same server, so LABASE is not used: each token goes only to its own server"], source: loads.labase.source };
  }
  const names: LocalName[] = ["labase", "verde"];
  const enabled = names.filter((n) => loads[n].config?.enabled);
  return {
    loads, enabled,
    problems: names.flatMap((n) => loads[n].problems.map((p) => `${LOCAL_SPECS[n].label}: ${p}`)),
    routes: (fallbacks) => (enabled.length ? [...enabled.map((n) => localRoute(n, loads[n].config!, env)), ...fallbacks] : fallbacks),
  };
}

/** host:port as dialled, with every loopback spelling counted as one machine. */
function endpoint(cfg: LabaseConfig): string {
  const u = new URL(cfg.base_url);
  const h = u.hostname.replace(/^\[|\]$/g, "");
  return `${isLoopbackHost(h) ? "loopback" : h}:${u.port || (u.protocol === "https:" ? "443" : "80")}`;
}

export type DoctorStep = { step: string; ok: boolean; detail: string; ms?: number };
export type DoctorReport = { ok: boolean; enabled: boolean; verdict: string; steps: DoctorStep[]; models: string[] };

/** Reachability, model presence and one tiny completion, each reported as measured. Never throws, never shows a token. */
export async function localDoctor(name: LocalName, load: LabaseLoad, env: NodeJS.ProcessEnv = process.env): Promise<DoctorReport> {
  const { label, tokenEnv, configEnv } = LOCAL_SPECS[name];
  const token = tokenFor(name, env);
  const steps: DoctorStep[] = [];
  const done = (ok: boolean, verdict: string, enabled: boolean, models: string[] = []): DoctorReport => ({ ok, enabled, verdict, steps, models });
  const cfg = load.config;
  if (!cfg) {
    const why = load.problems.length ? load.problems.join("; ") : `no config (set ${configEnv} to a JSON file)`;
    steps.push({ step: "config", ok: false, detail: why });
    return done(false, `${label} is not configured: ${why}`, false);
  }
  const tokenState = token.problem ?? (token.value ? `${tokenEnv} is set` : `${tokenEnv} is not set in this process (requests go without a token)`);
  steps.push({ step: "config", ok: !token.problem, detail: `${cfg.base_url} model ${cfg.model}; ${cfg.enabled ? "ENABLED" : "OFF (set \"enabled\": true to route jobs to it)"}; ${tokenState}` });
  if (token.problem) return done(false, token.problem, cfg.enabled);
  const t0 = Date.now();
  let models: string[] = [];
  try {
    const r = await safeFetch(`${cfg.base_url}/models`, { timeoutMs: 8000, totalTimeoutMs: 10_000, maxBytes: 1_000_000, allowPrivate: true, maxRedirects: 0,
      headers: token.value ? { authorization: `Bearer ${token.value}` } : {} });
    const ms = Date.now() - t0;
    if (r.status === 401 || r.status === 403) {
      const why = token.value ? `the token in ${tokenEnv} was rejected` : `the API token is missing: ${tokenEnv} is not set in this process (a process started before the variable was saved does not see it)`;
      steps.push({ step: "reach", ok: false, detail: `HTTP ${r.status} from /models: ${why}`, ms });
      return done(false, `${label} answered with HTTP ${r.status}: ${why}`, cfg.enabled);
    }
    if (r.status !== 200) { steps.push({ step: "reach", ok: false, detail: `HTTP ${r.status} from /models`, ms }); return done(false, `${label} answered with HTTP ${r.status}`, cfg.enabled); }
    let j: { data?: { id?: string }[] };
    try { j = JSON.parse(r.body.toString("utf8")) as { data?: { id?: string }[] }; } catch { throw new Error("/models did not answer with JSON"); }
    models = (j.data ?? []).map((m) => masked(String(m.id ?? ""), token.value)).filter(Boolean);
    steps.push({ step: "reach", ok: true, detail: `/models answered, ${models.length} model(s)`, ms });
  } catch (e) {
    steps.push({ step: "reach", ok: false, detail: masked(String((e as Error)?.message ?? e), token.value).slice(0, 160), ms: Date.now() - t0 });
    return done(false, `${label} is not reachable at ${cfg.base_url}: the server is off, the port is wrong, or the firewall blocks it`, cfg.enabled);
  }
  if (!models.includes(cfg.model)) {
    steps.push({ step: "model", ok: false, detail: `configured model "${cfg.model}" is not in the server's list` });
    return done(false, `the server is up but model "${cfg.model}" is not loaded or installed`, cfg.enabled, models);
  }
  steps.push({ step: "model", ok: true, detail: `"${cfg.model}" is listed` });
  const t1 = Date.now();
  try {
    const c = await createLocalProvider(name, { ...cfg, max_tokens: 256, timeout_ms: Math.min(cfg.timeout_ms, 60_000) }, env).complete({ system: "You answer in one short line.", prompt: "Reply with the single word: pong" });
    const ms = Date.now() - t1;
    const ok = c.text.trim().length > 0;
    steps.push({ step: "completion", ok, detail: ok ? `reply received (${c.usage ? `${c.usage.input_tokens} in / ${c.usage.output_tokens} out tokens` : "usage not reported"})` : "empty reply", ms });
    return ok ? done(true, cfg.enabled ? `${label} is healthy and ENABLED` : `${label} is healthy but OFF: no jobs route to it until "enabled": true`, cfg.enabled, models)
      : done(false, "the model answered with an empty reply", cfg.enabled, models);
  } catch (e) {
    steps.push({ step: "completion", ok: false, detail: String((e as Error)?.message ?? e).slice(0, 160), ms: Date.now() - t1 });
    return done(false, "the server lists the model but a completion failed (still loading, out of memory, or context too small)", cfg.enabled, models);
  }
}

export function labaseDoctor(load: LabaseLoad, env: NodeJS.ProcessEnv = process.env): Promise<DoctorReport> {
  return localDoctor("labase", load, env);
}
