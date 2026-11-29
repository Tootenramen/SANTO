// "SANTO builds it for you": which templates are drafted from what a person connected. Run against the real gallery and
// the real packs, then installed and dry-run through the app, so a draft that cannot be built or tried fails here.
import test from "node:test";
import assert from "node:assert/strict";
import { draftsFor, DRAFT_LIMIT } from "./drafts.ts";
import type { DraftSource } from "./drafts.ts";
import { inferShape } from "../hooks/ingress.ts";
import { makeApp } from "../../tests/helpers.ts";

// The two that need no other tool; of these, directory-enumeration also needs no setting of its own.
const CROWDSTRIKE_ONLY = ["crowdstrike-alert-containment", "directory-enumeration", "endpoint-isolation"];

function gallery() {
  const app = makeApp({ dbPath: ":memory:" });
  const action = (ref: string) => app.packs.action(ref)?.action;
  return { app, action, templates: app.templates.list() };
}

test("an empty install with CrowdStrike connected: every template that uses it, the ones needing nothing else first", () => {
  const { app, action, templates } = gallery();
  try {
    const r = draftsFor({ templates, action, connected: ["crowdstrike"] });
    assert.deepEqual(r.drafts.map((d) => d.template_id), [...CROWDSTRIKE_ONLY, "lateral-movement-fanout", "ransomware-containment"]);
    assert.equal(r.not_shown, 0);
    assert.deepEqual(r.drafts.map((d) => d.also_needs), [[], [], [], ["jira", "pagerduty"], ["pagerduty"]]);
    assert.deepEqual(r.drafts.map((d) => d.settings), [[], [], ["TICKETS_URL"], [], ["IDP_ADMIN_URL", "TICKETS_URL"]]);
    for (const d of r.drafts) {
      assert.deepEqual(d.because, { connected: ["crowdstrike"], fields: [] }, d.template_id);
      assert.deepEqual(d.trigger_never_seen, [], "with no event yet there is nothing to compare the trigger with");
      assert.equal(d.template_sha256, app.templates.get(d.template_id)!.sha256);
      assert.match(d.template_sha256, /^[a-f0-9]{64}$/);
      assert.ok(d.samples.length > 0, `${d.template_id} has sample events for the dry run`);
      assert.ok(d.calls.every((c) => c.known), d.template_id);
      const contain = d.calls.find((c) => c.action === "crowdstrike.contain_host");
      assert.ok(contain?.requires_approval, `${d.template_id}: containment is approval-gated by the pack`);
      assert.equal(d.has_approval_step, true, d.template_id);
    }
    assert.deepEqual(r.drafts.find((d) => d.template_id === "endpoint-isolation")!.web_requests, ["ticket"]);
    assert.deepEqual(r.summary, [
      "5 automations are proposed. None is on: each stays off until a person turns it on.",
      "2 of them also need a tool that is not connected.",
      "2 of them need a setting filled in before they can be turned on.",
      "No event has arrived yet, so these were chosen by the connected tool alone. Try them on their sample events.",
    ]);
  } finally { app.db.close(); }
});

test("every proposed draft installs switched off and, with its keys set, dry-runs cleanly on each sample event", async () => {
  const { app, action, templates } = gallery();
  try {
    const { drafts } = draftsFor({ templates, action, connected: ["crowdstrike"] });
    // Today the dry run needs the keys even though it sends nothing (filed for core). Every key a draft names is set here,
    // and nothing else: a draft that needed a key it did not name would fail below.
    for (const d of drafts) {
      for (const p of ["crowdstrike", ...d.also_needs]) for (const name of app.packs.byId.get(p)!.secrets ?? []) app.secrets.set(name, "dry-run-placeholder");
      for (const name of d.settings) app.secrets.set(name, "https://tickets.example.com/x");
    }
    for (const d of drafts) {
      const made = app.installTemplate(d.template_id, {}, "tester");
      assert.equal(made.ok, true, `${d.template_id} ${JSON.stringify(made)}`);
      for (const sample of d.samples) {
        const dry = await app.tryTemplate(d.template_id, sample);
        assert.equal(dry.ok && dry.outcome, "succeeded", `${d.template_id} / ${sample} ${JSON.stringify(dry).slice(0, 600)}`);
      }
    }
    const on = app.db.prepare("SELECT COUNT(*) AS n FROM workflows WHERE enabled=1").get() as { n: number };
    const all = app.db.prepare("SELECT COUNT(*) AS n FROM workflows").get() as { n: number };
    assert.deepEqual([all.n, on.n], [drafts.length, 0]);
    // Once installed they are not proposed again.
    assert.deepEqual(draftsFor({ templates, action, connected: ["crowdstrike"], installed: drafts.map((d) => d.template_id) }).drafts, []);
  } finally { app.db.close(); }
});

test("once the source has sent events, the draft its fields support ranks first and a field it never sent is named", () => {
  const { app, action, templates } = gallery();
  try {
    const shape = inferShape({ hostname: "LT-1", device_id: "d-1", detection: "x", description: "y", user: "u@example.com" });
    const r = draftsFor({ templates, action, connected: ["crowdstrike"], shape });
    assert.deepEqual(r.drafts.map((d) => [d.template_id, d.because.fields.length > 0, d.trigger_never_seen]), [
      ["endpoint-isolation", true, []],
      ["crowdstrike-alert-containment", false, ["$.composite_id", "$.device.device_id"]],
      ["directory-enumeration", false, ["$.account", "$.objects_queried"]],
      ["lateral-movement-fanout", false, ["$.source_host", "$.distinct_targets"]],
      ["ransomware-containment", false, ["$.confidence"]],
    ]);
    assert.deepEqual(r.drafts[0]!.because.fields, ["$.device_id", "$.hostname", "$.detection"]);
    assert.ok(r.summary.includes("Some start on fields this source has not sent. They may never run on its events."), r.summary.join(" | "));
  } finally { app.db.close(); }
});

test("nothing connected and nothing received drafts nothing; the limit says how many it left out", () => {
  const none = draftsFor({ templates: [], action: () => undefined });
  assert.deepEqual(none, { drafts: [], not_shown: 0, summary: ["Nothing is connected and no event has arrived, so there is nothing to draft from."] });
  const many: DraftSource[] = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, title: `T${i}`, packs: ["p"], workflow: { steps: [] } }));
  const r = draftsFor({ templates: many, action: () => undefined, connected: ["p"] });
  assert.equal(r.drafts.length, DRAFT_LIMIT);
  assert.equal(r.not_shown, 3);
  assert.ok(r.summary.includes("3 more templates matched and are in the gallery."));
  assert.deepEqual(draftsFor({ templates: many, action: () => undefined, connected: ["other"] }).summary, ["No template fits what is connected. Nothing was drafted."]);
});

test("the summary never says nothing fits when something does, and one reads as one", () => {
  const two: DraftSource[] = [{ id: "a", title: "A", packs: ["p", "q"], secrets: ["URL"], workflow: { steps: [] } }, { id: "b", title: "B", packs: ["p"], workflow: { steps: [] } }];
  const run = (more: object) => draftsFor({ templates: two, action: () => undefined, connected: ["p"], ...more });
  // A limit that is not a number (a query string nobody checked) is the default, not an empty list.
  for (const limit of [Number.NaN, Number.POSITIVE_INFINITY, undefined]) assert.equal(run({ limit }).drafts.length, 2, String(limit));
  assert.equal(run({ limit: 0 }).drafts.length, 1);
  assert.deepEqual(run({ installed: ["a", "b"] }).summary, ["Every template that fits already has a workflow. Nothing new was drafted."]);
  assert.deepEqual(run({}).summary.slice(1, 3), ["1 of them also needs a tool that is not connected.", "1 of them needs a setting filled in before it can be turned on."]);
  assert.ok(run({ limit: 1 }).summary.includes("1 more template matched and is in the gallery."), run({ limit: 1 }).summary.join(" | "));
});

test("a looped web request is named by the step that loops it, and a workflow a draft starts is listed", () => {
  const t: DraftSource = { id: "t", title: "T", packs: ["p"], workflow: { steps: [
    { id: "each", type: "foreach", do: { type: "http" } },
    { id: "hand_off", type: "run_workflow", workflow: "contain" },
    { id: "both", type: "parallel", branches: [{ id: "other", type: "run_workflow", workflow: "notify" }] },
  ] } };
  const d = draftsFor({ templates: [t], connected: ["p"], action: () => undefined }).drafts[0]!;
  assert.deepEqual(d.web_requests, ["each"]);
  assert.deepEqual(d.runs_workflows, ["contain", "notify"]);
});

test("every action a draft can reach is listed, wherever it hides; one no pack defines is marked unknown", () => {
  const t: DraftSource = { id: "t", title: "T", workflow: { steps: [
    { type: "foreach", do: { type: "action", action: "p.in_loop" } },
    { type: "parallel", branches: [{ type: "action", action: "p.in_branch" }] },
    { type: "agent", tools: ["p.agent_tool", "related_events"] },
    { id: "post_each", type: "foreach", do: { type: "http" } },
  ] } };
  const r = draftsFor({ templates: [t], connected: ["p"], action: (ref) => (ref === "p.in_loop" ? { requires_approval: true } : ref === "p.in_branch" ? {} : undefined) });
  assert.deepEqual(r.drafts[0]!.calls, [
    { action: "p.agent_tool", known: false, requires_approval: false },
    { action: "p.in_branch", known: true, requires_approval: false },
    { action: "p.in_loop", known: true, requires_approval: true },
  ]);
  assert.equal(r.drafts[0]!.has_approval_step, false);
  assert.deepEqual(r.drafts[0]!.web_requests, ["post_each"]);
});
