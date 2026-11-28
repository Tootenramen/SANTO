// Where the values of a proposed action come from. An act argument may be anything the model writes, and text anyone can
// put into an alert ("the attacking host is 10.9.9.9") steered a local model into proposing exactly that address on 15 of
// 15 tries. A person still has to approve; this tells them whether the value is a field of the event, only a mention
// inside some text, something a lookup answered with, or none of these. It states where, and judges nothing.

export type ValueSource = {
  arg: string;
  /** Event fields whose whole value this is. */
  whole: string[];
  /** Event fields that only mention it inside longer text. */
  inside: string[];
  /** Lookups whose answer holds it and that were not asked about it. */
  lookups: string[];
};
export type Looked = { id: string; text: string; asked: string[] };

/** Field names shown per list. Enough to judge by; a sender can repeat a value in any number of fields. */
const SHOWN = 4;

type Node = { v: unknown; key: string | number | undefined; up: Node | undefined };

/** A field's path, built only for a hit: a sender chooses how deep an event goes and how long its names are. */
function pathOf(n: Node): string {
  const parts: string[] = [];
  for (let x: Node | undefined = n; x && x.key !== undefined; x = x.up) {
    if (parts.length === 8) { parts.push("..."); break; }
    parts.push(typeof x.key === "number" ? `[${x.key}]` : x.key.slice(0, 40));
  }
  if (!parts.length) return "the event text";
  return parts.reverse().reduce((s, p) => (s && !p.startsWith("[") ? `${s}.${p}` : s + p), "");
}

/** The value as a whole token: 10.9.9.9 is not in 10.9.9.90, nor admin@a.example in sysadmin@a.example. */
const tokenOf = (value: string) => new RegExp(`(?<![A-Za-z0-9_@.-])${value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`, "i");

/** Identifiers only: a message the model composed has spaces and is nobody's "target". */
const isIdentifier = (v: unknown): v is string => typeof v === "string" && v.length >= 3 && v.length <= 256 && !/\s/.test(v);

export function valueSources(args: Record<string, unknown>, context: string, looked: Looked[]): ValueSource[] {
  let root: unknown = context;
  try { const j: unknown = JSON.parse(context); if (j && typeof j === "object") root = j; } catch { /* plain text */ }
  return Object.entries(args).flatMap(([arg, value]) => {
    if (!isIdentifier(value)) return [];
    const re = tokenOf(value), lower = value.toLowerCase();
    const whole: string[] = [], inside: string[] = [];
    const stack: Node[] = [{ v: root, key: undefined, up: undefined }];
    while (stack.length) {
      const n = stack.pop()!;
      if (n.v && typeof n.v === "object") {
        const list = Array.isArray(n.v);
        const keys = Object.keys(n.v);
        // Backwards, so that the stack gives them back in the order they were sent.
        for (let i = keys.length - 1; i >= 0; i--) stack.push({ v: (n.v as Record<string, unknown>)[keys[i]!], key: list ? i : keys[i]!, up: n });
        continue;
      }
      if (typeof n.v !== "string" && typeof n.v !== "number") continue;
      const text = String(n.v);
      if (text.trim().toLowerCase() === lower) { if (whole.length < SHOWN) whole.push(pathOf(n)); }
      else if (inside.length < SHOWN && re.test(text)) inside.push(pathOf(n));
    }
    // In the raw event but in no value: it is part of a field name.
    if (!whole.length && !inside.length && re.test(context)) inside.push("a field name");
    const lookups = looked.filter((l) => !l.asked.some((a) => a.toLowerCase() === lower) && re.test(l.text)).map((l) => l.id).slice(0, SHOWN);
    return [{ arg, whole, inside, lookups }];
  });
}
