// Simulate-before-switching proof: both providers see the same pseudonymized, fenced prompt; changes are counted by
// direction; a failing or garbled provider is "invalid", never silently "low".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../store/db.ts";
import { simulate, recentEvents } from "./simulate.ts";
import { OfflineProvider } from "./provider.ts";
import type { AIProvider } from "./provider.ts";
import { fenceCount } from "./harden.ts";

test("diffs two providers over stored events; prompts are pseudonymized and fenced once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hf-sim-"));
  const db = openDb(join(dir, "t.db"));
  try {
    const put = (id: string, hook: string, body: unknown) => db.prepare("INSERT INTO events(id,hook_id,received_at,method,body,body_sha256) VALUES(?,?,?,?,?,?)").run(id, hook, 1, "POST", Buffer.from(JSON.stringify(body)), "x");
    put("evt_1", "hk_a", { title: "Ransomware behavior detected", user: "a.kim@corp.example" });
    put("evt_2", "hk_a", { title: "Scheduled backup completed", status: "ok" });
    put("evt_3", "hk_b", { title: "Port scan from external host" });
    assert.deepEqual(recentEvents(db, { hookId: "hk_a" }).map((e) => e.id), ["evt_2", "evt_1"]);

    const prompts: string[] = [];
    // A "new model" that rates everything medium, and one that fails on the scan.
    const flat: AIProvider = { name: "flat", async complete(r) { prompts.push(r.prompt); if (r.prompt.includes("Port scan")) throw new Error("529"); return { text: '```json\n{"severity":"medium"}\n```', model: "m", provider: "m" }; } };
    const r = await simulate(recentEvents(db), new OfflineProvider(), flat, "salt");
    assert.deepEqual(r.rows.map((x) => [x.event_id, x.a, x.b, x.direction]), [
      ["evt_3", "medium", "invalid", "invalid"], ["evt_2", "low", "medium", "up"], ["evt_1", "high", "medium", "down"]]);
    assert.deepEqual([r.events, r.changed, r.up, r.down, r.invalid], [3, 3, 1, 1, { a: 0, b: 1 }]);
    assert.deepEqual(r.matrix.high, { medium: 1 });
    assert.ok(prompts.every((p) => !p.includes("a.kim@corp.example")), "the model sees pseudonyms only");
    assert.ok(prompts.every((p) => fenceCount(p).open === 1 && fenceCount(p).close === 1));
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
