// npm run eval  (or: node --disable-warning=ExperimentalWarning evals/run.ts [--provider offline|anthropic|labase|verde])
// Scores the provider on evals/golden/*.json and writes Saved/evals/<stamp>/report.{json,md}. Offline unless asked.
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { OfflineProvider, AnthropicProvider, OpenAICompatProvider } from "../server/ai/provider.ts";
import type { AIProvider } from "../server/ai/provider.ts";
import { runEval, reportMarkdown } from "../server/ai/eval.ts";
import type { GoldenCase } from "../server/ai/eval.ts";
import { runAuthorEval, authorMarkdown } from "../server/ai/author_eval.ts";
import type { AuthorCase } from "../server/ai/author_eval.ts";
import { validateWorkflow } from "../server/engine/engine.ts";
import { inferShape } from "../server/hooks/ingress.ts";
import { localRouteOrExit } from "./route.ts";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const which = arg("--provider") ?? "offline";
let provider: AIProvider = new OfflineProvider();
if (which === "anthropic") {
  if (!process.env.ANTHROPIC_API_KEY) { console.error("ANTHROPIC_API_KEY is not set; refusing to pretend. Run without --provider for the offline baseline."); process.exit(2); }
  provider = new AnthropicProvider({ apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.SANTO_MODEL });
} else if (which === "labase" || which === "verde") {
  // The app's own local routes: config file plus that server's token variable.
  provider = localRouteOrExit(which);
} else if (which === "local") {
  // Self-hosted model on an OpenAI-compatible endpoint (LM Studio default). SANTO_LOCAL_URL / SANTO_MODEL override.
  provider = new OpenAICompatProvider({ model: process.env.SANTO_MODEL ?? "qwen/qwen3-coder-30b", baseUrl: process.env.SANTO_LOCAL_URL });
} else if (which !== "offline") { console.error(`unknown provider ${which}`); process.exit(2); }
const onlyAuthor = process.argv.includes("--author-only");
// --triage-only: the plain triage call alone (no agent, no authoring). --instruction <file>: try another triage instruction.
const triageOnly = process.argv.includes("--triage-only");
const instructionFile = arg("--instruction");
const instruction = instructionFile ? readFileSync(instructionFile, "utf8").trim() : undefined;

const dir = join(root, "evals", "golden");
const cases = readdirSync(dir).filter((f) => f.endsWith(".json")).sort()
  .flatMap((f) => (JSON.parse(readFileSync(join(dir, f), "utf8")) as { cases: GoldenCase[] }).cases.map((c) => ({ ...c, split: f.replace(/.json$/, "") })));
// Independent labels: template fixtures written by the packs lane that expect a case carry the case severity an author
// other than the analyst chose. Split by a hash of the template id: tune on templates-A only; templates-B is held out.
const tdir = join(root, "templates");
for (const f of readdirSync(tdir).filter((x) => x.endsWith(".json")).sort()) {
  const t = JSON.parse(readFileSync(join(tdir, f), "utf8")) as { id: string; fixtures?: { name: string; event: unknown; expect?: { cases?: { severity?: unknown }[] } }[] };
  const split = createHash("sha256").update(t.id).digest()[0]! % 2 === 0 ? "templates-A" : "templates-B";
  for (const fx of t.fixtures ?? []) {
    const sev = fx.expect?.cases?.[0]?.severity;
    if (typeof sev === "string" && /^(low|medium|high|critical)$/.test(sev)) cases.push({ id: `${t.id}/${fx.name}`, event: fx.event, expect: { severity: sev }, split });
  }
}
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const out = join(root, "Saved", "evals", stamp);
mkdirSync(out, { recursive: true });
if (!onlyAuthor) {
  const report = await runEval(cases, provider, { triageOnly, instruction, progress: (n, of, errors) => { if (which !== "offline" && n % 10 === 0) console.log(`${n}/${of} cases${errors ? `, ${errors} failed` : ""}`); } });
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  writeFileSync(join(out, "report.md"), reportMarkdown(report));
  console.log(`eval ${report.provider}: ${report.cases} cases, triage accuracy ${report.triage.accuracy} (in the app, after the floor: ${report.triage.app_accuracy}), high precision ${report.triage.per_band.high.precision}, ` +
    `agent verdict accuracy ${report.agent.verdict_accuracy}, escalation ${report.agent.escalation_rate}${report.errors ? `, PROVIDER FAILED ON ${report.errors}` : ""}; ` +
    Object.entries(report.by_split).map(([s, x]) => `${s}: triage ${x.triage_accuracy} (app ${x.app_accuracy}) verdict ${x.verdict_accuracy}`).join("; ") + ` -> ${out}`);
}

if (triageOnly) process.exit(0);

// AI-5: the authoring assistant on evals/author/requests.json (valid / safe / asked-for steps / trigger).
const acases = (JSON.parse(readFileSync(join(root, "evals", "author", "requests.json"), "utf8")) as { cases: AuthorCase[] }).cases;
const author = await runAuthorEval(acases, { provider, validate: (w) => validateWorkflow(w), shapeOf: (v) => inferShape(v) });
writeFileSync(join(out, "author.json"), JSON.stringify(author, null, 2));
writeFileSync(join(out, "author.md"), authorMarkdown(author));
console.log(`author ${author.provider}: ${author.cases} requests, valid ${author.valid}, safe ${author.safe}, steps ${author.shape}, trigger ${author.trigger} (model drafts ${author.model_drafts}, with an unasked step ${author.unasked})`);
