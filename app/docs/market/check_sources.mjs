// Source-freshness check for docs/market/CAPABILITIES.md (IDEA 4).
// Re-fetches every cited source ("- [ID] https://..."), records status, final URL, title and a hash of the visible text,
// and diffs against the previous run so a changed or dead page is listed for a human to re-read.
// Usage: node docs/market/check_sources.mjs [outDir]   (default Saved/market/freshness). Writes <stamp>.json, latest.json, latest.md.
// Read-only GETs to public vendor pages; no credentials, no request body.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const root = new URL("../../", import.meta.url);
const outDir = process.argv[2] ?? join(new URL(".", root).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "Saved", "market", "freshness");
const doc = readFileSync(new URL("docs/market/CAPABILITIES.md", root), "utf8");
const sources = [...doc.matchAll(/^- \[([A-Z]\d+)\] (https:\/\/\S+)/gm)].map((m) => ({ id: m[1], url: m[2] }));

const text = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();

async function check({ id, url }) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20000), headers: { "user-agent": "SANTO-source-freshness/1 (+docs/market/check_sources.mjs)", accept: "text/html,application/pdf,*/*" } });
    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get("content-type") ?? "";
    const html = ct.includes("html") || ct.includes("markdown") || ct.includes("text") ? buf.toString("utf8") : "";
    const body = html ? text(html) : "";
    return { id, url, status: r.status, final_url: r.url, content_type: ct.split(";")[0], bytes: buf.length,
      title: (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 160),
      text_sha256: createHash("sha256").update(body || buf).digest("hex"), words: body ? body.split(" ").length : 0, ms: Date.now() - t0 };
  } catch (e) {
    return { id, url, status: 0, error: String(e?.cause?.code ?? e?.name ?? e), ms: Date.now() - t0 };
  }
}

const results = [];
for (let i = 0; i < sources.length; i += 6) results.push(...(await Promise.all(sources.slice(i, i + 6).map(check))));

mkdirSync(outDir, { recursive: true });
const prevPath = join(outDir, "latest.json");
const prev = existsSync(prevPath) ? JSON.parse(readFileSync(prevPath, "utf8")) : null;
const prevBy = new Map((prev?.results ?? []).map((r) => [r.id, r]));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
for (const r of results) {
  const p = prevBy.get(r.id);
  r.verdict = r.status === 0 ? "UNREACHABLE" : r.status >= 400 ? (r.status === 403 || r.status === 429 ? "BLOCKED" : "DEAD")
    : r.final_url && new URL(r.final_url).pathname.replace(/\/$/, "") !== new URL(r.url).pathname.replace(/\/$/, "") ? "MOVED"
    : !p ? "OK (baseline)" : p.text_sha256 !== r.text_sha256 ? "CHANGED" : "OK";
}
const report = { checked_at: new Date().toISOString(), previous: prev?.checked_at ?? null, count: results.length, results };
writeFileSync(join(outDir, `${stamp}.json`), JSON.stringify(report, null, 2));
writeFileSync(prevPath, JSON.stringify(report, null, 2));
const tally = results.reduce((a, r) => ((a[r.verdict] = (a[r.verdict] ?? 0) + 1), a), {});
const md = [`# CAPABILITIES.md source freshness, ${report.checked_at}`, "", `Previous run: ${report.previous ?? "none (this is the baseline)"}. ` +
  Object.entries(tally).map(([k, v]) => `${k}: ${v}`).join(", "), "", "| ID | Verdict | HTTP | Title / error | URL |", "|---|---|---|---|---|",
  ...results.map((r) => `| ${r.id} | ${r.verdict} | ${r.status} | ${(r.title || r.error || "").replace(/\|/g, "/")} | ${r.final_url && r.final_url !== r.url ? `${r.url} -> ${r.final_url}` : r.url} |`),
  "", "CHANGED means the visible text differs from the previous run: re-read the cited claim. MOVED/DEAD/BLOCKED need a new or archived source."].join("\n");
writeFileSync(join(outDir, "latest.md"), md + "\n");
console.log(Object.entries(tally).map(([k, v]) => `${k}=${v}`).join(" "), "->", outDir);
