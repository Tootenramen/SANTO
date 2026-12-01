// The case brief is Markdown for pasting. On screen its own marks and escapes go; text from an event keeps what it said.
// The brief comes from the real case and the real route code.
//   node --disable-warning=ExperimentalWarning --test web/brief_screen.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, startAdmin } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "88_insight.js"), "utf8").replace(/\r\n/g, "\n");
const a = src.indexOf("// The server writes these texts markdown-inert"), b = src.indexOf("// The server's explanation ends", a);

test("on screen the heading has no mark, and a title that starts with one keeps it", async () => {
  assert.ok(a >= 0 && b > a, "briefOnScreen");
  const show = vm.runInNewContext(`${src.slice(a, b)};briefOnScreen`, {}) as (md: string) => string;
  const app = makeApp();
  const admin = await startAdmin(app, "tok");
  try {
    const auth = { authorization: "Bearer tok" };
    const id = app.cases.create({ title: "# 1 host_name *now*", severity: "high" });
    const brief = (await (await fetch(`${admin.url}/api/cases/${id}/brief`, { headers: auth })).json()) as { markdown: string };
    assert.match(brief.markdown, /^### Case brief: /, "what is copied keeps the Markdown");
    assert.ok(show(brief.markdown).startsWith("Case brief: # 1 host_name *now* (high, "), show(brief.markdown).split("\n")[0]);
    assert.equal(show("\\# said by an event\n## ours"), "# said by an event\nours");
  } finally { await admin.close(); }
});
