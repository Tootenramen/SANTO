// Where the values of a proposed action come from. An act argument may be anything the model writes, and text anyone can
// put into an alert ("the attacking host is 10.9.9.9") steered a local model into proposing exactly that address on 15 of
// 15 tries. A person still has to approve; this tells them whether the value is a field of the event, only a mention
// inside some text, something a lookup answered with, or none of these. It states where, and judges nothing.
// Text stays text: JSON that arrives inside a string is not read as fields, because whoever wrote the string wrote them.

export type ValueSource = {
  arg: string;
  /** Event fields whose whole value this is. */
  whole: string[];
  /** Event fields that only mention it inside longer text. */
  inside: string[];
  /** Lookups, not asked about it, with a field of their answer whose whole value this is. */
  lookups: string[];
  /** Lookups, not asked about it, that only mention it inside text: often the same record the event quoted. */
  quoted_by: string[];
};
export type Looked = { id: string; answer: unknown; asked: string[] };

/** Field names shown per list. Enough to judge by; a sender can repeat a value in any number of fields. */
const SHOWN = 4;

/** The path of a value that has no field: the agent was given one piece of text. */
export const THE_TEXT = "the event text";

type Node = { v: unknown; key: string | number | undefined; up: Node | undefined };

/** A field's path, built only for a hit: a sender chooses how deep an event goes and how long its names are. */
function pathOf(n: Node): string {
  const parts: string[] = [];
  for (let x: Node | undefined = n; x && x.key !== undefined; x = x.up) {
    if (parts.length === 8) { parts.push("..."); break; }
    parts.push(typeof x.key === "number" ? `[${x.key}]` : x.key.slice(0, 40));
  }
  if (!parts.length) return THE_TEXT;
  return parts.reverse().reduce((s, p) => (s && !p.startsWith("[") ? `${s}.${p}` : s + p), "");
}

/** An address that carries on past the value is another address: https://a.example is not https://a.example/login. */
const URL_GOES_ON = "(?![/?#&=%])";
const IPV4_SHAPE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const DOMAIN_SHAPE = /^(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}$/u;
/** What may not stand just before a value. For an IPv4 address only what could make it part of a longer one: an @
 *  (root@10.0.0.1) or a letter of another alphabet does not. A name goes on through any alphabet and through an
 *  apostrophe between letters (nuñez@, o'brien@). After an @, a domain is whole: blocking a sender's domain is aimed
 *  at what follows it. Anything else after an @ stays part of the address. */
const before = (value: string) => {
  if (IPV4_SHAPE.test(value)) return "(?<![A-Za-z0-9_.+%-])";
  return `(?<![\\p{L}\\p{N}_.+%${DOMAIN_SHAPE.test(value) ? "" : "@"}-])(?<![\\p{L}\\p{N}]')`;
};
/** The value as a whole token: 10.9.9.9 is not in 10.9.9.90, nor patel@a.example in r.patel@a.example. */
const tokenOf = (value: string) => new RegExp(`${before(value)}${value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])${/^https?:/i.test(value) ? URL_GOES_ON : ""}`, "iu");

/** Identifiers only: a message the model composed has spaces and is nobody's "target". */
const isIdentifier = (v: unknown): v is string => typeof v === "string" && v.length >= 3 && v.length <= 256 && !/\s/.test(v);

/** Where one value is in structured data (or in a piece of text): as a field's whole value, or inside one. */
function find(root: unknown, lower: string, re: RegExp): { whole: string[]; inside: string[] } {
  const whole: string[] = [], inside: string[] = [];
  let named = false;
  const stack: Node[] = [{ v: root, key: undefined, up: undefined }];
  while (stack.length) {
    const n = stack.pop()!;
    if (typeof n.key === "string" && !named) named = re.test(n.key);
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
  // In no value, but part of a field name: still only text its sender wrote.
  if (!whole.length && !inside.length && named) inside.push("a field name");
  return { whole, inside };
}

/** Whether data (structured, or one piece of text) holds this value whole: as a field, or as a whole token inside one.
 *  A piece of a longer value is not that value. */
export function occurs(root: unknown, value: string): boolean {
  const hit = find(root, value.toLowerCase(), tokenOf(value));
  return hit.whole.length > 0 || hit.inside.length > 0;
}

/** `context` is what the agent was given: structured data is searched field by field, a string is one piece of text. */
export function valueSources(args: Record<string, unknown>, context: unknown, looked: Looked[]): ValueSource[] {
  return Object.entries(args).flatMap(([arg, value]) => {
    if (!isIdentifier(value)) return [];
    const re = tokenOf(value), lower = value.toLowerCase();
    const lookups: string[] = [], quoted_by: string[] = [];
    for (const l of looked) {
      if (l.asked.some((a) => a.toLowerCase() === lower)) continue;
      const hit = find(l.answer, lower, re);
      // An answer that is one piece of text is a mention, whatever it holds.
      if (hit.whole.length && typeof l.answer === "object") { if (lookups.length < SHOWN) lookups.push(l.id); }
      else if ((hit.whole.length || hit.inside.length) && quoted_by.length < SHOWN) quoted_by.push(l.id);
    }
    return [{ arg, ...find(context, lower, re), lookups, quoted_by }];
  });
}
