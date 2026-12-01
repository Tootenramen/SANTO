// JSON from outside (events, polled sources, replies) may carry ids as numbers too large to hold exactly. JSON.parse
// rounds them without a word, and the approval card, the lookup and the containment would then all name the rounded one.
// Here such a number stays as its own digits, as text. Not a reviver: that walks by recursion, and deep nesting which
// parses today would stop being read as JSON.

const START = /["\-0-9]/g;
const NUMBER = /-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?/y;

/** Where the string that opens at `from` closes: the first quote with an even run of backslashes before it. */
function closing(text: string, from: number): number {
  for (let j = text.indexOf('"', from + 1); ; j = text.indexOf('"', j + 1)) {
    let slashes = 0;
    while (text[j - 1 - slashes] === "\\") slashes++;
    if (slashes % 2 === 0) return j;
  }
}

/** JSON.parse, except that a whole number outside the safe range comes back as its digits. Fractions and exponents are
 *  left to JSON.parse. Throws what JSON.parse throws. */
export function parseJsonExact(text: string): unknown {
  const plain = JSON.parse(text) as unknown; // only text that is already valid JSON is rewritten below
  if (!/[0-9]{16}/.test(text)) return plain; // a number that short is always held exactly
  const parts: string[] = [];
  let kept = 0;
  START.lastIndex = 0;
  for (let m = START.exec(text); m; m = START.exec(text)) {
    if (m[0] === '"') { START.lastIndex = closing(text, m.index) + 1; continue; }
    NUMBER.lastIndex = m.index;
    const n = NUMBER.exec(text)!;
    START.lastIndex = NUMBER.lastIndex;
    if (n[1] === undefined && n[2] === undefined && !Number.isSafeInteger(Number(n[0]))) {
      parts.push(text.slice(kept, m.index), '"', n[0], '"');
      kept = NUMBER.lastIndex;
    }
  }
  return parts.length ? (JSON.parse(parts.join("") + text.slice(kept)) as unknown) : plain;
}
