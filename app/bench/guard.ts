// QA-6: bench regression guard. Runs a short ingest bench and compares it with the reference recorded in bench/RESULTS.md
// (same machine only: a different CPU makes the comparison meaningless, so it refuses to judge rather than guess).
// Usage: node --disable-warning=ExperimentalWarning bench/guard.ts [--n 300] [--tolerance 0.30]
// Exit 0 = within tolerance, 1 = regression, 2 = cannot judge (different machine or no reference).
import os from "node:os";
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const arg = (k: string, d: number) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? Number(process.argv[i + 1]) : d; };
const N = arg("n", 300), TOL = arg("tolerance", 0.3);

/** Reference = the FULL table in bench/RESULTS.md: scenario -> median events/s. */
export function reference(md: string): Record<string, number> {
  const full = md.split("## Diagnostic")[0] ?? "";
  const out: Record<string, number> = {};
  for (const m of full.matchAll(/^\| `(\w+)` \| \*\*([\d.]+)\*\* \|/gm)) out[m[1]!] = Number(m[2]);
  return out;
}

export function judge(ref: Record<string, number>, got: Record<string, number>, tol: number) {
  return Object.keys(ref).filter((k) => k in got).map((k) => {
    const floor = ref[k]! * (1 - tol);
    return { scenario: k, reference: ref[k]!, measured: got[k]!, floor: Math.round(floor * 100) / 100, ok: got[k]! >= floor };
  });
}

if (import.meta.main) {
  const md = readFileSync(join(root, "bench", "RESULTS.md"), "utf8");
  const ref = reference(md);
  const cpu = os.cpus()[0]?.model.trim() ?? "?";
  if (!Object.keys(ref).length) { console.log("bench guard: no reference numbers in bench/RESULTS.md"); process.exit(2); }
  if (!md.includes(cpu.replace(/ \d+-Core Processor$/, ""))) { console.log(`bench guard: reference was recorded on another machine (this one: ${cpu}); not judging`); process.exit(2); }
  const out = join(mkdtempSync(join(tmpdir(), "hf-bench-guard-")), "guard.json");
  const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(root, "bench", "ingest.ts"), "--n", String(N), "--c", "16", "--repeat", "3", "--out", out], { encoding: "utf8", timeout: 900_000 });
  if (r.status !== 0) { console.log(`bench guard: bench failed\n${r.stdout}${r.stderr}`); process.exit(1); }
  const j = JSON.parse(readFileSync(out, "utf8")) as { scenarios: Record<string, { median_run: { events_per_sec: number } }> };
  const got = Object.fromEntries(Object.entries(j.scenarios).map(([k, v]) => [k, v.median_run.events_per_sec]));
  const rows = judge(ref, got, TOL);
  for (const x of rows) console.log(`${x.ok ? "ok  " : "SLOW"} ${x.scenario.padEnd(8)} ${x.measured} ev/s (reference ${x.reference}, floor ${x.floor})`);
  const bad = rows.filter((x) => !x.ok).length;
  console.log(`bench guard: ${bad ? "RED" : "GREEN"} (${rows.length} scenarios, tolerance ${TOL * 100}%, raw ${out})`);
  process.exit(bad ? 1 : 0);
}
