// Regenerates the generated part of docs/market/ATTACK_COVERAGE.md (heading, counts, technique table, "Not mapped" list)
// from the `attack` field of templates/*.json. Everything from the "## Gaps" heading down is hand-written and kept as is.
// Usage: node docs/market/attack_coverage.mjs           rewrite the file
//        node docs/market/attack_coverage.mjs --check   exit 1 if the file is stale (templates/coverage.test.ts runs this)
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const DOC = join(root, "docs", "market", "ATTACK_COVERAGE.md");

export function render(existing) {
  const dir = join(root, "templates");
  const templates = readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
  const byTech = new Map();
  const unmapped = [];
  for (const t of templates) {
    if (!t.attack?.length) unmapped.push(t);
    for (const a of t.attack ?? []) (byTech.get(a) ?? byTech.set(a, []).get(a)).push(t.id);
  }
  const link = (id) => `[${id}](../../templates/${id}.json)`;
  const rows = [...byTech.keys()].sort().map((a) => `| [${a}](https://attack.mitre.org/techniques/${a.replace(".", "/")}/) | ${byTech.get(a).map(link).join(", ")} |`);
  const gaps = existing.indexOf("\n## Gaps");
  if (gaps < 0) throw new Error('ATTACK_COVERAGE.md has no "## Gaps" heading');
  const date = /Generated (\d{4}-\d{2}-\d{2})/.exec(existing)?.[1] ?? "unknown date";
  const head = `# MITRE ATT&CK coverage of the template gallery

Generated ${date} (regenerate with \`node docs/market/attack_coverage.mjs\`) from the \`attack\` field of \`templates/*.json\`. The mapping is **our own judgement** of which technique
a template detects or responds to; it is not a MITRE evaluation and claims no detection efficacy. ${byTech.size} distinct techniques
across ${templates.length} templates.

| Technique | Templates |
|---|---|
${rows.join("\n")}

**Not mapped (by design: governance, operations, intake):** ${unmapped.map((t) => `[${t.title}](../../templates/${t.id}.json)`).join(", ")}
`;
  return head + existing.slice(gaps);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const existing = readFileSync(DOC, "utf8");
  const next = render(existing);
  if (process.argv.includes("--check")) {
    if (next !== existing) { console.error("docs/market/ATTACK_COVERAGE.md is stale: run node docs/market/attack_coverage.mjs"); process.exit(1); }
    console.log("ATTACK_COVERAGE.md is current");
  } else {
    writeFileSync(DOC, next);
    console.log("ATTACK_COVERAGE.md rewritten");
  }
}
