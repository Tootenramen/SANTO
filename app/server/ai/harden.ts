// Prompt hardening for untrusted data. Every byte that came from an event, a tool result or a model is DATA: before it
// is placed between <untrusted_data> fences it is stripped of invisible/bidi/tag characters (which can hide instructions
// from a human reviewer while a model still reads them) and any fence-lookalike inside it is defanged, so the data can
// never close its own fence and speak as the operator.

export const FENCE_OPEN = "<untrusted_data>";
export const FENCE_CLOSE = "</untrusted_data>";

// Zero-width and joiner characters, bidi embeddings/overrides/isolates, the BOM, soft hyphen, the Unicode TAG block
// (U+E0000..U+E007F, "ASCII smuggling") and variation selectors. All are invisible in a UI and have no place in SOC data.
const INVISIBLE = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFE00-\uFE0F\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
// Any spelling of a fence tag: case-insensitive, optional spaces/slash, underscore or hyphen, fullwidth brackets.
const FENCE_LIKE = /[<\uFF1C\u2039\u3008]\s*(?:\/\s*)?untrusted[\s_-]*data\b[^>\uFF1E\u203A\u3009]{0,64}[>\uFF1E\u203A\u3009]?/gi;

export type Sanitized = { text: string; invisible: number; fences: number };

/** Clean one piece of untrusted text. Counts what it removed so the run record can show it. */
export function sanitizeUntrusted(s: string): Sanitized {
  let invisible = 0, fences = 0;
  let text = s.normalize("NFC").replace(INVISIBLE, () => { invisible++; return ""; });
  text = text.replace(FENCE_LIKE, () => { fences++; return "[fence-removed]"; });
  return { text, invisible, fences };
}

// Everything a renderer may treat as a line break (CommonMark ends a line at a lone CR), plus the other C0/C1 controls.
const LINE_OR_CONTROL = /(?:\r\n|[\x00-\x1F\x7F-\x9F\u2028\u2029])/g;

// Whole runs, matched once and judged in the callback: a pattern that looks ahead from inside a run costs its square.
// One match takes at most this many: with no limit, a letter and then 9 million joiners overflowed the stack.
const UNSEEN_RUNS = new RegExp(`${INVISIBLE.source}{1,4096}`, "gu");
// One or two joiners or variation selectors, away from Latin letters and digits, are real text: emoji and several scripts.
const PART_OF_TEXT = /^[‌‍︀-️\u{E0100}-\u{E01EF}]{1,2}$/u;
const LATIN_OR_DIGIT = /[A-Za-z0-9]/;
/** Characters written out one by one; a longer run is counted, so that a sender cannot make a line eight times longer. */
const WRITTEN_OUT = 8;

function marked(run: string, at: number, whole: string): string {
  if (PART_OF_TEXT.test(run) && !LATIN_OR_DIGIT.test(whole.charAt(at - 1)) && !LATIN_OR_DIGIT.test(whole.charAt(at + run.length))) return run;
  const all = [...run];
  return all.length > WRITTEN_OUT ? `[${all.length} characters that cannot be seen]` : all.map((x) => `[U+${x.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`).join("");
}

/** Untrusted text for a single line a human reads: no way to start a line, and every invisible or reordering character
 *  written out as [U+....]. Deleting one would show a person other text than the one that is sent: "ad<zero width
 *  space>min" would read "admin". A line with nothing else to see stays empty. What a model is given is stripped instead. */
export function oneLine(s: string): string {
  const bare = sanitizeUntrusted(s).text.replace(LINE_OR_CONTROL, " ");
  if (!/\S/.test(bare)) return bare;
  return s.normalize("NFC").replace(UNSEEN_RUNS, marked).replace(FENCE_LIKE, "[fence-removed]").replace(LINE_OR_CONTROL, " ");
}

/** Wrap untrusted text in a fence after sanitizing it. */
export function fence(s: string, max = 60_000): string {
  return `${FENCE_OPEN}\n${sanitizeUntrusted(s).text.slice(0, max)}\n${FENCE_CLOSE}`;
}

/**
 * Providers call this on every prompt. The trusted part is everything before the FIRST open fence; the untrusted part is
 * everything after it up to the LAST close fence, which may itself contain forged fences. Rebuild it so exactly one
 * fence pair remains. A prompt without a fence is returned unchanged (nothing untrusted in it by construction).
 */
export function hardenPrompt(prompt: string): { prompt: string; invisible: number; fences: number } {
  const open = prompt.indexOf(FENCE_OPEN);
  if (open < 0) return { prompt, invisible: 0, fences: 0 };
  const close = prompt.lastIndexOf(FENCE_CLOSE);
  const head = prompt.slice(0, open);
  const body = close > open ? prompt.slice(open + FENCE_OPEN.length, close) : prompt.slice(open + FENCE_OPEN.length);
  const tail = close > open ? prompt.slice(close + FENCE_CLOSE.length) : "";
  const s = sanitizeUntrusted(body);
  // Text after the last close fence was built by the trusted caller (e.g. a format reminder); it is kept as is.
  return { prompt: `${head}${FENCE_OPEN}${s.text}${FENCE_CLOSE}${tail}`, invisible: s.invisible, fences: s.fences };
}

/** Count fence pairs, for tests and the run record. */
export function fenceCount(prompt: string): { open: number; close: number } {
  return { open: prompt.split(FENCE_OPEN).length - 1, close: prompt.split(FENCE_CLOSE).length - 1 };
}

/** Invisible characters left in a string (0 after sanitizing). */
export function invisibleCount(s: string): number { return (s.match(INVISIBLE) ?? []).length; }
