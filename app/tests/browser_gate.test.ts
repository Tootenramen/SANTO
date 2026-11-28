import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { triage, describe, type Failure, type Known } from "../qa/browser/triage.ts";

// QA-5: the browser gate (qa/browser/console.e2e.ts) runs inside `npm test`, so the verify verdict goes RED on a new axe
// violation, console error, keyboard problem or 375px overflow. Known issues (qa/browser/known.json) are tolerated up to
// their recorded size. Skipped, with the reason, when Edge or the borrowed playwright-core/axe-core are absent.
const root = join(import.meta.dirname, "..");
const NM = process.env.HF_PW_NODE_MODULES ?? join(root, "Tools", "otto_dashboard", "node_modules");
const EDGE = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/microsoft-edge", "/opt/microsoft/msedge/msedge", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"];
const known: Known[] = JSON.parse(readFileSync(join(root, "qa", "browser", "known.json"), "utf8")).known;

const f = (kind: Failure["kind"], route: string, viewport: string, px?: number, theme = "light"): Failure =>
  ({ kind, route, theme, viewport, detail: px ? `${px}px` : "x", ...(px ? { px } : {}) });

test("browser gate triage: known overflow at or under its size passes, worse or new fails, fixed entries are stale", () => {
  const k: Known[] = [{ backlog: "EXP-8", kind: "overflow", route: "#/runs", viewport: "375", max_px: 158 },
    { backlog: "EXP-8", kind: "overflow", route: "#/library", viewport: "375", max_px: 11 }];
  const t = triage([f("overflow", "#/runs", "375", 158), f("overflow", "#/runs", "375", 159, "dark"), f("overflow", "#/home", "375", 4),
    f("overflow", "#/runs", "1280", 20), f("axe", "#/runs", "375")], k);
  assert.deepEqual(t.known.map((x) => describe(x.failure)), ["overflow #/runs light/375: 158px"]);
  assert.deepEqual(t.regressions.map((x) => `${describe(x.failure)} <${x.why}>`), [
    "overflow #/runs dark/375: 159px <worse than known (159px > 158px, EXP-8)>",
    "overflow #/home light/375: 4px <new>",
    "overflow #/runs light/1280: 20px <new>",
    "axe #/runs light/375: x <new>",
  ]);
  assert.deepEqual(t.stale.map((x) => x.route), ["#/library"]);
});

test("browser gate triage: a theme-scoped entry does not cover the other theme", () => {
  const t = triage([f("console", "#/runs", "1280", undefined, "dark")], [{ backlog: "X", kind: "console", route: "#/runs", viewport: "1280", theme: "light" }]);
  assert.equal(t.regressions.length, 1);
  assert.equal(t.stale.length, 1);
});

test("browser gate: known.json entries are well formed and each names a backlog item that exists", () => {
  const backlog = readFileSync(join(root, "BACKLOG.md"), "utf8");
  for (const k of known) {
    assert.match(k.route, /^#\/[a-z]+$/, `route ${k.route}`);
    assert.ok(["375", "1280"].includes(k.viewport), `viewport ${k.viewport}`);
    if (k.kind === "overflow") assert.ok(Number.isInteger(k.max_px) && k.max_px! > 0, `overflow entry ${k.route} needs max_px`);
    assert.ok(backlog.includes(`**${k.backlog}`), `${k.backlog} is not in BACKLOG.md`);
  }
});

const edge = EDGE.find((p) => existsSync(p));
const why = process.env.HF_SKIP_BROWSER ? "HF_SKIP_BROWSER is set"
  : !edge ? "Microsoft Edge is not installed"
  : !existsSync(join(NM, "playwright-core")) || !existsSync(join(NM, "axe-core")) ? `playwright-core/axe-core not found under ${NM} (set HF_PW_NODE_MODULES)`
  : "";

test("browser gate: every console route x theme x viewport has no failure beyond qa/browser/known.json", { skip: why || false, timeout: 600_000 }, () => {
  const out = mkdtempSync(join(tmpdir(), "santo-qa5-"));
  const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(root, "qa", "browser", "console.e2e.ts"), "--out", out],
    { cwd: root, encoding: "utf8", env: { ...process.env, HF_PW_NODE_MODULES: NM }, timeout: 590_000 });
  const file = join(out, "failures.json");
  assert.ok(existsSync(file), `the browser run wrote no failures.json (exit ${r.status}):\n${r.stdout}\n${r.stderr}`.slice(0, 4000));
  const res: { pages: number; failures: Failure[] } = JSON.parse(readFileSync(file, "utf8"));
  assert.ok(res.pages >= 8, `only ${res.pages} pages checked: route discovery broke`);
  const t = triage(res.failures, known);
  console.log(`browser gate: ${res.pages} pages, ${t.known.length} known (${[...new Set(t.known.map((k) => k.backlog))].join(", ") || "none"}), `
    + `${t.regressions.length} regressions, stale entries: ${t.stale.map((k) => `${k.backlog} ${k.route}`).join(", ") || "none"}; evidence ${out}`);
  assert.deepEqual(t.regressions.map((x) => `${describe(x.failure)} <${x.why}>`), [], `browser regressions; evidence ${out}`);
});
