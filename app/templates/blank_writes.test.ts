// A raw `http` body has no input schema, so a field the event lacks goes out as "" or not at all: a mail purge with
// neither sender nor subject, a grant to nobody, a block with no address. card_missing.test.ts counts only the writes
// that are refused, and these were accepted. So no write to a system that changes something may be sent with a value
// that comes straight from the event left empty or left out. A pack action is covered by its pack's input schema.
// A value of only spaces and unseen characters says no more than an empty one.
// Not covered: notices (chat, tickets, the question sent to a person).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIR, outcome } from "./fixture_run.ts";
import type { Template } from "./fixture_run.ts";

type Step = { id: string; type: string; method?: string; url?: string; body?: Record<string, unknown> };
type Loaded = Template & { workflow: { steps: Step[] } };
const load = (id: string) => JSON.parse(readFileSync(join(DIR, `${id}.json`), "utf8")) as Loaded;
const NOTICE = /secrets\.(CHAT_WEBHOOK_URL|NOTIFY_USER_URL|TICKETS_URL)\b/;
/** Spaces, a tab, a new line, a zero-width space and a no-break space: nothing a person can see. */
const UNSEEN = " \t\n\u200B\u00A0 ";
const HOWS = ["absent", "blank", "spaces"] as const;
const saysNothing = (v: unknown) => v === undefined || (typeof v === "string" && /^[\s\p{Cc}\p{Cf}]*$/u.test(v));
/** Values that only describe the request: the write names its target without them. */
const DESCRIBES = new Set(["typosquat-domain takedown brand"]);

function changed(event: unknown, path: string[], how: (typeof HOWS)[number]): unknown {
  const copy = structuredClone(event) as Record<string, unknown>;
  let at: Record<string, unknown> | undefined = copy;
  for (const k of path.slice(0, -1)) at = at?.[k] as Record<string, unknown> | undefined;
  if (!at || !(path.at(-1)! in at)) return undefined;
  if (how === "absent") delete at[path.at(-1)!];
  else at[path.at(-1)!] = how === "blank" ? "" : UNSEEN;
  return copy;
}

test("no write to a system that changes something is sent with an event value empty or left out", async () => {
  const empty: string[] = [];
  let checked = 0;
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = load(f.slice(0, -5));
    const writes = t.workflow.steps.filter((s) => s.type === "http" && String(s.method ?? "POST").toUpperCase() !== "GET" && s.body && !NOTICE.test(s.url ?? ""));
    for (const step of writes) {
      // The fake address of a secret URL is built from its name (fixture_run.ts), then the step's own path.
      const secret = /secrets\.([A-Z0-9_]+)/.exec(step.url ?? "")?.[1];
      assert.ok(secret, `${t.id} ${step.id}: this rule finds a write by the secret in its URL`);
      const host = `https://${secret.toLowerCase().replace(/_/g, "-")}.example.test`;
      for (const [key, value] of Object.entries(step.body!)) {
        const field = /^\{\{ event\.body\.([A-Za-z0-9_.]+) \}\}$/.exec(String(value))?.[1];
        if (!field || DESCRIBES.has(`${t.id} ${step.id} ${key}`)) continue;
        for (const fx of t.fixtures.filter((x) => x.decisions?.includes("approved"))) {
          const base: { url: string; body: string }[] = [];
          await outcome(t, fx, fx.event, base);
          if (!base.some((r) => r.url.startsWith(host) && key in (JSON.parse(r.body) as object))) continue;
          for (const how of HOWS) {
            const event = changed(fx.event, field.split("."), how);
            if (!event) continue;
            const sent: { url: string; body: string }[] = [];
            await outcome(t, fx, event, sent);
            checked++;
            for (const r of sent.filter((x) => x.url.startsWith(host))) {
              const v = (JSON.parse(r.body || "{}") as Record<string, unknown>)[key];
              if (saysNothing(v)) empty.push(`${t.id} ${step.id}: ${key} sent empty when ${field} is ${how}`);
            }
          }
          break; // one fixture that sends this value is enough
        }
      }
    }
  }
  assert.ok(checked >= 20, `only ${checked} changed runs reached`);
  assert.deepEqual([...new Set(empty)], []);
});

// A list or an object passes a "not blank" check and goes out as it is: a purge of many senders, a grant of many roles.
test("no write to a system that changes something is sent with a list or an object where one value belongs", async () => {
  const sentAsIs: string[] = [];
  let checked = 0;
  for (const f of readdirSync(DIR).filter((n) => n.endsWith(".json")).sort()) {
    const t = load(f.slice(0, -5));
    const writes = t.workflow.steps.filter((s) => s.type === "http" && String(s.method ?? "POST").toUpperCase() !== "GET" && s.body && !NOTICE.test(s.url ?? ""));
    for (const step of writes) {
      const secret = /secrets\.([A-Z0-9_]+)/.exec(step.url ?? "")![1]!;
      const host = `https://${secret.toLowerCase().replace(/_/g, "-")}.example.test`;
      for (const [key, value] of Object.entries(step.body!)) {
        const field = /^\{\{ event\.body\.([A-Za-z0-9_.]+) \}\}$/.exec(String(value))?.[1];
        if (!field || DESCRIBES.has(`${t.id} ${step.id} ${key}`)) continue;
        for (const fx of t.fixtures.filter((x) => x.decisions?.includes("approved"))) {
          const base: { url: string; body: string }[] = [];
          await outcome(t, fx, fx.event, base);
          if (!base.some((r) => r.url.startsWith(host) && key in (JSON.parse(r.body) as object))) continue;
          const was = field.split(".").reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], fx.event);
          if (was === undefined) continue;
          for (const other of [[was, "second"], { name: was }]) {
            const event = structuredClone(fx.event) as Record<string, unknown>;
            let at = event;
            for (const k of field.split(".").slice(0, -1)) at = at[k] as Record<string, unknown>;
            at[field.split(".").at(-1)!] = other;
            const sent: { url: string; body: string }[] = [];
            await outcome(t, fx, event, sent);
            checked++;
            for (const r of sent.filter((x) => x.url.startsWith(host))) {
              const v = (JSON.parse(r.body || "{}") as Record<string, unknown>)[key];
              if (v !== null && typeof v === "object") sentAsIs.push(`${t.id} ${step.id}: ${key} sent as ${Array.isArray(v) ? "a list" : "an object"}`);
            }
          }
          break;
        }
      }
    }
  }
  assert.ok(checked >= 20, `only ${checked} changed runs reached`);
  assert.deepEqual([...new Set(sentAsIs)], []);
});

// The requester fills in the role. The second approval, and the question to the requester, must not depend on how it is
// written: each of these was granted after one approval.
for (const id of ["access-request", "access-request-requester-check"]) {
  test(`${id}: a role that holds "admin" in any wording gets the extra admin checks`, async () => {
    const t = load(id);
    const fx = t.fixtures.find((x) => x.name === "viewer role")!;
    for (const role of ["admin ", "Administrator", "viewer,admin", "ADMIN", "db-admin"]) {
      const sent: { url: string; body: string }[] = [];
      const seen = JSON.parse(await outcome(t, { ...fx, decisions: ["approved", "approved"] }, { ...(fx.event as object), role }, sent)) as { cards: string[]; steps: string[] };
      if (id === "access-request") assert.equal(seen.cards.length, 2, `${JSON.stringify(role)}: ${seen.cards.join(" | ")}`);
      else {
        assert.ok(seen.steps.includes("ask:succeeded"), `${JSON.stringify(role)}: the requester was not asked`);
        assert.deepEqual(sent.filter((r) => r.url.includes("/grants")), [], `${JSON.stringify(role)}: granted with no answer`);
      }
    }
    // A role with a character that is not plain text can look like "admin" on a card and not contain it: an unseen
    // character inside the word, a look-alike letter, fullwidth letters, a control character. None can be told apart
    // from here, so every such role gets the extra checks.
    const lookalikes = ["ad​min", "ad­min", "adm‍in", "a⁠dmin", "аdmin", "ａｄｍｉｎ", "ADMİN", "ad\u0000min", "ad\tmin", "ad\u001Bmin", "ad\u007Fmin"];
    for (const role of lookalikes) {
      const sent: { url: string; body: string }[] = [];
      const seen = JSON.parse(await outcome(t, { ...fx, decisions: ["approved", "approved"] }, { ...(fx.event as object), role }, sent)) as { cards: string[]; steps: string[] };
      if (id === "access-request") assert.equal(seen.cards.length, 2, `${JSON.stringify(role)}: ${seen.cards.join(" | ")}`);
      else {
        assert.ok(seen.steps.includes("ask:succeeded"), `${JSON.stringify(role)}: the requester was not asked`);
        assert.deepEqual(sent.filter((r) => r.url.includes("/grants")), [], `${JSON.stringify(role)}: granted with no answer`);
      }
    }
    // Plain roles, spaces and punctuation included, and text that only spells out an encoding, keep the one approval.
    for (const role of ["viewer", "billing read", "dev_read-1.2", "team/ops:read", "100%C", "50% DE"]) {
      const sent: { url: string; body: string }[] = [];
      const seen = JSON.parse(await outcome(t, { ...fx, decisions: ["approved", "approved"] }, { ...(fx.event as object), role }, sent)) as { cards: string[]; steps: string[] };
      assert.equal(seen.cards.length, 1, `${JSON.stringify(role)}: ${seen.cards.join(" | ")}`);
      assert.equal(sent.filter((r) => r.url.includes("/grants")).length, 1, JSON.stringify(role));
      assert.ok(!seen.steps.includes("ask:succeeded"), `${JSON.stringify(role)}: the requester was asked`);
    }
    for (const role of [["admin"], ["viewer", "admin"], { name: "admin" }]) {
      const sent: { url: string; body: string }[] = [];
      const seen = JSON.parse(await outcome(t, { ...fx, decisions: ["approved", "approved"] }, { ...(fx.event as object), role }, sent)) as { cards: string[]; steps: string[] };
      assert.deepEqual(seen.cards, [], JSON.stringify(role));
      assert.deepEqual(sent.filter((r) => r.url.includes("/grants")), [], JSON.stringify(role));
      assert.ok(seen.steps.includes("unnamed:succeeded"), seen.steps.join(" "));
    }
  });
}

// Where the approval is only for that write, none is asked, and a case says why, so a person is not left thinking it was done.
for (const [id, fixture, field] of [
  ["phishing-triage", "malicious attachment, approved", "sender"],
  ["phishing-triage", "malicious attachment, approved", "subject"],
  ["access-request", "viewer role", "resource"],
  ["access-request-requester-check", "viewer role", "resource"],
  ["cloud-admin-grant", "AdministratorAccess attached", "requestParameters.userName"],
  ["honeytoken-tripped", "decoy key used", "source_ip"],
  ["typosquat-domain", "one letter off", "domain"],
  ["ddos-status-page", "twenty times normal", "service"],
] as const) {
  test(`${id}: with no ${field}, no approval is asked and a case says why`, async () => {
    const t = load(id);
    const fx = t.fixtures.find((x) => x.name === fixture)!;
    for (const how of HOWS) {
      const o = await outcome(t, fx, changed(fx.event, field.split("."), how));
      if (o === "no run") continue; // the start condition needs the field
      const seen = JSON.parse(o) as { cards: string[]; cases: string[]; steps: string[] };
      assert.deepEqual(seen.cards, [], `${how}: asked`);
      assert.ok(seen.steps.includes("unnamed:succeeded"), `${how}: ${seen.steps.join(" ")}`);
      assert.ok(seen.cases.some((c) => / not /.test(c) || c.includes(" no ")), `${how}: ${seen.cases.join(" | ")}`);
    }
  });
}

// A report sent as raw mail arrives parsed under event.body.email. The sender and subject there are the reporter's own
// message, so they must not become what is purged.
test("phishing-triage: a report sent as raw mail is not offered for a purge, and its case is named after its subject", async () => {
  const t = load("phishing-triage");
  const fx = t.fixtures[0]!;
  const sent: { url: string; body: string }[] = [];
  const o = await outcome(t, fx, { email: { from: "alex@example.com", subject: "Fwd: Overdue invoice", text: "attachment flagged as malware", urls: [], to: [] } }, sent);
  const seen = JSON.parse(o) as { cards: string[]; cases: string[] };
  assert.deepEqual(seen.cards, []);
  assert.deepEqual(sent.filter((r) => r.url.includes("/purge")), []);
  assert.ok(seen.cases.includes("high: reported email: fwd: overdue invoice"), seen.cases.join(" | "));
});

// Suspending and revoking still need the approval, so it is asked, and the card says the files will not move.
for (const [id, fixture] of [["employee-offboarding", "employee leaves"], ["offboarding-manager-handover", "manager does not answer"]] as const) {
  test(`${id}: with no manager, the card says MISSING and no files are transferred`, async () => {
    const t = load(id);
    const fx = t.fixtures.find((x) => x.name === fixture)!;
    for (const how of HOWS) {
      const sent: { url: string; body: string }[] = [];
      const seen = JSON.parse(await outcome(t, fx, changed(fx.event, ["manager"], how), sent)) as { cards: string[]; steps: string[] };
      assert.ok(seen.cards.some((c) => c.includes("missing, so no files are transferred")), seen.cards.join(" | "));
      assert.deepEqual(sent.filter((r) => r.url.includes("/datatransfer")), []);
      assert.ok(seen.steps.includes("suspend:succeeded"), seen.steps.join(" "));
    }
  });
}
