// APP-15: "a new tool arrives". What SANTO can already do with a source, said from the fields it has sent, installing nothing.
import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { makeApp } from "../tests/helpers.ts";

const ROOT = join(import.meta.dirname, "..");

test("the drafts listing says what a source's fields allow, says so when that is nothing, and changes nothing", () => {
  const app = makeApp({ packsDir: join(ROOT, "packs"), templatesDir: join(ROOT, "templates") });
  const send = (hook: string, body: unknown) => app.ingress.ingest(app.ingress.hook(hook)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(body)), authReason: "t", source: "t" });
  const known = app.createHook({ name: "paging", auth: "none" }), strange = app.createHook({ name: "odd", auth: "none" });

  const before = app.drafted.list(known.id)!;
  assert.deepEqual([before.coverage.events_seen, before.coverage.readable.fields, before.drafts], [0, 0, []], "nothing sent yet: nothing claimed");

  send(known.id, app.templates.get("siem-alert-paging")!.fixtures[0]!.event);
  send(strange.id, { zorp: 1, blip: { glark: "x" } });
  const rows = () => ({ ...(app.db.prepare("SELECT (SELECT COUNT(*) FROM workflows) AS w, (SELECT COUNT(*) FROM runs) AS r").get() as { w: number; r: number }) });
  const was = rows();
  const fit = app.drafted.list(known.id)!;
  assert.equal(fit.coverage.events_seen, 1);
  assert.ok(fit.coverage.readable.fields > 0);
  assert.ok(fit.drafts.some((x) => x.template_id === "siem-alert-paging"), JSON.stringify(fit.drafts.map((x) => x.template_id)));
  const none = app.drafted.list(strange.id)!;
  assert.deepEqual([none.coverage.events_seen, none.drafts], [1, []]);
  assert.equal(none.coverage.readable.fields, 2);
  assert.deepEqual(rows(), was, "nothing installed, nothing run");
  assert.equal(app.drafted.list("hk_nope"), undefined);
});
