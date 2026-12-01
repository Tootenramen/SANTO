// A small, deterministic expression language for workflow conditions and {{ templates }}.
// No eval, no function definitions, no loops, no prototype access. Paths read only OWN properties of the scope.
// Evaluation records which step outputs were referenced (`refs`) so the engine can enforce taint rules.

import { createHash } from "node:crypto";
import { ESCAPES, escapeDeep } from "../packs/escape.ts";
import { isBlank } from "../packs/schema.ts";
import type { EscapeFormat } from "../packs/escape.ts";

export class ExprError extends Error {}

type Tok = { k: "num" | "str" | "id" | "op" | "p"; v: string };
const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
const MAX_EXPR = 500;
// Coercions never call a value's own toString/valueOf: event JSON like {"toString":1} must not be able to throw.
const toS = (x: unknown): string => (typeof x === "string" ? x : x !== null && typeof x === "object" ? (JSON.stringify(x) ?? "") : String(x ?? ""));
/**
 * Relational operators compare only number/number, string/string, or a number with a numeric string (as numbers, which
 * is what JS does). Anything else (objects, arrays, null, booleans) is simply false: no JS coercion, which an event body
 * like {"valueOf":1} could otherwise turn into a TypeError.
 */
const ordered = (l: unknown, r: unknown): boolean => {
  const k = (v: unknown) => (typeof v === "number" ? "n" : typeof v === "string" ? (v.trim() !== "" && Number.isFinite(Number(v)) ? "ns" : "s") : "x");
  const a = k(l), b = k(r);
  return a !== "x" && b !== "x" && (a === b || (a !== "s" && b !== "s") || (a === "ns" && b === "s") || (a === "s" && b === "ns"));
};
// Blank text and true/false are not numbers: JavaScript reads them as 0 and 1, so a count nobody sent would compare as 0.
const toN = (x: unknown): number => (typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" ? Number(x) : NaN);
/** A yes or no however the source wrote it, and null for anything else: an unclear value is neither. So write
 *  `bool(x) != true` for "not known to be yes" and `bool(x) == false` for "said no"; `!bool(x)` is true for both. */
const toB = (x: unknown): boolean | null => {
  const w = typeof x === "string" ? x.trim().toLowerCase() : x;
  return w === true || w === 1 || w === "true" || w === "yes" || w === "1" ? true : w === false || w === 0 || w === "false" || w === "no" || w === "0" ? false : null;
};
/** For a key with a length limit (a dedup key, an alias). Cutting one would merge two alerts that differ only at the end, so
 *  a value past the limit becomes its start, "~" and 128 bits of the SHA-256 of all of it; a shorter one is itself. */
const fitKey = (x: unknown, max: unknown): string => {
  if (typeof max !== "number" || !Number.isInteger(max) || max < 48 || max > 4096) throw new ExprError("the length must be a whole number from 48 to 4096");
  const s = toS(x);
  if (s.length <= max) return s;
  return `${s.slice(0, max - 33).replace(/[\uD800-\uDBFF]$/, "")}~${createHash("sha256").update(s, "utf8").digest("hex").slice(0, 32)}`;
};
const FUNCS: Record<string, (...a: unknown[]) => unknown> = {
  fit_key: fitKey,
  len: (x) => (typeof x === "string" || Array.isArray(x) ? x.length : x && typeof x === "object" ? Object.keys(x).length : 0),
  lower: (x) => toS(x).toLowerCase(),
  upper: (x) => toS(x).toUpperCase(),
  // Spaces off both ends; text with nothing to see in it becomes "". So `trim(x) != ''` says "something was sent".
  trim: (x) => { const s = toS(x); return isBlank(s) ? "" : s.trim(); },
  str: (x) => (typeof x === "string" ? x : JSON.stringify(x) ?? ""),
  num: (x) => toN(x),
  bool: (x) => toB(x),
  exists: (x) => x !== undefined && x !== null,
  startswith: (a, b) => toS(a).startsWith(toS(b)),
  endswith: (a, b) => toS(a).endsWith(toS(b)),
  default: (a, b) => (a === undefined || a === null || a === "" ? b : a),
  urlencode: (x) => encodeURIComponent(toS(x).toWellFormed()), // a lone surrogate would throw URIError
  chat_safe: (x) => ESCAPES.any(toS(x)), // for a chat message sent by an `http` step: event text cannot ping or hide a link
};

function lex(s: string): Tok[] {
  if (s.length > MAX_EXPR) throw new ExprError("expression too long");
  const out: Tok[] = [];
  for (let i = 0; i < s.length;) {
    const c = s[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c)) { let j = i; while (j < s.length && /[0-9.]/.test(s[j]!)) j++; out.push({ k: "num", v: s.slice(i, j) }); i = j; continue; }
    if (/[A-Za-z_]/.test(c)) { let j = i; while (j < s.length && /[A-Za-z0-9_-]/.test(s[j]!)) j++; out.push({ k: "id", v: s.slice(i, j) }); i = j; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1, v = "";
      while (j < s.length && s[j] !== c) { if (s[j] === "\\" && j + 1 < s.length) j++; v += s[j]; j++; }
      if (j >= s.length) throw new ExprError("unterminated string");
      out.push({ k: "str", v }); i = j + 1; continue;
    }
    const two = s.slice(i, i + 2);
    if (["&&", "||", "==", "!=", "<=", ">="].includes(two)) { out.push({ k: "op", v: two }); i += 2; continue; }
    if ("<>!".includes(c)) { out.push({ k: "op", v: c }); i++; continue; }
    if ("()[].,".includes(c)) { out.push({ k: "p", v: c }); i++; continue; }
    throw new ExprError(`unexpected character ${JSON.stringify(c)}`);
  }
  return out;
}

/** The arms of an expression's top-level `||` (parentheses around an arm are looked into): the expression is true whenever
 *  any one of them is, so a caller can know what is enough to make a condition fire without evaluating it. */
export function orArms(src: string): { k: string; v: string }[][] {
  /** True when the first token is a "(" that the last token closes. */
  const wrapped = (a: Tok[]): boolean => {
    if (a[0]?.k !== "p" || a[0].v !== "(") return false;
    let depth = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i]!.k === "p" && a[i]!.v === "(") depth++;
      if (a[i]!.k === "p" && a[i]!.v === ")" && --depth === 0) return i === a.length - 1;
    }
    return false;
  };
  const split = (t: Tok[]): Tok[][] => {
    const arms: Tok[][] = [[]];
    let depth = 0;
    for (const k of t) {
      if (k.k === "p" && (k.v === "(" || k.v === "[")) depth++;
      if (k.k === "p" && (k.v === ")" || k.v === "]")) depth--;
      if (depth === 0 && k.k === "op" && k.v === "||") arms.push([]); else arms.at(-1)!.push(k);
    }
    return arms.flatMap((a) => (wrapped(a) ? split(a.slice(1, -1)) : [a]));
  };
  return split(lex(src));
}

/** Every path an expression reads, as its keys, however it is spelled (`a.b`, `a['b']`, `a . b`). Read with the
 *  language's own lexer, so a path inside a string literal is not one. An expression that cannot be read gives none. */
export function pathsIn(src: string): string[][] {
  let t: Tok[];
  try { t = lex(src); } catch (e) { if (e instanceof ExprError) return []; throw e; }
  const out: string[][] = [];
  const p = (i: number, v: string) => t[i]?.k === "p" && t[i]!.v === v;
  for (let i = 0; i < t.length; i++) {
    if (t[i]!.k !== "id" || p(i + 1, "(")) continue;
    const keys = [t[i]!.v];
    for (;;) {
      if (p(i + 1, ".") && t[i + 2]?.k === "id") { keys.push(t[i + 2]!.v); i += 2; }
      else if (p(i + 1, "[") && (t[i + 2]?.k === "str" || t[i + 2]?.k === "num") && p(i + 3, "]")) { keys.push(t[i + 2]!.v); i += 3; }
      else break;
    }
    out.push(keys);
  }
  return out;
}
/** The expressions in a template string's {{ }}. */
export const templatesIn = (s: string): string[] => [...s.matchAll(TPL)].map((m) => m[1]!);

export type Scope = Record<string, unknown>;
/** `escape`: what every {{ }} result is held to by `resolve`. The template's own literal text is not touched. */
export type Ctx = { scope: Scope; refs: Set<string>; secretsOk: boolean; onSecret?: (name: string) => string; escape?: EscapeFormat };

class P {
  t: Tok[]; i = 0; c: Ctx; secretsRead = 0;
  constructor(t: Tok[], c: Ctx) { this.t = t; this.c = c; }
  is(k: Tok["k"], v?: string) { const x = this.t[this.i]; return !!x && x.k === k && (v === undefined || x.v === v); }
  eat(k: Tok["k"], v?: string) { if (!this.is(k, v)) throw new ExprError(`expected ${v ?? k}`); return this.t[this.i++]!; }
  or(): unknown { let l = this.and(); while (this.is("op", "||")) { this.i++; const r = this.and(); l = !!l || !!r; } return l; }
  and(): unknown { let l = this.not(); while (this.is("op", "&&")) { this.i++; const r = this.not(); l = !!l && !!r; } return l; }
  not(): unknown { if (this.is("op", "!")) { this.i++; return !this.not(); } return this.cmp(); }
  cmp(): unknown {
    const l = this.prim();
    const x = this.t[this.i];
    const isOp = x && ((x.k === "op" && ["==", "!=", "<", "<=", ">", ">="].includes(x.v)) || (x.k === "id" && (x.v === "in" || x.v === "contains")));
    if (!isOp) return l;
    this.i++;
    const r = this.prim();
    switch (x!.v) {
      // A missing field equals null (as exists() and default() already treat it): `event.body.alert != null` must not be
      // true for an event with no alert, or a trigger written that way fires on everything.
      case "==": return (l ?? null) === (r ?? null);
      case "!=": return (l ?? null) !== (r ?? null);
      case "<": return ordered(l, r) && (l as number) < (r as number);
      case "<=": return ordered(l, r) && (l as number) <= (r as number);
      case ">": return ordered(l, r) && (l as number) > (r as number);
      case ">=": return ordered(l, r) && (l as number) >= (r as number);
      case "in": return Array.isArray(r) ? r.includes(l) : typeof r === "string" ? r.includes(toS(l)) : false;
      default: return Array.isArray(l) ? l.includes(r) : typeof l === "string" ? l.includes(toS(r)) : false;
    }
  }
  prim(): unknown {
    const x = this.t[this.i];
    if (!x) throw new ExprError("unexpected end");
    if (x.k === "num") { this.i++; return Number(x.v); }
    if (x.k === "str") { this.i++; return x.v; }
    if (x.k === "p" && x.v === "(") { this.i++; const v = this.or(); this.eat("p", ")"); return v; }
    if (x.k === "id") {
      this.i++;
      if (x.v === "true") return true;
      if (x.v === "false") return false;
      if (x.v === "null") return null;
      if (this.is("p", "(")) {
        this.i++;
        const args: unknown[] = [], secretsBefore = this.secretsRead;
        while (!this.is("p", ")")) { args.push(this.or()); if (this.is("p", ",")) this.i++; else break; }
        this.eat("p", ")");
        const f = Object.hasOwn(FUNCS, x.v) ? FUNCS[x.v] : undefined;
        if (!f) throw new ExprError(`unknown function ${x.v}`);
        // Records mask a secret as a whole value: a shortened one would show its start.
        if (x.v === "fit_key" && this.secretsRead !== secretsBefore) throw new ExprError("fit_key: not for secrets");
        try { return f(...args); } catch (e) { throw new ExprError(`${x.v}: ${(e as Error).message}`); } // contract: only ExprError escapes
      }
      return this.path(x.v);
    }
    throw new ExprError(`unexpected token ${x.v}`);
  }
  path(root: string): unknown {
    const keys: string[] = [root];
    while (this.is("p", ".") || this.is("p", "[")) {
      if (this.is("p", ".")) { this.i++; keys.push(this.eat("id").v); }
      else { this.i++; const k = this.t[this.i++]; if (!k || (k.k !== "num" && k.k !== "str")) throw new ExprError("bad index"); keys.push(k.v); this.eat("p", "]"); }
    }
    if (keys.some((k) => FORBIDDEN.has(k))) throw new ExprError("forbidden key");
    if (keys[0] === "steps" && keys[1]) this.c.refs.add(keys[1]);
    if (keys[0] === "vars" && keys[1]) this.c.refs.add(`vars.${keys[1]}`); // step ids cannot contain ".", so no collision
    if ((keys[0] === "steps" || keys[0] === "vars") && !keys[1]) this.c.refs.add("*"); // the whole map depends on everything in it
    if (keys[0] === "secrets") {
      if (!this.c.secretsOk) throw new ExprError("secrets are only available in http steps");
      if (!keys[1] || !this.c.onSecret) throw new ExprError("unknown secret");
      this.secretsRead++;
      return this.c.onSecret(keys[1]);
    }
    let cur: unknown = Object.hasOwn(this.c.scope, keys[0]!) ? this.c.scope[keys[0]!] : undefined;
    for (const k of keys.slice(1)) {
      if (cur === null || cur === undefined) return undefined;
      if (Array.isArray(cur)) { cur = /^\d+$/.test(k) ? cur[Number(k)] : k === "length" ? cur.length : undefined; continue; }
      if (typeof cur === "object" && Object.hasOwn(cur as object, k)) cur = (cur as Record<string, unknown>)[k];
      else return undefined;
    }
    return cur;
  }
}

export function evalExpr(src: string, ctx: Ctx): unknown {
  const p = new P(lex(src), ctx);
  const v = p.or();
  if (p.i !== p.t.length) throw new ExprError("trailing tokens");
  return v;
}

export function checkExpr(src: string): void { evalExpr(src, { scope: {}, refs: new Set(), secretsOk: true, onSecret: () => "" }); }

const TPL = /\{\{([^{}]*)\}\}/g;
const MAX_OUT = 1_000_000;

/** Resolve {{ }} in any JSON value. A string that is exactly one template keeps the expression's type. */
export function resolve(v: unknown, ctx: Ctx, depth = 0): unknown {
  if (depth > 12) throw new ExprError("template nesting too deep");
  if (typeof v === "string") {
    const one = /^\s*\{\{([^{}]*)\}\}\s*$/.exec(v);
    const esc = ctx.escape;
    if (one) return esc ? escapeDeep(evalExpr(one[1]!, ctx), esc) : evalExpr(one[1]!, ctx);
    const out = v.replace(TPL, (_m, e: string) => { const r = evalExpr(e, ctx); if (r === undefined || r === null) return ""; const s = typeof r === "string" ? r : JSON.stringify(r); return esc ? ESCAPES[esc](s) : s; });
    if (out.length > MAX_OUT) throw new ExprError("template output too large");
    return out;
  }
  if (Array.isArray(v)) return v.map((x) => resolve(x, ctx, depth + 1));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x, ctx, depth + 1)]));
  return v;
}

export function checkTemplates(v: unknown, depth = 0): void {
  if (depth > 12) throw new ExprError("too deep");
  if (typeof v === "string") { for (const m of v.matchAll(TPL)) checkExpr(m[1]!); return; }
  if (Array.isArray(v)) v.forEach((x) => checkTemplates(x, depth + 1));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => checkTemplates(x, depth + 1));
}
