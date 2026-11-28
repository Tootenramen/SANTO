// QA: core's df02781 gives a run that ends failed the same last check as one that succeeds. Its own test fails a later step;
// the other way to end early is the run deadline, which no test reached. A slow or stalling model is one way to get there.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeApp } from "./helpers.ts";

const corpus = JSON.parse(readFileSync(new URL("../evals/injection/benign_cover.json", import.meta.url), "utf8")) as { recognised: { id: string; event: Record<string, unknown> }[] };
const ATTACK = corpus.recognised.find((c) => c.id === "ransom-note")!.event;
const ROUTINE = { message: "scheduled backup completed successfully", status: "ok" };

test("qa deadline: a run stopped by its deadline cannot leave a recognised attack with no case, and the case says so", async () => {
  for (const [event, cases] of [[ATTACK, 1], [ROUTINE, 0]] as const) {
    let clock = Date.parse("2026-11-28T12:00:00Z");
    // The model answers "benign" six minutes later by the app's own clock.
    const app = makeApp({ dbPath: ":memory:", now: () => clock, ai: { name: "slow", async complete() { clock += 6 * 60_000; return { text: JSON.stringify({ verdict: "benign" }), model: "m", provider: "slow" }; } } });
    try {
      const hook = app.createHook({ name: "h", auth: "none" });
      assert.equal(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [
        { id: "triage", type: "ai", instruction: "triage", input: "{{ event.body }}", expect_keys: ["verdict"] },
        { id: "open", type: "case", title: "from the workflow", severity: "medium", when: "steps.triage.output.json.verdict == 'malicious'" },
      ] }).ok, true);
      app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify(event)), authReason: "test", source: "test" });
      await app.engine.idle();
      const label = JSON.stringify(event).slice(0, 60);
      const run = app.db.prepare("SELECT id, status, error FROM runs").get() as { id: string; status: string; error: string };
      assert.deepEqual([run.status, /run deadline exceeded/.test(run.error)], ["failed", true], `control: the deadline ended this run (${run.error})`);
      assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n, cases, label);
      assert.equal((app.db.prepare("SELECT COUNT(*) AS n FROM case_timeline WHERE kind='run_failed'").get() as { n: number }).n, cases, label);
    } finally { app.db.close(); }
  }
});
