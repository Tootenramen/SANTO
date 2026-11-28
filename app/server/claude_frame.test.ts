// Claude Code inside SANTO, the app's half: off unless the operator sets a loopback address, and then one framed address.
import test from "node:test";
import assert from "node:assert/strict";
import { makeApp, listen } from "../tests/helpers.ts";
import { makeAdmin } from "./http/admin.ts";

async function start(claude_url?: string) {
  const app = makeApp();
  let hosts: string[] = [];
  const s = await listen((req, res) => { makeAdmin(app, "boot-token-000000000000", hosts, { claude_url })(req, res).catch(() => { res.writeHead(500); res.end(); }); });
  hosts = [`127.0.0.1:${s.port}`];
  const get = (path: string) => fetch(s.url + path, { redirect: "manual", headers: { authorization: "Bearer boot-token-000000000000" } });
  return { s, get };
}

test("off by default, and anything but a loopback address stays off", async () => {
  for (const bad of [undefined, "", "http://evil.example:4760", "https://127.0.0.1:4760", "http://127.0.0.1:4760/x", "http://127.0.0.1:4760; script-src *", "javascript:alert(1)"]) {
    const { s, get } = await start(bad);
    try {
      assert.doesNotMatch((await get("/")).headers.get("content-security-policy")!, /frame-src/, String(bad));
      assert.equal((await get("/claude-frame")).status, 404, String(bad));
      assert.equal(((await (await get("/api/info")).json()) as { claude_url?: string }).claude_url, undefined, String(bad));
    } finally { await s.close(); }
  }
});

test("on: the console page may frame that address, its own path forwards there, and nothing else loosens", async () => {
  const { s, get } = await start("http://127.0.0.1:4760");
  try {
    const csp = (await get("/")).headers.get("content-security-policy")!;
    assert.match(csp, /frame-ancestors 'none'.*; frame-src 'self' http:\/\/127\.0\.0\.1:4760$/);
    assert.doesNotMatch((await get("/ui.js")).headers.get("content-security-policy")!, /frame-src/);
    const r = await get("/claude-frame");
    assert.deepEqual([r.status, r.headers.get("location")], [302, "http://127.0.0.1:4760/"]);
  } finally { await s.close(); }
});

test("Developer Mode's Mission Control link: loopback only, a plain redirect, and no framing allowed for it", async () => {
  for (const [url, status] of [[undefined, 404], ["http://evil.example:4758", 404], ["http://127.0.0.1:4758", 302]] as const) {
    const app = makeApp();
    let hosts: string[] = [];
    const s = await listen((req, res) => { makeAdmin(app, "boot-token-000000000000", hosts, { mission_control_url: url })(req, res).catch(() => { res.writeHead(500); res.end(); }); });
    hosts = [`127.0.0.1:${s.port}`];
    try {
      const r = await fetch(s.url + "/mission-control", { redirect: "manual", headers: { authorization: "Bearer boot-token-000000000000" } });
      assert.equal(r.status, status, String(url));
      assert.doesNotMatch((await fetch(s.url + "/")).headers.get("content-security-policy")!, /frame-src/);
    } finally { await s.close(); }
  }
});
