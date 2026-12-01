// CORE-6 per-hook redaction BEFORE storage: a hook may declare field paths ("user.password", "cards.*.number") whose values
// are replaced before the raw event is written, so a tool that over-shares (passwords, card numbers, tokens) never puts them
// on disk. The stored bytes are the redacted bytes; they are then immutable like every raw event, and their sha256 is what
// the audit records. A body that cannot be parsed (not JSON or form) cannot be redacted field by field, so it is dropped.
import { redactJsonText } from "../security/redact_span.ts";
import { parseJsonExact } from "./exact_json.ts";

export const REDACTED = "[redacted]";
export const MAX_REDACT_PATHS = 32;
const SEG = /^(\*|[A-Za-z0-9_$-]{1,64})$/;

/** Problems with a redact_paths declaration. Segments are keys or `*` (any key / any array item). */
export function checkRedactPaths(v: unknown): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return ["redact_paths must be an array of dot paths"];
  if (v.length > MAX_REDACT_PATHS) return [`at most ${MAX_REDACT_PATHS} redact_paths`];
  const bad = v.filter((p) => typeof p !== "string" || p.split(".").length > 8 || !p.split(".").every((s) => SEG.test(s)));
  return bad.length ? [`redact_paths must look like user.password or items.*.secret (bad: ${bad.slice(0, 3).map(String).join(", ")})`] : [];
}

/** Replace every value at the given paths, in place on a deep copy. Returns the copy and how many values were replaced. */
export function redactFields(value: unknown, paths: string[]): { value: unknown; count: number } {
  const copy = structuredClone(value);
  let count = 0;
  const walk = (cur: unknown, segs: string[]) => {
    if (!cur || typeof cur !== "object") return;
    const [head, ...rest] = segs;
    const keys = head === "*" ? Object.keys(cur) : Object.hasOwn(cur, head!) ? [head!] : [];
    for (const k of keys) {
      const c = cur as Record<string, unknown>;
      if (rest.length === 0) { if (c[k] !== REDACTED) { c[k] = REDACTED; count++; } }
      else walk(c[k], rest);
    }
  };
  for (const p of paths) walk(copy, p.split("."));
  return { value: copy, count };
}

/** The bytes to store for a hook with redaction configured, plus the parsed (redacted) body for the pipeline. */
export function redactBody(contentType: string, raw: Buffer, paths: string[]): { body: Buffer; parsed: unknown; count: number; dropped: boolean } {
  const text = raw.toString("utf8");
  // JSON: only the redacted value spans change; every other byte is kept (big integers, number formatting, key order and
  // duplicate keys survive exactly as received). server/security/redact_span.ts, property-tested against redactFields.
  const j = redactJsonText(text, paths);
  if (j) return { body: Buffer.from(j.text, "utf8"), parsed: parseJsonExact(j.text), count: j.count, dropped: false };
  if (contentType.toLowerCase().includes("x-www-form-urlencoded")) {
    const r = redactFields(Object.fromEntries(new URLSearchParams(text)), paths);
    return { body: Buffer.from(new URLSearchParams(r.value as Record<string, string>).toString()), parsed: r.value, count: r.count, dropped: false };
  }
  return { body: Buffer.alloc(0), parsed: {}, count: 0, dropped: true };
}
