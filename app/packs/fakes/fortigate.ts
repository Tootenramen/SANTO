// A fake of the FortiGate REST operations the pack calls. Built from public docs. Not tested against Fortinet.
// Sources, per fact: packs/FORTIGATE_SOURCES.md. Taken from there: the routes, the Bearer header, the address body
// fields and the group member add and remove forms. Chosen by us (UNVERIFIED): the reply envelope (`status`,
// `http_status`), every error status, and how the device treats a duplicate, a missing object or an address still in a
// group. A pass here says what the platform sends, not what a FortiGate does.
import type { IncomingMessage, ServerResponse } from "node:http";

export type FakeOptions = { token: string; groups: string[]; failWith?: 400 | 403 | 404 | 424 | 500 };
export type FakeCall = { method: string; path: string; status: number; body?: unknown };

export function fortigateFake(o: FakeOptions) {
  const calls: FakeCall[] = [];
  const addresses = new Map<string, { subnet: string }>();
  const groups = new Map<string, Set<string>>(o.groups.map((g) => [g, new Set<string>()]));

  function handler(req: IncomingMessage, res: ServerResponse): void {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://fake");
      let body: Record<string, unknown> | undefined;
      try { body = raw ? JSON.parse(raw) as Record<string, unknown> : undefined; } catch { body = undefined; }
      const reply = (status: number, payload: Record<string, unknown> = {}) => {
        calls.push({ method: req.method ?? "", path: url.pathname + url.search, status, body });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ http_status: status, status: status < 300 ? "success" : "error", ...payload }));
      };
      if (req.headers.authorization !== `Bearer ${o.token}`) return reply(401);
      if (o.failWith) return reply(o.failWith);
      if (url.searchParams.get("vdom") !== "root") return reply(400);
      const parts = decodeURIComponent(url.pathname).split("/"); // "", api, v2, cmdb, firewall, kind, name, "member", member
      if (parts.slice(1, 5).join("/") !== "api/v2/cmdb/firewall") return reply(404);
      const [kind, name, sub, member] = parts.slice(5);
      if (kind === "address" && !sub) {
        if (req.method === "POST" && !name) {
          const n = body?.name;
          if (typeof n !== "string" || body?.type !== "ipmask" || typeof body?.subnet !== "string") return reply(400);
          if (addresses.has(n)) return reply(424);
          addresses.set(n, { subnet: body.subnet });
          return reply(200);
        }
        if (name && req.method === "GET") return addresses.has(name) ? reply(200, { results: [{ name, subnet: addresses.get(name)!.subnet }] }) : reply(404);
        if (name && req.method === "DELETE") {
          if (!addresses.has(name)) return reply(404);
          if ([...groups.values()].some((g) => g.has(name))) return reply(424); // still referenced
          addresses.delete(name);
          return reply(200);
        }
      }
      if (kind === "addrgrp" && name && groups.has(name)) {
        const g = groups.get(name)!;
        if (!sub && req.method === "GET") return reply(200, { results: [{ name, member: [...g].map((m) => ({ name: m })) }] });
        if (sub === "member" && !member && req.method === "POST") {
          const n = body?.name;
          if (typeof n !== "string" || !addresses.has(n)) return reply(424);
          g.add(n);
          return reply(200);
        }
        if (sub === "member" && member && req.method === "DELETE") return g.delete(member) ? reply(200) : reply(404);
      }
      return reply(404);
    });
  }
  return { handler, calls, addresses: () => [...addresses.keys()], members: (g: string) => [...(groups.get(g) ?? [])] };
}
