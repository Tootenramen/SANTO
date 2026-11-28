// CELIA decision audit: append-only JSONL, each line hash-chained to the previous one (sha256 over prev + canonical body).
// verifyFile() is offline: it needs only the file. A tampered line is named by its 1-based line number.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

export const GENESIS = "0".repeat(64);
type Body = { ts: number; actor: string; action: string; data: unknown };
const hashOf = (prev: string, b: Body) => createHash("sha256").update(JSON.stringify([prev, b.ts, b.actor, b.action, b.data])).digest("hex");

export class FileAudit {
  private head = GENESIS;
  private n = 0;
  readonly path: string;
  constructor(path: string) {
    this.path = path;
    if (!existsSync(path)) writeFileSync(path, "", { flag: "wx" });
    const v = verifyFile(path);
    if (!v.ok) throw new Error(`audit file is broken at line ${v.brokenAtLine}: ${v.reason}`); // refuse to extend a bad chain
    this.head = v.head; this.n = v.count;
  }
  /** Throws on any failure: the gate treats that as deny. */
  append(actor: string, action: string, data: unknown, ts = Date.now()): { line: number; hash: string } {
    const body: Body = { ts, actor, action, data: JSON.parse(JSON.stringify(data)) };
    const hash = hashOf(this.head, body);
    appendFileSync(this.path, JSON.stringify({ ...body, prev: this.head, hash }) + "\n", { flag: "a" });
    this.head = hash; this.n++;
    return { line: this.n, hash };
  }
}

export type Verdict = { ok: boolean; count: number; head: string; brokenAtLine?: number; reason?: string };
export function verifyFile(path: string): Verdict {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch (e) { return { ok: false, count: 0, head: GENESIS, brokenAtLine: 0, reason: `unreadable: ${(e as Error).message}` }; }
  if (text.length && !text.endsWith("\n")) { const k = text.split("\n").length; return { ok: false, count: k - 1, head: GENESIS, brokenAtLine: k, reason: "truncated last line" }; }
  const lines = text.length ? text.slice(0, -1).split("\n") : [];
  let prev = GENESIS;
  for (let i = 0; i < lines.length; i++) {
    let o: { ts: number; actor: string; action: string; data: unknown; prev: string; hash: string };
    try { o = JSON.parse(lines[i]!); } catch { return { ok: false, count: i, head: prev, brokenAtLine: i + 1, reason: "not JSON" }; }
    if (o.prev !== prev) return { ok: false, count: i, head: prev, brokenAtLine: i + 1, reason: "chain link broken (line removed, reordered or edited)" };
    if (o.hash !== hashOf(prev, o)) return { ok: false, count: i, head: prev, brokenAtLine: i + 1, reason: "hash mismatch (line edited)" };
    prev = o.hash;
  }
  return { ok: true, count: lines.length, head: prev };
}

// CLI: node server/security/celia/audit.ts verify <file>   (exit 0 ok, 1 broken, 2 usage)
if (process.argv[1] && process.argv[1].endsWith("audit.ts") && process.argv[2] === "verify") {
  const f = process.argv[3];
  if (!f) { console.error("usage: audit.ts verify <file>"); process.exit(2); }
  const v = verifyFile(f);
  console.log(v.ok ? `OK ${v.count} entries head ${v.head}` : `BROKEN at line ${v.brokenAtLine}: ${v.reason}`);
  process.exit(v.ok ? 0 : 1);
}
