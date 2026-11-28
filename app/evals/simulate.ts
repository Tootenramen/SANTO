// node --disable-warning=ExperimentalWarning evals/simulate.ts [dataDir=data] [--limit 200] [--hook hk_x]
// Before switching the AI provider: replay recent stored events through the offline analyst and the Anthropic model and
// show what would change. Read-only. Needs ANTHROPIC_API_KEY (refuses rather than pretend). Writes Saved/evals/simulate-<stamp>.json.
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { OfflineProvider, AnthropicProvider } from "../server/ai/provider.ts";
import { simulate, recentEvents } from "../server/ai/simulate.ts";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const dataDir = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : join(root, "data");
if (!process.env.ANTHROPIC_API_KEY) { console.error("ANTHROPIC_API_KEY is not set: nothing to compare the offline analyst against. Refusing to pretend."); process.exit(2); }
const file = join(dataDir, "santo.db");
if (!existsSync(file)) { console.error(`no store at ${file}`); process.exit(2); }
const db = new DatabaseSync(file, { readOnly: true });
const events = recentEvents(db, { limit: Number(arg("--limit") ?? 200), hookId: arg("--hook") });
db.close();
const r = await simulate(events, new OfflineProvider(), new AnthropicProvider({ apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.SANTO_MODEL }), randomBytes(16).toString("hex"));
mkdirSync(join(root, "Saved", "evals"), { recursive: true });
const out = join(root, "Saved", "evals", `simulate-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(out, JSON.stringify(r, null, 2));
console.log(`simulate ${r.a} -> ${r.b}: ${r.events} events, ${r.changed} would change (${r.up} up, ${r.down} down, invalid ${r.invalid.b}) -> ${out}`);
