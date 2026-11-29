// A service refuses a title or summary that is too long, and the event decides how long it is: a long file path must not
// mean that nobody is paged and nothing is filed. A pack names its display-text fields in `clip`; the engine cuts those, and
// only those, to the field's maxLength and ends them with "…". Every other field is still refused when too long, because a
// cut id or address names something else.
import type { Schema } from "./schema.ts";
import { templatesIn, pathsIn } from "../engine/expr.ts";

type Clippable = { clip?: string[]; input_schema: Schema };

/** The ping words an escape leaves alone when a domain follows them ("x@channel.example"): a cut must not leave one bare. */
const BARE_PING = /@(?:all|channel|here|everyone)[.-]?$/iu;

function cut(s: string, max: number): string {
  let head = s.slice(0, max - 1);
  if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1); // never half of a character
  return `${head.replace(BARE_PING, "")}…`;
}

/** The input with its over-long display fields cut, and which ones were. Cutting twice changes nothing. */
export function clipText(input: unknown, action: Clippable): { input: unknown; clipped: string[] } {
  const clipped: string[] = [];
  if (!action.clip || !input || typeof input !== "object" || Array.isArray(input)) return { input, clipped };
  const out = { ...(input as Record<string, unknown>) };
  for (const k of action.clip) {
    const v = out[k], max = action.input_schema.properties?.[k]?.maxLength;
    if (typeof v !== "string" || max === undefined || v.length <= max) continue;
    out[k] = cut(v, max);
    clipped.push(k);
  }
  return { input: clipped.length ? out : input, clipped };
}

/** Problems with a pack action's `clip` list. */
export function checkClip(clip: unknown, schema: unknown, url: string, at: string): string[] {
  if (!Array.isArray(clip) || clip.some((k) => typeof k !== "string")) return [`${at}.clip must be a list of input field names`];
  const props = (schema as Schema | undefined)?.properties ?? {};
  const inUrl = templatesIn(url).flatMap(pathsIn).filter((p) => p[0] === "input");
  return (clip as string[]).flatMap((k) => {
    if (!Object.hasOwn(props, k)) return [`${at}.clip: "${k}" is not a field of input_schema`];
    const f = props[k]!;
    if (f.type !== "string" || !Number.isInteger(f.maxLength) || f.maxLength! < 2) return [`${at}.clip: "${k}" must be a string with a maxLength of 2 or more`];
    if (f.format !== undefined || f.enum !== undefined || f.const !== undefined) return [`${at}.clip: "${k}" has a format or fixed values, so a cut one would mean something else`];
    if (inUrl.some((p) => p.length === 1 || p[1] === k)) return [`${at}.clip: "${k}" is part of the web address`];
    return [];
  });
}
