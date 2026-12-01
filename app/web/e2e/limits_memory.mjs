// Two admin screens in a real browser, from an empty install: the facts a person confirms about their environment (and
// where they then show), and the limit on a stored secret (and that the server then enforces it).
//   HF_E2E_NODE_MODULES=<dir with playwright-core and axe-core> node web/e2e/limits_memory.mjs
// The analyst is the offline one and the events are made up. Nothing leaves this machine.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { makeApp, startAdmin, startIngress } from "../../tests/helpers.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NM = process.env.HF_E2E_NODE_MODULES || join(ROOT, "Tools", "otto_dashboard", "node_modules");
const require = createRequire(join(NM, "x.js"));
const { chromium } = require("playwright-core");
const AXE = readFileSync(join(NM, "axe-core", "axe.min.js"), "utf8");
const OUT = join(ROOT, "Saved", "screens", "limits-memory-" + new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19));
mkdirSync(OUT, { recursive: true });
const results = { checks: [], failed: false };
const check = (name, ok, detail = "") => { results.checks.push({ name, ok, detail }); console.log("[limits-memory]", ok ? "PASS" : "FAIL", name, detail); if (!ok) results.failed = true; };

const BOOT = "bootstrap-token-for-this-walk-only";
const PASS = "correct horse battery staple";
// no request leaves this walk: every outbound call is answered here, and one address is held open until it is let go
let isolateAsked, isolateLetGo, boomCalls = 0;
const isolateReached = new Promise((r) => { isolateAsked = r; }), isolateHeld = new Promise((r) => { isolateLetGo = r; });
let midCalls = 0;
const app = makeApp({ fetcher: async (url) => { if (String(url).endsWith("/rotate-midway") && ++midCalls === 1) app.secrets.set("MIDKEY", "made-up-second-value-0002"); if (String(url).endsWith("/isolate")) { isolateAsked(); await isolateHeld; } if (String(url).endsWith("/second-fails") && ++boomCalls === 2) return { status: 500, headers: {}, body: Buffer.from("{}"), truncated: false }; return { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from("{}"), truncated: false }; } });
const admin = await startAdmin(app, BOOT);

let browser;
try {
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e) + " " + String(e.stack || "").replace(/\s+/g, " ").slice(0, 700) + " @ " + page.url()));
  const text = async (sel) => (await page.locator(sel).first().innerText({ timeout: 3000 }).catch(() => "")).replace(/\s+/g, " ");
  const axe = async () => { await page.evaluate(AXE); return page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.map((v) => v.id + " " + v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " [" + String(n.failureSummary).replace(/\s+/g, " ") + "]").join(" ; "))); };
  const look = async (name) => {
    for (const theme of ["dark", "light"]) for (const w of [1280, 375]) {
      await page.setViewportSize({ width: w, height: 860 });
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.waitForTimeout(700);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await page.screenshot({ path: join(OUT, `${name}-${w}-${theme}.png`), fullPage: true });
      const bad = await axe();
      check(`${name} at ${w} ${theme}: axe 0 and no sideways scroll`, bad.length === 0 && over <= 1, (over > 1 ? "overflow " + over + "px " : "") + bad.join(" | "));
    }
    await page.setViewportSize({ width: 1280, height: 860 });
  };
  const call = async (token, method, path, body) => { const r = await fetch(admin.url + path, { method, headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };

  await page.goto(admin.url + "/");
  await page.getByLabel("API token").fill(BOOT);
  await page.getByRole("button", { name: "Connect" }).click();
  await page.locator(".nav").waitFor();

  // 1. the first-run token is not a person: it can read the facts, and the console offers it no way to write one
  await page.goto(admin.url + "/#/settings");
  await page.getByTestId("memory").waitFor({ timeout: 8000 });
  check("with the first-run token the card says to sign in as a person, and offers no form", /sign in with your own account/.test(await text("[data-testid=memory-needs-person]")) && (await page.locator("#mem-value").count()) === 0);

  // 2. the first admin, signed in through the console
  await page.goto(admin.url + "/#/access");
  await page.locator("#fa-name").fill("alex");
  await page.locator("#fa-pass").fill(PASS);
  await page.getByRole("button", { name: "Create admin and sign in" }).click();
  await page.locator('.side-foot .who[title^="alex · admin"], [title^="alex · admin"]').first().waitFor({ timeout: 8000, state: "attached" });
  const alex = (await call("", "POST", "/api/login", { name: "alex", password: PASS })).json.token;

  // 3. events that name a computer; nothing is confirmed yet
  const hook = (await call(alex, "POST", "/api/hooks", { name: "Endpoint source" })).json;
  const attack = { hostname: "backup-01", description: "ransomware encrypted files; vssadmin delete shadows /all /quiet", title: "Encryption on a server" };
  const sent = await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: attack });
  await app.engine.idle();
  const eventId = app.db.prepare("SELECT id FROM events ORDER BY received_at DESC LIMIT 1").get().id;
  const before = (await call(alex, "GET", "/api/events/" + eventId)).json;
  check("the event is in, with no note yet", sent.status < 300 && before.memory.length === 0, JSON.stringify(sent.json).slice(0, 200));

  // 4. confirm a fact through the form
  await page.goto(admin.url + "/#/settings"); await page.reload();
  await page.locator("#mem-value").waitFor({ timeout: 8000 });
  const roleOptions = () => page.locator("#mem-role option").evaluateAll((l) => l.map((o) => o.value));
  await page.locator("#mem-subject").selectOption("account");
  const forAccount = await roleOptions();
  await page.locator("#mem-subject").selectOption("host");
  const forHost = await roleOptions();
  check("the role list follows the kind of thing", forAccount.includes("service-account") && !forAccount.includes("backup-server") && forHost.includes("backup-server") && !forHost.includes("service-account"), forAccount.join() + " / " + forHost.join());
  check("there is no free-text box for a role", (await page.locator("[data-testid=memory] input[type=text], [data-testid=memory] textarea, [data-testid=memory] input:not([type])").count()) === 1);
  await page.locator("#mem-value").fill("not a host name!");
  await page.locator("#mem-role").selectOption("backup-server");
  await page.getByTestId("memory-confirm").click();
  await page.getByRole("button", { name: "I confirm this" }).click();
  await page.waitForTimeout(600);
  check("a refused value is said in the server's words and nothing is stored", /not a host name/.test(await text("[data-testid=memory-error]")) && app.db.prepare("SELECT COUNT(*) AS n FROM memory_facts").get().n === 0, await text("[data-testid=memory-error]"));
  await page.locator("#mem-value").fill("Backup-01");
  await page.getByTestId("memory-confirm").click();
  const asked = await text("[role=dialog]");
  check("before anything is stored the person is told what they confirm, in their own name", /You, alex, confirm that Backup-01 is a backup server/.test(asked) && /365 days/.test(asked) && app.db.prepare("SELECT COUNT(*) AS n FROM memory_facts").get().n === 0, asked);
  await page.getByRole("button", { name: "I confirm this" }).click();
  await page.getByTestId("memory-list").waitFor({ timeout: 8000 });
  const listed = await text("[data-testid=memory-list]");
  check("the fact is listed with who confirmed it and until when", /backup-01 is a backup server/.test(listed) && /confirmed by alex on .+ until /.test(listed), listed);
  await look("settings-memory");

  // 5. it stands beside the reading, which is unchanged
  const after = (await call(alex, "GET", "/api/events/" + eventId)).json;
  check("the reading is the same with the fact as without it", JSON.stringify(after.answer) === JSON.stringify(before.answer));
  await page.goto(admin.url + "/#/events/" + eventId); await page.reload();
  const notes = page.getByTestId("memory-notes");
  await notes.waitFor({ timeout: 8000 });
  const outside = await page.evaluate(() => !document.querySelector("[data-testid=answer] [data-testid=memory-notes]") && !!document.querySelector("[data-testid=answer]"));
  const noteText = await text("[data-testid=memory-notes]");
  check("the opened event shows the note outside the answer card", outside && /alex confirmed on \d{4}-\d\d-\d\d that backup-01 is a backup server\. This does not change the reading/.test(noteText), noteText);
  const inView = await notes.evaluate((n) => n.getBoundingClientRect().bottom <= window.innerHeight);
  check("the note is in view when the event opens, without scrolling", inView);
  await page.locator(".drawer").screenshot({ path: join(OUT, "event-note-1280.png") });
  const bad = await axe();
  check("the opened event with a note: axe 0", bad.length === 0, bad.join(" | "));
  await page.getByTestId("explain-event").click();
  const walk = page.getByTestId("ana-walk");
  await walk.waitFor({ timeout: 8000 });
  const walked = (await walk.innerText()).replace(/\s+/g, " ");
  check("ANA's explanation of the event says what the team confirmed", /What your team confirmed/i.test(walked) && /that backup-01 is a backup server\. This does not change the reading/.test(walked), walked.slice(0, 700));
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.goto(admin.url + "/#/briefing"); await page.reload();
  await page.getByTestId("brief-needs").waitFor({ timeout: 8000 });
  const brief = await text("[data-testid=brief-needs]");
  check("the briefing row says it names a backup server", (await page.getByTestId("brief-important").count()) >= 1 && /names a backup server/.test(brief), brief.slice(0, 300));
  await look("briefing-important");

  // 6. a viewer is shown neither card
  await call(alex, "POST", "/api/users", { name: "vi", role: "viewer", password: "a viewer only password" });
  const vi = (await call("", "POST", "/api/login", { name: "vi", password: "a viewer only password" })).json.token;
  const second = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  second.on("pageerror", (e) => pageErrors.push(String(e)));
  await second.goto(admin.url + "/#token=" + vi);
  await second.locator(".nav").waitFor();
  app.secrets.set("EDR_TOKEN", "made-up-value-for-this-walk");
  await second.goto(admin.url + "/#/settings"); await second.reload();
  await second.getByRole("heading", { name: "Secrets" }).waitFor();
  check("a viewer sees secret names only: no facts, no limit buttons", (await second.getByTestId("memory").count()) === 0 && (await second.getByTestId("secret-list").count()) === 0 && /EDR_TOKEN/.test(await second.locator("main, #view").first().innerText()));
  await second.close();

  // 7. limit a secret: what uses it is ticked, what would break is named, and the server then enforces it
  app.secrets.set("SPARE_TOKEN", "another-made-up-value");
  const step = (id, url) => ({ id, type: "http", method: "GET", url, headers: { authorization: "Bearer {{ secrets.EDR_TOKEN }}" } });
  const uses = await call(alex, "POST", "/api/workflows", { id: "wf-uses", name: "Asks the EDR", trigger: { hook: hook.id }, steps: [step("ask", "https://edr.example.com/hosts")] });
  const other = await call(alex, "POST", "/api/workflows", { id: "wf-other", name: "Writes a log line", trigger: { hook: hook.id }, steps: [{ id: "note", type: "log", message: "seen" }] });
  check("two workflows saved", uses.status === 201 && other.status === 201, JSON.stringify([uses.json, other.json]).slice(0, 300));
  await page.goto(admin.url + "/#/home"); await page.reload();
  const fold = page.locator("[data-posture]");
  await fold.waitFor({ timeout: 8000 });
  await fold.locator("summary").click();
  const linkIt = fold.getByRole("link", { name: "Or set each limit in Settings" });
  const linked = await linkIt.count();
  check("Home's security check offers the console way to limit secrets", linked === 1, (await fold.innerText()).replace(/\s+/g, " ").slice(0, 600));
  await look("home-posture-limits");
  if (linked) await linkIt.click(); else await page.goto(admin.url + "/#/settings");
  await page.waitForURL(/#\/settings$/);
  const row = page.locator("li[data-secret=EDR_TOKEN]");
  await row.waitFor({ timeout: 8000 });
  check("a secret with no limit says so", /no limit/.test(await row.innerText()));
  await row.getByRole("button", { name: "Set the limit for EDR_TOKEN" }).click();
  const dialog = page.getByRole("dialog", { name: "Limit EDR_TOKEN" });
  await dialog.waitFor();
  check("what uses the secret is ticked and the other is not", (await dialog.locator("[data-limit=wf-uses]").isChecked()) && !(await dialog.locator("[data-limit=wf-other]").isChecked()));
  await dialog.locator("[data-limit=wf-uses]").uncheck();
  check("unticking a user of the secret names what would stop working", /would stop being able to: Asks the EDR/.test(await text("[data-testid=limit-breaks]")), await text("[data-testid=limit-breaks]"));
  await dialog.getByTestId("limit-save").click();
  check("an empty limit is refused in words", /Choose at least one/.test(await text("[data-testid=limit-error]")), await text("[data-testid=limit-error]"));
  await dialog.locator("[data-limit=wf-uses]").check();
  check("ticked again, the warning and the old refusal are gone", (await text("[data-testid=limit-breaks]")) === "" && (await text("[data-testid=limit-error]")) === "");
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(OUT, "limit-dialog-1280.png") });
  const badDialog = await axe();
  check("the limit dialog: axe 0", badDialog.length === 0, badDialog.join(" | "));
  await page.setViewportSize({ width: 375, height: 700 });
  await page.waitForTimeout(500);
  const fits = await dialog.evaluate((d) => d.getBoundingClientRect().right <= window.innerWidth + 1 && document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1);
  await page.screenshot({ path: join(OUT, "limit-dialog-375.png") });
  check("the limit dialog fits a phone", fits);
  await page.setViewportSize({ width: 1280, height: 860 });
  await dialog.getByTestId("limit-save").click();
  await dialog.waitFor({ state: "detached", timeout: 8000 });
  await page.locator("li[data-secret=EDR_TOKEN]").getByText("limited", { exact: true }).waitFor({ timeout: 8000 });
  const saved = app.secrets.vault.list().find((r) => r.name === "EDR_TOKEN").scopes;
  check("the server holds exactly what was ticked", JSON.stringify(saved) === JSON.stringify({ workflows: ["wf-uses"] }), JSON.stringify(saved));
  let allowed = false, refused = "";
  try { allowed = !!app.secrets.get("EDR_TOKEN", { workflow: "wf-uses" }); } catch { /* checked below */ }
  try { app.secrets.get("EDR_TOKEN", { workflow: "wf-other" }); } catch (e) { refused = e.message; }
  check("the listed workflow may use it and the other may not", allowed && /not available to workflow wf-other/.test(refused), refused);
  check("the other secret still says it has no limit", /no limit/.test(await page.locator("li[data-secret=SPARE_TOKEN]").innerText()));
  await look("settings-secrets");
  await page.locator("li[data-secret=EDR_TOKEN]").getByRole("button").click();
  await dialog.waitFor();
  const reopened = async (id) => dialog.locator("[data-limit=" + id + "]").isChecked();
  check("a limited secret's dialog opens with the saved limit ticked and no talk of a hidden one", (await reopened("wf-uses")) && !(await reopened("wf-other")) && /The ticks show the saved limit/.test(await dialog.innerText()) && (await dialog.getByTestId("limit-replaces").count()) === 0, await dialog.innerText());
  // the limit is changed elsewhere, to something that is not what uses the secret: the dialog must follow the server
  await page.keyboard.press("Escape");
  await call(alex, "POST", "/api/secrets/EDR_TOKEN/scopes", { workflows: ["wf-other"] });
  await page.reload();
  await page.locator("li[data-secret=EDR_TOKEN] [data-testid=limit-summary]").waitFor({ timeout: 8000 });
  const summary = await text("li[data-secret=EDR_TOKEN] [data-testid=limit-summary]");
  check("the list says what the limit is, by name", summary === "Only: Writes a log line.", summary);
  await look("settings-secrets-limited");
  await page.locator("li[data-secret=EDR_TOKEN]").getByRole("button").click();
  await dialog.waitFor();
  check("the ticks follow the saved limit, not the use", !(await reopened("wf-uses")) && (await reopened("wf-other")));
  const refusedNow = await text("[data-testid=limit-breaks]");
  check("a user the saved limit leaves out is named as not named by it", /saved limit does not name them: Asks the EDR/.test(refusedNow) && !/would stop/.test(refusedNow), refusedNow);
  // 7a. a poll source is a user too, and a real run that the limit leaves out is refused and says so
  await page.keyboard.press("Escape");
  const source = await call(alex, "POST", "/api/sources", { name: "Polls the EDR", url: "https://edr.example.com/alerts", interval_s: 3600, egress_allow: ["edr.example.com"], headers: { authorization: "Bearer {{ secrets.EDR_TOKEN }}" } });
  check("a poll source that reads the secret is saved", source.status === 201, JSON.stringify(source.json).slice(0, 300));
  const on = await call(alex, "PATCH", "/api/workflows/wf-uses", { enabled: true });
  await page.reload();
  await page.locator("li[data-secret=EDR_TOKEN]").waitFor({ timeout: 8000 });
  await page.waitForTimeout(3000); // the live feed takes its starting point before anything new happens
  const fired = await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { hostname: "web-02", title: "A second event" } });
  await app.engine.idle();
  const delivered = fired.json;
  let run = null;
  for (let i = 0; i < 80 && !(run && run.status === "failed"); i++) {
    await page.waitForTimeout(150);
    for (const id of delivered.runs || []) { const one = (await call(alex, "GET", "/api/runs/" + id)).json; if (one.workflow_id === "wf-uses" || /EDR_TOKEN/.test(one.error || "")) run = one; }
  }
  check("a real run outside the limit fails, naming the secret and the workflow", on.status === 200 && !!run && run.status === "failed" && /secret EDR_TOKEN is not available to workflow wf-uses/.test(run.error || ""), JSON.stringify({ on: on.status, delivered, run: run && [run.status, run.error] }).slice(0, 500));
  const toastSeen = await page.getByText(/Secret EDR_TOKEN refused to/).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
  check("the console says the refusal while a person is on another screen", toastSeen);
  if (toastSeen) await page.screenshot({ path: join(OUT, "refused-toast-1280.png") });
  if (run) {
    await page.goto(admin.url + "/#/runs/" + run.id); await page.reload();
    await page.getByText(/EDR_TOKEN is not available/).first().waitFor({ timeout: 8000 }).catch(() => {});
    const runPage = await text("main, #view");
    check("the failed run's page says which secret and which workflow", /secret EDR_TOKEN is not available to workflow wf-uses/.test(runPage), runPage.slice(0, 600));
    check("the failed step says the limit is the cause and where to change it, not the field names", /limit on the secret EDR_TOKEN does not include this workflow.*Settings, Secrets, Limit/.test(runPage) && !/field names|template or condition error/.test(runPage), runPage.slice(0, 900));
    await page.screenshot({ path: join(OUT, "refused-run-1280.png"), fullPage: true });
  }
  await page.goto(admin.url + "/#/settings"); await page.reload();
  await page.locator("li[data-secret=EDR_TOKEN]").getByRole("button").click();
  await dialog.waitFor();
  const sourceBox = dialog.locator('[data-limit="source:' + source.json.id + '"]');
  const withSource = await text("[data-testid=limit-breaks]");
  check("the poll source is offered, unticked under this limit, and named", (await sourceBox.count()) === 1 && !(await sourceBox.isChecked()) && /does not name them: .*Polls the EDR/.test(withSource), withSource);
  await sourceBox.check();
  await dialog.getByTestId("limit-save").click();
  await dialog.waitFor({ state: "detached", timeout: 8000 });
  await page.locator("li[data-secret=EDR_TOKEN] [data-testid=limit-summary]").getByText(/Polls the EDR/).waitFor({ timeout: 8000 }).catch(() => {});
  const both = await text("li[data-secret=EDR_TOKEN] [data-testid=limit-summary]");
  check("a limit naming a source lists it by its name", both === "Only: Writes a log line, Polls the EDR.", both);
  await call(alex, "PATCH", "/api/workflows/wf-uses", { enabled: false });
  await page.locator("li[data-secret=EDR_TOKEN]").getByRole("button").click();
  await dialog.waitFor();
  await dialog.getByTestId("limit-clear").click();
  await dialog.waitFor({ state: "detached", timeout: 8000 });
  await page.locator("li[data-secret=EDR_TOKEN]").getByText("no limit").waitFor({ timeout: 8000 });
  check("removing the limit removes it on the server", app.secrets.vault.list().find((r) => r.name === "EDR_TOKEN").scopes === null);

  // 7b. a secret a shipped pack reads: the pack is offered, and a pack step is let in by the pack OR its workflow
  app.secrets.set("FALCON_CLIENT_SECRET", "made-up-pack-secret");
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.goto(admin.url + "/#/settings"); await page.reload();
  await page.locator("li[data-secret=FALCON_CLIENT_SECRET]").getByRole("button").click();
  const packDialog = page.getByRole("dialog", { name: "Limit FALCON_CLIENT_SECRET" });
  await packDialog.waitFor();
  const packBox = packDialog.locator("[data-limit=crowdstrike]");
  check("the pack that reads the secret is offered and ticked", (await packBox.count()) === 1 && (await packBox.isChecked()));
  await packBox.uncheck();
  const packWarn = await text("[data-testid=limit-breaks]");
  check("leaving the pack out says its actions still work in a ticked workflow", /not ticked: .*Their actions can then use it only inside a workflow that is ticked/.test(packWarn), packWarn);
  await packBox.check();
  await packDialog.getByTestId("limit-save").click();
  await packDialog.waitFor({ state: "detached", timeout: 8000 });
  const packScopes = app.secrets.vault.list().find((r) => r.name === "FALCON_CLIENT_SECRET").scopes;
  const may = (consumer) => { try { return !!app.secrets.get("FALCON_CLIENT_SECRET", consumer); } catch { return false; } };
  check("limited to the pack: the pack's step may use it in any workflow, a workflow's own step may not", JSON.stringify(packScopes) === JSON.stringify({ packs: ["crowdstrike"] }) && may({ pack: "crowdstrike", workflow: "wf-other" }) && !may({ workflow: "wf-other" }), JSON.stringify(packScopes));
  await call(alex, "POST", "/api/secrets/FALCON_CLIENT_SECRET/scopes", { workflows: ["wf-other"] });
  check("limited to a workflow only: a pack step in that workflow may still use it, one elsewhere may not", may({ pack: "crowdstrike", workflow: "wf-other" }) && !may({ pack: "crowdstrike", workflow: "wf-uses" }));

  // 8. removing a fact takes its note away
  await page.getByRole("button", { name: "Remove: backup-01 is a backup server" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await page.getByText("Nothing confirmed yet").waitFor({ timeout: 8000 });
  check("a removed fact leaves no note", (await call(alex, "GET", "/api/events/" + eventId)).json.memory.length === 0);

  await page.goto(admin.url + "/#/audit"); await page.reload();
  await page.locator("tbody tr").first().waitFor({ timeout: 8000 });
  const log = await text("tbody");
  check("the audit view says the confirm, the limit, the refusal and the removal in words", ["alex confirmed what backup-01 is: backup server", "alex limited secret EDR_TOKEN to 1 workflow or source", "Secret EDR_TOKEN refused to wf-other", "alex removed the limit on secret EDR_TOKEN", "alex removed what was confirmed about backup-01: backup server"].every((w) => log.includes(w) || log.includes(w.replace("wf-other", "Writes a log line"))), log.slice(0, 900));
  check("the audit chain verifies", app.audit.verify().ok === true);
  // hundreds of facts: a few are shown, the rest are found, and what is under the card stays within reach
  const made = [];
  for (let i = 0; i < 300; i++) made.push((await call(alex, "POST", "/api/memory", { subject: "host", value: "node-" + String(i).padStart(3, "0"), role: "backup-server" })).status);
  check("300 facts confirmed", made.every((x) => x === 201), JSON.stringify([...new Set(made)]));
  const started = Date.now();
  await page.goto(admin.url + "/#/settings"); await page.reload();
  await page.locator("#mem-find").waitFor({ timeout: 8000 }).catch(() => {});
  const facts = page.locator("[data-testid=memory-list] > li");
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  check("with 300 facts the card shows 8 and says so", (await facts.count()) === 8 && /Showing 8 of 300, newest first\./.test(await text("[data-testid=memory-count]")) && tall < 4000, JSON.stringify({ rows: await facts.count(), tall, ms: Date.now() - started }));
  await page.locator("#mem-find").fill("node-007");
  check("typing a name finds it, and the show-all button goes away", (await facts.count()) === 1 && /node-007/.test(await text("[data-testid=memory-list]")) && /1 of 300 match\./.test(await text("[data-testid=memory-count]")) && !(await page.getByTestId("memory-all").isVisible()), await text("[data-testid=memory-count]"));
  // a redraw of the page keeps what was typed
  await page.evaluate(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
  await page.waitForTimeout(1200);
  check("a redraw keeps the search", (await page.locator("#mem-find").inputValue()) === "node-007" && (await facts.count()) === 1);
  await page.locator("#mem-find").fill("zzz");
  check("a search with no match says so", (await facts.count()) === 0 && /None of the 300 matches\./.test(await text("[data-testid=memory-count]")));
  await page.locator("#mem-find").fill("");
  await page.getByTestId("memory-all").click();
  check("show all shows all of them", (await facts.count()) === 300 && /All 300, newest first\./.test(await text("[data-testid=memory-count]")), String(await facts.count()));
  await page.getByTestId("memory-all").click();
  await look("settings-many-facts");

  // a decoy that something reaches for: said at once, on whatever screen a person is on, and a case is there
  app.secrets.set("OLD_ADMIN_KEY", "made-up-decoy-value");
  const marked = await call(alex, "POST", "/api/secrets/OLD_ADMIN_KEY/canary", {});
  const bait = await call(alex, "POST", "/api/workflows", { id: "wf-bait", name: "Reads the old key", trigger: { hook: hook.id, when: "event.body.host == 'bait'" }, steps: [{ id: "use", type: "http", method: "GET", url: "https://edr.example.com/x", headers: { authorization: "Bearer {{ secrets.OLD_ADMIN_KEY }}" } }] });
  // limit it to nothing that runs, so the reach is refused and no request leaves this walk
  await call(alex, "POST", "/api/secrets/OLD_ADMIN_KEY/scopes", { workflows: ["wf-other"] });
  await call(alex, "PATCH", "/api/workflows/wf-bait", { enabled: true });
  await page.goto(admin.url + "/#/runs"); await page.reload();
  await page.waitForTimeout(3000);
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "bait" } });
  await app.engine.idle();
  const alarm = page.locator("#toasts").getByText(/Decoy secret OLD_ADMIN_KEY was reached for by/).first();
  const alarmed = await alarm.waitFor({ timeout: 8000 }).then(() => true, () => false);
  if (alarmed) await page.screenshot({ path: join(OUT, "decoy-toast-1280.png") });
  const opened = (await call(alex, "GET", "/api/cases?limit=50")).json;
  check("a decoy secret reached for raises its own alert on screen, and a case is open", marked.status < 300 && bait.status === 201 && alarmed && opened.some((c) => /decoy|canary/i.test(c.title + c.tags_json)), JSON.stringify({ marked: marked.status, bait: bait.status, alarmed, cases: opened.map((c) => c.title) }).slice(0, 600));
  // a burst: six at once. Each alarm keeps its own box and counts; none of them is pushed off by another
  await page.waitForTimeout(5600); // the first alarms have gone
  for (let i = 0; i < 6; i++) await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "bait", n: i } });
  await app.engine.idle();
  await page.locator("#toasts").getByText("Run failed (6)").waitFor({ timeout: 8000 }).catch(() => {});
  const titles = await page.locator("#toasts .toast b").allInnerTexts();
  const plain = titles.map((x) => x.replace(/ \(\d+\)$/, ""));
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(OUT, "burst-toasts-1280.png") });
  check("six trips at once: one box per kind of alarm, each counting six, the decoy among them", new Set(plain).size === plain.length && titles.includes("Decoy secret used (6)") && titles.includes("Run failed (6)") && titles.includes("Secret refused (6)"), JSON.stringify(titles));
  await call(alex, "PATCH", "/api/workflows/wf-bait", { enabled: false });

  // a title too long for the service: the approval card says it will be cut, before the buttons (nothing is approved here)
  app.secrets.set("PAGERDUTY_ROUTING_KEY", "made-up-routing-key");
  const longPage = await call(alex, "POST", "/api/workflows", { id: "wf-long", name: "Pages with a long title", trigger: { hook: hook.id, when: "event.body.host == 'long'" }, steps: [{ id: "ask", type: "approval", message: "Page the on-call?", form: { type: "object", properties: { urgency: { type: "string", enum: ["now", "morning"], default: "now" }, reason: { type: "string", maxLength: 100 }, quiet: { type: "boolean" } } } }, { id: "page", type: "action", action: "pagerduty.trigger", input: { summary: "{{ event.body.title }}", source: "walk", severity: "info", dedup_key: "walk-1" } }] });
  const longOn = await call(alex, "PATCH", "/api/workflows/wf-long", { enabled: true });
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "long", title: "A very long alert title. ".repeat(70) } });
  await app.engine.idle();
  await page.goto(admin.url + "/#/approvals"); await page.reload();
  const cutNote = page.getByTestId("approval-cut");
  await cutNote.waitFor({ timeout: 8000 }).catch(() => {});
  const cutText = await text("[data-testid=approval-cut]");
  const above = await page.evaluate(() => { const n = document.querySelector("[data-testid=approval-cut]"), b = document.querySelector(".approval .btn.ok"); return !!n && !!b && !n.closest("details") && !!(n.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); });
  check("the approval card says which field will be cut, outside the folded list and before the Approve button", longPage.status === 201 && longOn.status === 200 && /Cut to fit the service's length limit: summary \(pagerduty\.trigger, step page\)\. If you approve, the cut text is what is sent/.test(cutText) && above, JSON.stringify([longPage.status, longOn.status, longOn.json]).slice(0, 300) + " " + cutText);
  await look("approval-cut");
  await page.getByTestId("explain-approval").first().click();
  await page.getByTestId("ana-walk").waitFor({ timeout: 8000 }).catch(() => {});
  let anaSaid = "";
  for (let i = 0; i < 6; i++) {
    anaSaid += " " + await text("[data-testid=ana-walk]");
    const onward = page.getByTestId("ana-walk").getByRole("button", { name: /Next/ });
    if (!(await onward.count()) || !(await onward.first().isEnabled())) break;
    await onward.first().click(); await page.waitForTimeout(250);
  }
  check("ANA's explanation of the approval says the cut under what to check", /Cut to fit the service's length limit: summary/.test(anaSaid), anaSaid.slice(0, 900));
  await page.keyboard.press("Escape");
  // a person part-way through a decision: another event arrives, the page redraws, and nothing they chose may change
  await page.reload();
  await page.locator(".approval").first().waitFor({ timeout: 8000 });
  await page.waitForTimeout(3000);
  const card = page.locator(".approval").first();
  await card.getByLabel("urgency").selectOption("morning");
  await card.getByLabel("quiet").check();
  await card.getByLabel("reason").fill("waiting for the owner");
  await card.getByTestId("preview-requests").locator("summary").click();
  await card.getByLabel("Note").click();
  await page.keyboard.type("checked with the ");
  const feedBefore = await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => r.name.includes("/api/approvals?status=pending")).length);
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "unrelated", title: "Something else arrived" } });
  await app.engine.idle();
  await page.waitForTimeout(4000);
  const redrawn = (await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => r.name.includes("/api/approvals?status=pending")).length)) > feedBefore;
  await page.keyboard.type("on-call lead");
  const kept = { urgency: await card.getByLabel("urgency").inputValue(), quiet: await card.getByLabel("quiet").isChecked(), reason: await card.getByLabel("reason").inputValue(), note: await card.getByLabel("Note").inputValue(), open: await card.getByTestId("preview-requests").evaluate((n) => n.open) };
  check("another event redraws the approvals page and what a person chose and typed there is all still theirs", redrawn && kept.urgency === "morning" && kept.quiet && kept.reason === "waiting for the owner" && kept.note === "checked with the on-call lead" && kept.open, JSON.stringify({ redrawn, ...kept }));
  // a second approval arrives: it is shown, and the first card keeps its place's values
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "long", title: "A second long one. ".repeat(70) } });
  await app.engine.idle();
  await page.waitForFunction(() => document.querySelectorAll(".approval").length === 2, null, { timeout: 8000 }).catch(() => {});
  const values = await page.locator(".approval").evaluateAll((all) => all.map((n) => [n.querySelector("input[aria-label=Note]").value, n.querySelector("select").value]));
  const hints = await page.locator(".approval kbd:visible").count();
  check("a new approval appears beside it, the typed one keeps its values, the new one has the defaults, and only the first shows the keys", values.length === 2 && values.filter((v) => v[0] === "checked with the on-call lead" && v[1] === "morning").length === 1 && values.filter((v) => v[0] === "" && v[1] === "now").length === 1 && hints === 2, JSON.stringify({ values, hints }));
  // one of them is approved (the call goes to this walk's own stand-in): the run page says what was cut from what was sent
  const first = (await call(alex, "GET", "/api/approvals?status=pending")).json[0];
  const decided = await call(alex, "POST", "/api/approvals/" + first.id, { decision: "approved" });
  await app.engine.idle();
  await page.goto(admin.url + "/#/runs/" + first.run_id); await page.reload();
  await page.getByTestId("step-clipped").first().waitFor({ timeout: 8000 }).catch(() => {});
  const ranNote = await text("[data-testid=step-clipped]");
  check("the run page says which field was cut in what was sent", decided.status < 300 && /Cut to fit the service's length limit: summary [(]pagerduty[.]trigger[)][.]/.test(ranNote) && /was not sent/.test(ranNote), decided.status + " " + ranNote);
  await look("run-cut-note");
  // a run's brief covers the runs that opened or joined a case, so these workflows open one themselves
  const briefOf = async (runId) => {
    const caseId = app.db.prepare("SELECT id FROM cases WHERE run_id=?").get(runId)?.id;
    await page.goto(admin.url + "/#/cases/" + caseId); await page.reload();
    await page.locator("#case-brief").click();
    await page.getByTestId("brief").waitFor({ timeout: 8000 }).catch(() => {});
    return (await page.getByTestId("brief").innerText().catch(() => "")).replace(/\s+/g, " ");
  };
  // Slack's acceptance rule is ok == true; this stand-in answers {}
  app.secrets.set("SLACK_BOT_TOKEN", "made-up-slack-token");
  const sayWf = await call(alex, "POST", "/api/workflows", { id: "wf-say", name: "Tells the channel", trigger: { hook: hook.id, when: "event.body.host == 'say'" }, steps: [{ id: "open", type: "case", title: "Needs the channel", severity: "high" }, { id: "post", type: "action", action: "slack.post_message", input: { channel: "C0WALK", text: "{{ event.body.title }}" } }] });
  const sayOn = await call(alex, "PATCH", "/api/workflows/wf-say", { enabled: true });
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "say", title: "A very long message to the channel. ".repeat(1500) } });
  await app.engine.idle();
  const said = app.db.prepare("SELECT id, status FROM runs WHERE workflow_id='wf-say'").get();
  await page.goto(admin.url + "/#/runs/" + said?.id); await page.reload();
  await page.getByTestId("step-unconfirmed").waitFor({ timeout: 8000 }).catch(() => {});
  const why1 = await text("[data-testid=run-why]");
  await page.locator("[data-testid=run-explain] summary").click();
  const how1 = await text("[data-testid=run-explain]");
  check("the run's Why box does not read as a plain success when the reply did not confirm the call", sayWf.status === 201 && sayOn.status === 200 && said?.status === "succeeded" && /Succeeded: .*Not confirmed by the reply: "post"[.]/.test(why1), JSON.stringify([sayWf.json, sayOn.status, said]).slice(0, 300) + " " + why1);
  check("How we know says which call was not confirmed, what was cut, and what to check", /The reply to slack[.]post_message does not show that the service accepted the change[.] Cut to fit the service's length limit: text [(]slack[.]post_message[)]/.test(how1) && /Check in the other system whether slack[.]post_message happened [(]step "post"[)]/.test(how1), how1);
  const toneOf = () => page.getByTestId("run-why").getAttribute("class");
  const noUndo1 = await text("[data-testid=no-undo], #view");
  check("the Why box is amber, not green, and the no-undo line does not say the unconfirmed call changed anything", (await toneOf()) === "warnline" && /changed or may have changed: "post" [(]slack[.]post_message: the reply did not confirm it[)]/.test(noUndo1), (await toneOf()) + " " + noUndo1.slice(0, 600));
  await look("run-explain-unconfirmed");
  await page.locator("#ana-btn").click();
  await page.getByTestId("ana").getByText("The run you are looking at").waitFor({ timeout: 8000 }).catch(() => {});
  const anaRun = await text("[data-testid=ana]");
  check("ANA on that run does not call the step plainly succeeded", /post: succeeded; but the reply to slack[.]post_message does not confirm it[.] Check in the other system; text was cut/.test(anaRun), anaRun.slice(0, 900));
  await page.keyboard.press("Escape");
  const brief1 = await briefOf(said?.id);
  check("the handover brief lists the unconfirmed call as an open question", /the reply to slack[.]post_message does not show that the service accepted the change [(]run run_[a-f0-9]+, step "post"[)]: check in the other system/.test(brief1), brief1.slice(0, 1500));
  await page.waitForTimeout(900); // axe reads colours: let the dialog finish fading in
  const badBrief = await axe();
  await page.screenshot({ path: join(OUT, "brief-unconfirmed-1280.png") });
  check("the brief dialog: axe 0", badBrief.length === 0, badBrief.join(" | "));
  await page.keyboard.press("Escape");
  // nobody opens a run that reads "succeeded": Home, the Runs list and ANA have to say which one to look at
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.getByTestId("unsure-home").waitFor({ timeout: 8000 }).catch(() => {});
  const unsureHome = await text("[data-testid=unsure-home]");
  check("Home says a run has a change that was not confirmed, though it succeeded", /1 run with a change that was not confirmed.*check in the other system.*Tells the channel, succeeded/.test(unsureHome), unsureHome);
  await look("home-unconfirmed");
  await page.goto(admin.url + "/#/runs"); await page.reload();
  await page.locator("#view tbody tr").first().waitFor({ timeout: 8000 }).catch(() => {});
  const rowsBefore = await page.locator("#view tbody tr").allInnerTexts();
  const markedRows = rowsBefore.filter((r) => /not confirmed/i.test(r));
  check("in the Runs list only that run is marked", rowsBefore.length > 1 && markedRows.length === 1 && /Tells the channel/.test(markedRows[0]) && /succeeded/i.test(markedRows[0]), JSON.stringify(rowsBefore).slice(0, 700));
  await look("runs-list-unconfirmed");
  await page.goto(admin.url + "/#/briefing"); await page.reload();
  await page.getByTestId("brief-needs").waitFor({ timeout: 8000 }).catch(() => {});
  const saidEvent = app.db.prepare("SELECT event_id FROM runs WHERE workflow_id='wf-say'").get()?.event_id;
  const marks = await page.getByTestId("brief-unconfirmed").evaluateAll((all) => all.map((n) => { const li = n.closest("li"); return li.dataset.briefRow || li.dataset.firstRow; }));
  check("the briefing labels the row whose run did not confirm a change, and no other", marks.length >= 1 && marks.every((id) => id === saidEvent), JSON.stringify([marks, saidEvent]));
  await look("briefing-unconfirmed");
  const doubtEvent = app.db.prepare("SELECT event_id FROM runs WHERE workflow_id='wf-say'").get()?.event_id;
  await page.goto(admin.url + "/#/events/" + doubtEvent); await page.reload();
  await page.getByTestId("outputs").waitFor({ timeout: 8000 }).catch(() => {});
  const actionLine = await text("[data-output=action]");
  const drawerRuns = await text(".drawer .list");
  check("the opened event says a run on it has a change that was not confirmed, on its Action line and on the run", /Action not confirmed.*a reply did not confirm a change: check in the other system/i.test(actionLine) && /succeeded.*not confirmed/i.test(drawerRuns), actionLine + " || " + drawerRuns);
  await page.getByTestId("explain-event").click();
  await page.getByTestId("ana-walk").waitFor({ timeout: 8000 }).catch(() => {});
  const eventAna = await text("[data-testid=ana-walk]");
  check("ANA's account of the event says the same", /ran on it: succeeded[.] A reply in that run did not confirm a change/.test(eventAna), eventAna.slice(0, 900));
  await page.waitForTimeout(900);
  const drawerBad = await axe();
  await page.screenshot({ path: join(OUT, "event-unconfirmed-1280.png") });
  check("the opened event with an unconfirmed run: axe 0", drawerBad.length === 0, drawerBad.join(" | "));
  await page.goto(admin.url + "/#/runs"); await page.reload();
  await page.locator("#view tbody tr").first().waitFor({ timeout: 8000 }).catch(() => {});
  await page.setViewportSize({ width: 375, height: 860 });
  const nameLink = page.locator("#view tbody a[data-run]").first();
  const box = await nameLink.boundingBox();
  const target = await nameLink.getAttribute("data-run");
  await nameLink.click();
  await page.getByTestId("run-why").waitFor({ timeout: 8000 }).catch(() => {});
  check("on a phone the way into a run is on screen, and it opens that run", !!box && box.x >= 0 && box.x + box.width <= 375 && page.url().endsWith("/runs/" + target), JSON.stringify([box, target, page.url()]));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto(admin.url + "/#/runs"); await page.reload();
  await page.locator("#view tbody tr").first().waitFor({ timeout: 8000 }).catch(() => {});
  await page.getByRole("button", { name: "Not confirmed", exact: true }).click();
  await page.getByTestId("unsure-scope").waitFor({ timeout: 8000 }).catch(() => {});
  const onlyRows = await page.locator("#view tbody tr").allInnerTexts();
  const scopeSaid = await text("[data-testid=unsure-scope]");
  check("the Not confirmed filter lists only it and says what is not marked", onlyRows.length === 1 && /Tells the channel/.test(onlyRows[0]) && /plain web request.*are not marked.*A run a person recorded as checked also says "checked"/.test(scopeSaid), JSON.stringify(onlyRows) + " " + scopeSaid);
  await look("runs-filter-unconfirmed");
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.locator("#ana-btn").click();
  await page.getByTestId("ana").getByRole("button", { name: /What is SANTO doing/i }).click({ timeout: 8000 }).catch(() => {});
  await page.getByTestId("ana").getByText("did not confirm a change").first().waitFor({ timeout: 8000 }).catch(() => {});
  const anaDoing = await text("[data-testid=ana]");
  check("ANA's account of what SANTO is doing says one of the successes was not confirmed", /In 1 of those, whatever the status says, a reply did not confirm a change/.test(anaDoing), anaDoing.slice(0, 900));
  await page.keyboard.press("Escape");

  // "I checked": the person records it on the run, and the places that asked for a check stop asking for this run
  await page.goto(admin.url + "/#/runs/" + said?.id); await page.reload();
  await page.getByTestId("run-check").waitFor({ timeout: 8000 }).catch(() => {});
  await look("run-offers-check");
  await page.getByTestId("run-check").click();
  const checkDialog = page.getByRole("dialog", { name: "Record that you checked" });
  await checkDialog.waitFor({ timeout: 8000 }).catch(() => {});
  const checkSaid = await text("[role=dialog]");
  check("the dialog says SANTO looks nowhere, what changes, that it cannot be taken back and where the note goes", /SANTO does not look there, and this sends nothing and runs nothing.*leaves Home's note about changes that were not confirmed.*cannot be taken back.*do not put a password or a key/.test(checkSaid), checkSaid);
  await page.locator("#check-note").fill("Seen in the channel: the message is there.");
  await page.waitForTimeout(900);
  await look("check-dialog");
  const typed = await page.locator("#check-note").inputValue();
  await page.getByTestId("check-send").click();
  await page.getByTestId("run-checked").waitFor({ timeout: 8000 }).catch(() => {});
  const checkedSaid = await text("[data-testid=run-checked]");
  const stored = app.db.prepare("SELECT checked_by, unconfirmed FROM runs WHERE id=?").get(said?.id);
  check("recording it from the run page stores the person and keeps the mark, and the page says whose word it is", typed.startsWith("Seen in the channel") && stored?.checked_by === "alex" && stored?.unconfirmed === 1 && /alex recorded on .* that they checked the other system[.] That is their word/.test(checkedSaid) && (await page.getByTestId("run-check").count()) === 0 && !/Check in the other system whether/.test(await text("[data-testid=step-unconfirmed]")), JSON.stringify(stored) + " " + checkedSaid);
  await look("run-checked");
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.locator(".statline").waitFor({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(600);
  check("Home's note about changes not confirmed is gone once the only such run is checked", (await page.getByTestId("unsure-home").count()) === 0 && !/change not confirmed/.test(await text("[data-testid=home-needs]")), await text("#view"));
  await page.goto(admin.url + "/#/briefing"); await page.reload();
  await page.getByTestId("brief-needs").waitFor({ timeout: 8000 }).catch(() => {});
  check("the briefing no longer labels it", (await page.getByTestId("brief-unconfirmed").count()) === 0);
  await page.goto(admin.url + "/#/runs"); await page.reload();
  await page.locator("#view tbody tr").first().waitFor({ timeout: 8000 }).catch(() => {});
  const checkedRows = (await page.locator("#view tbody tr").allInnerTexts()).filter((r) => /Tells the channel/.test(r));
  check("the Runs list marks it as not confirmed and checked", checkedRows.length === 1 && /not confirmed/i.test(checkedRows[0]) && /(^|\s)checked(\s|$)/i.test(checkedRows[0]), JSON.stringify(checkedRows));
  await look("runs-list-checked");
  await page.goto(admin.url + "/#/audit"); await page.reload();
  await page.locator("tbody tr").first().waitFor({ timeout: 8000 });
  check("the activity words say who recorded the check, with the note", /alex recorded that they checked the other system for a run: Seen in the channel: the message is there[.]/.test(await text("tbody")), (await text("tbody")).slice(0, 700));

  // a loop of 25 long posts: each mark is said once, and "at least 20" because the record lists only the first 20
  const manyWf = await call(alex, "POST", "/api/workflows", { id: "wf-many", name: "Tells many channels", trigger: { hook: hook.id, when: "event.body.host == 'many'" }, steps: [{ id: "each", type: "foreach", items: "{{ event.body.items }}", do: { id: "one", type: "action", action: "slack.post_message", input: { channel: "C0WALK", text: "{{ event.body.title }}" } } }] });
  const manyOn = await call(alex, "PATCH", "/api/workflows/wf-many", { enabled: true });
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "many", title: "x".repeat(5000), items: Array.from({ length: 25 }, (_, i) => i) } });
  await app.engine.idle();
  const many = app.db.prepare("SELECT id, status FROM runs WHERE workflow_id='wf-many'").get();
  await page.goto(admin.url + "/#/runs/" + many?.id); await page.reload();
  await page.getByTestId("step-unconfirmed").waitFor({ timeout: 8000 }).catch(() => {});
  const manyUnsure = await text("[data-testid=step-unconfirmed]"), manyCut = await text("[data-testid=step-clipped]");
  check("a loop names a repeated call once and does not understate how many", manyOn.status === 200 && /The reply to slack[.]post_message [(]at least 20 calls[)] does not show/.test(manyUnsure) && /limit: text [(]slack[.]post_message[)] in at least 20 calls[.]/.test(manyCut) && (await toneOf()) === "warnline", JSON.stringify([manyWf.status, many]) + " | " + manyUnsure.slice(0, 600) + " | " + manyCut.slice(0, 600));
  await call(alex, "PATCH", "/api/workflows/wf-many", { enabled: false });
  for (const one of (await call(alex, "GET", "/api/approvals?status=pending")).json) await call(alex, "POST", "/api/approvals/" + one.id, { decision: "rejected" });
  await call(alex, "PATCH", "/api/workflows/wf-long", { enabled: false });

  // a number too long to carry exactly: the approval card refuses it before sending, and so does the table row form
  const acctWf = await call(alex, "POST", "/api/workflows", { id: "wf-acct", name: "Asks for an account", trigger: { hook: hook.id, when: "event.body.host == 'acct'" }, steps: [{ id: "ask", type: "approval", message: "Which account?", form: { type: "object", required: ["account"], properties: { account: { type: "integer" } } } }] });
  await call(alex, "PATCH", "/api/workflows/wf-acct", { enabled: true });
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "acct" } });
  await app.engine.idle();
  await page.goto(admin.url + "/#/approvals"); await page.reload();
  const acctCard = page.locator(".approval").filter({ hasText: "Which account?" });
  await acctCard.waitFor({ timeout: 8000 }).catch(() => {});
  await acctCard.getByLabel("account (required)").fill("12345678901234567891");
  await acctCard.locator(".btn.ok").click();
  await page.waitForTimeout(600);
  const refusedSaid = (await acctCard.locator(".errlist").innerText().catch(() => "")).replace(/\s+/g, " ");
  const stillPending = app.db.prepare("SELECT a.status AS status FROM approvals a JOIN runs r ON r.id=a.run_id WHERE r.workflow_id='wf-acct'").get()?.status;
  check("a number too long to carry exactly is refused on the approval card and nothing is decided", acctWf.status === 201 && /12345678901234567891 has more digits than a number field can carry exactly, so nothing was sent/.test(refusedSaid) && stillPending === "pending", JSON.stringify([acctWf.status, stillPending]) + " " + refusedSaid);
  await look("approval-long-number");
  for (const one of (await call(alex, "GET", "/api/approvals?status=pending")).json) await call(alex, "POST", "/api/approvals/" + one.id, { decision: "rejected" });
  await call(alex, "PATCH", "/api/workflows/wf-acct", { enabled: false });
  const tableMade = await call(alex, "POST", "/api/tables", { name: "watch" });
  await page.goto(admin.url + "/#/tables"); await page.reload();
  await page.locator("#tr-key").first().waitFor({ timeout: 8000 }).catch(() => {});
  await page.locator("#tr-key").first().fill("acct"); await page.locator("#tr-val").first().fill("12345678901234567891");
  await page.locator("[data-table=watch] button[type=submit]").click();
  await page.locator("[data-table=watch] tr[data-key=acct]").waitFor({ timeout: 8000 }).catch(() => {});
  const rowSaid = await text("[data-table=watch] tr[data-key=acct]");
  check("a long number typed as a table value is kept digit for digit", /12345678901234567891/.test(rowSaid), JSON.stringify(tableMade).slice(0, 200) + " " + rowSaid);

  // a loop that fails on its second call keeps no record of the first: the page has to say it may have gone out
  const partWf = await call(alex, "POST", "/api/workflows", { id: "wf-part", name: "Fails partway", trigger: { hook: hook.id, when: "event.body.host == 'part'" }, steps: [{ id: "each", type: "foreach", items: "{{ event.body.items }}", do: { id: "one", type: "http", method: "POST", url: "https://edr.example.com/second-fails", body: {} } }] });
  await call(alex, "PATCH", "/api/workflows/wf-part", { enabled: true });
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "part", items: [1, 2] } });
  await app.engine.idle();
  const part = app.db.prepare("SELECT id, status FROM runs WHERE workflow_id='wf-part'").get();
  await page.goto(admin.url + "/#/runs/" + part?.id); await page.reload();
  await page.locator(".timeline .tl.failed").waitFor({ timeout: 8000 }).catch(() => {});
  const partSaid = await text(".timeline .tl.failed");
  check("a loop that failed partway says its earlier calls may have gone out and are not listed", partWf.status === 201 && part?.status === "failed" && boomCalls === 2 && /Calls it made before it failed may have reached the other system, and they are not listed here/.test(partSaid), JSON.stringify([partWf.status, part, boomCalls]) + " " + partSaid.slice(0, 600));
  check("its 500 is worded after the call in the loop, without advising it to go on past it", /item 1: The remote API answered 500[.] A server error does not show that nothing happened/.test(partSaid) && !/keep going on a non-2xx/.test(partSaid), partSaid.slice(0, 600));
  const partWhy = await text("[data-testid=run-why]");
  await page.locator("[data-testid=run-explain] summary").click().catch(() => {});
  const partHow = await text("[data-testid=run-explain]");
  check("the Why box and How we know say the loop's call may have taken effect", /Failed at "each".*item 1: got HTTP 500.*may have reached the other system/.test(partWhy) && /may still have taken effect|check there before you send it again/i.test(partHow), partWhy + " || " + partHow);
  await look("run-failed-partway");
  await call(alex, "PATCH", "/api/workflows/wf-part", { enabled: false });
  // the builder says when a typed number is too long for its field
  const ghWf = await call(alex, "POST", "/api/workflows", { id: "wf-gh", name: "Comments on an issue", trigger: { hook: hook.id, when: "event.body.host == 'gh'" }, steps: [{ id: "say", type: "action", action: "github.comment", input: { owner: "o", repo: "r", number: 7, body: "b" } }] });
  await page.goto(admin.url + "/#/workflows/wf-gh"); await page.reload();
  await page.locator("[data-step=say]").click({ timeout: 8000 }).catch(() => {});
  const numberBox = page.locator(".field", { has: page.getByTestId("too-long") }).filter({ hasText: /number/i }).locator("input").first();
  await numberBox.waitFor({ state: "attached", timeout: 8000 }).catch(() => {});
  const quietFirst = await page.locator("[data-testid=too-long]:visible").count();
  await numberBox.fill("12345678901234567891");
  const longSaid = await text("[data-testid=too-long]:visible");
  await look("builder-long-number");
  await numberBox.fill("8");
  check("the builder warns while a number too long for its field is typed, and only then", ghWf.status === 201 && quietFirst === 0 && /more digits than a number field can carry exactly.*stop at this step and send nothing/.test(longSaid) && (await page.locator("[data-testid=too-long]:visible").count()) === 0, JSON.stringify([ghWf.status, ghWf.json, quietFirst]).slice(0, 300) + " " + longSaid);

  // an approved loop whose request changes after its first call has gone out stops, and says so in words
  app.secrets.set("MIDKEY", "made-up-first-value-0001");
  const midWf = await call(alex, "POST", "/api/workflows", { id: "wf-mid", name: "Changes midway", trigger: { hook: hook.id, when: "event.body.host == 'mid'" }, steps: [{ id: "ask", type: "approval", message: "Send both?" }, { id: "each", type: "foreach", items: "{{ event.body.items }}", do: { id: "one", type: "http", method: "POST", url: "https://edr.example.com/rotate-midway", headers: { authorization: "Bearer {{ secrets.MIDKEY }}" }, body: {} } }] });
  await call(alex, "PATCH", "/api/workflows/wf-mid", { enabled: true });
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "mid", items: [1, 2] } });
  await app.engine.idle();
  const midRun = () => app.db.prepare("SELECT id, status, error FROM runs WHERE workflow_id='wf-mid'").get();
  const midAsk = app.db.prepare("SELECT id FROM approvals WHERE run_id=? AND status='pending'").get(midRun()?.id);
  await call(alex, "POST", "/api/approvals/" + midAsk?.id, { decision: "approved" });
  await app.engine.idle();
  await page.goto(admin.url + "/#/runs/" + midRun()?.id); await page.reload();
  await page.locator(".timeline .tl.failed").waitFor({ timeout: 8000 }).catch(() => {});
  const midSaid = await text(".timeline .tl.failed .why"), midWhy = await text("[data-testid=run-why]");
  check("a loop stopped because a request changed midway says so in words, on the step and in the Why box", midWf.status === 201 && midRun()?.status === "failed" && midCalls === 1 && /A request changed after it was approved.*Nothing more was sent.*would run the step from the start and send those calls twice.*Check there before anything is run again/.test(midSaid) && !/changed_midway/.test(midSaid + midWhy) && /a request changed after it was approved/.test(midWhy), JSON.stringify([midWf.status, midRun(), midCalls]) + " " + midSaid + " || " + midWhy);
  await look("run-changed-midway");
  await call(alex, "PATCH", "/api/workflows/wf-mid", { enabled: false });

  // the server's mark with no step that lists the call: the flag is set by hand here, since no walk of the engine leaves a run so
  const plainRun = app.db.prepare("SELECT id FROM runs WHERE workflow_id <> 'wf-say' AND status='succeeded' AND unconfirmed=0 LIMIT 1").get()?.id;
  app.db.prepare("UPDATE runs SET unconfirmed=1 WHERE id=?").run(plainRun);
  await page.goto(admin.url + "/#/runs/" + plainRun); await page.reload();
  await page.getByTestId("run-unlisted").waitFor({ timeout: 8000 }).catch(() => {});
  const unlisted = await text("[data-testid=run-unlisted]");
  const unlistedTone = await page.getByTestId("run-why").getAttribute("class");
  await page.locator("#ana-btn").click();
  await page.getByTestId("ana").getByText("The run you are looking at").waitFor({ timeout: 8000 }).catch(() => {});
  const unlistedAna = await text("[data-testid=ana]");
  check("a marked run whose steps list no call still says to check, on the page and in ANA, and its Why box is not green", /did not show that the service accepted a change, and no step below lists which call/.test(unlisted) && unlistedTone === "warnline" && /no step's record lists which call/.test(unlistedAna), unlistedTone + " " + unlisted + " || " + unlistedAna.slice(0, 700));
  await page.keyboard.press("Escape");
  await look("run-unlisted");
  app.db.prepare("UPDATE runs SET unconfirmed=0 WHERE id=?").run(plainRun);

  // a start condition that ignores capitals, as the shipped templates write it, is shown and edited as rows
  const caseWf = await call(alex, "POST", "/api/workflows", { id: "wf-anycase", name: "Ignores capitals", trigger: { hook: hook.id, when: "exists(event.body.user) && lower(event.body.result) == 'denied'" }, steps: [{ id: "note", type: "log", message: "seen" }] });
  await page.goto(admin.url + "/#/workflows/wf-anycase"); await page.reload();
  await page.getByLabel("Comparison").first().waitFor({ timeout: 8000 }).catch(() => {});
  const shownOps = await page.getByLabel("Comparison").evaluateAll((all) => all.map((n) => n.options[n.selectedIndex].text));
  const rawBox = await page.locator("#trig-raw").count();
  check("the builder shows an any-case condition as rows, not as a raw expression", caseWf.status === 201 && rawBox === 0 && shownOps.join() === "exists,is (any case)", JSON.stringify([caseWf.status, rawBox, shownOps]));
  await look("builder-any-case");
  await page.setViewportSize({ width: 375, height: 860 });
  await page.waitForTimeout(400);
  const widths = await page.getByLabel("Value").evaluateAll((all) => all.map((n) => Math.round(n.getBoundingClientRect().width)));
  check("on a phone the box for a condition's value is wide enough to read", widths.length === 2 && widths.every((w) => w >= 130), JSON.stringify(widths));
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.getByLabel("Value").nth(1).fill("ALLOWED");
  await page.locator("#wf-save").click();
  await page.waitForTimeout(900);
  if (await page.locator("[role=dialog]").count()) await page.locator("[role=dialog] .btn.primary, [role=dialog] .btn.danger").last().click().catch(() => {});
  await page.waitForTimeout(900);
  const savedWhen = JSON.parse(app.db.prepare("SELECT json FROM workflows WHERE id='wf-anycase'").get()?.json || "{}").trigger?.when;
  check("what is typed in capitals is saved so that it still matches", savedWhen === "exists(event.body.user) && lower(event.body.result) == 'allowed'", String(savedWhen) + " " + (await text("[role=dialog], #view")).slice(0, 300));
  await page.keyboard.press("Escape");
  await call(alex, "PATCH", "/api/workflows/wf-anycase", { enabled: false });

  // a restart in the middle of a step that acts: Home, the run page and the activity feed say a person has to check
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.locator(".statline").waitFor({ timeout: 8000 }).catch(() => {});
  check("with nothing cut off, Home says nothing about it", (await page.getByTestId("cut-off").count()) === 0);
  const cutWf = await call(alex, "POST", "/api/workflows", { id: "wf-isolate", name: "Isolates a host", trigger: { hook: hook.id, when: "event.body.host == 'cut'" }, steps: [{ id: "open", type: "case", title: "Host to isolate", severity: "high" }, { id: "isolate", type: "http", method: "POST", url: "https://edr.example.com/isolate", body: {} }] });
  const cutOn = await call(alex, "PATCH", "/api/workflows/wf-isolate", { enabled: true });
  const cutSent = (await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "cut" } })).json;
  await Promise.race([isolateReached, new Promise((r) => setTimeout(r, 8000))]);
  const recovered = app.engine.recover(); // what a start after a crash does with a run it finds inside such a step
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.getByTestId("cut-off").waitFor({ timeout: 8000 }).catch(() => {});
  const homeSaid = await text("[data-testid=cut-off]");
  check("Home says a run was cut off and that a person has to check the other system", cutWf.status === 201 && cutOn.status === 200 && recovered.interrupted.length === 1 && /1 run cut off by a restart/.test(homeSaid) && /may or may not have taken effect.*Check in the other system/.test(homeSaid) && /Isolates a host/.test(homeSaid), JSON.stringify([cutWf.status, cutOn.status, cutSent, recovered]).slice(0, 300) + " " + homeSaid);
  await look("home-cut-off");
  await page.getByTestId("cut-off").getByRole("link", { name: /Isolates a host/ }).click();
  await page.getByTestId("run-why").waitFor({ timeout: 8000 }).catch(() => {});
  const whySaid = await text("[data-testid=run-why]"), stepSaid = await text(".timeline .tl.interrupted");
  check("the run page says where it was cut off, in words, and marks the step as bad", /Cut off at step 2. SANTO stopped while this step was under way/.test(whySaid) && /did not try it again. Check in the other system/.test(stepSaid) && (await page.locator(".tl.interrupted .b.bad").count()) >= 1, whySaid + " || " + stepSaid);
  await look("run-cut-off");
  const cutRun = page.url().split("/runs/")[1];
  await page.locator("[data-testid=run-explain] summary").click();
  const how2 = await text("[data-testid=run-explain]");
  check("How we know names the cut-off step and says to check before running anything again", /"isolate" [(]http[)] was cut off: the server stopped while this step ran/.test(how2) && /Check whether "isolate" took effect, in the system it acts on, before you run any of this again/.test(how2), how2);
  const brief2 = await briefOf(cutRun);
  check("the handover brief of a case on the cut-off run says the run did not finish", /a run on this case did not finish/.test(brief2), brief2.slice(0, 1500));
  await page.keyboard.press("Escape");
  await page.goto(admin.url + "/#/audit"); await page.reload();
  await page.locator("tbody tr").first().waitFor({ timeout: 8000 });
  const cutLog = await text("tbody");
  check("the activity words for it say the same", /A restart cut a run off during step isolate. It may or may not have taken effect/.test(cutLog), cutLog.slice(0, 700));
  // the cut-off run is checked the same way, and leaves Home's note. Before the held request is released: this restart is
  // only simulated, and the first execution, which a real restart would have ended, would write over the cut-off run.
  await page.goto(admin.url + "/#/runs/" + cutRun); await page.reload();
  await page.getByTestId("run-check").click({ timeout: 8000 }).catch(() => {});
  const cutAsk = await text("[role=dialog]");
  await page.getByTestId("check-send").click({ timeout: 8000 }).catch(() => {});
  await page.getByTestId("run-checked").waitFor({ timeout: 8000 }).catch(() => {});
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.locator(".statline").waitFor({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(600);
  check("a cut-off run can be recorded as checked, its dialog says the failure stays, and Home's note leaves", /leaves Home's note about runs a restart cut off.*does not change how the run ended/.test(cutAsk) && app.db.prepare("SELECT checked_by FROM runs WHERE id=?").get(cutRun)?.checked_by === "alex" && (await page.getByTestId("cut-off").count()) === 0, cutAsk);
  isolateLetGo();
  await app.engine.idle();
  await call(alex, "PATCH", "/api/workflows/wf-isolate", { enabled: false });

  // what a person unfolded stays unfolded when something else is recorded: on Home, and on a run's steps
  const another = () => call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "unrelated", title: "One more" } });
  await page.goto(admin.url + "/#/home"); await page.reload();
  const activity = page.locator("details[data-fold='home:Recent activity']");
  await activity.waitFor({ timeout: 8000 });
  await page.waitForTimeout(3000);
  await activity.locator("summary").click();
  await activity.evaluate((n) => { n.dataset.first = "yes"; });
  await another(); await app.engine.idle();
  await page.waitForTimeout(4000);
  const home = await activity.evaluate((n) => ({ open: n.open, redrawn: n.dataset.first !== "yes" }));
  check("Home redraws and the fold a person opened is still open", home.open && home.redrawn, JSON.stringify(home));
  const done = app.db.prepare("SELECT run_id AS id FROM run_steps WHERE status='succeeded' AND input_json IS NOT NULL AND input_json<>'null' ORDER BY rowid DESC LIMIT 1").get();
  await page.goto(admin.url + "/#/runs/" + done.id); await page.reload();
  const input = page.locator(".timeline details.io").first();
  await input.waitFor({ timeout: 8000 });
  await page.waitForTimeout(3000);
  await input.locator("summary").click();
  await page.locator(".page-head").first().evaluate((n) => { n.dataset.first = "yes"; });
  await another(); await app.engine.idle();
  await page.waitForTimeout(4000);
  const runPageNow = { open: await input.evaluate((n) => n.open), redrawn: (await page.locator(".page-head[data-first=yes]").count()) === 0 };
  check("a run page redraws and the step's unfolded input is still open", runPageNow.open && runPageNow.redrawn, JSON.stringify(runPageNow));

  // a tool pointed at a hook and refused: the wizard, the hook page and the list say so, and not "nothing received"
  const ingress = await startIngress(app);
  try {
    const knock = async (id, headers = {}, body = '{"alert":"hello"}') => (await fetch(ingress.url + "/hook/" + id, { method: "POST", headers: { "content-type": "application/json", ...headers }, body })).status;
    await page.goto(admin.url + "/#/hooks"); await page.reload();
    await page.getByRole("button", { name: "Connect a tool" }).first().click();
    await page.getByRole("button", { name: "Simple token" }).click();
    await page.locator("#wz-name").fill("Knocks wrong");
    await page.getByRole("button", { name: "Create hook" }).click();
    await page.locator("[data-testid=listening]").waitFor();
    const made = app.db.prepare("SELECT id FROM hooks WHERE name='Knocks wrong'").get().id;
    const wizard = page.getByRole("dialog", { name: "Connect a tool" });
    const secret = /Bearer ([^'\s]+)/.exec(await wizard.locator("pre.code").nth(2).innerText())?.[1] ?? "";
    await page.waitForTimeout(3500);
    check("the wizard says nothing about refusals before there is one", (await wizard.getByTestId("refused").count()) === 0 && secret.length > 8);
    await wizard.locator("pre.code").nth(2).evaluate((n) => { n.dataset.kept = "yes"; });
    const turnedAway = await knock(made, { authorization: "Bearer not-the-token" });
    await wizard.getByTestId("refused").waitFor({ timeout: 8000 }).catch(() => {});
    const waiting = await text("[role=dialog] [data-testid=refused]");
    check("while the wizard waits it says the request was turned away, why, and what the tool must send", turnedAway === 401 && /1 request turned away since the server started/.test(waiting) && /did not carry this hook's token\. Set the tool to send an Authorization: Bearer header/.test(waiting) && !/not-the-token/.test(waiting), turnedAway + " " + waiting);
    check("the note arrives without redrawing the commands above it", (await wizard.locator("pre.code[data-kept=yes]").count()) === 1 && (await wizard.getByTestId("listening").count()) === 1);
    await look("wizard-turned-away");
    await knock(made);
    await wizard.getByText("2 requests turned away since the server started").waitFor({ timeout: 8000 }).catch(() => {});
    const second = await text("[role=dialog] [data-testid=refused]");
    check("the note follows the latest refusal", /2 requests turned away/.test(second) && /carried no authentication header/.test(second), second);
    await page.keyboard.press("Escape");
    await page.goto(admin.url + "/#/hooks/" + made); await page.reload();
    await page.getByTestId("refused").waitFor({ timeout: 8000 }).catch(() => {});
    const page1 = await text("main, #view");
    check("a hook with only refused requests does not say that nothing was received", /No event is stored\. Requests did reach this hook and were turned away/.test(page1) && !/Nothing received yet/.test(page1), page1.slice(0, 700));
    await look("hook-turned-away");
    await page.goto(admin.url + "/#/hooks"); await page.reload();
    await page.getByTestId("card-refused").first().waitFor({ timeout: 8000 }).catch(() => {});
    check("the hook list marks the hook, and only it", (await page.getByTestId("card-refused").count()) === 1 && (await text("[data-testid=card-refused]")) === "2 turned away", await text("[data-testid=card-refused]"));
    await look("hooks-turned-away");
    await page.waitForTimeout(20);
    const accepted = await knock(made, { authorization: "Bearer " + secret });
    await app.engine.idle();
    await page.goto(admin.url + "/#/hooks/" + made); await page.reload();
    await page.getByTestId("refused").waitFor({ timeout: 8000 }).catch(() => {});
    const after = await text("[data-testid=refused]");
    check("once an event is stored the note is history and says so", accepted === 202 && /An event has been stored since then\./.test(after) && (await page.locator(".warnline[data-testid=refused]").count()) === 0, accepted + " " + after);
    await look("hook-turned-away-before");
    // what is half typed on the hook page survives its redraws too
    await page.waitForTimeout(3000);
    await page.locator("#rd-path").fill("user.pass");
    await page.locator("#hf-title").fill("Report something");
    await page.getByRole("button", { name: "Add a field" }).click();
    const rowsBefore = await page.getByLabel(/^Field name [0-9]+$/).count();
    await page.getByLabel("Field name " + rowsBefore).fill("second_field");
    await knock(made, { authorization: "Bearer still-the-wrong-one" });
    await page.waitForTimeout(4000);
    const half = { path: await page.locator("#rd-path").inputValue(), title: await page.locator("#hf-title").inputValue(), rows: await page.getByLabel(/^Field name [0-9]+$/).count(), last: await page.getByLabel("Field name " + rowsBefore).inputValue().catch(() => ""), count: await text("[data-testid=refused]") };
    check("a refused request redraws the hook page, shows the new count, and keeps the half-written redaction path and form", /3 requests turned away/.test(half.count) && half.path === "user.pass" && half.title === "Report something" && half.rows === rowsBefore && half.last === "second_field", JSON.stringify(half));
    // a paused hook leaves no audit row for a refusal: the page still says it, by asking
    await call(alex, "PATCH", "/api/hooks/" + made, { enabled: false });
    await page.waitForTimeout(3000); // the pause itself is recorded and redraws the page; what comes after is not
    const rowsNow = () => app.db.prepare("SELECT COUNT(*) AS n FROM audit").get().n, before413 = rowsNow();
    const pausedKnock = await knock(made);
    await page.getByText("4 requests turned away since the server started").waitFor({ timeout: 12_000 }).catch(() => {});
    const pausedSaid = await text("[data-testid=refused]");
    check("a refusal that writes no audit row still shows on the open hook page, and the typed path is still there", pausedKnock === 404 && rowsNow() === before413 && /4 requests turned away.*answered 404. The hook was paused. Turn the hook on/.test(pausedSaid) && (await page.locator("#rd-path").inputValue()) === "user.pass", JSON.stringify([pausedKnock, rowsNow() - before413, pausedSaid]));
    await call(alex, "PATCH", "/api/hooks/" + made, { enabled: true });
    // a rotated secret is shown once, and the page redraws itself on every record: the rotation writes one
    await page.waitForTimeout(3000); // the live feed takes its starting point before anything new happens
    await page.getByRole("button", { name: "Rotate secret and get a signed command" }).click();
    const asking = page.getByRole("dialog", { name: "Rotate the secret" });
    await asking.waitFor({ timeout: 8000 });
    check("the rotate dialog says what happens to the old secret, and keeping it for 24 hours is the choice already made", /Keep the old one for 24 hours/.test(await asking.innerText()) && /If it may have leaked|may have leaked/.test(await asking.innerText()) && (await asking.locator("input[value='86400']").isChecked()) && !(await asking.locator("input[value='0']").isChecked()), await asking.innerText());
    await look("rotate-dialog");
    await asking.getByRole("button", { name: "Rotate", exact: true }).click();
    const onceBox = page.getByText("Copy this secret now");
    await onceBox.waitFor({ timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(4000);
    check("the rotated secret is still on screen after the redraw the rotation causes", (await onceBox.count()) === 1);
    const shown = (await onceBox.count()) ? await page.locator("[data-testid=rotated] pre.code").first().innerText().catch(() => "") : "";
    const stale = await knock(made, { authorization: "Bearer " + secret }); // the old secret: refused, and audited, so the page redraws again
    await page.waitForTimeout(4000);
    check("and after a sender is refused with the old one", (await onceBox.count()) === 1 && shown.length > 8 && (await page.locator("[data-testid=rotated] pre.code").first().innerText().catch(() => "")) === shown, stale + " " + shown.length);
    await page.goto(admin.url + "/#/hooks");
    await page.locator(".grid-cards").waitFor({ timeout: 8000 });
    await page.goto(admin.url + "/#/hooks/" + made);
    await page.getByRole("button", { name: "Rotate secret and get a signed command" }).waitFor({ timeout: 8000 });
    check("once the person leaves the page it is gone for good", (await onceBox.count()) === 0);
    check("kept for 24 hours: the old secret still got through, as the dialog said", stale === 202, String(stale));
    await page.getByRole("button", { name: "Rotate secret and get a signed command" }).click();
    await asking.waitFor({ timeout: 8000 });
    await asking.locator("input[value='0']").check();
    await asking.getByRole("button", { name: "Rotate", exact: true }).click();
    await onceBox.waitFor({ timeout: 8000 }).catch(() => {});
    const endedSaid = await text("[data-testid=old-secret]");
    const secondSecret = /Bearer ([^'\s]+)/.exec(await page.locator("[data-testid=rotated] pre.code").nth(1).innerText().catch(() => ""))?.[1] ?? "";
    const afterNow = [await knock(made, { authorization: "Bearer " + shown }), await knock(made, { authorization: "Bearer " + secret }), await knock(made, { authorization: "Bearer " + secondSecret })];
    check("stopped now: both earlier secrets are refused at once, the new one gets through, and the page says so", endedSaid === "The old secret is refused from now on." && secondSecret.length > 8 && JSON.stringify(afterNow) === "[401,401,202]", endedSaid + " " + JSON.stringify(afterNow) + " " + secondSecret.length);
    await app.engine.idle();
    await look("rotated-secret");
  } finally { await ingress.close(); }

  // a dry run names what it would cut, and says what its placeholder means
  const dryWf = await call(alex, "POST", "/api/workflows", { id: "wf-dryrun", name: "Pages after a lookup", trigger: { hook: hook.id, when: "event.body.host == 'dry'" }, steps: [{ id: "get", type: "http", method: "GET", url: "https://edr.example.com/lookup" }, { id: "page", type: "action", action: "pagerduty.trigger", input: { summary: "{{ event.body.title }}", source: "walk", severity: "info", dedup_key: "{{ steps.get.output.body.key }}" } }] });
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "dry", title: "A very long alert title. ".repeat(70) } });
  await app.engine.idle();
  await page.goto(admin.url + "/#/workflows/wf-dryrun"); await page.reload();
  await page.locator("#wf-dry").click();
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByTestId("dry-note").first().waitFor({ timeout: 8000 }).catch(() => {});
  const dryNotes = (await page.getByTestId("dry-note").allInnerTexts()).join(" | ").replace(/\s+/g, " ");
  check("a dry run says which field would be cut and what its placeholder means", dryWf.status === 201 && /summary \(pagerduty\.trigger\)/.test(dryNotes)&& /would not be sent/.test(dryNotes) && /NOT-KNOWN-IN-A-DRY-RUN marks a value the dry run cannot know/.test(dryNotes), dryWf.status + " " + dryNotes);
  await look("dry-run-notes");
  await page.keyboard.press("Escape");

  // a yes/no condition that the source's own events could misread has its own heading after a save
  await call(alex, "POST", `/api/hooks/${hook.id}/test`, { body: { host: "flag", blocked: "false" } });
  await app.engine.idle();
  const condWf = await call(alex, "POST", "/api/workflows", { id: "wf-cond", name: "Reads a flag", trigger: { hook: hook.id, when: "event.body.blocked == true" }, steps: [{ id: "note", type: "log", message: "seen" }] });
  await page.goto(admin.url + "/#/workflows/wf-cond"); await page.reload();
  await page.locator("#wf-save").click();
  const condBox = page.getByTestId("readiness-condition-warnings");
  await condBox.waitFor({ timeout: 8000 }).catch(() => {});
  const condSaid = await text("[role=dialog]");
  check("saving it opens the condition warning under its own heading, with nothing called blank", condWf.status === 201 && /Conditions that could misread a yes or no\. It can still be turned on\./.test(condSaid) && !/come out blank/.test(condSaid), condWf.status + " " + condSaid.slice(0, 400));
  await look("condition-warning");
  await page.keyboard.press("Escape");

  // more open events than one reading compares with the confirmed facts: the briefing says some rows may lack a note
  await page.goto(admin.url + "/#/settings"); await page.reload();
  await page.getByTestId("secret-list").waitFor({ timeout: 8000 });
  const big = (await call(alex, "POST", "/api/hooks", { name: "Large events" })).json;
  for (let i = 0; i < 30; i++) await call(alex, "POST", `/api/hooks/${big.id}/test`, { body: { hostname: "large-" + i, title: "Encryption on a server " + i, description: "ransomware encrypted files; vssadmin delete shadows /all /quiet", pad: "x".repeat(100_000) } });
  await app.engine.idle();
  let waiting = -1;
  for (let i = 0; i < 20 && waiting !== 0; i++) waiting = (await call(alex, "GET", "/api/briefing?hours=24")).json.not_read;
  const newFact = await call(alex, "POST", "/api/memory", { subject: "host", value: "large-1", role: "backup-server", days: 30 });
  await page.goto(admin.url + "/#/briefing");
  const unchecked = page.getByTestId("brief-memory-unchecked");
  await unchecked.waitFor({ timeout: 8000 }).catch(() => {});
  const uncheckedSaid = await text("[data-testid=brief-memory-unchecked]");
  check("the briefing says how many events were not yet compared with the confirmed facts", waiting === 0 && newFact.status === 201 && /^[0-9]+ events? not yet compared with what your team confirmed, so a row can be missing its note or its place\./.test(uncheckedSaid), JSON.stringify([waiting, newFact.status]) + " " + uncheckedSaid);
  // no screenshots here: the next redraw compares the rest and the line is rightly gone before they could show it

  // a busy hook: events keep arriving while Home is open
  const busy = app.createHook({ name: "busy", auth: "none" });
  const busySaved = app.saveWorkflow({ id: "wf-busy", name: "Busy", trigger: { hook: busy.id }, steps: [{ id: "open", type: "case", title: "One busy case", severity: "low" }] });
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.locator("#view h1").first().waitFor({ timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await page.evaluate(() => { window.__redraws = 0; new MutationObserver(() => { window.__redraws++; }).observe(document.getElementById("view"), { childList: true }); });
  let countReads = 0;
  const countRead = (r) => { if (new URL(r.url()).pathname === "/api/hooks") countReads++; };
  page.on("request", countRead);
  const floodFrom = Date.now();
  for (let i = 0; i < 80; i++) {
    app.ingress.ingest(app.ingress.hook(busy.id), { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(JSON.stringify({ n: i })), authReason: "t", source: "t" });
    await page.waitForTimeout(100);
  }
  const floodMs = Date.now() - floodFrom, redraws = await page.evaluate(() => window.__redraws), readsDuring = countReads;
  page.off("request", countRead);
  // Home asks for the hooks itself on each redraw, and the counts ask once a second at most
  check("while 80 events arrive, Home is still redrawn and the hooks are not asked for once per row", busySaved.errors.length === 0 && redraws >= 2 && readsDuring <= 2 * Math.ceil(floodMs / 1000) + 4, JSON.stringify({ floodMs, redraws, readsDuring }));

  // an EventBridge delivery of a CloudTrail record: what SANTO reads has the record's fields at the top, the sender's text
  // does not, and the opened event must not call the first "as received"
  const awsHook = (await call(alex, "POST", "/api/hooks", { name: "Cloud audit" })).json;
  const delivery = JSON.stringify({ version: "0", id: "env-1", "detail-type": "AWS Console Sign In via CloudTrail", source: "aws.signin", account: "999999999999", detail: { eventName: "ConsoleLogin", eventSource: "signin.amazonaws.com", userIdentity: { type: "Root", arn: "arn:aws:iam::111122223333:root" } } });
  const awsEvent = app.ingress.ingest(app.ingress.hook(awsHook.id), { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(delivery), authReason: "t", source: "t" }).event_id;
  await app.engine.idle();
  await page.goto(admin.url + "/#/events/" + awsEvent); await page.reload();
  await page.getByTestId("payload-added").waitFor({ timeout: 8000 }).catch(() => {});
  const addedSaid = await text("[data-testid=payload-added]");
  await page.locator("[data-testid=payload-stored] summary").click();
  const storedShown = await page.locator("[data-testid=payload-stored] pre").innerText();
  check("the opened delivery names the fields SANTO added, and shows the stored text exactly as sent", /did not put 3 fields at the top: eventName, eventSource, userIdentity/.test(addedSaid) && storedShown === delivery && !/as received/i.test(await text(".drawer")), addedSaid + " || " + storedShown.slice(0, 400));
  await page.waitForTimeout(900);
  const awsBad = await axe();
  await page.screenshot({ path: join(OUT, "event-eventbridge-1280.png") });
  await page.setViewportSize({ width: 375, height: 860 });
  await page.waitForTimeout(900);
  const awsOver = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.screenshot({ path: join(OUT, "event-eventbridge-375.png") });
  awsBad.push(...(await axe()));
  await page.setViewportSize({ width: 1280, height: 860 });
  check("the opened delivery: axe 0 at both widths and no sideways scroll on a phone", awsBad.length === 0 && awsOver <= 1, (awsOver > 1 ? "overflow " + awsOver + "px " : "") + awsBad.join(" | "));
  await page.keyboard.press("Escape");

  // a GuardDuty finding: some names are not the ones under "detail", and "account" is not the one the sender wrote
  const finding = JSON.stringify({ version: "0", id: "env-2", "detail-type": "GuardDuty Finding", source: "aws.guardduty", account: "999999999999", detail: { id: "fake-finding-1", accountId: "111111111111", type: "Recon:EC2/PortProbeUnprotectedPort", severity: 2, service: { detectorId: "fake-detector-1" } } });
  const gdEvent = app.ingress.ingest(app.ingress.hook(awsHook.id), { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(finding), authReason: "t", source: "t" }).event_id;
  await app.engine.idle();
  const offWf = await call(alex, "POST", "/api/workflows", { id: "wf-aws-off", name: "AWS findings, switched off", trigger: { hook: awsHook.id }, steps: [{ id: "note", type: "log", message: "seen" }] });
  await page.goto(admin.url + "/#/events/" + gdEvent); await page.reload();
  await page.getByTestId("payload-added").waitFor({ timeout: 8000 }).catch(() => {});
  const gdSaid = await text("[data-testid=payload-added]");
  check("the opened GuardDuty finding names all four added fields and says account is not the sender's", /did not put 4 fields at the top: finding_id, detector_id, type, severity\./.test(gdSaid) && /some from a field with another name there/.test(gdSaid) && /At the top, "account" is not what the sender wrote/.test(gdSaid), gdSaid);
  await page.setViewportSize({ width: 375, height: 860 });
  await page.waitForTimeout(900);
  const gdOver = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.getByTestId("payload-added").scrollIntoViewIfNeeded().catch(() => {});
  await page.screenshot({ path: join(OUT, "event-guardduty-375.png") });
  const gdBad = await axe();
  await page.setViewportSize({ width: 1280, height: 860 });
  check("the opened GuardDuty finding: axe 0 and no sideways scroll on a phone", gdBad.length === 0 && gdOver <= 1, (gdOver > 1 ? "overflow " + gdOver + "px " : "") + gdBad.join(" | "));

  // "why did it not start": this hook's own workflow comes first; the answer is the server's, with its fix
  const runsBefore = app.db.prepare("SELECT COUNT(*) AS n FROM runs").get().n;
  await page.locator("[data-testid=why-not] > summary").click();
  const firstGroup = await page.locator("[data-testid=why-pick] optgroup").first().getAttribute("label").catch(() => null);
  const picked = await page.getByTestId("why-pick").inputValue().catch(() => null);
  // it was made, switched on, after the finding arrived: the server's "Started" must not read as if it had run
  await page.getByTestId("why-check").click();
  await page.waitForFunction(() => /workflow is now/.test(document.querySelector("[data-testid=why-answer]")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  const lateSaid = await text("[data-testid=why-answer]");
  check("a workflow made after the event arrived is not said to have started: it fits now, and the event has no run of it", /As the workflow is now, its trigger fits this event, yet the event has no run of it\./.test(lateSaid) && !/Started/.test(lateSaid), lateSaid);
  const switchedOff = await call(alex, "PATCH", "/api/workflows/wf-aws-off", { enabled: false });
  await page.getByTestId("why-check").click();
  await page.waitForFunction(() => /Not started/.test(document.querySelector("[data-testid=why-answer]")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  const whyNotSaid = await text("[data-testid=why-answer]");
  check("asked why a workflow did not start: this hook's switched-off one is offered first and the answer says it is off, with the fix and the as-it-is-now caution", offWf.status < 300 && switchedOff.status < 300 && firstGroup === "Listening to this hook" && picked === "wf-aws-off" && /Not started: workflow "wf-aws-off" is disabled\./.test(whyNotSaid) && /Enable workflow "wf-aws-off"./.test(whyNotSaid) && /reads the workflow as it is now/.test(whyNotSaid), JSON.stringify({ made: offWf.status, firstGroup, picked, whyNotSaid }));
  await page.getByTestId("why-pick").selectOption("wf-other").catch(() => {});
  check("choosing another workflow clears the earlier answer", (await text("[data-testid=why-answer]")).trim() === "");
  await page.getByTestId("why-check").click();
  await page.waitForFunction(() => /Not started/.test(document.querySelector("[data-testid=why-answer]")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
  const elsewhereSaid = await text("[data-testid=why-answer]");
  await page.setViewportSize({ width: 375, height: 860 });
  await page.waitForTimeout(900);
  const whyOver = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.getByTestId("why-answer").scrollIntoViewIfNeeded().catch(() => {});
  await page.screenshot({ path: join(OUT, "event-why-375.png") });
  const whyBad = await axe();
  await page.setViewportSize({ width: 1280, height: 860 });
  check("hooks are called by name in the answer", /from hook "Cloud audit"/.test(elsewhereSaid), elsewhereSaid);
  check("one on another hook says so; asking ran nothing; axe 0 and no sideways scroll on a phone", /Not started: |disabled/.test(elsewhereSaid) && app.db.prepare("SELECT COUNT(*) AS n FROM runs").get().n === runsBefore && whyBad.length === 0 && whyOver <= 1, JSON.stringify({ elsewhereSaid, whyOver, whyBad }));
  await page.keyboard.press("Escape");

  // a word that only looks like "admin": the character drawn as nothing is shown for what it is, and stored as sent
  const lookalike = JSON.stringify({ role: "adm" + String.fromCharCode(0x200b) + "in" });
  const lookEvent = app.ingress.ingest(app.ingress.hook(awsHook.id), { method: "POST", contentType: "application/json", query: {}, headers: {}, body: Buffer.from(lookalike), authReason: "t", source: "t" }).event_id;
  await app.engine.idle();
  await page.goto(admin.url + "/#/events/" + lookEvent); await page.reload();
  await page.getByTestId("payload-stored").waitFor({ timeout: 8000 }).catch(() => {});
  await page.getByTestId("payload-stored").waitFor({ timeout: 8000 }).catch(() => {});
  const lookSaid = (await page.locator(".drawer").first().textContent().catch(() => "")) ?? "";
  const lookKept = (await call(alex, "GET", "/api/events/" + lookEvent)).json;
  check("a zero width space inside a word is drawn as a marker on screen; what is stored is unchanged", /adm\[U\+200B\]in/.test(lookSaid) && !/"admin"/.test(lookSaid) && lookKept.raw_text === lookalike, JSON.stringify({ near: lookSaid.match(/.{0,60}adm.{0,60}/s)?.[0] ?? lookSaid.slice(0, 300), kept: lookKept.raw_text }));
  await page.keyboard.press("Escape");
  await page.goto(admin.url + "/#/home"); await page.reload();
  await page.locator(".statline").waitFor({ timeout: 8000 }).catch(() => {});

  // the address changes while the console is still starting (a bookmark, Back): no error, and the new page shows
  const errorsBefore = pageErrors.length;
  await page.route("**/api/me", async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue(); });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForTimeout(300);
  const early = await page.evaluate(() => { const starting = !document.getElementById("view"); location.hash = "#/settings"; return starting; });
  await page.getByTestId("secret-list").waitFor({ timeout: 8000 }).catch(() => {});
  await page.unroute("**/api/me");
  check("an address change while starting raises no error and lands on that page", early && pageErrors.length === errorsBefore && (await page.getByTestId("secret-list").count()) === 1, JSON.stringify({ early, errors: pageErrors.slice(errorsBefore) }));
  check("no page error", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  results.failed = true;
  console.log("[limits-memory] ERROR", e.stack || e);
} finally {
  await browser?.close();
  await admin.close();
}
writeFileSync(join(OUT, "limits-memory.json"), JSON.stringify(results, null, 2));
console.log("[limits-memory]", results.failed ? "RED" : "GREEN", `${results.checks.filter((c) => c.ok).length}/${results.checks.length} checks ->`, OUT);
process.exit(results.failed ? 1 : 0);
