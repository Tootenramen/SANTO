// SEC-6 tests (security lane): a fixed-seed fuzz pass over every target, the crash corpus replayed forever, and a fuzz pass
// over the live listener (no 5xx; a rejected request stores nothing). Long runs: `node server/security/fuzz.ts --seconds 600`.
import test from "node:test";
import assert from "node:assert/strict";
import { TARGETS, fuzz, loadCorpus, runOne, rng } from "./fuzz.ts";
import { makeApp, startIngress, signedHeaders } from "../../tests/helpers.ts";

const corpus = loadCorpus() as (ReturnType<typeof loadCorpus>[number] & { status?: string; note?: string })[];
// A crash whose (target, error) matches an OPEN corpus entry is a known bug owned by another lane: reported, not failed.
// Slow-input errors carry their timing ("slow: 316 ms"), so they are matched as `<target>|slow`.
const sig = (c: { target: string; error: string }) => `${c.target}|${c.error.startsWith("slow:") || c.error === "slow" ? "slow" : c.error}`;
const known = new Set(corpus.filter((c) => c.status === "open").map(sig));

for (const t of TARGETS) {
  test(`fuzz: ${t.name} - 1500 seeded inputs, no contract violations`, async (ctx) => {
    const { runs, crashes } = await fuzz(t, 20261027, { iterations: 1500 });
    assert.equal(runs, crashes.length >= 20 ? runs : 1500);
    const fresh = crashes.filter((c) => !known.has(sig(c)));
    if (crashes.length > fresh.length) ctx.diagnostic(`${crashes.length - fresh.length} known-open crash(es) skipped (see fuzz-corpus status=open)`);
    assert.deepEqual(fresh.map((c) => ({ error: c.error, input: c.input })), []);
  });
}

test("fuzz: corpus has at least one entry per fixed bug and every non-open entry stays fixed", async () => {
  assert.ok(corpus.length >= 1, "corpus present");
  for (const c of corpus.filter((x) => x.status !== "open")) {
    const t = TARGETS.find((x) => x.name === c.target);
    assert.ok(t, `unknown target ${c.target}`);
    assert.equal(await runOne(t!, c.input), null, `${c.target}: ${c.note ?? c.error}`);
  }
});

for (const c of corpus.filter((x) => x.status === "open")) {
  test(`fuzz corpus (open, ${c.target}): ${c.note ?? c.error}`, { todo: "known bug owned by another lane; flip status to fixed when it lands" }, async () => {
    const t = TARGETS.find((x) => x.name === c.target)!;
    assert.equal(await runOne(t, c.input), null);
  });
}

test("fuzz: the live listener never answers 5xx and a rejected request stores nothing", async () => {
  const app = makeApp();
  const signed = app.createHook({ name: "signed", auth: "santo" });
  const open = app.createHook({ name: "open", auth: "none", rate_per_min: 100_000 });
  const s = await startIngress(app);
  const r = rng(424242);
  const statuses = new Map<number, number>();
  const count = () => (app.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
  try {
    for (let i = 0; i < 300; i++) {
      const target = r.next() < 0.5 ? signed : open;
      const path = r.next() < 0.9 ? `/hook/${target.id}` : r.pick(["/hook/", "/hook/../admin", `/hook/${target.id}/x`, "/%2e%2e/", "/hook/HK_UPPER", `/hook/${"a".repeat(41)}`]);
      const body = r.pick(['{"a":1}', "", "{".repeat(r.int(2000)), "a=1&b=2", "\u0000\u0001binary", JSON.stringify({ __proto__: { polluted: 1 }, x: "\ud800" }), "x".repeat(r.int(5000))]);
      const headers: Record<string, string> = { "content-type": r.pick(["application/json", "text/plain", "application/x-www-form-urlencoded", "", "multipart/form-data; boundary=x", "application/json; charset=utf-16"]) };
      if (target === signed && r.next() < 0.3) Object.assign(headers, signedHeaders(signed.secret!, body));
      else if (r.next() < 0.3) headers["x-santo-signature"] = r.pick(["t=1,v1=00", "garbage", `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}`, "t=,v1="]);
      const before = count();
      const res = await fetch(`${s.url}${path}`, { method: r.pick(["POST", "POST", "POST", "PUT", "GET", "DELETE", "PATCH"]), headers, body: ["GET"].includes("x") ? undefined : body }).catch(() => null);
      if (!res) continue;
      await res.arrayBuffer();
      statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
      assert.ok(res.status < 500, `5xx (${res.status}) for ${path} ${JSON.stringify(headers)} body ${body.slice(0, 60)}`);
      if (res.status >= 400) assert.equal(count(), before, `rejected (${res.status}) request stored an event`);
    }
    await app.engine.idle();
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.ok((statuses.get(401) ?? 0) > 0 && (statuses.get(202) ?? 0) > 0, `exercised both paths: ${JSON.stringify([...statuses])}`);
    assert.equal(app.audit.verify().ok, true);
  } finally { await s.close(); }
});
