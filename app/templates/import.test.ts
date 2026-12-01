// SANTO-PACKS-2: the bulk importer, from a file to real cases through the real listener over real HTTP on loopback.
import "./own_tmp.ts"; // first: temp folders go inside one that is removed
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeApp, startIngress, listen, tmp } from "../tests/helpers.ts";
import { parseCsv, parseExport, decodeExport, rowKeys, importRows, MAX_ROWS } from "./import.ts";

const CSV = "﻿Title,Severity,Source,Original_ID,assignee email\r\n"
  + "Domain controller offline,P1,oldtool,OT-1,a@example.test\r\n"
  + "\"Mail rule, forwards \"\"everything\"\"\",high,oldtool,OT-2,b@example.test\r\n"
  + "\"Two\nlines\",spicy,oldtool,OT-3,\r\n"
  + "\r\n"
  + ",low,oldtool,OT-4,\r\n"
  + "unquoted, comma,low,oldtool,OT-5,\r\n";

test("csv: quotes, embedded commas and newlines, CRLF, BOM, blank lines; bad rows are named, extra columns are not sent", () => {
  const p = parseExport(CSV, "csv");
  assert.deepEqual(p.rows.map((r) => [r.at, r.row.title, r.row.severity, r.row.original_id]), [
    [2, "Domain controller offline", "P1", "OT-1"],
    [3, "Mail rule, forwards \"everything\"", "high", "OT-2"],
    [4, "Two\nlines", "spicy", "OT-3"],
  ]);
  assert.deepEqual(p.skipped, [{ at: 5, reason: "no title" }, { at: 6, reason: "6 fields, header has 5" }]);
  assert.deepEqual(p.ignored_columns, ["assignee email"]);
  assert.deepEqual(Object.keys(p.rows[0]!.row), ["title", "severity", "source", "original_id"]);
});

test("csv and json: broken input is refused, not guessed at", () => {
  assert.throws(() => parseCsv("a,b\n\"open,1\n"), /record 2: a quoted field never closes/);
  assert.throws(() => parseCsv("\"a\"b,c\n"), /record 1: text after a closing quote/);
  assert.deepEqual(parseCsv("a,\"\"\n"), [["a", ""]]);
  assert.deepEqual(parseCsv("a,b"), [["a", "b"]], "no trailing newline");
  assert.throws(() => parseExport("name,severity\nx,low\n", "csv"), /no "title" column/);
  assert.throws(() => parseExport("title,Title\nx,y\n", "csv"), /"title" appears twice/);
  assert.throws(() => parseExport("", "csv"), /empty/);
  assert.throws(() => parseExport("{\"title\":\"x\"}", "json"), /array/);
  assert.throws(() => parseExport("title\n" + "x\n".repeat(MAX_ROWS + 1), "csv"), /the limit is 10000/);
  const j = parseExport(JSON.stringify([{ Title: "n", original_id: 42, nested: { a: 1 } }, "junk", { severity: "low" }]), "json", { source: "legacy" });
  assert.deepEqual(j.rows, [{ at: 1, row: { title: "n", severity: "", source: "legacy", original_id: "42" } }]);
  assert.deepEqual(j.skipped, [{ at: 2, reason: "not an object" }, { at: 3, reason: "no title" }]);
});

/** UTF-16 with its byte order mark: what Excel's "Unicode text" and PowerShell 5.1's Out-File write. */
const utf16 = (text: string, big = false) => {
  const b = Buffer.from("﻿" + text, "utf16le");
  return big ? b.swap16() : b;
};

test("a file's encoding is read, never guessed: UTF-8, or UTF-16 with its mark; anything else is refused", () => {
  const text = "title,severity\r\nAcesso não autorizado,crítico\r\n";
  for (const [how, bytes] of [["utf-8", Buffer.from(text)], ["utf-8 with a mark", Buffer.from("﻿" + text)], ["utf-16 le", utf16(text)], ["utf-16 be", utf16(text, true)]] as const) {
    assert.deepEqual(parseExport(decodeExport(bytes), "csv").rows.map((r) => [r.row.title, r.row.severity]), [["Acesso não autorizado", "crítico"]], how);
  }
  assert.equal(decodeExport(utf16("a")), "a", "the mark is not part of the text");
  // Excel's plain "CSV" on Windows: one byte per accented letter. Read as UTF-8 it became a replacement character.
  assert.throws(() => decodeExport(Buffer.from(text, "latin1")), /not UTF-8.*CSV UTF-8/s);
  assert.throws(() => decodeExport(utf16("a").subarray(0, 3)), /not valid UTF-16/);
});

test("csv: the header says whether fields are separated by commas, semicolons or tabs", () => {
  const rows = (text: string) => parseExport(text, "csv").rows.map((r) => [r.row.title, r.row.severity]);
  assert.deepEqual(rows("title;severity\r\nServer down, twice;P1\r\n"), [["Server down, twice", "P1"]]);
  assert.deepEqual(rows("Severity\tTitle\nP1\tServer down; again, twice\n"), [["Server down; again, twice", "P1"]]);
  assert.deepEqual(rows('"title";"severity"\n"a;b";low\n'), [["a;b", "low"]]);
  assert.deepEqual(rows('"notes,title,x";title;severity\nn;real;low\n'), [["real", "low"]], "a separator inside a quoted name is not one");
  assert.deepEqual(rows("title,severity;note\nt,high\n"), [["t", ""]], "commas stay the separator when they already give a title column");
  const one = parseExport("title\nonly; one, column\n", "csv");
  assert.deepEqual([one.rows, one.skipped], [[], [{ at: 2, reason: "2 fields, header has 1" }]], "one column and a comma in a value: not guessed at");
  assert.throws(() => parseExport("name;severity\nx;low\n", "csv"), /no "title" column/);
  assert.throws(() => parseExport("title|severity\nx|low\n", "csv"), /no "title" column/);
});

test("row keys: same source+id is the same record; identical rows without an id stay distinct and stable", () => {
  const base = { title: "t", severity: "low", source: "s", original_id: "" };
  const keys = rowKeys([base, base, { ...base, original_id: "1" }, { ...base, title: "renamed", original_id: "1" }, { ...base, source: "other", original_id: "1" }]);
  assert.notEqual(keys[0], keys[1]);
  assert.equal(keys[2], keys[3]);
  assert.notEqual(keys[2], keys[4]);
  assert.deepEqual(rowKeys([base, base]), keys.slice(0, 2));
  assert.ok(keys.every((k) => /^import-[0-9a-f]{64}$/.test(k)));
});

/** A fresh app with the template installed the way the console does it: a new signed hook, workflow disabled. */
async function installed() {
  const app = makeApp();
  const inst = app.installTemplate("case-import-row", {}, "tester");
  assert.ok(inst.ok, JSON.stringify(inst));
  const hook = inst.hook as { id: string; url: string; secret?: string };
  assert.ok(hook.secret, "a new template hook is signed");
  const server = await startIngress(app);
  const cases = () => app.db.prepare("SELECT title, severity FROM cases ORDER BY title").all().map((r) => ({ ...r })) as { title: string; severity: string }[];
  return { app, server, url: `${server.url}${hook.url}`, secret: hook.secret!, workflow: inst.workflow_id, cases };
}

test("first run: install, enable, import a file; cases appear, a second run adds none; time to first result is measured", async (t) => {
  const t0 = performance.now();
  const x = await installed();
  try {
    assert.deepEqual(x.app.setWorkflowEnabled(x.workflow, true, "tester").ok, true, "no secrets or packs to set up first");
    const parsed = parseExport(CSV, "csv");
    const first = await importRows({ ...parsed, rows: parsed.rows.slice(0, 1), skipped: [] }, { url: x.url, secret: x.secret });
    await x.app.engine.idle();
    const toFirstCase = performance.now() - t0;
    assert.equal(first.imported, 1);
    assert.deepEqual(x.cases(), [{ title: "Domain controller offline", severity: "critical" }]);
    // Machine time only (new app -> first case). It says nothing about how long a person takes to read and click.
    t.diagnostic(`time to first case, machine only: ${toFirstCase.toFixed(0)} ms`);

    const all = await importRows(parsed, { url: x.url, secret: x.secret });
    await x.app.engine.idle();
    assert.deepEqual({ total: all.total, imported: all.imported, duplicates: all.duplicates, stopped: all.stopped }, { total: 5, imported: 2, duplicates: 1, stopped: undefined });
    assert.deepEqual(x.cases(), [
      { title: "Domain controller offline", severity: "critical" },
      { title: "Mail rule, forwards \"everything\"", severity: "high" },
      { title: "Two\nlines (original severity 'spicy' not recognised)", severity: "medium" },
    ]);
    const again = await importRows(parsed, { url: x.url, secret: x.secret });
    await x.app.engine.idle();
    assert.deepEqual({ imported: again.imported, duplicates: again.duplicates }, { imported: 0, duplicates: 3 });
    assert.equal(x.cases().length, 3);
    const stored = x.app.db.prepare("SELECT body FROM events").all() as { body: Uint8Array }[];
    assert.ok(stored.every((e) => !Buffer.from(e.body).toString().includes("@example.test")), "ignored columns never leave the machine");
    assert.equal(x.app.audit.verify().ok, true);
  } finally { await x.server.close(); }
});

test("a disabled workflow stops the import at the first row instead of silently spending every row's key", async () => {
  const x = await installed();
  try {
    const parsed = parseExport(CSV, "csv");
    const rep = await importRows(parsed, { url: x.url, secret: x.secret });
    assert.equal(rep.imported, 0);
    assert.equal(rep.stopped?.at, 2);
    assert.match(rep.stopped!.reason, /no workflow ran.*replay event evt_/);
    assert.equal((x.app.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n, 1, "only one row was sent");
  } finally { await x.server.close(); }
});

test("a wrong secret stops at the first row, stores nothing and does not retry", async () => {
  const x = await installed();
  try {
    let requests = 0;
    const counting: typeof fetch = (i, init) => { requests++; return fetch(i, init); };
    const rep = await importRows(parseExport(CSV, "csv"), { url: x.url, secret: "wrong", fetcher: counting });
    assert.match(rep.stopped!.reason, /401 \(wrong or missing SANTO_HOOK_SECRET\)/);
    assert.equal(requests, 1);
    assert.equal((x.app.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n, 0);
  } finally { await x.server.close(); }
});

test("429 and 5xx are retried after retry-after (capped); giving up names the row", async () => {
  const one = parseExport("title\nonly\n", "csv");
  const script = (answers: Response[]): typeof fetch => async () => answers.shift() ?? new Response("{}", { status: 503 });
  const waits: number[] = [];
  const sleep = async (ms: number) => { waits.push(ms); };
  const ok = await importRows(one, { url: "http://hook.test/x", sleep, fetcher: script([
    new Response("{}", { status: 429, headers: { "retry-after": "5" } }),
    new Response("{}", { status: 429, headers: { "retry-after": "9999" } }),
    new Response(JSON.stringify({ duplicate: false, runs: ["run_1"] }), { status: 202 }),
  ]) });
  assert.deepEqual({ imported: ok.imported, stopped: ok.stopped, waits }, { imported: 1, stopped: undefined, waits: [5000, 60_000] });
  waits.length = 0;
  const gaveUp = await importRows(one, { url: "http://hook.test/x", sleep, retries: 3, fetcher: script([]) });
  assert.deepEqual({ at: gaveUp.stopped?.at, reason: gaveUp.stopped?.reason, waits }, { at: 2, reason: "the hook answered 503", waits: [1000, 2000, 4000] });
});

test("command line: --dry-run reports what would be sent and sends nothing", async () => {
  const file = join(tmp(), "export.csv");
  writeFileSync(file, CSV);
  const run = (args: string[]) => new Promise<{ code: number; out: string; err: string }>((resolve) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "import.ts"), ...args], (e, out, err) => resolve({ code: e ? Number(e.code) : 0, out, err }));
  });
  const dry = await run([file, "--dry-run", "--source", "legacy"]);
  assert.equal(dry.code, 0, dry.err);
  const j = JSON.parse(dry.out);
  assert.deepEqual({ n: j.would_send, skipped: j.skipped.length, ignored: j.ignored_columns }, { n: 3, skipped: 2, ignored: ["assignee email"] });
  const usage = await run([file]);
  assert.equal(usage.code, 2);
  assert.match(usage.err, /usage:/);
  assert.equal((await run([file, "ftp://x"])).code, 2);
});

test("command line: the file's bytes are checked: UTF-16 JSON is read, an ANSI CSV is refused before anything is sent", async () => {
  const dir = tmp(), json = join(dir, "export.json"), ansi = join(dir, "ansi.csv");
  writeFileSync(json, utf16(JSON.stringify([{ title: "Ação" }])));
  writeFileSync(ansi, Buffer.from("title\r\nAção\r\n", "latin1"));
  const run = (file: string) => new Promise<{ code: number; out: string; err: string }>((resolve) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "import.ts"), file, "--dry-run"], (e, out, err) => resolve({ code: e ? Number(e.code) : 0, out, err }));
  });
  const good = await run(json);
  assert.equal(good.code, 0, good.err);
  assert.equal(JSON.parse(good.out).first.title, "Ação");
  const bad = await run(ansi);
  assert.deepEqual([bad.code, bad.out], [2, ""]);
  assert.match(bad.err, /cannot read .*ansi\.csv: the file is not UTF-8/);
});

test("command line: a mistyped flag or an extra argument sends nothing", async () => {
  const file = join(tmp(), "export.csv");
  writeFileSync(file, CSV);
  let requests = 0;
  const server = await listen((_q, res) => { requests++; res.writeHead(202); res.end(JSON.stringify({ runs: ["run_x"] })); });
  const run = (args: string[]) => new Promise<number>((resolve) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", join(import.meta.dirname, "import.ts"), ...args], (e) => resolve(e ? Number(e.code) : 0));
  });
  try {
    for (const bad of [["--dryrun"], ["-n"], ["extra"], ["--source"], ["--source", "--dry-run"]]) assert.equal(await run([file, server.url, ...bad]), 2, bad.join(" "));
    assert.equal(requests, 0);
    assert.equal(await run([file, server.url]), 0, "control: the same command without the typo does send");
    assert.equal(requests, 3);
  } finally { await server.close(); }
});
