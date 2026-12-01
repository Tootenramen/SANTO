// A fake of some ZIA operations the pack calls, over OneAPI. Built from public docs. Not tested against Zscaler.
// Sources, per fact: packs/ZSCALER_SOURCES.md. Taken from there: routes, parameter and body key names, the token form
// fields. Chosen by us (UNVERIFIED): every success and error status code, error bodies, `expires_in`, the "PENDING"
// status text, and how staged changes behave. A pass here says what the platform sends, not what Zscaler does.
import type { IncomingMessage, ServerResponse } from "node:http";

export type FakeOptions = { clientId: string; clientSecret: string; failWith?: 400 | 403 | 409 | 429 | 500 };
export type FakeCall = { method: string; path: string; status: number };

export function zscalerFake(o: FakeOptions) {
  const calls: FakeCall[] = [];
  const tokens = new Set<string>();
  const staged = new Set<string>();
  let active: string[] = [];
  let pending = false;
  let issued = 0;

  function handler(req: IncomingMessage, res: ServerResponse): void {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      const reply = (status: number, body?: unknown) => {
        calls.push({ method: req.method ?? "", path: url.pathname + url.search, status });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(body === undefined ? "" : JSON.stringify(body));
      };
      const error = (status: number, message: string) => reply(status, { message });

      if (req.method === "POST" && url.pathname === "/oauth2/v1/token") {
        const f = new URLSearchParams(raw);
        if (f.get("grant_type") !== "client_credentials" || f.get("audience") !== "https://api.zscaler.com") return error(400, "fake: bad token request");
        if (f.get("client_id") !== o.clientId || f.get("client_secret") !== o.clientSecret) return error(401, "fake: access denied");
        const token = `fake-zscaler-token-${++issued}`;
        tokens.add(token);
        return reply(200, { access_token: token, token_type: "Bearer", expires_in: 3600 });
      }

      const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1];
      if (!bearer || !tokens.has(bearer)) return error(401, "fake: no valid token");
      if (o.failWith) return error(o.failWith, `fake: forced ${o.failWith}`);
      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /zia/api/v1/security/advanced") return reply(200, { blacklistUrls: [...staged] });
      if (route === "POST /zia/api/v1/security/advanced/blacklistUrls") {
        const action = url.searchParams.get("action");
        let list: unknown;
        try { list = (JSON.parse(raw) as { blacklistUrls?: unknown }).blacklistUrls; } catch { return error(400, "fake: body is not JSON"); }
        if ((action !== "ADD_TO_LIST" && action !== "REMOVE_FROM_LIST") || !Array.isArray(list)) return error(400, "fake: bad request");
        for (const u of list as string[]) if (action === "ADD_TO_LIST") staged.add(u); else staged.delete(u);
        pending = true;
        return reply(204);
      }
      if (route === "GET /zia/api/v1/status") return reply(200, { status: pending ? "PENDING" : "ACTIVE" });
      if (route === "POST /zia/api/v1/status/activate") {
        active = [...staged];
        pending = false;
        return reply(200, { status: "ACTIVE" });
      }
      return error(404, "fake: this route is not part of the fake");
    });
  }
  return { handler, calls, staged: () => [...staged], active: () => active };
}
