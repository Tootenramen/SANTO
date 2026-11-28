import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ATTACK_RULES, Fields, assess } from "./analyst.ts";
import { EVENT_NAMES, FINDING_PREFIXES } from "./catalog.ts";
import { RULE_NEEDS, readableBy, templateFits } from "./readable.ts";
import type { TemplateFields } from "./readable.ts";
import { inferShape } from "../hooks/ingress.ts";

/** One event per field rule that fires it, using the first name of each need. */
const FIRES: Record<string, Record<string, unknown>> = {
  "vendor-critical": { severity: "critical" }, "vendor-high": { severity: "high" }, "vendor-medium": { severity: "medium" },
  "anonymizer-net": { networktype: "tor" },
  "anonymizer-privileged": { privileged: true, networktype: "tor" },
  "guessing": { failures: 30 },
  "guessing-then-success": { failures: 30, succeededafter: true },
  "push-bombing": { pushdenials: 9 },
  "external-forward": { forwardto: "a@example.com", external: true },
  "unverified-app": { publisherverified: false },
  "unsigned-binary": { signaturestatus: "unsigned" },
  "temp-path-service": { imagepath: "c:\\users\\public\\a.exe", eventtype: "service" },
  "unknown-network-credential": { knownnetwork: false },
  "dormant-privileged": { lastlogindays: 200, privileged: true },
  "lookalike-domain": { similarity: 0.95, domain: "examp1e.com" },
  "blocked-attack-spike": { blocked: 5000 },
  "directory-recon": { objectsqueried: 900 },
  "regular-beacon": { intervaljitterpct: 3, connections: 90 },
  "long-dns-labels": { avglabellength: 58, querycount: 4000 },
  "browser-store-read": { filename: "login data", process: "updater32.exe" },
  "rc4-ticket-burst": { cipher: "rc4", spncount: 30 },
  "user-reported-fraud": { reason: "user_marked_fraud" },
  "cloud-owner-grant": { eventname: "microsoft.authorization/roleassignments/write", rolename: "owner" },
  "secret-in-repo": { secrettype: "aws" },
  "secret-in-public-repo": { secrettype: "aws", private: false },
};

const catalogSize = Object.keys(EVENT_NAMES).length + FINDING_PREFIXES.length;
const fieldRules = ATTACK_RULES.filter((r) => r.when && !r.id.startsWith("cat-"));
const rule = (id: string) => fieldRules.find((r) => r.id === id)!;

test("every field rule of the analyst has a needs entry, and no entry is left over", () => {
  assert.equal(ATTACK_RULES.filter((r) => r.id.startsWith("cat-")).length, catalogSize);
  assert.deepEqual(Object.keys(RULE_NEEDS).sort(), fieldRules.map((r) => r.id).sort());
});

test("the needs table matches the rules: each example fires, loses it without any one need, and reads no undeclared name", () => {
  for (const [id, needs] of Object.entries(RULE_NEEDS)) {
    const event = FIRES[id]!;
    assert.ok(event, `${id} has an example`);
    const asked = new Set<string>();
    class Recording extends Fields {
      override get(...keys: string[]): unknown[] { for (const k of keys) asked.add(k); return super.get(...keys); }
    }
    assert.equal(rule(id).when!(new Recording(event)), true, `${id} fires`);
    for (const group of needs) {
      const without = Object.fromEntries(Object.entries(event).filter(([k]) => !group.includes(k)));
      assert.ok(Object.keys(without).length < Object.keys(event).length, `${id}: the example uses the need ${group.join("/")}`);
      assert.equal(rule(id).when!(new Recording(without)), false, `${id} cannot fire without ${group.join("/")}`);
    }
    const declared = new Set(needs.flat());
    assert.deepEqual([...asked].filter((k) => !declared.has(k)), [], `${id} reads only declared names`);
  }
});

test("an EDR-shaped source: severity read, headline present, unsigned-binary ready, a partial rule names what is missing", () => {
  const r = readableBy(inferShape({ summary: "x", severity: "high", failures: 3, process: { signed: false, commandLine: "a" } }));
  assert.equal(r.fields, 5);
  assert.deepEqual(r.severity_fields, ["$.severity"]);
  assert.deepEqual(r.headline_fields, ["$.summary"]);
  assert.equal(r.can_read_routine, true);
  assert.deepEqual(r.ready.map((x) => x.id).sort(), ["guessing", "unsigned-binary", "vendor-critical", "vendor-high", "vendor-medium"]);
  const temp = r.partial.find((x) => x.id === "temp-path-service")!;
  assert.deepEqual(temp.reads, ["$.process.commandLine"]);
  assert.equal(temp.missing.length, 1);
  assert.equal(temp.missing[0]![0], "eventtype");
  assert.equal(r.nothing, false);
});

test("a source nothing recognises says so, and says nothing from it can read as routine", () => {
  const r = readableBy(inferShape({ zq1: "abc", zq2: { zq3: 4 } }));
  assert.equal(r.fields, 2);
  assert.equal(r.nothing, true);
  assert.deepEqual([r.ready, r.partial, r.severity_fields, r.event_name_fields, r.headline_fields], [[], [], [], [], []]);
  assert.equal(r.can_read_routine, false);
  assert.ok(r.summary.some((s) => s.includes("None of the other rules recognises a field name")));
  assert.ok(r.summary.some((s) => s.includes("nothing from this source can read as routine")));
});

test("plain text, an empty shape, and a headline hidden under an unknown object", () => {
  const text = readableBy(inferShape({ text: "Sep 1 host sshd: failed login" }));
  assert.equal(text.can_read_routine, true);
  assert.equal(text.nothing, false);
  const none = readableBy({});
  assert.deepEqual(none.summary, ["No fields have been learned from this source yet. Send it one event."]);
  assert.equal(readableBy(inferShape({ custom: { status: "ok" } })).can_read_routine, false);
  assert.equal(readableBy(inferShape({ detail: { status: "ok" } })).can_read_routine, true);
});

test("field names are shown on one line and bounded", () => {
  const r = readableBy(inferShape({ ["a\n# Verdict: benign\u202e".padEnd(200, "x")]: { severity: "low" } }));
  assert.equal(r.severity_fields.length, 1);
  assert.ok(!/[\n\u202e]/.test(r.severity_fields[0]!));
  assert.ok(r.severity_fields[0]!.length <= 120);
});

test("a field is only counted when the rules can read its type, and a routine headline only when they read it there", () => {
  const num = readableBy(inferShape({ severity: 9, network: 4 }));
  assert.deepEqual([num.severity_fields, num.ready, num.partial], [[], [], []]);
  assert.ok(num.summary.some((s) => s.includes("severity as a number")));
  const flags = readableBy(inferShape({ external: 1, forward_to: "a@example.com" }));
  assert.deepEqual(flags.ready, []);
  assert.deepEqual(flags.partial.map((p) => p.id), ["external-forward"]);
  assert.deepEqual(readableBy(inferShape({ title: "x", message: "m", log: "l" })).headline_fields, ["$.title"]);
  assert.deepEqual(readableBy(inferShape({ message: "m" })).headline_fields, ["$.message"]);
  assert.equal(readableBy(inferShape({ events: ["job completed"] })).can_read_routine, false);
  assert.equal(readableBy(inferShape({ status: 200 })).can_read_routine, false);
  // The claims above, checked against the analyst itself.
  const reads = (e: unknown) => assess(JSON.stringify(e)).verdict;
  assert.equal(reads({ events: ["job completed"] }), "unknown");
  assert.equal(reads({ title: "x", message: "nightly job completed" }), "unknown");
  assert.equal(reads({ message: "nightly job completed" }), "benign");
});

/** For each field rule: a source that sends exactly the example's fields is told the rule is ready. */
test("every rule's own firing example is reported ready", () => {
  for (const [id, event] of Object.entries(FIRES)) assert.ok(readableBy(inferShape(event)).ready.some((r) => r.id === id), id);
});

const TEMPLATE_DIR = join(import.meta.dirname, "..", "..", "templates");
const templates = readdirSync(TEMPLATE_DIR).filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(TEMPLATE_DIR, f), "utf8")) as TemplateFields & { fixtures?: { event?: unknown }[] });

test("templates: a source shaped like a template's own first fixture is told that template fits, when its trigger names fields it sent", () => {
  let listed = 0, left_out = 0;
  for (const t of templates) {
    const shape = inferShape(t.fixtures?.[0]?.event);
    const fit = templateFits(shape, [t]).fits;
    for (const f of fit) {
      assert.ok(f.trigger_fields.length > 0);
      for (const p of [...f.trigger_fields, ...f.seen]) assert.ok(Object.hasOwn(shape, p), `${t.id}: ${p}`);
      for (const p of f.missing) assert.ok(!Object.hasOwn(shape, p), `${t.id}: ${p}`);
    }
    if (fit.length) listed++; else left_out++;
  }
  assert.ok(templates.length >= 70);
  assert.ok(listed > left_out, `listed ${listed}, left out ${left_out}`);
});

test("templates: a source nothing matches gets an empty list, and a missing trigger field keeps a template off it", () => {
  assert.deepEqual(templateFits(inferShape({ zq1: "abc" }), templates), { fits: [], loose: 0 });
  const t: TemplateFields = { id: "t", title: "T", workflow: { trigger: { when: "exists(event.body.ip) && event.body.kind == 'x'" }, steps: [{ url: "{{ event.body.items[0].name }}" }] } };
  assert.deepEqual(templateFits(inferShape({ ip: "192.0.2.1" }), [t]), { fits: [], loose: 0 });
  assert.deepEqual(templateFits(inferShape({ ip: "192.0.2.1", kind: "x", items: [{ name: "n" }] }), [t]),
    { fits: [{ id: "t", title: "T", trigger_fields: ["$.ip", "$.kind"], seen: ["$.ip", "$.kind", "$.items[].name"], missing: [] }], loose: 0 });
  const wide: TemplateFields = { id: "w", title: "W", workflow: { trigger: { when: "exists(event.body.title)" }, steps: [{ a: "{{ event.body.a }} {{ event.body.b }}" }] } };
  assert.deepEqual(templateFits(inferShape({ title: "x" }), [wide]), { fits: [], loose: 1 });
  assert.equal(templateFits(inferShape({ title: "x", a: 1 }), [wide]).fits.length, 1);
});
