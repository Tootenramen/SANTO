// A value in a URL path must name one thing: missing, "." or "..", it would send the request somewhere else.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildUrl } from "./url_path.ts";
import { makeApp, listen } from "../../tests/helpers.ts";

const build = (tpl: string, v: Record<string, string>) => buildUrl(tpl, (e) => v[e.trim()] ?? "");
const BASE = { "secrets.BASE": "https://api.example.test/v1" };

test("a value that would leave its segment empty or make it a dot segment is named, however it is spelled", () => {
  const rule = "{{ secrets.BASE }}/rules/{{ id }}";
  for (const id of ["", " ", ".", "..", "%2e", "..\u0000", "..\u0001", ".\u0008", "\u001f..", "\u0000", "%2E%2e", ".%2E", ".\t.", ".. ", "x/..", "x\\..", "../x", "/", "?all=1", "#x", ".?x", "..#"])
    assert.deepEqual(build(rule, { ...BASE, id }), { moved: "id" }, JSON.stringify(id));
  assert.deepEqual(build("{{ secrets.BASE }}/users/{{ id }}/revoke", BASE), { moved: "id" });
  assert.deepEqual(build("{{ secrets.BASE }}/a{{ one }}{{ two }}/b", { ...BASE, one: "", two: "" }), { url: "https://api.example.test/v1/a/b" });
  assert.deepEqual(build("{{ secrets.BASE }}/{{ one }}{{ two }}/b", { ...BASE, one: ".", two: "." }), { moved: "two" });
  assert.deepEqual(build("{{ secrets.BASE }}/.{{ ext }}", { ...BASE, ext: "" }), { moved: "ext" });
});

test("ordinary values, the query, the author's own text and a value that is the address are left alone", () => {
  const ok = (tpl: string, v: Record<string, string>, url: string) => assert.deepEqual(build(tpl, { ...BASE, ...v }), { url }, `${tpl} ${JSON.stringify(v)}`);
  const base = BASE["secrets.BASE"];
  for (const id of ["42", "...", ".env", "a.b", "..a", "%252e%252e", "x/y", "x/", "x//y", "a?b=..", "a#.."]) ok("{{ secrets.BASE }}/rules/{{ id }}", { id }, `${base}/rules/${id}`);
  ok("{{ secrets.BASE }}/file{{ ext }}", { ext: "" }, `${base}/file`);
  ok("{{ secrets.BASE }}/search?q={{ q }}&p=/{{ p }}/", { q: "..", p: "" }, `${base}/search?q=..&p=//`);
  ok("{{ secrets.BASE }}/a/../b//{{ id }}/", { id: "7" }, `${base}/a/../b//7/`);
  ok("{{ secrets.BASE }}/{{ config.space }}/x", { "config.space": "" }, `${base}//x`);
  ok("{{ hook_url }}", { hook_url: "https://hooks.example.test/a/" }, "https://hooks.example.test/a/");
  ok("{{ secrets.BASE }}", {}, base);
  // An operator value that holds the query: everything after it is query.
  ok("{{ secrets.HOOK }}/{{ id }}", { "secrets.HOOK": "https://x.example.test/h?sig=1", id: ".." }, "https://x.example.test/h?sig=1/..");
});

test("nothing is sent by an http step or a pack action whose path value is missing or is dots", async () => {
  const hits: string[] = [];
  const mock = await listen((req, res) => { hits.push(`${req.method} ${req.url}`); res.end("{}"); });
  const dir = mkdtempSync(join(tmpdir(), "santo-packs-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    drop: { input_schema: { type: "object", properties: { id: { type: "string" } } }, requires_approval: false, http: { method: "DELETE", url: `${mock.url}/rules/{{ input.id }}` } },
  } }));
  const app = makeApp({ packsDir: dir, allowPrivate: true });
  try {
    for (const [n, step] of [{ id: "go", type: "action", action: "t.drop", input: { id: "{{ event.body.id }}" } },
      { id: "go", type: "http", method: "DELETE", url: `${mock.url}/rules/{{ urlencode(event.body.id) }}` }].entries()) {
      const hook = app.createHook({ name: `h${n}`, auth: "none" });
      assert.deepEqual(app.saveWorkflow({ id: `w${n}`, name: "w", trigger: { hook: hook.id }, steps: [step] }).errors, []);
      for (const [body, status] of [[{ id: ".." }, "failed"], [{ id: "." }, "failed"], [{}, "failed"], [{ id: "r1" }, "succeeded"]] as const) {
        const run = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" }).runs[0]!;
        await app.engine.idle();
        const r = app.db.prepare("SELECT status, error FROM runs WHERE id=?").get(run) as { status: string; error: string | null };
        assert.equal(r.status, status, `${step.type} ${JSON.stringify(body)}: ${r.error}`);
        // A pack action with no value at all is already stopped by its input schema.
        const missing = step.type === "action" && !("id" in body);
        if (status === "failed") assert.match(r.error!, missing ? /input_invalid: input\.id/ : /would send the request to a different address .* nothing was sent/);
      }
    }
    assert.deepEqual(hits, ["DELETE /rules/r1", "DELETE /rules/r1"]);
  } finally { await mock.close(); }
});
