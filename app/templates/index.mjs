// Regenerates the table under "## Index" in templates/README.md from templates/*.json. The rest of the file is hand-written.
// Usage: node templates/index.mjs          rewrite the file
//        node templates/index.mjs --check  exit 1 if the file is stale (templates/index.test.ts checks the same thing)
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = fileURLToPath(new URL(".", import.meta.url));
const DOC = join(dir, "README.md");
const HEAD = "\n## Index\n";

export function render(existing) {
  const at = existing.indexOf(HEAD);
  if (at < 0) throw new Error('templates/README.md has no "## Index" heading');
  const rows = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => ({ f, t: JSON.parse(readFileSync(join(dir, f), "utf8")) }))
    .sort((a, b) => (a.t.category + a.f < b.t.category + b.f ? -1 : 1))
    .map(({ f, t }) => {
      const has = (type) => t.workflow.steps.some((s) => s.type === type);
      const approval = (has("approval") ? "yes" : "no") + (has("ask") ? " (+ end-user `ask`)" : "");
      return `| ${t.category} | [${t.title.replaceAll("|", "\\|")}](${f}) | ${has("ai") ? "yes" : "no"} | ${approval} | ${t.fixtures.length} |`;
    });
  return `${existing.slice(0, at)}${HEAD}
Generated from the template files (regenerate with \`node templates/index.mjs\`). ${rows.length} templates.

| Category | Template | AI step | Approval | Fixtures |
|---|---|---|---|---|
${rows.join("\n")}
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const existing = readFileSync(DOC, "utf8").replaceAll("\r\n", "\n");
  const next = render(existing);
  if (process.argv.includes("--check")) process.exitCode = next === existing ? 0 : 1;
  else writeFileSync(DOC, next);
}
