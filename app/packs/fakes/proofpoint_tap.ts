// A fake of the Proofpoint TAP SIEM API calls the pack makes. Built from public docs. Not tested against Proofpoint.
// Sources, per fact: packs/PROOFPOINT_TAP_SOURCES.md. Taken from there: the six GET routes, HTTP basic auth, the
// sinceSeconds and format parameters, the always-present top-level JSON fields and the one-hour window. Chosen by us
// (UNVERIFIED): the event contents, the error bodies, and that sinceSeconds below 60 is refused. A pass here says what
// the platform sends, not what Proofpoint does.
import type { IncomingMessage, ServerResponse } from "node:http";

export type FakeOptions = { principal: string; secret: string; failWith?: 400 | 403 | 429 | 500 };
export type FakeCall = { method: string; path: string; status: number };

export function proofpointTapFake(o: FakeOptions) {
  const calls: FakeCall[] = [];
  const expected = "Basic " + Buffer.from(`${o.principal}:${o.secret}`).toString("base64");
  const ROUTES: Record<string, string[]> = {
    "/v2/siem/clicks/blocked": ["clicksBlocked"], "/v2/siem/clicks/permitted": ["clicksPermitted"],
    "/v2/siem/messages/blocked": ["messagesBlocked"], "/v2/siem/messages/delivered": ["messagesDelivered"],
    "/v2/siem/issues": ["clicksPermitted", "messagesDelivered"],
  };

  function handler(req: IncomingMessage, res: ServerResponse): void {
    req.resume();
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      const reply = (status: number, body: unknown) => {
        calls.push({ method: req.method ?? "", path: url.pathname + url.search, status });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.headers.authorization !== expected) return reply(401, { error: "fake: bad credentials" });
      if (o.failWith) return reply(o.failWith, { error: `fake: forced ${o.failWith}` });
      const fields = ROUTES[url.pathname];
      const since = Number(url.searchParams.get("sinceSeconds"));
      if (req.method !== "GET" || !fields) return reply(404, { error: "fake: not part of the fake" });
      if (!(since >= 60 && since <= 3600) || url.searchParams.get("format") !== "JSON") return reply(400, { error: "fake: bad parameters" });
      const out: Record<string, unknown> = { queryEndTime: "2026-12-01T12:00:00Z", messagesDelivered: [], messagesBlocked: [], clicksPermitted: [], clicksBlocked: [] };
      for (const f of fields) out[f] = [{ GUID: `fake-${f}`, recipient: "a@example.test" }];
      return reply(200, out);
    });
  }
  return { handler, calls };
}
