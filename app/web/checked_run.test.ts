// "I checked": a person records that they looked in the other system. The run page offers it, the dialog says what it
// does, and the places that said "go and check" stop saying it for that run. The rows read here are what the real admin
// API answers after real runs against a stand-in service, and the dialog's requests go to that API.
//   node --disable-warning=ExperimentalWarning --test web/checked_run.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { makeApp, listen, startAdmin } from "../tests/helpers.ts";
import { permissionFor, ROLES, ROLE_PERMISSIONS } from "../server/security/authz.ts";

const read = (f: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "src", f), "utf8").replace(/\r\n/g, "\n");
const cut = (src: string, from: string, to: string) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return src.slice(a, b); };

// A page element as plain data: what it says, its attributes and its handlers.
type El = { tag: string; attrs: Record<string, any>; kids: unknown[]; textContent: string; value: string; disabled: boolean };
const h = (tag: string, attrs: Record<string, any> | null, ...kids: unknown[]): El => ({ tag, attrs: attrs ?? {}, kids: kids.flat(9), textContent: "", value: "", disabled: false });
const text = (n: unknown): string => {
  if (Array.isArray(n)) return n.map(text).join(" ");
  if (n && typeof n === "object") { const e = n as El; return [e.textContent, ...e.kids.map(text)].join(" "); }
  return typeof n === "string" || typeof n === "number" ? String(n) : "";
};
const find = (n: unknown, id: string): El | undefined => {
  if (Array.isArray(n)) { for (const x of n) { const f = find(x, id); if (f) return f; } return undefined; }
  const e = n as El | null;
  if (!e || typeof e !== "object" || !Array.isArray(e.kids)) return undefined;
  return e.attrs["data-testid"] === id ? e : find(e.kids, id);
};

function load() {
  const page = { me: { name: "ana", bootstrap: false } as { name: string; bootstrap: boolean }, may: true, token: "", base: "", modals: [] as El[], open: 0, toasts: [] as string[], redraws: 0 };
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const S = { get me() { return page.me; } };
  const ui = vm.runInNewContext(`${read("61_interrupted.js")}
${read("62_unsure.js")}
${cut(read("60_runs.js"), "const RUN_FILTERS", "ROUTES.runs")}
${cut(read("60_runs.js"), "function unconfirmedActions", "// What the server knows this run changed")}
${cut(read("60_runs.js"), "function checkedControl", "// FR33 F4:")}
${cut(read("90_ana.js"), "function anaUnsure", "// The record the address points at")}
${cut(read("90_ana.js"), "const anaRanLine", "function anaEvent")}
${cut(read("88_insight.js"), "function actionState", "function outputsBlock")}
${cut(read("22_briefing.js"), "const ownTitle", "// Ticks of SANTO's own timer")};({ unsureNotice, cutOffNotice, checkedControl, checkedWords, anaUnsure, anaStepLine, anaRanLine, actionState, briefingRow })`, {
    h, S, plural, Date, icon: () => null, notLoaded: (what: string) => h("p", null, what + " could not be loaded"), ago: () => "1m ago", fmtTime: () => "today", wfName: (id: string) => "wf " + id, hookName: (id: string) => id, store: { set() {} },
    can: () => page.may, openEvent() {}, go() {}, toast: (title: string) => page.toasts.push(title), render: () => { page.redraws++; }, fail() {}, ANSWER_TONE: {},
    modal: (_title: string, body: El) => { page.modals.push(body); page.open++; return () => { page.open--; }; },
    api: async (method: string, path: string, body?: unknown) => {
      const r = await fetch(page.base + path, { method, headers: { authorization: "Bearer " + page.token, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const j = (await r.json()) as Record<string, any>;
      if (!r.ok) throw Object.assign(new Error(String(j.error)), { status: r.status, body: j });
      return j;
    },
  }) as Record<string, (...a: any[]) => any>;
  return { ui, page };
}

test("a recorded check leaves the notes, the briefing label and every 'go and check' line, and the dialog says so first", async () => {
  const mock = await listen((_req, res) => { res.setHeader("content-type", "application/json"); res.end('{"done":false}'); });
  const dir = mkdtempSync(join(tmpdir(), "santo-ui-"));
  writeFileSync(join(dir, "t.json"), JSON.stringify({ id: "t", name: "t", version: "1", egress_hosts: [`127.0.0.1:${mock.port}`], actions: {
    note: { input_schema: { type: "object", properties: {} }, http: { method: "POST", url: `${mock.url}/note`, body: {} }, accepted_when: "output.body.done == true" },
  } }));
  const app = makeApp({ packsDir: dir });
  const admin = await startAdmin(app, "boot");
  try {
    const { ui, page } = load();
    page.base = admin.url;
    const hook = app.createHook({ name: "edr", auth: "none" });
    assert.deepEqual(app.saveWorkflow({ id: "w", name: "w", trigger: { hook: hook.id }, steps: [{ id: "one", type: "action", action: "t.note", input: {} }] }).errors, []);
    const id = app.ingress.ingest(app.ingress.hook(hook.id)!, { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from('{"title":"widget moved"}'), authReason: "t", source: "t" }).runs[0]!;
    await app.engine.idle();
    const call = async (token: string, method: string, path: string, body?: unknown) => (await (await fetch(admin.url + path, { method, headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })).json()) as any;
    const runRow = async (token: string) => (await call(token, "GET", "/api/runs/" + id));
    const rows = async (token: string) => (await call(token, "GET", "/api/runs?unconfirmed=1")) as any[];
    const briefRow = async (token: string) => (await call(token, "GET", "/api/briefing?hours=24")).needs_you[0];

    // before: said everywhere
    let run = await runRow("boot");
    assert.equal(run.unconfirmed, true);
    assert.match(text(ui.unsureNotice(await rows("boot"))), /1 run with a change that was not confirmed, not checked yet/);
    assert.equal(text(find(ui.briefingRow(await briefRow("boot")), "brief-unconfirmed")).trim(), "change not confirmed");

    // the bootstrap token is told to sign in, and a role without the permission gets no button
    page.me = { name: "bootstrap", bootstrap: true };
    assert.match(text(find(ui.checkedControl(run, true), "run-check-who")), /sign in as yourself/);
    page.me = { name: "ana", bootstrap: false }; page.may = false;
    assert.equal(ui.checkedControl(run, true), null);
    page.may = true;
    assert.equal(ui.checkedControl(run, false), null, "nothing to check: no button");
    assert.equal(ui.checkedControl({ ...run, status: "waiting_approval" }, true), null, "the server refuses an unfinished run");

    const button = () => find(ui.checkedControl(run, true), "run-check")!;
    button().attrs.onclick();
    const dialog = page.modals[0]!, said = text(dialog);
    assert.match(said, /SANTO does not look there, and this sends nothing and runs nothing\./);
    assert.match(said, /the run leaves Home's note about changes that were not confirmed\./);
    assert.match(said, /recorded once for a run and cannot be taken back/);
    assert.match(said, /audit chain, which cannot be edited and which every role can read, viewers included: do not put a password or a key in it/);
    // the claim, from the real route: a viewer reads the audit chain
    assert.equal(permissionFor("GET", "/api/audit"), "read");
    assert.ok(ROLES.every((role) => ROLE_PERMISSIONS[role].includes("read")));
    assert.doesNotMatch(said, /how the run ended/, "this run succeeded");
    assert.match(ui.checkedWords({ status: "failed" }, false, true).join(" "), /leaves Home's note about runs a restart cut off\..*can still list it/);
    assert.doesNotMatch(ui.checkedWords({ status: "failed" }, false, true).join(" "), /not confirmed/);
    const note = (function walk(n: any): El | undefined { if (Array.isArray(n)) return n.map(walk).find(Boolean); if (!n?.kids) return undefined; return n.tag === "textarea" ? n : walk(n.kids); })(dialog)!;
    const send = find(dialog, "check-send")!;

    // a token is not a person: said in the dialog, which stays open and can be sent again
    await call("boot", "POST", "/api/users", { name: "ana", role: "admin", password: "correct horse battery" });
    const ana = String((await call("boot", "POST", "/api/login", { name: "ana", password: "correct horse battery" })).token);
    const minted = await call(ana, "POST", "/api/tokens", { name: "auto", scopes: ["read", "cases.write", "users.manage"] });
    page.token = String(minted.token);
    await send.attrs.onclick();
    assert.match(text(find(dialog, "check-error")), /Only a person signed in with their own name and password can record this/);
    assert.deepEqual([send.disabled, page.open, (await runRow(ana)).checked_by], [false, 1, null]);

    page.token = ana;
    note.value = "  isolated, seen in the console  ";
    await send.attrs.onclick();
    assert.deepEqual([page.open, page.toasts, page.redraws], [0, ["Recorded"], 1]);
    const audit = app.db.prepare("SELECT data_json FROM audit WHERE action='run.checked'").get() as { data_json: string };
    assert.equal(JSON.parse(audit.data_json).note, "isolated, seen in the console");

    // after: gone from the note and the briefing, said as checked elsewhere, and the mark itself stays
    run = await runRow(ana);
    assert.deepEqual([run.unconfirmed, run.checked_by], [true, "ana"]);
    assert.equal((await rows(ana)).length, 1, "the Not confirmed list still holds it");
    assert.equal(ui.unsureNotice(await rows(ana)), null);
    const after = await briefRow(ana);
    assert.equal(after.event_id, run.event_id, "the event is still listed: the check settles one reason only");
    assert.equal(find(ui.briefingRow(after), "brief-unconfirmed"), undefined);
    assert.equal(ui.checkedControl(run, true).attrs["data-testid"], "run-checked");
    assert.match(text(ui.checkedControl(run, true)), /ana recorded on today that they checked the other system\. That is their word: SANTO has seen nothing new/);
    assert.equal(find(ui.checkedControl(run, true), "run-check"), undefined);
    const eventRuns = (await call(ana, "GET", "/api/events/" + run.event_id)).runs;
    assert.deepEqual({ ...ui.actionState(eventRuns) }, { state: "ran", text: "1 run started. What each one did is on its page, listed below. In 1 run, a reply did not confirm a change, and a person recorded that they checked the other system." });
    assert.equal(ui.anaRanLine(eventRuns[0]), "The automation “wf w” ran on it: succeeded. A reply in that run did not confirm a change. ana recorded that they checked the other system.");
    assert.deepEqual([...ui.anaUnsure(await call(ana, "GET", "/api/runs"))], ["In 1 of those, a reply did not confirm a change, and a person recorded that they checked the other system."]);
    const step = run.steps[0];
    assert.match(ui.anaStepLine(step), /does not confirm it\. Check in the other system$/);
    assert.match(ui.anaStepLine(step, "ana"), /does not confirm it$/);

    // someone else's second press: told, closed and redrawn, and the first name stays
    find(ui.checkedControl({ ...run, checked_by: null }, true), "run-check")!.attrs.onclick();
    await find(page.modals[1]!, "check-send")!.attrs.onclick();
    assert.deepEqual([page.open, page.toasts.at(-1), (await runRow(ana)).checked_by], [0, "Already recorded", "ana"]);
  } finally { await admin.close(); await mock.close(); }
});

test("a checked run leaves Home's cut-off note, and the one nobody checked stays", () => {
  const { ui } = load();
  const now = Date.now(), cutRun = (id: string, checked_by: string | null) => ({ id, workflow_id: id, status: "failed", error: 'isolate: interrupted: the process stopped during action step "isolate"; it may or may not have taken effect', created_at: now, finished_at: now, checked_by });
  assert.equal(ui.cutOffNotice([cutRun("a", "ana")]), null);
  const said = text(ui.cutOffNotice([cutRun("a", "ana"), cutRun("b", null)]));
  assert.match(said, /1 run cut off by a restart in the last 7 days, not checked yet/);
  assert.match(said, /wf b/);
  assert.doesNotMatch(said, /wf a/);
});

test("a briefing row that stands for others says the unconfirmed change may be on one of them", () => {
  const { ui } = load();
  const row = (alike: number, unconfirmed: boolean) => text(ui.briefingRow({ event_id: "evt_1", title: "t", verdict: "unknown", severity: "low", why: [], hook: "edr", received_at: 1, runs: 1, complete: true, alike, unconfirmed }));
  assert.match(row(2, true), /change not confirmed[\s\S]*may be on one of the others: Runs, Not confirmed, lists it/);
  assert.doesNotMatch(row(2, false), /not confirmed/);
  assert.doesNotMatch(row(0, true), /one of the others/);
});
