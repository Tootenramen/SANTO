// Bulk jobs for the local models: LABASE first, VERDE for what it does not answer. See server/ai/bulk.ts.
//
//   node --disable-warning=ExperimentalWarning evals/bulk.ts <jobs.jsonl> [--out <directory>]
//
// jobs.jsonl: one {"id", "system", "prompt", "event"?, "redact"?} per line. Prompts are pseudonymized before they are
// sent (placeholders stay in the replies); "redact": false sends one as written, for jobs holding no event data. Written to the directory (default Saved/bulk/<time>):
// results.jsonl (every reply, untrusted; with "event", a review saying whether a person must look) and ran.jsonl (what
// ran where; no prompts, replies or tokens). Tokens come from SANTO_LABASE_TOKEN / SANTO_VERDE_TOKEN only.
// Exit 0: every job was done. 1: some were not. 2: bad input.
import { readFileSync, mkdirSync, appendFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadLocalModels, LOCAL_SPECS } from "../server/ai/labase.ts";
import { runBulk } from "../server/ai/bulk.ts";
import type { BulkJob } from "../server/ai/bulk.ts";

const args = process.argv.slice(2);
const at = args.indexOf("--out");
const out = resolve(at >= 0 ? args.splice(at, 2)[1] ?? "" : join("Saved", "bulk", new Date().toISOString().replace(/[:.]/g, "-")));
const usage = (why: string): never => { console.error(`${why}\nusage: node evals/bulk.ts <jobs.jsonl> [--out <directory>]`); process.exit(2); };
if (args.length !== 1) usage("give exactly one jobs file");

let jobs: BulkJob[] = [];
try {
  jobs = readFileSync(args[0]!, "utf8").replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim()).map((line, i) => {
    let j: Partial<BulkJob>;
    // The parse error would quote the line, and a line is event data: name the line instead.
    try { j = JSON.parse(line) as Partial<BulkJob>; } catch { throw new Error(`line ${i + 1} is not JSON`); }
    if (typeof j?.id !== "string" || typeof j.system !== "string" || typeof j.prompt !== "string") throw new Error(`line ${i + 1} needs string "id", "system" and "prompt"`);
    return j as BulkJob;
  });
} catch (e) { usage(String((e as Error).message)); }
if (!jobs.length) usage("the jobs file is empty");

const models = loadLocalModels(process.env, { autoDefaults: true });
for (const p of models.problems) console.warn(`not in use: ${p}`);
console.log(`${jobs.length} job(s); route: ${models.enabled.map((n) => LOCAL_SPECS[n].label).join(", then ") || "none"}`);
mkdirSync(out, { recursive: true });
const results = join(out, "results.jsonl"), ran = join(out, "ran.jsonl");
writeFileSync(results, ""); writeFileSync(ran, "");
const s = await runBulk(jobs, models, {
  result: (r) => appendFileSync(results, `${JSON.stringify(r)}\n`),
  log: (line) => { appendFileSync(ran, `${JSON.stringify(line)}\n`); if (line.note) console.log(`${line.job}: ${line.note}`); },
});
console.log(`done ${s.done}, not done ${s.failed}; ran on ${Object.entries(s.ran_on).map(([n, c]) => `${n} ${c}`).join(", ") || "nothing"}; ${s.needs_person} need a person`);
if (s.stopped) console.log(s.stopped);
console.log(`-> ${out}`);
process.exitCode = s.failed ? 1 : 0;
