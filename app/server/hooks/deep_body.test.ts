// A deeply nested event is accepted, runs its workflows, and its buried words are still readable.
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_BODY_DEPTH, boundDepth, parseBody } from "./ingress.ts";
import { makeApp, post, startIngress } from "../../tests/helpers.ts";

const nest = (depth: number, inner: string) => `${'{"a":'.repeat(depth)}${inner}${"}".repeat(depth)}`;
const levels = (v: unknown): number => { let n = 0; while (v && typeof v === "object") { v = Object.values(v)[0]; n++; } return n; };

test("up to the limit a body is untouched; past it the rest is flattened to text with its words in order", () => {
  const same = nest(MAX_BODY_DEPTH, '"x"');
  assert.equal(JSON.stringify(parseBody("application/json", Buffer.from(same))), same);
  const deep = parseBody("application/json", Buffer.from(nest(MAX_BODY_DEPTH, '{"cmd":"vssadmin delete shadows","n":[7,null,true]}')));
  assert.equal(levels(deep), MAX_BODY_DEPTH);
  assert.ok(JSON.stringify(deep).includes(`[nested more than ${MAX_BODY_DEPTH} levels, flattened] cmd vssadmin delete shadows n 7 null true`), JSON.stringify(deep).slice(-200));
  const proto = boundDepth(JSON.parse(nest(MAX_BODY_DEPTH, '{"__proto__":{"b":1}}')));
  assert.equal(({} as { b?: unknown }).b, undefined);
  assert.equal(levels(proto), MAX_BODY_DEPTH);
  const huge = parseBody("application/json", Buffer.from(nest(MAX_BODY_DEPTH + 1, JSON.stringify(Array.from({ length: 60_000 }, (_, i) => `word${i}`)))));
  assert.match(JSON.stringify(huge), /flattened and cut\] /);
  assert.ok(JSON.stringify(huge).length < 210_000);
});

test("a poll source with one deeply nested item still takes it and the items after it", async () => {
  const items = `[${nest(100_000, "1")},{"id":2,"sev":"high"}]`;
  const app = makeApp({ fetcher: (async () => ({ status: 200, headers: {}, body: Buffer.from(items), truncated: false })) as never });
  const s = app.sources.create({ name: "s", url: "https://siem.example.test/a", interval_s: 60, egress_allow: ["siem.example.test"] });
  assert.deepEqual(s.errors ?? [], []);
  assert.deepEqual((await app.sources.poll()).map((r) => [r.status, r.new_events]), [["ok", 2]]);
});

for (const [name, redact] of [["a plain hook", false], ["a hook that redacts before storage", true]] as const)
  test(`${name}: an event nested 100,000 deep is stored raw, runs, and reads back`, async () => {
    const app = makeApp({ dbPath: ":memory:" });
    const server = await startIngress(app);
    try {
      const hook = app.createHook({ name: "h", auth: "none" });
      if (redact) app.db.prepare("UPDATE hooks SET redact_paths=? WHERE id=?").run(JSON.stringify(["password"]), hook.id);
      assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id, when: "event.body.alert == 'tamper'" }, steps: [{ id: "open", type: "case", title: "{{ event.body.alert }}", severity: "high" }] }).errors, []);
      const body = `{"alert":"tamper","password":"p","pad":${"[".repeat(100_000)}${"]".repeat(100_000)}}`;
      const r = await post(`${server.url}/hook/${hook.id}`, body, { "idempotency-key": "k" });
      await app.engine.idle();
      assert.equal(r.status, 202);
      assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM cases").get()!.n, 1);
      const stored = app.db.prepare("SELECT id, body FROM events").get() as { id: string; body: Uint8Array };
      assert.equal(Buffer.from(stored.body).toString("utf8"), redact ? body.replace('"p"', '"[redacted]"') : body);
      assert.ok(JSON.stringify(app.ingress.scopeOf(stored.id)!.body).length < 2_000, "read back bounded");
    } finally { await server.close(); app.db.close(); }
  });
