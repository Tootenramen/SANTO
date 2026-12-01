// SANTO-PACKS-2: send a whole CSV or JSON export to a hook that runs the `case-import-row` template, one row per request.
// Neutral columns: title, severity, source, original_id. Any other column is NOT sent (data minimisation) and is named in
// the report. Safe to run again on the same file: every row carries an idempotency key, so the listener answers
// "duplicate" instead of opening a second case.
//
//   SANTO_HOOK_SECRET=<secret> node --disable-warning=ExperimentalWarning templates/import.ts <file.csv|file.json> <hook-url>
//   ... --dry-run     parse and report, send nothing        --source <name>   for exports without a source column
//
// The secret comes from the environment, not the command line (other users of the machine can read command lines).
// Leave it unset only for a hook whose auth is "none".
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { sign } from "../server/security/signature.ts";

export const COLUMNS = ["title", "severity", "source", "original_id"] as const;
export type Row = { title: string; severity: string; source: string; original_id: string };
export type Parsed = { rows: { at: number; row: Row }[]; skipped: { at: number; reason: string }[]; ignored_columns: string[] };
export const MAX_ROWS = 10_000;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/**
 * The file's text. Never guessed: a wrong guess changes names and words and the cases would keep the damage. UTF-16 is
 * read only with its byte order mark (Excel's "Unicode text", Windows PowerShell's Out-File); everything else must be
 * UTF-8, so a file saved in a Windows code page is refused rather than imported with its accented letters replaced.
 */
export function decodeExport(bytes: Uint8Array): string {
  const le = bytes[0] === 0xff && bytes[1] === 0xfe, be = bytes[0] === 0xfe && bytes[1] === 0xff;
  const encoding = le || be ? "utf-16le" : "utf-8";
  try {
    const input = be ? Buffer.from(bytes).swap16() : bytes; // swap16 throws on an odd length
    return new TextDecoder(encoding, { fatal: true }).decode(input);
  } catch {
    throw new Error(le || be ? "the file starts as UTF-16 but is not valid UTF-16" : 'the file is not UTF-8, so its accented letters cannot be read safely; save it again as "CSV UTF-8" (Excel: Save As) and run this again');
  }
}

const SEPARATORS = [",", ";", "\t"] as const;

/** Spreadsheets in many locales separate fields with ";", and "Unicode text" uses tabs. The header says which: the first
 *  separator that gives it a "title" column. With none, a comma, and the caller says there is no title column. */
function separatorOf(text: string): string {
  const header = /^[\r\n]*((?:"(?:[^"]|"")*"|[^"\r\n])*)/.exec(text)![1]!;
  const named = (sep: string) => {
    try { return parseCsv(header, sep)[0]?.some((n) => n.trim().toLowerCase() === "title") === true; } catch { return false; }
  };
  return SEPARATORS.find(named) ?? ",";
}

/** RFC 4180: quoted fields may hold separators, newlines and doubled quotes. A quote that never closes is an error, not data. */
export function parseCsv(text: string, sep = ","): string[][] {
  const out: string[][] = [];
  let rec: string[] = [], field = "", quoted = false, wasQuoted = false;
  const endField = () => { rec.push(field); field = ""; wasQuoted = false; };
  const endRecord = () => { const blank = rec.length === 0 && field === "" && !wasQuoted; endField(); if (!blank) out.push(rec); rec = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else {
        quoted = false;
        const next = text[i + 1];
        if (next !== undefined && next !== sep && next !== "\n" && next !== "\r") throw new Error(`CSV record ${out.length + 1}: text after a closing quote`);
      }
    } else if (c === '"' && field === "" && !wasQuoted) { quoted = true; wasQuoted = true; }
    else if (c === sep) endField();
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; endRecord(); }
    else field += c;
  }
  if (quoted) throw new Error(`CSV record ${out.length + 1}: a quoted field never closes`);
  if (field !== "" || wasQuoted || rec.length) endRecord();
  return out;
}

const cell = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** `at` is the record number a person can look up: the CSV record counting the header as 1, or the 1-based JSON array item. */
export function parseExport(text: string, format: "csv" | "json", o: { source?: string } = {}): Parsed {
  const body = text.replace(/^﻿/, "");
  let items: { at: number; get: Map<string, unknown>; bad?: string }[];
  const seen = new Set<string>();
  if (format === "json") {
    const v: unknown = JSON.parse(body);
    if (!Array.isArray(v)) throw new Error("JSON export must be an array of objects");
    items = v.map((x, i) => {
      if (!x || typeof x !== "object" || Array.isArray(x)) return { at: i + 1, get: new Map(), bad: "not an object" };
      const get = new Map<string, unknown>();
      for (const [k, val] of Object.entries(x)) { get.set(k.trim().toLowerCase(), val); seen.add(k.trim().toLowerCase()); }
      return { at: i + 1, get };
    });
  } else {
    const [head, ...recs] = parseCsv(body, separatorOf(body));
    if (!head) throw new Error("the file is empty");
    const names = head.map((h) => h.trim().toLowerCase());
    const twice = names.find((n, i) => (COLUMNS as readonly string[]).includes(n) && names.indexOf(n) !== i);
    if (twice) throw new Error(`column "${twice}" appears twice`);
    for (const n of names) seen.add(n);
    if (!seen.has("title")) throw new Error(`no "title" column; rename your export's columns to ${COLUMNS.join(", ")}`);
    // A row with the wrong number of fields is usually an unquoted separator: its values are shifted, so it is not guessed at.
    items = recs.map((r, i) => ({ at: i + 2, get: new Map(names.map((n, j) => [n, r[j]])), bad: r.length === names.length ? undefined : `${r.length} fields, header has ${names.length}` }));
  }
  if (items.length > MAX_ROWS) throw new Error(`${items.length} rows; the limit is ${MAX_ROWS} per file (split the export)`);
  const parsed: Parsed = { rows: [], skipped: [], ignored_columns: [...seen].filter((n) => !(COLUMNS as readonly string[]).includes(n)).sort() };
  for (const it of items) {
    if (it.bad) { parsed.skipped.push({ at: it.at, reason: it.bad }); continue; }
    const row: Row = { title: cell(it.get.get("title")), severity: cell(it.get.get("severity")), source: cell(it.get.get("source")) || (o.source ?? ""), original_id: cell(it.get.get("original_id")) };
    if (!row.title) { parsed.skipped.push({ at: it.at, reason: "no title" }); continue; }
    parsed.rows.push({ at: it.at, row });
  }
  return parsed;
}

/**
 * One key per record of the other tool: source + original id. A row without an id is keyed on its whole content and its
 * position among identical rows, so two identical rows stay two cases and a second run of the file still adds none.
 */
export function rowKeys(rows: Row[]): string[] {
  const nth = new Map<string, number>();
  return rows.map((r) => {
    let basis: unknown[] = ["id", r.source, r.original_id];
    if (!r.original_id) {
      const content = JSON.stringify([r.source, r.title, r.severity]);
      const n = (nth.get(content) ?? 0) + 1;
      nth.set(content, n);
      basis = ["content", content, n];
    }
    return `import-${createHash("sha256").update(JSON.stringify(basis)).digest("hex")}`;
  });
}

export type Report = {
  total: number; imported: number; duplicates: number; skipped: Parsed["skipped"]; ignored_columns: string[];
  /** Set when the import stopped early; rows from `at` on were not sent (except as the message says). */
  stopped?: { at: number; reason: string };
  ms: number;
};
export type SendOpts = {
  url: string; secret?: string; fetcher?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number; retries?: number;
};

export async function importRows(p: Parsed, o: SendOpts): Promise<Report> {
  const fetcher = o.fetcher ?? fetch, now = o.now ?? Date.now, retries = o.retries ?? 5;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const started = now();
  const rep: Report = { total: p.rows.length + p.skipped.length, imported: 0, duplicates: 0, skipped: p.skipped, ignored_columns: p.ignored_columns, ms: 0 };
  const keys = rowKeys(p.rows.map((x) => x.row));
  for (let i = 0; i < p.rows.length && !rep.stopped; i++) {
    const { at, row } = p.rows[i]!;
    const body = JSON.stringify(row);
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { "content-type": "application/json", "idempotency-key": keys[i]! };
      if (o.secret) headers["x-santo-signature"] = sign(o.secret, body, Math.floor(now() / 1000)); // re-signed on every attempt
      let status = 0, answer: { duplicate?: boolean; runs?: unknown[]; event_id?: string; deduplicated_of?: string } = {}, wait = 1000 * 2 ** Math.min(attempt, 4), failure = "";
      try {
        // No redirects: a signed row goes to the address the operator typed and nowhere else.
        const res = await fetcher(o.url, { method: "POST", headers, body, redirect: "error" });
        status = res.status;
        const after = Number(res.headers.get("retry-after"));
        if (after > 0) wait = Math.min(after, 60) * 1000;
        answer = (await res.json().catch(() => ({}))) as typeof answer;
      } catch (e) { failure = (e as Error).message; }
      if (status === 200 && answer.duplicate) { rep.duplicates++; break; }
      if (status === 202) {
        if (answer.deduplicated_of) { rep.duplicates++; break; }
        if (!answer.runs?.length) {
          // The row is stored and its key is spent, so carrying on would silently turn the whole file into "duplicates".
          rep.stopped = { at, reason: `the hook accepted the row but no workflow ran, so no case was made. Enable the "case-import-row" workflow on this hook, replay event ${String(answer.event_id ?? "?").slice(0, 60)} from the console, then run the import again` };
          break;
        }
        rep.imported++;
        break;
      }
      const retryable = status === 0 || status === 429 || status >= 500;
      if (retryable && attempt < retries) { await sleep(wait); continue; }
      rep.stopped = { at, reason: status === 0 ? `could not reach the hook: ${failure}` : `the hook answered ${status}${status === 401 ? " (wrong or missing SANTO_HOOK_SECRET)" : status === 404 ? " (no such hook, or it is disabled)" : ""}` };
      break;
    }
  }
  rep.ms = now() - started;
  return rep;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry-run");
  const si = args.indexOf("--source");
  const source = si >= 0 ? args[si + 1] : undefined;
  const rest = args.filter((a, i) => a !== "--dry-run" && !(si >= 0 && (i === si || i === si + 1)));
  const [file, url] = rest;
  const fail = (m: string, code = 2): never => { console.error(m); process.exit(code); };
  // Anything unrecognised is refused: a mistyped "--dryrun" must not turn a rehearsal into a real send.
  if (!file || (!url && !dry) || (si >= 0 && (!source || source.startsWith("--"))) || rest.length > 2 || rest.some((a) => a.startsWith("--")))
    fail("usage: import.ts <file.csv|file.json> <hook-url> [--source <name>] [--dry-run]   (secret in SANTO_HOOK_SECRET)");
  if (url && !/^https?:\/\//i.test(url)) fail("the hook url must start with http:// or https://");
  let parsed!: Parsed;
  try {
    if (statSync(file!).size > MAX_FILE_BYTES) throw new Error("file is larger than 20 MB (split the export)");
    parsed = parseExport(decodeExport(readFileSync(file!)), /\.json$/i.test(file!) ? "json" : "csv", { source });
  } catch (e) { fail(`cannot read ${file}: ${(e as Error).message}`); }
  if (dry) console.log(JSON.stringify({ dry_run: true, would_send: parsed.rows.length, first: parsed.rows[0]?.row, skipped: parsed.skipped, ignored_columns: parsed.ignored_columns }, null, 2));
  else {
    const rep = await importRows(parsed, { url: url!, secret: process.env.SANTO_HOOK_SECRET || undefined });
    console.log(JSON.stringify(rep, null, 2));
    process.exitCode = rep.stopped ? 1 : 0;
  }
}
