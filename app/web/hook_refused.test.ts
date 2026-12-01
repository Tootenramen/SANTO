// A tool pointed at a hook and refused must not look like a tool that never sent. The record read here is one the real
// listener wrote, and every reason the listener or the signature check can give has to have words.
//   node --disable-warning=ExperimentalWarning --test web/hook_refused.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, startIngress, startAdmin } from "../tests/helpers.ts";

const WEB = dirname(fileURLToPath(import.meta.url));
const read = (...p: string[]) => readFileSync(join(WEB, ...p), "utf8").replace(/\r\n/g, "\n");
type Refused = { count: number; first_at: number; last_at: number; status: number; reason: string };
type Hook = { id?: string; auth: string; enabled: boolean | number; max_body: number; rate_per_min: number; refused?: Refused };
type Node = { text: string; testid?: string };

// a stand-in for h(): the text of the tree, which is all these words are
const h = (_tag: string, attrs: Record<string, unknown> | null, ...kids: unknown[]): Node =>
  ({ text: kids.flat(9).map((k) => (k && typeof k === "object" ? (k as Node).text : k ?? "")).join(" "), testid: attrs?.["data-testid"] as string | undefined });
const ui = vm.runInNewContext(`${read("src", "33_refused.js")};({ refusalWords, refusedNotice, refusedHead })`, {
  h, icon: () => null, ago: () => "2m ago", plural: (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`,
}) as { refusalWords(hook: Hook): { what: string; fix: string }; refusedNotice(hook: Hook | null, lastStoredAt?: number): Node | null; refusedHead(r: Refused): string };

const base: Hook = { auth: "bearer", enabled: 1, max_body: 262144, rate_per_min: 600 };
const withReason = (reason: string, over: Partial<Hook> = {}): Hook => ({ ...base, ...over, refused: { count: 1, first_at: 1000, last_at: 1000, status: 401, reason } });

test("every reason the listener and the signature check give has words", () => {
  const ingress = read("..", "server", "hooks", "ingress.ts"), signature = read("..", "server", "security", "signature.ts");
  const refusedWith = [...ingress.matchAll(/this\.refused\(h\.id, \d+, "([a-z-]+)"\)/g)].map((m) => m[1]!);
  const verifyFails = [...signature.matchAll(/ok: false, reason: "([a-z-]+)"/g)].map((m) => m[1]!).filter((r) => r !== "unknown-mode");
  const reasons = [...new Set([...refusedWith, ...verifyFails])].sort();
  assert.ok(reasons.length >= 11, `found only ${reasons.join(", ")}`);
  for (const reason of reasons) assert.doesNotMatch(ui.refusalWords(withReason(reason)).what, /^Reason given by the server/, reason);
  assert.equal(ui.refusalWords(withReason("something-new")).what, "Reason given by the server: something-new.");
  assert.equal(ui.refusalWords(withReason("constructor")).what, "Reason given by the server: constructor.");
});

test("the words use this hook's own auth, limits and state", () => {
  assert.match(ui.refusalWords(withReason("missing-header")).fix, /Authorization: Bearer/);
  assert.match(ui.refusalWords(withReason("missing-header", { auth: "github" })).fix, /x-hub-signature-256/);
  assert.match(ui.refusalWords(withReason("too-large")).what, /\(256 KB\)/);
  assert.match(ui.refusalWords(withReason("rate-limited")).what, /600 requests a minute/);
  assert.equal(ui.refusalWords(withReason("hook-disabled")).fix, "It is on now.");
  assert.equal(ui.refusalWords(withReason("hook-disabled", { enabled: 0 })).fix, "Turn the hook on to accept requests again.");
});

test("what the real listener kept is what the notice says, and an event stored later is said", async () => {
  const app = makeApp({ now: () => 1_800_000_000_000 });
  const ing = await startIngress(app), admin = await startAdmin(app, "boot");
  try {
    const made = app.createHook({ name: "keyed", auth: "bearer" });
    for (let i = 0; i < 2; i++) await fetch(ing.url + made.url, { method: "POST", headers: { authorization: "Bearer wrong" }, body: "{}" });
    const listed = (await (await fetch(`${admin.url}/api/hooks`, { headers: { authorization: "Bearer boot" } })).json()) as Hook[];
    const hook = listed.find((k) => k.id === made.id)!;
    const note = ui.refusedNotice(hook, 0)!;
    assert.equal(note.testid, "refused");
    assert.match(note.text, /^\s*2 requests turned away since the server started /);
    assert.match(note.text, /The latest, 2m ago, was answered 401\. Its Authorization header did not carry this hook's token\./);
    assert.match(note.text, /Anyone who can reach this address can add to the count/);
    assert.doesNotMatch(note.text, /stored since/);
    assert.doesNotMatch(note.text, /wrong/, "nothing the sender wrote");
    assert.match(ui.refusedNotice(hook, hook.refused!.last_at + 1)!.text, /An event has been stored since then\./);
    assert.equal(ui.refusedNotice({ ...hook, refused: undefined }), null);
    assert.equal(ui.refusedNotice(null), null);
  } finally { await ing.close(); await admin.close(); }
});
