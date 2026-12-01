// The opened event shows what SANTO reads from a delivery and, apart from it, the stored text. The two differ for a form
// body and for an EventBridge delivery of a CloudTrail record, and neither may be called the other. The events here go
// through the real ingest path and are read back from the real admin API.
//   node --disable-warning=ExperimentalWarning --test web/event_payload.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, startAdmin } from "../tests/helpers.ts";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", "40_events.js"), "utf8").replace(/\r\n/g, "\n");
const a = src.indexOf("// What SANTO read from the stored bytes"), b = src.indexOf("async function openEvent", a);
type El = { attrs: Record<string, any>; kids: unknown[] };
const h = (_tag: string, attrs: Record<string, any> | null, ...kids: unknown[]): El => ({ attrs: attrs ?? {}, kids: kids.flat(9) });
const text = (n: unknown): string => (Array.isArray(n) ? n.map(text).join(" ") : n && typeof n === "object" ? text((n as El).kids) : typeof n === "string" ? n : "");
const find = (n: unknown, id: string): El | undefined => {
  if (Array.isArray(n)) { for (const x of n) { const f = find(x, id); if (f) return f; } return undefined; }
  const e = n as El | null;
  if (!e || typeof e !== "object" || !Array.isArray(e.kids)) return undefined;
  return e.attrs["data-testid"] === id ? e : find(e.kids, id);
};

test("the opened event names what SANTO added, and shows the stored text apart from what it reads", async () => {
  assert.ok(a >= 0 && b > a, "eventPayload");
  const ui = vm.runInNewContext(`${src.slice(a, b)};({ eventPayload, addedAtTop, changedAtTop })`, { h, pretty: (v: unknown) => JSON.stringify(v), plural: (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}` }) as { eventPayload(e: unknown): El[]; addedAtTop(raw: string, body: unknown): string[]; changedAtTop(raw: string, body: unknown): string[] };
  const app = makeApp();
  const admin = await startAdmin(app, "tok");
  try {
    const hook = app.createHook({ name: "aws", auth: "none" });
    const opened = async (type: string, body: string) => {
      const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: type, query: {}, headers: {}, body: Buffer.from(body), authReason: "t", source: "t" }).event_id;
      await app.engine.idle();
      return ui.eventPayload(await (await fetch(`${admin.url}/api/events/${id}`, { headers: { authorization: "Bearer tok" } })).json());
    };
    // what the fold's own <pre> holds, character for character
    const stored = (p: El[]) => (find(p, "payload-stored")!.kids[1] as El).kids[0];

    const delivery = JSON.stringify({ version: "0", id: "env-1", "detail-type": "AWS Console Sign In via CloudTrail", source: "aws.signin", account: "999999999999", detail: { eventName: "ConsoleLogin", eventSource: "signin.amazonaws.com", id: "inner", userIdentity: { type: "Root" } } });
    const aws = await opened("application/json", delivery);
    assert.match(text(aws), /Payload as SANTO reads it/);
    assert.doesNotMatch(text(aws), /as received/);
    assert.equal(text(find(aws, "payload-added")), 'The sender did not put 3 fields at the top: eventName, eventSource, userIdentity. SANTO copied them from the record under "detail", so playbooks written for the record can read them. The stored text is unchanged.');
    assert.equal(stored(aws), delivery, "the stored text is the delivery as it was sent");

    // a GuardDuty finding: three names are not the ones under "detail", and "account" is the finding's own
    const finding = JSON.stringify({ version: "0", id: "env-1", "detail-type": "GuardDuty Finding", source: "aws.guardduty", account: "999999999999",
      detail: { id: "fake-finding-1", accountId: "111111111111", type: "Recon:EC2/PortProbeUnprotectedPort", severity: 2, service: { detectorId: "fake-detector-1" } } });
    const gd = await opened("application/json", finding);
    assert.equal(text(find(gd, "payload-added")), 'The sender did not put 4 fields at the top: finding_id, detector_id, type, severity. SANTO copied them from the record under "detail" (some from a field with another name there), so playbooks written for the record can read them. At the top, "account" is not what the sender wrote: SANTO reads another value from the record in its place. The stored text is unchanged.');
    assert.equal(stored(gd), finding);
    // sent with no account of its own, the finding's is one more added field and nothing was replaced
    const bare = await opened("application/json", JSON.stringify({ version: "0", "detail-type": "GuardDuty Finding", source: "aws.guardduty", detail: { id: "f2", accountId: "111111111111", service: { detectorId: "d" } } }));
    assert.match(text(find(bare, "payload-added")), /3 fields at the top: finding_id, detector_id, account\./);
    assert.doesNotMatch(text(find(bare, "payload-added")), /in its place/);
    // a whole number too long for the browser is no replacement: the server keeps its digits as text
    assert.deepEqual([...ui.changedAtTop('{"n":12345678901234567890,"detail":{}}', { n: "12345678901234567890", detail: {} })], []);

    // another body with a "detail" object is not opened, and nothing is said about it
    const plain = await opened("application/json", JSON.stringify({ title: "x", detail: { eventName: "n" } }));
    assert.equal(find(plain, "payload-added"), undefined);

    const form = await opened("application/x-www-form-urlencoded", "host=backup-01&detail=a+b");
    assert.equal(find(form, "payload-added"), undefined);
    assert.equal(stored(form), "host=backup-01&detail=a+b");
    assert.match(text(form[0]), /"host":"backup-01"/);

    assert.deepEqual([...ui.addedAtTop("not json", { detail: {} })], []);
    assert.deepEqual([...ui.addedAtTop('{"detail":{"a":1}}', null)], []);
    assert.match(text(ui.eventPayload({ raw_text: "x".repeat(200_000), body: "x" })), /Only the first 200,000 characters are shown here\./);
    assert.doesNotMatch(text(ui.eventPayload({ raw_text: "x".repeat(199_999), body: "x" })), /Only the first/);
  } finally { await admin.close(); }
});
