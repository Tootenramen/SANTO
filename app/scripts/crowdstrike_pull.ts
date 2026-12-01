// Pulls new endpoint alerts from CrowdStrike and hands each one, unchanged, to a SANTO hook. Read-only toward CrowdStrike
// (scope "Alerts: Read"). SANTO needs no inbound connection from the internet. Built from public docs. Not tested against
// CrowdStrike; the body of the alert-details call ({composite_ids}) is the least confirmed part.
//
// node scripts/crowdstrike_pull.ts --hook http://127.0.0.1:4781/hook/<id> [--base-url https://api.crowdstrike.com] [--once]
// Environment: FALCON_CLIENT_ID, FALCON_CLIENT_SECRET, SANTO_HOOK_SECRET (the hook must use bearer authentication).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseJsonExact } from "../server/hooks/exact_json.ts";

/** The only places the CrowdStrike keys may be sent. */
export const FALCON_HOSTS = ["api.crowdstrike.com", "api.us-2.crowdstrike.com", "api.eu-1.crowdstrike.com", "api.laggar.gcw.crowdstrike.com"];
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export type PullOptions = {
  baseUrl: string; clientId: string; clientSecret: string; hookUrl: string; hookSecret: string;
  /** Alerts created at or after this time (ISO 8601). */
  since: string;
  /** Tests and the demo only: lets the base URL be a stand-in on this PC. */
  allowLocalStandIn?: boolean;
};

export function checkUrls(o: PullOptions): void {
  const base = new URL(o.baseUrl), hook = new URL(o.hookUrl);
  const real = base.protocol === "https:" && FALCON_HOSTS.includes(base.host);
  const standIn = o.allowLocalStandIn === true && LOOPBACK.has(base.hostname);
  if (!real && !standIn) throw new Error(`refusing to send CrowdStrike keys to ${base.host}. Allowed: ${FALCON_HOSTS.join(", ")}`);
  if (hook.protocol !== "https:" && !LOOPBACK.has(hook.hostname)) throw new Error("the SANTO hook must be on this PC, or https");
}

/** SANTO's answers about ONE alert (unreadable, too large, not what the hook accepts). Any other failure is about the setup or the load. */
const ABOUT_THE_ALERT = new Set([400, 413, 422]);

class HttpError extends Error {
  status: number;
  constructor(what: string, status: number) { super(`${what} failed with HTTP ${status}`); this.status = status; }
}

async function call(what: string, url: string, init: RequestInit): Promise<any> {
  const r = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
  // The reply body is left out of the error: it is not ours, and a token reply must never reach a log.
  if (!r.ok) throw new HttpError(what, r.status);
  // A whole number too large to hold stays its own digits (as text), or an alert would be passed on naming another one.
  return parseJsonExact(await r.text());
}

export type Progress = { delivered: number; since: string; refused: { id: string; status: number }[] };
/**
 * A pass that stopped early. What it did hand over is in `progress`: alerts go oldest first, so its time is a safe place
 * to start again. Without it, a hook's rate limit would be spent on the same repeats every pass.
 */
export type PassStopped = Error & { progress: Progress };

/**
 * One pass. Returns how many new alerts SANTO accepted (a repeat it ignored is not counted), the ones it refused for what is in them, and the time to start the
 * next pass from. A refused alert does not hold the others back. The time moves past it only if something else in the
 * pass was accepted: when nothing was, the hook may be the thing that is wrong, and every alert is asked for again.
 */
export async function pullOnce(o: PullOptions): Promise<Progress> {
  checkUrls(o);
  const base = o.baseUrl.replace(/\/+$/, "");
  if (Number.isNaN(Date.parse(o.since))) throw new Error("since is not a time");
  const token = await call("signing in to CrowdStrike", `${base}/oauth2/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: o.clientId, client_secret: o.clientSecret, grant_type: "client_credentials" }).toString(),
  });
  const auth = { authorization: `Bearer ${token.access_token}` };
  const filter = `product:'epp'+created_timestamp:>='${new Date(o.since).toISOString()}'`;
  let delivered = 0, accepted = 0, newest = o.since;
  const refused: { id: string; status: number }[] = [];
  const progress = (): Progress => ({ delivered, since: accepted ? newest : o.since, refused });
  // oldest first, at most five pages of 100 in one pass; what is left comes in the next pass
  try { for (let page = 0; page < 5; page++) {
    const q = new URLSearchParams({ filter, sort: "created_timestamp|asc", limit: "100", offset: String(page * 100) });
    const ids: unknown = (await call("listing alerts", `${base}/alerts/queries/alerts/v2?${q}`, { headers: auth })).resources;
    if (!Array.isArray(ids) || !ids.length) break;
    const details: unknown = (await call("reading alert details", `${base}/alerts/entities/alerts/v2`, {
      method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ composite_ids: ids }),
    })).resources;
    if (!Array.isArray(details) || details.length < ids.length) throw new Error("CrowdStrike returned fewer alert details than ids; nothing is skipped, the next pass asks again");
    for (const alert of details as { composite_id?: string; created_timestamp?: string }[]) {
      // The alert id goes along as the repeat key, so SANTO drops a repeat and asking for the same time twice is safe.
      let reply: { duplicate?: unknown } | null;
      try {
        reply = await call("handing the alert to SANTO", o.hookUrl, { method: "POST", headers: { authorization: `Bearer ${o.hookSecret}`, "content-type": "application/json", ...(alert.composite_id ? { "idempotency-key": String(alert.composite_id).replace(/[^ -~]/g, "") } : {}) }, body: JSON.stringify(alert) });
      } catch (e) {
        if (!(e instanceof HttpError) || !ABOUT_THE_ALERT.has(e.status)) throw e;
        refused.push({ id: String(alert.composite_id ?? "(no id)").replace(/[^ -~]/g, "").slice(0, 200), status: e.status });
        continue;
      }
      accepted++;
      // Each pass asks again from the newest saved time: a repeat shows the hook works, but nothing new was handed over.
      if (reply?.duplicate !== true) delivered++;
      const at = String(alert.created_timestamp ?? "");
      if (Date.parse(at) > Date.parse(newest)) newest = at;
    }
    if (ids.length < 100) break;
  } } catch (e) {
    throw Object.assign(e as Error, { progress: progress() });
  }
  return progress();
}

/**
 * One pass as the command runs it: save the time to start from and say what happened, whether the pass finished or
 * stopped. `clean` is false when it stopped or an alert was refused.
 */
export async function passAndSave(o: PullOptions, statePath: string, say: (line: string, problem: boolean) => void = (line, problem) => (problem ? console.error : console.log)(line)): Promise<{ since: string; clean: boolean }> {
  const line = (text: string, problem = false) => say(`${new Date().toISOString()}  ${text}`, problem);
  let since = o.since, clean = true;
  const report = (r: Progress) => {
    since = r.since;
    writeFileSync(statePath, JSON.stringify({ since }));
    line(`${r.delivered} alert(s) handed to SANTO`);
    for (const x of r.refused) line(`NOT delivered: SANTO refused alert ${x.id} with HTTP ${x.status}. Check it in Falcon.`, true);
    if (r.refused.length) clean = false;
  };
  try {
    report(await pullOnce(o));
  } catch (e) {
    clean = false;
    // A file that cannot be written is a failed pass too: it is said, and the next pass tries again.
    try {
      const stopped = (e as Partial<PassStopped>).progress;
      if (stopped) report(stopped);
    } finally { line((e as Error).message, true); }
  }
  return { since, clean };
}

async function main(): Promise<void> {
  const arg = (n: string, d = "") => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] ?? d : d; };
  const need = (n: string) => { const v = process.env[n]; if (!v) throw new Error(`${n} is not set. Run scripts/crowdstrike-connect.ps1, which asks for it.`); return v; };
  const state = arg("state", "./data/crowdstrike-pull.json");
  let since = existsSync(state) ? String(JSON.parse(readFileSync(state, "utf8")).since) : new Date(Date.now() - Number(arg("since-minutes", "60")) * 60_000).toISOString();
  const o = { baseUrl: arg("base-url", "https://api.crowdstrike.com"), hookUrl: arg("hook"), clientId: need("FALCON_CLIENT_ID"), clientSecret: need("FALCON_CLIENT_SECRET"), hookSecret: need("SANTO_HOOK_SECRET") };
  for (;;) {
    const r = await passAndSave({ ...o, since }, state);
    since = r.since;
    if (!r.clean && process.argv.includes("--once")) process.exitCode = 1;
    if (process.argv.includes("--once")) return;
    await new Promise((r) => setTimeout(r, 60_000));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error((e as Error).message); process.exit(1); });
