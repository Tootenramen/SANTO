// Per-workflow budget proof: spend is summed per workflow per UTC day from run_costs (billed failures included, other
// workflows and yesterday excluded); at the cap the workflow's AI goes offline and says so; unknown spend fails closed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../store/db.ts";
import { workflowSpendToday, withWorkflowBudget, DAY_MS } from "./wfbudget.ts";
import { OfflineProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";

const NOW = 20_000 * DAY_MS + 10 * 3_600_000; // 10:00 UTC

test("spend per workflow per UTC day, and the cap sends the rest of the day to offline triage", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hf-wfb-"));
  const db = openDb(join(dir, "t.db"));
  try {
    let n = 0;
    const cost = (wf: string, usd: number, at: number, ok = 1) => {
      const run = `run_${n++}`;
      db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES(?,?,?,?,?,?)").run(`evt_${run}`, "hk", at, "POST", Buffer.from("{}"), "x");
      db.prepare("INSERT INTO runs(id,workflow_id,workflow_version,event_id,status,ctx_json,created_at) VALUES(?,?,?,?,?,?,?)").run(run, wf, 1, `evt_${run}`, "succeeded", "{}", at);
      db.prepare("INSERT INTO run_costs(run_id,provider,model,ok,ms,input_tokens,output_tokens,cost_usd,estimated,at) VALUES(?,?,?,?,?,?,?,?,?,?)").run(run, "anthropic", "claude-sonnet-5", ok, 10, 1, 1, usd, 0, at);
    };
    cost("noisy", 1.25, NOW - 3_600_000);
    cost("noisy", 0.5, NOW - 60_000, 0); // a billed failure (truncated reply) still counts
    cost("noisy", 9, NOW - DAY_MS); // yesterday
    cost("quiet", 0.1, NOW - 60_000);
    assert.equal(workflowSpendToday(db, "noisy", NOW), 1.75);
    assert.equal(workflowSpendToday(db, "quiet", NOW), 0.1);
    assert.equal(workflowSpendToday(db, "none", NOW), 0);

    let paid = 0;
    const model: AIProvider = { name: "anthropic", async complete() { paid++; return { text: '{"severity":"high"}', model: "claude-sonnet-5", provider: "anthropic" }; } };
    const noisy = withWorkflowBudget(model, new OfflineProvider(), { limitUsd: 1.5, spent: () => workflowSpendToday(db, "noisy", NOW) });
    const quiet = withWorkflowBudget(model, new OfflineProvider(), { limitUsd: 1.5, spent: () => workflowSpendToday(db, "quiet", NOW) });
    const req = { system: "s", prompt: "Triage\n<untrusted_data>\nransomware\n</untrusted_data>" };
    const a = await noisy.complete(req), b = await quiet.complete(req);
    assert.deepEqual([a.provider, a.model.endsWith("(workflow daily AI budget reached)"), b.provider, paid], ["offline-heuristic", true, "anthropic", 1]);
    assert.equal(noisy.capped(), true);
    db.close();
    assert.equal(workflowSpendToday(db, "quiet", NOW), Number.POSITIVE_INFINITY, "unreadable store: fail closed");
    assert.equal((await quiet.complete(req)).provider, "offline-heuristic");
    assert.throws(() => withWorkflowBudget(model, new OfflineProvider(), { limitUsd: Number.NaN, spent: () => 0 }), /must be a number >= 0/);
  } finally { try { db.close(); } catch { /* closed above */ } rmSync(dir, { recursive: true, force: true }); }
});
