// "SANTO builds it for you" in a real browser, from an empty install: connect a source, connect a tool, SANTO drafts, Home
// says so, a dry run makes no real call, one approval by a signed-in person turns it on, and only then does an event start
// anything. The step that changes something outside still asks again.
//   HF_E2E_NODE_MODULES=<dir with playwright-core and axe-core> node web/e2e/drafts.mjs
// The CrowdStrike here is the local fake (packs/fakes/crowdstrike.ts, built from public docs, not tested against
// CrowdStrike): this proves what SANTO would send, never that the real service accepts it. The server runs in this process
// so the fake on 127.0.0.1 can be reached (allowPrivate, a test option). Keys and the pack's address are set through the
// app, not through their screens (web/e2e/run.mjs walks those).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { makeApp, listen, startAdmin, startIngress, signedHeaders, post } from "../../tests/helpers.ts";
import { crowdstrikeFake } from "../../packs/fakes/crowdstrike.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NM = process.env.HF_E2E_NODE_MODULES || join(ROOT, "Tools", "otto_dashboard", "node_modules");
const require = createRequire(join(NM, "x.js"));
const { chromium } = require("playwright-core");
const AXE = readFileSync(join(NM, "axe-core", "axe.min.js"), "utf8");
const OUT = join(ROOT, "Saved", "screens", "drafts-" + new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19));
mkdirSync(OUT, { recursive: true });
const results = { checks: [], failed: false };
const check = (name, ok, detail = "") => { results.checks.push({ name, ok, detail }); console.log("[drafts]", ok ? "PASS" : "FAIL", name, detail); if (!ok) results.failed = true; };

const BOOT = "bootstrap-token-for-the-drafts-walk";
const CS = { clientId: "fake-id-0123456789", clientSecret: "fake-secret-0123456789" };
const fake = crowdstrikeFake(CS);
const tickets = [];
const mock = await listen((req, res) => {
  if (req.url === "/api/tickets") { req.resume(); req.on("end", () => { tickets.push(req.method); res.setHeader("content-type", "application/json"); res.end("{}"); }); return; }
  fake.handler(req, res);
});
const sent = () => fake.calls.length + tickets.length;
const app = makeApp();
const admin = await startAdmin(app, BOOT);
const ingress = await startIngress(app);
const count = (sql) => app.db.prepare(sql).get().n;
const workflows = () => count("SELECT COUNT(*) AS n FROM workflows");
const enabled = () => count("SELECT COUNT(*) AS n FROM workflows WHERE enabled=1");

let browser;
try {
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  const text = async (sel) => (await page.locator(sel).first().innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ");
  const axe = async (on = page) => { await on.evaluate(AXE); return on.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => v.id + " " + v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " [" + String(n.failureSummary).replace(/\s+/g, " ") + "]").join(" ; "))); };
  // both themes at phone and desktop width: no axe finding, no sideways scroll
  const look = async (name, on = page) => {
    for (const theme of ["dark", "light"]) for (const w of [1280, 375]) {
      await on.setViewportSize({ width: w, height: 860 });
      await on.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await on.waitForTimeout(700);
      const over = await on.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await on.screenshot({ path: join(OUT, `${name}-${w}-${theme}.png`), fullPage: true });
      const bad = await axe(on);
      check(`${name} at ${w} ${theme}: axe 0 and no sideways scroll`, bad.length === 0 && over <= 1, (over > 1 ? "overflow " + over + "px " : "") + bad.join(" | "));
    }
    await on.setViewportSize({ width: 1280, height: 860 });
  };

  await page.goto(admin.url + "/");
  await page.getByLabel("API token").fill(BOOT);
  await page.getByRole("button", { name: "Connect" }).click();
  await page.locator(".nav").waitFor();
  check("the install is empty: no hook, no workflow", count("SELECT COUNT(*) AS n FROM hooks") === 0 && workflows() === 0);

  // 1. a source, and one sample from it
  const call = async (token, method, path, body) => (await fetch(admin.url + path, { method, headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
  const hook = await call(BOOT, "POST", "/api/hooks", { name: "CrowdStrike detections" });
  const event = { hostname: "LT-0042", device_id: "dev-7f3a", detection: "Trojan dropper", description: "ransomware encrypted files; vssadmin delete shadows /all /quiet", user: "jo@example.com" };
  await call(BOOT, "POST", `/api/hooks/${hook.id}/test`, { body: event });
  await app.engine.idle();

  // 2. the tool is connected by setting its keys. SANTO drafts, and Home says so; looking saves nothing
  app.secrets.set("FALCON_CLIENT_ID", CS.clientId);
  app.secrets.set("FALCON_CLIENT_SECRET", CS.clientSecret);
  await page.goto(admin.url + "/#/home"); await page.reload();
  const home = page.getByTestId("home-drafts");
  await home.waitFor({ timeout: 10000 }).catch(() => {});
  const said = await text("[data-testid=home-drafts]");
  check("Home says SANTO built automations for this source, that they are off, and that none is saved", /CrowdStrike detections: \d+ automations? drafted/.test(said) && /off until a person turns one on/.test(said) && /Nothing here is saved or running/.test(said) && workflows() === 0, said);
  await look("home-drafts");
  await home.locator("[data-draft-hook] button").first().click();
  await page.waitForURL(new RegExp("#/hooks/" + hook.id));
  await page.locator("[data-testid^=draft-]").first().waitFor({ timeout: 10000 });
  const listed = (await call(BOOT, "GET", `/api/hooks/${hook.id}/drafts`)).drafts;
  // containment is the one worth walking: it changes something outside
  const pick = listed.find((d) => d.template_id === "endpoint-isolation") || listed.find((d) => d.calls.some((c) => c.action.startsWith("crowdstrike.") && c.requires_approval));
  check("a draft that would contain a host is offered", !!pick, listed.map((d) => d.template_id).join(", "));
  const tid = pick.template_id;
  const card = page.getByTestId("draft-" + tid);
  await card.waitFor({ timeout: 10000 });
  const folds = await page.locator("[data-testid^=draft-] > details").evaluateAll((l) => l.map((x) => ({ open: x.open, head: x.querySelector("summary").textContent, buttons: [...x.querySelectorAll("button")].filter((b) => b.checkVisibility()).length })));
  check("one draft starts open and it is a ready one; a folded one shows its name and state and offers no button", folds.length === listed.length && folds.filter((f) => f.open).length === 1 && folds.find((f) => f.open).head.endsWith(listed.some((d) => d.readiness.ready) ? "Ready" : "Needs setup") && folds.every((f) => /(Ready|Needs setup)$/.test(f.head) && (f.open || f.buttons === 0)), JSON.stringify(folds));
  const unfold = async () => { if (!(await card.locator("details").first().evaluate((x) => x.open))) await card.locator("summary").first().click(); };
  await unfold();
  const cardText = (await card.innerText()).replace(/\s+/g, " ");
  check("the draft says CrowdStrike is built from public docs and not tested, and where it may send", /Built from public docs\. Not tested against CrowdStrike\./.test(cardText) && /May send to: api\.crowdstrike\.com/.test(cardText), cardText.slice(0, 500));
  const stop = cardText.search(/asks for (another )?approval|Asks for another approval/i), contain = cardText.search(/crowdstrike\.\w*contain/i);
  check("what it would do is on screen, with a stop for a person before containment", stop >= 0 && contain > stop && !/cannot describe/.test(cardText), `stop ${stop} contain ${contain} :: ${cardText.slice(0, 700)}`);
  check("looking at drafts saved nothing", workflows() === 0);

  // 3. dry run before the ticket address exists: no real call, nothing stored
  await card.getByRole("button", { name: "Try on a sample (nothing is sent)" }).click();
  await card.getByText("Simulating…").waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(700);
  const trial = (await card.innerText()).replace(/\s+/g, " ");
  check("the dry run says nothing is sent, names the stand-in for the missing address, and sends and stores nothing", /not sent \(dry run\)/.test(trial) && /UNSET-SECRET-<name> stands for TICKETS_URL/.test(trial) && sent() === 0 && count("SELECT COUNT(*) AS n FROM cases") === 0 && count("SELECT COUNT(*) AS n FROM runs") === 0, "sent " + sent() + " :: " + trial.slice(-500));
  await page.screenshot({ path: join(OUT, "drafts-trial-1280.png"), fullPage: true });

  // 4. a person signs in; the ticket address and the CrowdStrike address are set
  await page.goto(admin.url + "/#/access");
  await page.locator("#fa-name").fill("dana");
  await page.locator("#fa-pass").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Create admin and sign in" }).click();
  await page.locator('.side-foot .who[title^="dana"]').waitFor({ state: "attached", timeout: 8000 });
  app.secrets.set("TICKETS_URL", mock.url);
  const point = (hosts) => app.configurePack("crowdstrike", { config: { base_url: mock.url }, egress_hosts: hosts });
  const here = `127.0.0.1:${mock.port}`;
  check("the pack points at the local fake", point([here]).errors.length === 0);
  const openDrafts = async () => {
    await page.goto(admin.url + "/#/hooks/" + hook.id); await page.reload();
    await card.waitFor({ timeout: 10000 });
    await unfold();
  };
  await openDrafts();
  const approve = card.getByRole("button", { name: "Approve and turn on" });
  const confirm = page.getByRole("dialog").getByRole("button", { name: "Turn it on" });

  // 5. a draft that changes after it was read is not turned on
  point([here, "other.example.com"]);
  await approve.click();
  await confirm.click();
  await page.getByText(/changed since it was shown/i).first().waitFor({ timeout: 10000 }).catch(() => {});
  const refused = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  check("a draft that changed after it was read is refused, said in words, and nothing is on", /changed since it was shown/i.test(refused) && enabled() === 0 && workflows() === 0, refused.match(/.{0,200}changed since it was shown.{0,100}/i)?.[0] ?? "not said");
  point([here]);
  await openDrafts();
  await look("drafts-card");
  await openDrafts();

  // 6. one approval turns it on
  await approve.click();
  const asked = (await page.getByRole("dialog").innerText()).replace(/\s+/g, " ");
  await page.waitForTimeout(900);
  await page.screenshot({ path: join(OUT, "drafts-confirm-1280.png") });
  check("the confirm names the automation and records who; nothing is on yet", asked.includes(pick.title) && /recorded under your name/.test(asked) && enabled() === 0, asked.slice(0, 300));
  const oftenSaid = (await card.getByTestId("draft-recent").textContent().catch(() => "")) ?? "";
  check("the draft says how many recent events its start condition matches, and the confirm repeats it", /^Its start condition matches [1-9]\d* of (the )?\d+ recent events? checked on this hook\./.test(oftenSaid) && asked.includes(oftenSaid), JSON.stringify({ oftenSaid, asked: asked.slice(0, 700) }));
  await confirm.click();
  await card.waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
  const by = app.db.prepare("SELECT actor FROM audit WHERE action='draft.approved'").all().map((a) => a.actor);
  check("one approval turned it on, under the person's name, and sent nothing", enabled() === 1 && by.join() === "user:dana" && sent() === 0 && (await card.count()) === 0, JSON.stringify({ on: enabled(), by, sent: sent() }));

  // 7. with no playbook written, an event now runs it; containment still waits for its own approval
  const posted = await post(`${ingress.url}/hook/${hook.id}`, event, signedHeaders(hook.secret, event));
  await app.engine.idle();
  check("the event starts it, and nothing is sent while it waits for a person", posted.status === 202 && sent() === 0 && count("SELECT COUNT(*) AS n FROM approvals WHERE status='pending'") === 1, JSON.stringify({ status: posted.status, sent: sent() }));
  await page.goto(admin.url + "/#/approvals"); await page.reload();
  await page.locator("[data-approval]").first().waitFor({ timeout: 10000 });
  const onCard = await text("[data-approval]");
  check("the approval card itself says the CrowdStrike pack was never tested against CrowdStrike", /CrowdStrike[^(]*\(not verified\) Built from public docs\. Not tested against CrowdStrike\./.test(onCard), onCard.slice(0, 1200));
  await look("approval-card");
  await page.locator("[data-testid=explain-approval]").first().click();
  await page.getByTestId("ana-walk").waitFor({ timeout: 8000 }).catch(() => {});
  const ana = await text("[data-testid=ana-walk]");
  check("ANA says the containment this approval would send, and sends nothing", /crowdstrike\.\w*contain/i.test(ana) && /The exact target/.test(ana) && sent() === 0, ana.slice(0, 600));
  // innerText leaves out what a closed fold holds: this is what a person reads before asking for more
  const plainRead = await page.getByTestId("ana-walk").innerText();
  const exactFolds = await page.getByTestId("ana-walk").locator("details", { hasText: "Exact details" }).evaluateAll((l) => l.map((x) => ({ open: x.open, text: x.textContent })));
  // an address a step sends to is the target a person has to see, so it stays as written even when it is a template
  const words = plainRead.replace(/Sends [A-Z]+ to (\{\{[^}]*\}\}|\S)+/g, "Sends to the address shown");
  check("ANA's first words show no workflow condition or templated field; those are one press away, not dropped", !/\{\{|steps\.\w|\bevent\.body\./.test(words), JSON.stringify({ read: plainRead.slice(0, 900), folds: exactFolds }).slice(0, 1800));
  await page.keyboard.press("Escape");
  await page.getByTestId("ana-walk").waitFor({ state: "detached", timeout: 4000 }).catch(() => {});
  await page.getByRole("button", { name: /^Approve as dana/ }).first().click({ timeout: 10000 });
  await page.waitForTimeout(1500);
  await app.engine.idle();
  check("only after the second approval does the fake see containment", fake.calls.some((c) => c.method === "POST" && c.path === "/devices/entities/devices-actions/v2?action_name=contain" && c.status === 202), JSON.stringify(fake.calls));
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.locator("h1").first().waitFor();
  await page.waitForTimeout(700);
  // asked with the page's own sign-in: the setup token was retired when the first admin was made
  const signedIn = async () => {
    const t = await page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find((k) => k.startsWith("hf-token"))));
    if (!t) throw new Error("the page holds no sign-in");
    return t;
  };
  const asPage = async (method, path, body) => call(await signedIn(), method, path, body);
  const after = await asPage("GET", `/api/hooks/${hook.id}/drafts`);
  check("what is on is no longer offered, and Home's count matches what is left", Array.isArray(after.drafts) && !after.drafts.some((d) => d.template_id === tid) && (!after.drafts.length || (await text("[data-testid=home-drafts]")).includes(`${after.drafts.length} automation`)), JSON.stringify({ left: after.drafts?.map((d) => d.template_id), home: await text("[data-testid=home-drafts]") }));

  // 8. a second alert contains the same host. Rolling the first run back would release it for the second one too
  const firstRun = app.db.prepare("SELECT run_id FROM compensations ORDER BY seq LIMIT 1").get()?.run_id;
  await post(`${ingress.url}/hook/${hook.id}`, { ...event, user: "kim@example.com" }, signedHeaders(hook.secret, { ...event, user: "kim@example.com" }));
  await app.engine.idle();
  await page.goto(admin.url + "/#/approvals"); await page.reload();
  await page.getByRole("button", { name: /^Approve as dana/ }).first().click({ timeout: 10000 });
  await page.waitForTimeout(1500);
  await app.engine.idle();
  const held = app.db.prepare("SELECT run_id FROM compensations WHERE run_id<>? AND status='pending'").all(firstRun ?? "").map((x) => x.run_id);
  check("two runs now hold an undo", !!firstRun && held.length === 1, JSON.stringify({ firstRun, held, comps: app.db.prepare("SELECT run_id,undo_action,input_json,status FROM compensations").all() }));
  const lifts = () => fake.calls.filter((c) => c.path.includes("action_name=lift_containment")).length;
  await page.goto(admin.url + "/#/runs/" + firstRun); await page.reload();
  const comps = page.getByTestId("run-compensations");
  await comps.waitFor({ timeout: 10000 });
  await comps.getByRole("button", { name: "Roll back" }).click();
  const dialog = page.getByRole("dialog");
  const warned = (await dialog.innerText()).replace(/\s+/g, " ");
  check("the dialog names the other run that holds the same host, and what will have no undo", warned.includes(held[0]) && /Undoing it here undoes it for that run too/.test(warned) && /SANTO has no undo for what these steps changed: .*ticket/.test(warned), warned.slice(0, 900));
  await look("rollback-shared");
  await dialog.getByLabel("Why roll this run back?").fill("false positive, host owner confirmed");
  await dialog.getByRole("button", { name: "Roll back", exact: true }).click();
  await page.waitForTimeout(900);
  check("without the box ticked nothing is sent and the dialog stays", lifts() === 0 && (await dialog.count()) === 1, "lifts " + lifts());
  await dialog.getByLabel("Roll back anyway, and undo it for those runs too").check();
  await dialog.getByRole("button", { name: "Roll back", exact: true }).click();
  await dialog.waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(900);
  const done = app.db.prepare("SELECT status,error FROM compensations WHERE run_id=?").all(firstRun);
  check("with it ticked the host is released at the fake, and the page still says what has no undo", lifts() === 1 && done.every((c) => c.status === "done") && /SANTO has no undo for what these steps changed/.test(await text("[data-testid=run-no-undo]")), JSON.stringify({ lifts: lifts(), done, said: (await dialog.count()) ? await dialog.innerText() : "" }));

  // 8b. the next shift's brief for that run's case, as the console draws it: who approved, and that the change was undone
  const briefCase = app.db.prepare("SELECT case_id FROM case_links WHERE kind='run' AND ref=? LIMIT 1").get(firstRun)?.case_id;
  await page.goto(admin.url + "/#/cases/" + briefCase); await page.reload();
  await page.locator("#case-brief").click({ timeout: 10000 }).catch(() => {});
  await page.getByTestId("brief").waitFor({ timeout: 8000 }).catch(() => {});
  const handover = await text("[data-testid=brief]");
  check("the case brief says who answered the approval and that the containment was rolled back, as plain text", !!briefCase && /ago, (user:)?dana: approved on run run_/.test(handover) && /rolled back with crowdstrike\.\w+ for crowdstrike\.\w*contain\w* \(run run_\w+, step "\w+"\): do not count that change as still in place/.test(handover) && !/\\[_()*]/.test(handover) && /^Case brief: /.test(handover), handover.slice(0, 2500));
  await look("brief-rolled-back");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // 9. a hand-made automation with a mistyped field: it is valid and may be turned on, and its approval would read blank
  const typo = { id: "typo-check", name: "Typo check", trigger: { hook: hook.id, when: "event.body.severity == 'never'" }, steps: [{ id: "ask", type: "approval", message: "Isolate {{ event.body.hostnmae }}?" }] };
  const made = await asPage("POST", "/api/workflows", typo);
  await page.goto(admin.url + "/#/workflows/typo-check"); await page.reload();
  await page.locator("#wf-save").click({ timeout: 10000 });
  const warning = page.getByTestId("readiness-warnings");
  await warning.waitFor({ timeout: 8000 }).catch(() => {});
  const told = await text("[data-testid=readiness-warnings]");
  check("saving it says which reference would come out blank, and that it can still be turned on", /would come out blank\. It can still be turned on\./.test(told) && /event\.body\.hostnmae is not a field this source has sent/.test(told), JSON.stringify({ made: made.readiness, told }));
  await look("readiness-warning");
  await page.keyboard.press("Escape");
  // 9b. an approved action that then fails is said on the case, where someone watching only cases will look. The fake
  // answers 404 to an address it does not have
  const failing = { id: "failing-containment", name: "Failing containment", trigger: { hook: hook.id, when: "event.body.severity == 'drill'" }, egress: { allow: [here] }, steps: [
    { id: "open", type: "case", title: "Drill on {{ event.body.hostname }}", severity: "high" },
    { id: "ok", type: "approval", message: "Contain?" },
    { id: "contain", type: "http", method: "POST", url: `${mock.url}/no-such-route` },
  ] };
  await asPage("POST", "/api/workflows", failing);
  await asPage("PATCH", "/api/workflows/failing-containment", { enabled: true });
  const drill = { ...event, severity: "drill" };
  await post(`${ingress.url}/hook/${hook.id}`, drill, signedHeaders(hook.secret, drill));
  await app.engine.idle();
  const gate = app.db.prepare("SELECT a.id, a.run_id FROM approvals a JOIN runs r ON r.id=a.run_id WHERE a.status='pending' AND r.workflow_id='failing-containment'").get();
  check("the drill is waiting for a person", !!gate, JSON.stringify(app.db.prepare("SELECT workflow_id,status,error FROM runs ORDER BY rowid DESC LIMIT 3").all()));
  app.engine.decide(gate.id, "approved", "dana");
  await app.engine.idle();
  await page.goto(admin.url + "/#/cases"); await page.reload();
  await page.getByText("Drill on LT-0042").first().click({ timeout: 10000 });
  const banner = page.getByTestId("case-run-failed");
  await banner.waitFor({ timeout: 8000 }).catch(() => {});
  const bannerSaid = await text("[data-testid=case-run-failed]");
  const timeline = await text(".timeline");
  check("the case says first that a run did not finish, the timeline says why in words, and no raw record is shown", /A run on this case did not finish\. Do not assume anything it was going to do has happened\./.test(bannerSaid) && /A run did not finish\..*Why: contain: /.test(timeline) && !/run_failed|\{"run"/.test(timeline), JSON.stringify({ bannerSaid, timeline }));
  await look("case-run-failed");
  await page.getByTestId("explain-case").click();
  await page.getByTestId("ana-walk").waitFor({ timeout: 8000 }).catch(() => {});
  const warnedByAna = await text("[data-testid=ana-walk]");
  check("ANA's explanation of the case says it too", /Watch out.*A run on this case did not finish/i.test(warnedByAna), warnedByAna.slice(0, 900));
  await page.keyboard.press("Escape");
  await page.getByTestId("ana-walk").waitFor({ state: "detached", timeout: 4000 }).catch(() => {});
  check("nobody has run it again, so nothing says so", (await text("[data-testid=case-rerun]")) === "", await text("[data-testid=case-rerun]"));
  await banner.getByRole("link", { name: "Open that run" }).click();
  await page.waitForURL(new RegExp("#/runs/" + gate.run_id), { timeout: 8000 }).catch(() => {});
  check("its link opens that run", page.url().endsWith("#/runs/" + gate.run_id), page.url());
  const requeued = await asPage("POST", `/api/dead-letters/${gate.run_id}/requeue`);
  await app.engine.idle();
  await page.goto(admin.url + "/#/cases"); await page.reload();
  await page.getByText("Drill on LT-0042").first().click({ timeout: 10000 });
  await page.getByTestId("case-rerun").getByRole("link", { name: "Open the new run" }).waitFor({ timeout: 8000 }).catch(() => {});
  const afterRerun = await text("[data-testid=case-run-failed]");
  check("run again: the case still warns, and says what became of the new run", !!requeued.run && /did not finish\. Do not assume/.test(afterRerun) && /It was started again, and the new run is waiting for approval\./.test(afterRerun), JSON.stringify(requeued).slice(0, 200) + " " + afterRerun);
  const joined = await text(".timeline");
  check("the new run joined the same case, not a second one, and the timeline says so in words", app.db.prepare("SELECT COUNT(*) AS n FROM cases WHERE title='Drill on LT-0042'").get().n === 1 && /the new run joined this case instead of opening a second one. Joining does not show that anything was done./.test(joined) && !/rerun_joined|{"run"/.test(joined), joined);
  await look("case-run-again");
  await page.getByTestId("case-rerun").getByRole("link", { name: "Open the new run" }).click().catch(() => {});
  await page.waitForURL(new RegExp("#/runs/" + requeued.run), { timeout: 8000 }).catch(() => {});
  check("its link opens the new run", page.url().endsWith("#/runs/" + requeued.run), page.url());

  // 10. a new tool arrives. First on this install, with a tool connected: a hook is drafted for before it has sent
  // anything, and the page has to notice the first event by itself
  const paging = JSON.parse(readFileSync(join(ROOT, "templates", "siem-alert-paging.json"), "utf8")).fixtures[0].event;
  check("the paging sample this walk sends is a real fixture", !!paging && Object.keys(paging).length > 0);
  const quiet = await asPage("POST", "/api/hooks", { name: "Quiet source" });
  await page.goto(admin.url + "/#/hooks/" + quiet.id); await page.reload();
  await page.locator(`[data-testid=drafts][data-hook="${quiet.id}"][data-settled]`).waitFor({ timeout: 10000 });
  const waiting = await text("[data-testid=drafts]");
  check("with a tool connected and no event yet, it says no event has arrived and reads nothing", /No event has arrived yet/.test(waiting) && (await page.getByTestId("coverage").count()) === 0, waiting.slice(0, 600));
  await asPage("POST", `/api/hooks/${quiet.id}/test`, { body: paging });
  await page.getByTestId("coverage").waitFor({ timeout: 15000 }).catch(() => {});
  const arrivedHere = await text("[data-testid=drafts]");
  check("the first event, arriving while the page is open, updates the drafts without a reload", !/No event has arrived yet/.test(arrivedHere) && (await page.getByTestId("coverage").count()) === 1, arrivedHere.slice(0, 600));

  // then on an empty install with nothing connected
  const app2 = makeApp();
  const admin2 = await startAdmin(app2, BOOT);
  try {
    const other = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
    other.on("pageerror", (e) => pageErrors.push(String(e)));
    await other.goto(admin2.url + "/");
    await other.getByLabel("API token").fill(BOOT);
    await other.getByRole("button", { name: "Connect" }).click();
    await other.locator(".nav").waitFor();
    const call2 = async (method, path, body) => (await fetch(admin2.url + path, { method, headers: { authorization: "Bearer " + BOOT, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
    const send2 = async (id, body) => { await call2("POST", `/api/hooks/${id}/test`, { body }); await app2.engine.idle(); };
    const newHook = async (name, body) => { const x = await call2("POST", "/api/hooks", { name }); if (body) await send2(x.id, body); return x; };
    const known = await newHook("Paging source", paging), strange = await newHook("Strange source", { zorp: 1, blip: { glark: "x" } }), empty = await newHook("Empty source");
    const rows = () => JSON.stringify(app2.db.prepare("SELECT (SELECT COUNT(*) FROM workflows) AS w, (SELECT COUNT(*) FROM runs) AS r").get());
    const was = rows();
    const cover = other.getByTestId("coverage");
    const read = async () => (await other.locator("[data-testid=drafts]").first().innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ");
    const openHook = async (id) => {
      await other.goto(admin2.url + "/#/hooks/" + id); await other.reload();
      await other.locator(`[data-testid=drafts][data-hook="${id}"][data-settled]`).waitFor({ timeout: 10000 });
      return read();
    };
    const isOpen = () => cover.evaluate((x) => x.open);
    const fits = await openHook(known.id);
    check("a source a playbook fits: the draft is offered, names the fields plainly, and what can be read is folded under it", /this source has sent title, severity/.test(fits) && !fits.includes("$.") && (await other.getByTestId("draft-siem-alert-paging").count()) === 1 && (await cover.count()) === 1 && !(await isOpen()), fits.slice(0, 900));
    await cover.locator("summary").first().click();
    const unfolded = await read();
    check("unfolded it says what it was worked out from, and that an unsuggested playbook can still be used", /never their values/.test(unfolded) && /attack rules search the words of every event/.test(unfolded) && /A playbook that is not suggested can still be used/.test(unfolded), unfolded.slice(-900));
    await cover.locator("details > summary").first().click();
    await look("coverage-known", other);
    const none = await openHook(strange.id);
    check("a source nothing recognises: it says so, open, with nothing drafted", /Nothing was drafted\./.test(none) && /Connecting a tool under Settings can add drafts\./.test(none) && /None of the other rules recognises a field name from this source/.test(none) && (await isOpen()) && (await other.locator("[data-testid^=draft-]").count()) === 0, none.slice(0, 900));
    await look("coverage-none", other);
    // the same kind of event again: the page asks, hears nothing new, and leaves what the person folded as it was
    await openHook(strange.id);
    await cover.locator("summary").first().click();
    const heard = other.locator("[data-testid=drafts][data-events='2']");
    await send2(strange.id, { zorp: 2, blip: { glark: "y" } });
    await heard.waitFor({ state: "attached", timeout: 15000 }).catch(() => {});
    await other.waitForTimeout(1500);
    check("another event that changes nothing leaves the folded reading folded, with no reload", (await heard.count()) === 1 && !(await isOpen()), JSON.stringify({ heard: await heard.count(), open: await isOpen().catch(() => null) }));
    // a source that is already settled: the same fields say nothing new; new fields are offered, not put in place
    await openHook(known.id);
    await cover.locator("summary").first().click();
    // the counts move with every event, so what must stand still is everything else
    const still = (t) => t.replace(/Its start condition matches (none of )?[^.]*checked on this hook\.( That is not[^.]*\.| Every run[^.]*\.)?( Rate limits[^.]*\.)?/g, "[count]");
    const countsShown = async () => (await other.getByTestId("draft-recent").allTextContents()).join(" | ");
    const wasShown = await read(), countedBefore = await countsShown();
    const note = other.getByTestId("drafts-update");
    await send2(known.id, paging);
    await other.locator("[data-testid=drafts][data-events='2']").waitFor({ state: "attached", timeout: 15000 }).catch(() => {});
    await other.waitForTimeout(2500);
    check("settled, the same fields again: no note, and the screen is as it was but for the counts", (await note.count()) === 0 && still(await read()) === still(wasShown) && (await isOpen()), String(await note.count()));
    const countedAfter = await countsShown();
    check("the count moved on in place with the new event", /of 2 recent events/.test(countedAfter) && /the 1 recent event /.test(countedBefore), JSON.stringify({ countedBefore, countedAfter }));
    await send2(known.id, { ...paging, hostname: "web-02", user: "sam", src_ip: "203.0.113.7", command_line: "whoami" });
    await note.waitFor({ timeout: 45000 }).catch(() => {}); // the second look is held until 30 s after the first
    const offered = await read();
    check("settled, new fields: a note offers the update and nothing else on screen moves", (await note.count()) === 1 && still(offered.replace(/Newer events changed what SANTO says here\. Show the update ?/, "")) === still(wasShown) && (await isOpen()), offered.slice(0, 900));
    await look("drafts-newer", other);
    await note.click().catch(() => {});
    await note.waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
    await other.waitForTimeout(600);
    const updated = await read();
    check("pressing it shows the new answer and takes the note away", (await note.count()) === 0 && updated !== wasShown && !/Newer events changed/.test(updated), updated.slice(0, 900));
    const nothingYet = await openHook(empty.id);
    check("a source that has sent nothing claims nothing", /No drafts yet\. Send this hook/.test(nothingYet) && (await cover.count()) === 0, nothingYet);
    check("looking installed and ran nothing", rows() === was, was + " -> " + rows());
    await send2(empty.id, paging);
    const arrived = other.getByTestId("draft-siem-alert-paging");
    await arrived.waitFor({ timeout: 15000 }).catch(() => {});
    check("on the empty install the first event brings the draft and the reading, without a reload", (await arrived.count()) === 1 && (await cover.count()) === 1, await read());
  } finally { await admin2.close(); }
  // 11. ANA's chat can say what SANTO is building. The "local model" is a stand-in that records exactly what it was sent:
  // this proves what leaves SANTO and how the reply is shown, never what a real model would answer
  const heardBy = [];
  const standIn = await listen((req, res) => {
    let b = ""; req.on("data", (c) => { b += c; });
    req.on("end", () => { heardBy.push(b); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Stand-in reply <img src=x onerror=window.__pwned=1>" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } })); });
  });
  const verdeFile = join(OUT, "stand-in-model.json");
  writeFileSync(verdeFile, JSON.stringify({ enabled: true, host: "127.0.0.1", port: standIn.port, base_url: standIn.url + "/v1", model: "stand-in" }));
  const before = { verde: process.env.SANTO_VERDE_CONFIG, labase: process.env.SANTO_LABASE_CONFIG };
  process.env.SANTO_VERDE_CONFIG = verdeFile; delete process.env.SANTO_LABASE_CONFIG;
  const app3 = makeApp();
  for (const [k, v] of [["SANTO_VERDE_CONFIG", before.verde], ["SANTO_LABASE_CONFIG", before.labase]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  const admin3 = await startAdmin(app3, BOOT);
  try {
    app3.secrets.set("FALCON_CLIENT_ID", CS.clientId); app3.secrets.set("FALCON_CLIENT_SECRET", CS.clientSecret);
    const talk = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
    talk.on("pageerror", (e) => pageErrors.push(String(e)));
    await talk.goto(admin3.url + "/");
    await talk.getByLabel("API token").fill(BOOT);
    await talk.getByRole("button", { name: "Connect" }).click();
    await talk.locator(".nav").waitFor();
    const call3 = async (method, path, body) => (await fetch(admin3.url + path, { method, headers: { authorization: "Bearer " + BOOT, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
    const src = await call3("POST", "/api/hooks", { name: "Endpoint source" });
    await call3("POST", `/api/hooks/${src.id}/test`, { body: { ...event, hostname: "PINEAPPLE-HOST" } });
    await app3.engine.idle();
    const titles = (await call3("GET", `/api/hooks/${src.id}/drafts`)).drafts.map((d) => d.title);
    await talk.reload(); await talk.locator(".nav").waitFor();
    await talk.getByRole("button", { name: /Ask ANA/ }).first().click();
    const panel = talk.getByTestId("ana");
    const told = (await panel.innerText({ timeout: 8000 }).catch(() => "")).replace(/\s+/g, " ");
    check("the chat says what is sent to the model, drafted titles included", /Answered by a local model \(VERDE\)/.test(told) && /titles of drafted automations/.test(told) && /No event contents/.test(told), told.slice(-400));
    await talk.locator("#ana-q").fill("What is SANTO building for me?");
    await talk.locator("#ana-q").press("Enter");
    await panel.getByText(/Stand-in reply/).waitFor({ timeout: 15000 }).catch(() => {});
    // a panel that is gone is said as such, with what is on screen, instead of a bare timeout
    if (!(await panel.count())) check("the ANA panel stays open while the model answers", false, JSON.stringify(await talk.evaluate(() => ({ at: location.hash, view: !!document.getElementById("view"), login: !!document.querySelector("main.login"), overlays: document.querySelectorAll("[role=dialog]").length, text: document.body.innerText.slice(0, 400) }))) + " heard " + heardBy.length);
    const said3 = (await panel.innerText()).replace(/\s+/g, " ");
    check("the reply is shown as the model's, as text, and marked as possibly wrong", /written by .* on VERDE · can be wrong/.test(said3) && said3.includes("<img src=x") && (await talk.evaluate(() => !window.__pwned && !document.querySelector("[data-testid=ana] img"))), said3.slice(-300));
    const sentToModel = heardBy.join(" ");
    check("the model was told the drafts the hook's page lists, by title", titles.length > 0 && heardBy.length === 1 && sentToModel.includes(`Endpoint source: ${titles.length} drafted`) && sentToModel.includes(titles[0].slice(0, 60)), titles.join(" | ") + " :: " + sentToModel.slice(sentToModel.indexOf("drafts SANTO proposes"), sentToModel.indexOf("drafts SANTO proposes") + 400));
    check("no value from the event reached the model", !/PINEAPPLE-HOST|vssadmin|dev-7f3a|jo@example\.com/.test(sentToModel));
    await talk.screenshot({ path: join(OUT, "ana-chat-drafts-1280.png") });
  } finally { await admin3.close(); await standIn.close(); }
  check("the audit chain verifies", app.audit.verify().ok === true);
  check("no page error", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  results.failed = true;
  console.log("[drafts] ERROR", e.stack || e);
} finally {
  await browser?.close();
  await admin.close(); await ingress.close(); await mock.close();
}
writeFileSync(join(OUT, "drafts.json"), JSON.stringify(results, null, 2));
console.log("[drafts]", results.failed ? "RED" : "GREEN", `${results.checks.filter((c) => c.ok).length}/${results.checks.length} checks ->`, OUT);
process.exit(results.failed ? 1 : 0);
