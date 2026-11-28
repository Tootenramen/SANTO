// Span-preserving JSON redaction (security lane, for CORE-6). Redacting by JSON.parse + JSON.stringify rewrites the whole body:
// integers beyond 2^53 change (an alert id 9007199254740993123 is stored as ...3000), number spelling, escapes and key order
// are normalised, and the stored "raw" event is no longer what the tool sent. This redactor replaces ONLY the value spans at the
// configured paths with "[redacted]" and keeps every other byte exactly as received.
// Path semantics match fieldredact.ts: dot-separated segments, each a key (an array index for arrays) or `*` (any key/item).
// Keys are compared after JSON unescaping ("password" is "password"), and every duplicate occurrence of a key is redacted
// (JSON.parse keeps only the last one; a reader of the stored bytes may keep the first).
export const REDACTED_TOKEN = "\"[redacted]\"";

/** Redact `text` (JSON) at `paths`. Returns undefined if `text` is not valid JSON or its top level is not an object/array. */
export function redactJsonText(text: string, paths: string[]): { text: string; count: number } | undefined {
  let top: unknown;
  try { top = JSON.parse(text); } catch { return undefined; }
  if (top === null || typeof top !== "object") return undefined;
  const segs = paths.map((p) => p.split("."));
  const out: string[] = [];
  let cursor = 0, count = 0, i = 0;

  const ws = () => { while (i < text.length && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) i++; };
  const skipString = () => { i++; while (text[i] !== "\"") i += text[i] === "\\" ? 2 : 1; i++; };
  // `rem` = the remaining segments of every path still alive at this value; an empty one means "redact this value".
  const value = (rem: string[][]): void => {
    if (rem.length === 0) return skip(); // no live path below: recursion depth stays bounded by the path length (<= 8)
    ws();
    const start = i;
    if (rem.some((r) => r.length === 0)) {
      skip();
      if (text.slice(start, i) !== REDACTED_TOKEN) count++;
      out.push(text.slice(cursor, start), REDACTED_TOKEN);
      cursor = i;
      return;
    }
    const c = text[i];
    if (c === "{") {
      i++; ws();
      if (text[i] === "}") { i++; return; }
      for (;;) {
        ws();
        const ks = i; skipString();
        const key = JSON.parse(text.slice(ks, i)) as string;
        ws(); i++; // ':'
        value(rem.filter((r) => r[0] === "*" || r[0] === key).map((r) => r.slice(1)));
        ws();
        if (text[i++] === "}") return; // else ','
      }
    }
    if (c === "[") {
      i++; ws();
      if (text[i] === "]") { i++; return; }
      for (let n = 0; ; n++) {
        value(rem.filter((r) => r[0] === "*" || r[0] === String(n)).map((r) => r.slice(1)));
        ws();
        if (text[i++] === "]") return;
      }
    }
    skip();
  };
  // Skip one value of any kind (the text is already known to be valid JSON). Iterative: nesting depth is attacker-chosen.
  const skip = () => {
    ws();
    const c = text[i];
    if (c === "\"") return skipString();
    if (c !== "{" && c !== "[") { while (i < text.length && !",}] \t\n\r".includes(text[i]!)) i++; return; } // number, true, false, null
    let depth = 0;
    do {
      const ch = text[i];
      if (ch === "\"") { skipString(); continue; }
      if (ch === "{" || ch === "[") depth++;
      else if (ch === "}" || ch === "]") depth--;
      i++;
    } while (depth > 0);
  };

  value(segs);
  out.push(text.slice(cursor));
  return { text: out.join(""), count };
}
