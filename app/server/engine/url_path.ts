// A value put into the path of a URL must name one thing. Missing, "." or "..", it moves the request: DELETE
// {base}/rules/{id} becomes a DELETE of the collection or of {base}/. Percent-encoding does not help, because dots are left
// alone and URL parsing folds dot segments away (written as %2e too). So the URL is built piece by piece, and a path
// segment that a value had a part in is checked before anything is sent, and a value may not bring a "?" or "#". Not checked: what the author or operator wrote,
// the query, and a value that opens the URL (it is the address itself, which the egress allowlist judges).
// (packs' request, 2026-11-29: templates/path_segments.test.ts)

const PIECE = /\{\{([^{}]*)\}\}/g;
const OPERATOR = /^\s*(config|secrets)\.[A-Za-z0-9_]+\s*$/;
/** "." or "..", as the URL parser reads it: tabs and line breaks are dropped first, and %2e is a dot. */
const DOTS = /^(?:\.|%2e){1,2}$/i;

/** Without the controls and spaces the URL parser strips from the ends of a URL, so ".." and a NUL at the end of one is
 *  still "..". A loop: a pattern anchored at the end costs the square of a long run that is not at the end. */
function bare(s: string): string {
  let a = 0, b = s.length;
  while (a < b && s.charCodeAt(a) <= 32) a++;
  while (b > a && s.charCodeAt(b - 1) <= 32) b--;
  return s.slice(a, b).trim();
}

type Segment = { text: string; by?: string; mustName: boolean };

/** `put` turns one {{ }} into the text that goes into the URL. Returns the URL, or the expression whose value would
 *  change the address. */
export function buildUrl(tpl: string, put: (expr: string) => string): { url: string } | { moved: string } {
  let url = "", seg: Segment = { text: "", mustName: false }, inPath = true, moved: string | undefined;
  const end = () => {
    const t = bare(seg.text.replace(/[\t\r\n]/g, ""));
    if (seg.by !== undefined && (DOTS.test(t) || (seg.mustName && t === ""))) moved ??= seg.by;
  };
  /** `by` is the expression the text came from, undefined for the author's and the operator's own. */
  const add = (text: string, by?: string) => {
    url += text;
    // An empty value still stands in its segment: that is the case that leaves the segment empty.
    if (by !== undefined) { seg.by = by; seg.mustName = true; }
    for (const c of text) {
      if (!inPath) return;
      if (c === "?" || c === "#") {
        // From a value it would turn the rest of the author's path into a query or a fragment: DELETE
        // {base}/rules/42#/sessions deletes the rule (security's url_cut.test.ts). urlencode() sends it as a character.
        if (by !== undefined) moved ??= by;
        end(); inPath = false;
      }
      // A "/" inside a value starts segments the author never asked to be named: those may be empty, never dots.
      else if (c === "/" || c === "\\") { end(); seg = { text: "", by, mustName: false }; }
      else seg.text += c;
    }
  };
  let at = 0;
  for (const m of tpl.matchAll(PIECE)) {
    add(tpl.slice(at, m.index));
    const e = m[1]!, own = m.index === 0 || OPERATOR.test(e);
    add(put(e), own ? undefined : e.trim());
    at = m.index + m[0].length;
  }
  add(tpl.slice(at));
  if (inPath) end();
  return moved === undefined ? { url } : { moved };
}
