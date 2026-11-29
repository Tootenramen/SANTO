// A fake of the CrowdStrike Falcon operations the pack and the alert puller call. Built from public docs. Not tested against CrowdStrike.
// Sources, per fact: packs/CROWDSTRIKE_SOURCES.md. DOCUMENTED there: the routes, the parameter names, the success and
// error status codes, and the keys of the reply bodies. NOT documented anywhere we could read, so chosen by us: error
// message texts, the exact `expires_in` number, which status a missing or bad bearer token gets, and what makes a reply
// list a per-device error. A test that passes against this fake says what the platform sends and how it reads these
// replies. It does not say what CrowdStrike does.
import type { IncomingMessage, ServerResponse } from "node:http";

export type FakeOptions = {
  clientId: string;
  clientSecret: string;
  /** false: the API client lacks "Hosts: Write", the documented scope for device actions. */
  hostsWrite?: boolean;
  /** Answer the next device action with this documented error status. */
  failWith?: 400 | 403 | 409 | 429 | 500;
  /** UNVERIFIED shape of a partial result: these ids come back in `errors` of a 202 instead of in `resources`. */
  refuse?: string[];
  /** Alert detail records the two alert routes serve, in the documented field layout. */
  alerts?: ({ composite_id: string; created_timestamp: string } & Record<string, unknown>)[];
};

export type FakeCall = { method: string; path: string; status: number };

const ACTIONS = new Set(["contain", "lift_containment"]); // of the documented action_name values, the two the pack uses

export function crowdstrikeFake(o: FakeOptions) {
  const calls: FakeCall[] = [];
  const tokens = new Set<string>();
  let issued = 0;

  function handler(req: IncomingMessage, res: ServerResponse): void {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      const reply = (status: number, body: Record<string, unknown>) => {
        calls.push({ method: req.method ?? "", path: url.pathname + url.search, status });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ meta: { powered_by: "fake-crowdstrike", trace_id: `fake-trace-${calls.length}` }, ...body }));
      };
      const error = (status: number, message: string) => reply(status, { errors: [{ code: status, message }] });

      if (req.method === "POST" && url.pathname === "/oauth2/token") {
        const form = new URLSearchParams(raw);
        if (!form.get("client_id") || !form.get("client_secret")) return error(400, "fake: client_id and client_secret are required");
        if (form.get("client_id") !== o.clientId || form.get("client_secret") !== o.clientSecret) return error(403, "fake: access denied");
        const token = `fake-falcon-token-${++issued}`;
        tokens.add(token);
        // 201 is the documented success status. The docs give a 30 minute lifetime; the number sent is our choice.
        return reply(201, { access_token: token, token_type: "bearer", expires_in: 1799 });
      }

      if (req.method === "POST" && url.pathname === "/devices/entities/devices-actions/v2") {
        const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1];
        if (!bearer || !tokens.has(bearer)) return error(403, "fake: no valid token");
        if (o.hostsWrite === false) return error(403, "fake: access denied, authorization failed");
        if (o.failWith) return error(o.failWith, `fake: forced ${o.failWith}`);
        const action = url.searchParams.get("action_name") ?? "";
        let ids: unknown;
        try { ids = (JSON.parse(raw) as { ids?: unknown }).ids; } catch { return error(400, "fake: body is not JSON"); }
        if (!ACTIONS.has(action)) return error(400, "fake: unknown action_name");
        if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== "string")) return error(400, "fake: ids must be a list of strings");
        const refused = (ids as string[]).filter((id) => o.refuse?.includes(id));
        return reply(202, {
          resources: (ids as string[]).filter((id) => !refused.includes(id)).map((id) => ({ id, path: `/devices/entities/devices/v1?ids=${id}` })),
          errors: refused.map((id) => ({ code: 404, message: `fake: not accepted for ${id}` })),
        });
      }
      // The two alert reads the puller makes. Routes are documented; the details body shape is UNVERIFIED.
      const listing = req.method === "GET" && url.pathname === "/alerts/queries/alerts/v2";
      if (listing || (req.method === "POST" && url.pathname === "/alerts/entities/alerts/v2")) {
        const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1];
        if (!bearer || !tokens.has(bearer)) return error(403, "fake: no valid token");
        const all = o.alerts ?? [];
        if (listing) {
          const from = /created_timestamp:>='([^']+)'/.exec(url.searchParams.get("filter") ?? "")?.[1];
          const hits = all.filter((a) => !from || Date.parse(a.created_timestamp) >= Date.parse(from)).sort((a, b) => Date.parse(a.created_timestamp) - Date.parse(b.created_timestamp));
          const offset = Number(url.searchParams.get("offset") ?? 0), limit = Number(url.searchParams.get("limit") ?? 100);
          return reply(200, { resources: hits.slice(offset, offset + limit).map((a) => a.composite_id), errors: [] });
        }
        let wanted: unknown;
        try { wanted = (JSON.parse(raw) as { composite_ids?: unknown }).composite_ids; } catch { return error(400, "fake: body is not JSON"); }
        if (!Array.isArray(wanted)) return error(400, "fake: composite_ids must be a list");
        return reply(200, { resources: all.filter((a) => (wanted as string[]).includes(a.composite_id)), errors: [] });
      }
      return error(404, "fake: this route is not part of the fake");
    });
  }
  return { handler, calls };
}
