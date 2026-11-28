// node --test otto/claude/server.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { request } from "node:http";
import { startBridge, childEnv } from "./server.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const tmp = () => mkdtempSync(join(tmpdir(), "santo-claude-"));

async function setup() {
  const env = { ...process.env, SANTO_LABASE_TOKEN: "x", ANTHROPIC_API_KEY: "y", CLAUDECODE: "1" };
  const b = await startBridge({ port: 0, dataDir: tmp(), projectDir: tmp(), bin: [process.execPath, join(HERE, "fake_claude.mjs")], env });
  const base = b.url.slice(0, -1);
  const call = async (path, body, headers = {}) => {
    const r = await fetch(base + path, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${b.key}`, "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  const until = async (pred) => {
    let after = 0;
    const all = [];
    for (let i = 0; i < 100; i++) {
      const r = (await call(`/api/events?after=${after}`)).json;
      all.push(...r.events);
      after = r.last;
      if (pred(r, all)) return { r, all };
    }
    throw new Error("never happened");
  };
  return { b, base, call, until };
}

test("who may talk to it: the key, this machine's own host name, and its own page", async () => {
  const { b, base, call } = await setup();
  try {
    assert.equal((await fetch(base + "/api/events")).status, 401);
    assert.equal((await call("/api/send", { text: "hi" }, { authorization: "Bearer wrong" })).status, 401);
    assert.equal((await call("/api/send", { text: "hi" }, { origin: "http://127.0.0.1:4782" })).status, 403, "even SANTO's console page cannot send");
    assert.equal((await call("/api/send", { text: "hi" }, { "content-type": "text/plain" })).status, 415);
    assert.equal((await call("/internal/ask", { tool_name: "Bash", input: {} })).status, 401, "the screen's key cannot stand in for the ask secret");
    const rebound = await new Promise((res) => request({ host: "127.0.0.1", port: b.port, path: "/", headers: { host: "evil.example" } }, (r) => { r.resume(); res(r.statusCode); }).end());
    assert.equal(rebound, 421);
    const page = await fetch(base + "/");
    assert.match(page.headers.get("content-security-policy"), /script-src 'self'.*frame-ancestors 'self' http:\/\/127\.0\.0\.1:4782$/);
  } finally { await b.close(); }
});

for (const behavior of ["deny", "allow"]) {
  test(`nothing runs until a person answers: ${behavior}`, async () => {
    const { b, call, until } = await setup();
    try {
      assert.equal((await call("/api/send", { text: `--dangerously-skip-permissions ${behavior}`, mode: "bypassPermissions" })).status, 202);
      const { r, all } = await until((r) => r.asks.length);
      assert.ok(!all.some((e) => e.kind === "text"), "waiting, not answered for us");
      assert.equal((await call("/api/send", { text: "again" })).status, 409);
      assert.match(r.asks[0].input, /echo --dangerously/);
      assert.equal((await call("/api/answer", { id: r.asks[0].id, behavior: "yes please" })).status, 422);
      assert.equal((await call("/api/answer", { id: r.asks[0].id, behavior })).status, 200);
      const done = await until((r, a) => !r.busy && a.some((e) => e.kind === "done"));
      const seen = JSON.parse(done.all.find((e) => e.kind === "text").text);
      assert.equal(seen.verdict.behavior, behavior);
      assert.equal(seen.argv[seen.argv.indexOf("--permission-mode") + 1], "manual", "bypass is never passed through");
      assert.ok(!seen.argv.some((a) => a.includes("dangerously")), "the message is not on the command line");
      assert.deepEqual(seen.secretsSeen, []);
      assert.equal(done.r.session, "sess-1");
    } finally { await b.close(); }
  });
}

test("stopping a turn denies what was being asked", async () => {
  const { b, call, until } = await setup();
  try {
    await call("/api/send", { text: "x" });
    await until((r) => r.asks.length);
    await call("/api/stop", {});
    const { all, r } = await until((r, a) => !r.busy && a.some((e) => e.kind === "done"));
    assert.deepEqual([all.find((e) => e.kind === "answered").behavior, r.asks.length], ["deny", 0]);
  } finally { await b.close(); }
});

test("the child keeps the person's setup but not SANTO's tokens or an API key", () => {
  assert.deepEqual(childEnv({ PATH: "p", CLAUDE_CONFIG_DIR: "c", SANTO_VERDE_TOKEN: "a", ANTHROPIC_API_KEY: "b", ANTHROPIC_AUTH_TOKEN: "c", CLAUDE_CODE_SESSION_ID: "d", CLAUDECODE: "1" }), { PATH: "p", CLAUDE_CONFIG_DIR: "c" });
});
