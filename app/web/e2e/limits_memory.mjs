// Two admin screens in a real browser, from an empty install: the facts a person confirms about their environment (and
// where they then show), and the limit on a stored secret (and that the server then enforces it).
//   HF_E2E_NODE_MODULES=<dir with playwright-core and axe-core> node web/e2e/limits_memory.mjs
// The analyst is the offline one and the events are made up. Nothing leaves this machine.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { makeApp, startAdmin } from "../../tests/helpers.ts";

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
const app = makeApp();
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
