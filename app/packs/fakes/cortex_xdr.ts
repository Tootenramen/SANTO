// A fake of the Cortex XDR operations the pack calls. Built from public docs. Not tested against Palo Alto Networks.
// Sources, per fact: packs/CORTEX_XDR_SOURCES.md. Taken from there: routes, the two key headers, the request_data
// envelope, the filter shape and the "reply" envelope. Chosen by us (UNVERIFIED): every error status and message, the
// action ids, and what the service does with an unknown endpoint. A pass here says what the platform sends, not what
// Palo Alto Networks does.
import type { IncomingMessage, ServerResponse } from "node:http";

export type FakeOptions = { apiKey: string; apiKeyId: string; endpoints: string[]; failWith?: 400 | 401 | 403 | 429 | 500 };
export type FakeCall = { method: string; path: string; status: number; body?: unknown };

export function cortexXdrFake(o: FakeOptions) {
  const calls: FakeCall[] = [];
  const isolated = new Set<string>();
  let actions = 0;

  function handler(req: IncomingMessage, res: ServerResponse): void {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      let body: unknown;
      try { body = raw ? JSON.parse(raw) : undefined; } catch { body = undefined; }
      const reply = (status: number, payload?: unknown) => {
        calls.push({ method: req.method ?? "", path: url.pathname, status, body });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(payload === undefined ? "" : JSON.stringify(payload));
      };
      const error = (status: number, message: string) => reply(status, { reply: { err_code: status, err_msg: message } });

      if (req.headers["x-xdr-auth-id"] !== o.apiKeyId || req.headers.authorization !== o.apiKey) return error(401, "fake: bad key");
      if (o.failWith) return error(o.failWith, `fake: forced ${o.failWith}`);
      const data = (body as { request_data?: Record<string, unknown> } | undefined)?.request_data;
      if (req.method !== "POST" || !data) return error(400, "fake: POST with request_data only");
      const route = url.pathname;
      if (route === "/public_api/v1/endpoints/isolate" || route === "/public_api/v1/endpoints/unisolate") {
        const id = data.endpoint_id;
        if (typeof id !== "string" || !o.endpoints.includes(id)) return error(400, "fake: unknown endpoint");
        if (route.endsWith("/isolate")) isolated.add(id); else isolated.delete(id);
        return reply(200, { reply: { action_id: ++actions, status: 1, endpoints_count: 1 } });
      }
      if (route === "/public_api/v1/incidents/get_incidents/") {
        const incidents = [{ incident_id: "7", status: "new", severity: "high" }];
        return reply(200, { reply: { total_count: incidents.length, result_count: incidents.length, incidents } });
      }
      if (route === "/public_api/v1/alerts/get_alerts/") {
        const alerts = [{ alert_id: "9", severity: "high", endpoint_id: o.endpoints[0] }];
        return reply(200, { reply: { total_count: alerts.length, result_count: alerts.length, alerts } });
      }
      return error(404, "fake: this route is not part of the fake");
    });
  }
  return { handler, calls, isolated: () => [...isolated] };
}
