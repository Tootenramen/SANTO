// A fake of the SentinelOne calls the pack makes. Built from public docs. Not tested against SentinelOne.
// Sources, per fact: packs/SENTINELONE_SOURCES.md (all third-party). From them: the routes, parameter and body key names,
// the allowed verdict and status values, and the 401 body. Chosen by us: every other status and error text, that
// `affected` sits under `data` for every POST and counts the ids the fake knows, and that a call with no ids is refused.
// A passing test says what the platform sends and how it reads these replies. It does not say what SentinelOne does.
import type { IncomingMessage, ServerResponse } from "node:http";

export type FakeOptions = {
  token: string;
  /** Agent and threat ids that exist. Others match nothing. */
  agents?: string[];
  threats?: string[];
  /** Answer authorised calls with this status (our choice of statuses). */
  failWith?: 400 | 403 | 429 | 500;
};

export type FakeCall = { method: string; path: string; status: number; body: unknown };

const DATA: Record<string, { key: string; values?: string[] }> = {
  "threats/analyst-verdict": { key: "analystVerdict", values: ["undefined", "true_positive", "false_positive", "suspicious"] },
  "threats/incident": { key: "incidentStatus", values: ["unresolved", "in_progress", "resolved"] },
  "threats/notes": { key: "text" },
};
const PLAIN = ["agents/actions/disconnect", "agents/actions/connect", "threats/mitigate/quarantine", "threats/mitigate/un-quarantine", "threats/mitigate/kill"];

export function sentineloneFake(o: FakeOptions) {
  const calls: FakeCall[] = [];
  function handler(req: IncomingMessage, res: ServerResponse): void {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      let body: { filter?: { ids?: unknown }; data?: Record<string, unknown> } | null = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { /* stays null: refused below */ }
      const reply = (status: number, json: unknown) => {
        calls.push({ method: req.method ?? "", path: url.pathname + url.search, status, body });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(json));
      };
      const error = (status: number, title: string) => reply(status, { errors: [{ code: status * 10000, detail: null, title }] });

      if (req.headers.authorization !== `ApiToken ${o.token}`) return reply(401, { errors: [{ code: 4010010, detail: null, title: "Authentication Failed" }] });
      if (o.failWith) return error(o.failWith, `fake: forced ${o.failWith}`);
      const route = url.pathname.replace(/^\/web\/api\/v2\.1\//, "");
      if (req.method === "GET" && (route === "agents" || route === "threats")) {
        const known = (route === "agents" ? o.agents : o.threats) ?? [];
        const wanted = (url.searchParams.get("ids") ?? "").split(",");
        const found = known.filter((id) => wanted.includes(id)).map((id) => ({ id }));
        return reply(200, { data: found, pagination: { nextCursor: null, totalItems: found.length } });
      }
      const spec = DATA[route];
      if (req.method !== "POST" || (!spec && !PLAIN.includes(route))) return error(404, "fake: this route is not part of the fake");
      const ids = body?.filter?.ids;
      if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== "string")) return error(400, "fake: filter.ids must be a list of strings");
      if (spec) {
        const value = body?.data?.[spec.key];
        if (typeof value !== "string" || !value || (spec.values && !spec.values.includes(value))) return error(400, `fake: bad data.${spec.key}`);
      }
      const known = (route.startsWith("agents/") ? o.agents : o.threats) ?? [];
      return reply(200, { data: { affected: (ids as string[]).filter((id) => known.includes(id)).length } });
    });
  }
  return { handler, calls };
}
