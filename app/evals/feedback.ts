// node --disable-warning=ExperimentalWarning evals/feedback.ts [dataDir=data] [--cases]
// How often do analysts accept what the AI proposed? Reads the live store (read-only) and writes
// Saved/evals/feedback-<stamp>/summary.json (and cases.json with --cases: pseudonymized events, random per-export salt).
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { agentFeedback, summarize, feedbackCases } from "../server/ai/feedback.ts";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const dataDir = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? join(root, "data");
const file = join(dataDir, "santo.db");
if (!existsSync(file)) { console.error(`no store at ${file}`); process.exit(2); }
const db = new DatabaseSync(file, { readOnly: true });
const rows = agentFeedback(db);
const summary = summarize(rows);
const out = join(root, "Saved", "evals", `feedback-${new Date().toISOString().replace(/[:.]/g, "-")}`);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "summary.json"), JSON.stringify(summary, null, 2));
if (process.argv.includes("--cases")) writeFileSync(join(out, "cases.json"), JSON.stringify({ cases: feedbackCases(db, rows, randomBytes(16).toString("hex")) }, null, 2));
db.close();
console.log(`feedback: ${summary.decisions} human decision(s) on AI proposals, acceptance ${summary.acceptance ?? "n/a"} -> ${out}`);
