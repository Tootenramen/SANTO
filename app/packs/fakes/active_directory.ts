// A fake of the Microsoft Graph operations the active_directory pack calls. Built from public docs. Not tested against Microsoft.
// Sources, per fact: packs/ACTIVE_DIRECTORY_SOURCES.md. DOCUMENTED there: the routes, the request body fields, the 200
// reply of invokeAction, the SID filter and the two permission names. NOT documented in what we read, so chosen by us:
// every error status and message, and what the service does with an account it does not know. A test that passes against
// this fake says what the platform sends and how it reads these replies. It does not say what Microsoft does.
import type { IncomingMessage, ServerResponse } from "node:http";

export type FakeAccount = { id: string; sid: string; adId: string; isEnabled: boolean };
export type FakeOptions = {
  clientId: string;
  clientSecret: string;
  accounts: FakeAccount[];
  /** false: the app lacks SecurityIdentitiesActions.ReadWrite.All. */
  actionPermission?: boolean;
  /** The reference examples wrap objects in "value"; the resource pages show them unwrapped. true sends them unwrapped. */
  unwrapped?: boolean;
};
export type FakeCall = { method: string; path: string; status: number; body?: unknown };

const AD_ACTIONS = new Set(["disable", "enable", "forcePasswordReset"]); // documented for identityProvider activeDirectory
const ROOT = "/v1.0/security/identities/identityAccounts";

export function activeDirectoryFake(o: FakeOptions) {
  const calls: FakeCall[] = [];
  const tokens = new Set<string>();
  let issued = 0;

  function handler(req: IncomingMessage, res: ServerResponse): void {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      let sent: unknown;
      const reply = (status: number, body: unknown) => {
        calls.push({ method: req.method ?? "", path: url.pathname, status, ...(sent !== undefined ? { body: sent } : {}) });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const error = (status: number, message: string) => reply(status, { error: { code: "fake", message } });
      const one = (v: unknown) => reply(200, o.unwrapped ? v : { value: v });
      const view = (a: FakeAccount) => ({
        id: a.id, onPremisesSecurityIdentifier: a.sid, isEnabled: a.isEnabled, domain: "domain1.test.local",
        accounts: [{ identityProvider: "activeDirectory", identifier: a.adId, actions: [a.isEnabled ? "disable" : "enable", "forcePasswordReset"] }],
      });

      if (req.method === "POST" && /^\/[^/]+\/oauth2\/v2\.0\/token$/.test(url.pathname)) {
        const form = new URLSearchParams(raw);
        if (form.get("client_id") !== o.clientId || form.get("client_secret") !== o.clientSecret) return error(401, "fake: invalid client");
        const token = `fake-graph-token-${++issued}`;
        tokens.add(token);
        return reply(200, { access_token: token, token_type: "Bearer", expires_in: 3599 });
      }
      const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1];
      if (!bearer || !tokens.has(bearer)) return error(401, "fake: no valid token");

      if (req.method === "GET" && url.pathname === ROOT) {
        const sid = /^onPremisesSecurityIdentifier eq '([^']*)'$/.exec(url.searchParams.get("$filter") ?? "")?.[1];
        if (sid === undefined) return error(400, "fake: only the SID filter is part of the fake");
        return reply(200, { value: o.accounts.filter((a) => a.sid === sid).map(view) });
      }
      const m = url.pathname.startsWith(`${ROOT}/`) ? /^([^/]+)(\/invokeAction)?$/.exec(url.pathname.slice(ROOT.length + 1)) : null;
      const account = m ? o.accounts.find((a) => a.id === m[1]) : undefined;
      if (m && req.method === "GET" && !m[2]) return account ? one(view(account)) : error(404, "fake: not found");
      if (m && req.method === "POST" && m[2]) {
        try { sent = JSON.parse(raw); } catch { return error(400, "fake: body is not JSON"); }
        const b = sent as { accountId?: string; action?: string; identityProvider?: string };
        if (o.actionPermission === false) return error(403, "fake: insufficient privileges");
        if (!account || b.accountId !== account.adId) return error(404, "fake: not found");
        if (b.identityProvider !== "activeDirectory" || !AD_ACTIONS.has(b.action ?? "")) return error(400, "fake: action not offered for this provider");
        if (b.action !== "forcePasswordReset") account.isEnabled = b.action === "enable"; // at once here; real timing is unknown
        return one({ accountId: b.accountId, action: b.action, identityProvider: b.identityProvider, correlationId: `fake-correlation-${calls.length + 1}` });
      }
      return error(404, "fake: this route is not part of the fake");
    });
  }
  return { handler, calls };
}
