// A small, closed subset of JSON Schema for pack action inputs. Unknown keywords are refused when a schema is checked,
// so a pack can never believe it is validating something this code silently ignores. No regex `pattern` (ReDoS).
export type Schema = {
  type?: "string" | "number" | "integer" | "boolean" | "object" | "array" | "null";
  description?: string; title?: string; default?: unknown; examples?: unknown[];
  enum?: unknown[]; const?: unknown;
  minLength?: number; maxLength?: number; minimum?: number; maximum?: number;
  properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean;
  items?: Schema; minItems?: number; maxItems?: number;
  format?: "email" | "uri" | "ipv4" | "hostname";
};

const KEYS = new Set(["type", "description", "title", "default", "examples", "enum", "const", "minLength", "maxLength", "minimum", "maximum",
  "properties", "required", "additionalProperties", "items", "minItems", "maxItems", "format"]);
const TYPES = new Set(["string", "number", "integer", "boolean", "object", "array", "null"]);
const FORMATS: Record<string, (s: string) => boolean> = {
  email: (s) => /^[^\s@]{1,64}@[^\s@]{1,253}$/.test(s),
  uri: (s) => { try { return /^https?:$/.test(new URL(s).protocol); } catch { return false; } },
  ipv4: (s) => /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s),
  hostname: (s) => s.length <= 253 && /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?)*$/i.test(s),
};

/** Problems with the schema itself (pack authoring errors). */
export function checkSchema(s: unknown, at = "schema", depth = 0): string[] {
  if (depth > 8) return [`${at}: nested too deep`];
  if (!s || typeof s !== "object" || Array.isArray(s)) return [`${at}: must be an object`];
  const x = s as Record<string, unknown>;
  const errs: string[] = [];
  for (const k of Object.keys(x)) if (!KEYS.has(k)) errs.push(`${at}: unsupported keyword "${k}"`);
  if (x.type !== undefined && !TYPES.has(x.type as string)) errs.push(`${at}.type: unknown type`);
  if (x.format !== undefined && !Object.hasOwn(FORMATS, x.format as string)) errs.push(`${at}.format: unknown format`);
  if (x.enum !== undefined && !Array.isArray(x.enum)) errs.push(`${at}.enum: must be an array`);
  if (x.required !== undefined && (!Array.isArray(x.required) || x.required.some((r) => typeof r !== "string"))) errs.push(`${at}.required: must be an array of names`);
  for (const k of ["minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems"]) if (x[k] !== undefined && typeof x[k] !== "number") errs.push(`${at}.${k}: must be a number`);
  if (x.properties !== undefined) {
    if (!x.properties || typeof x.properties !== "object") errs.push(`${at}.properties: must be an object`);
    else for (const [k, v] of Object.entries(x.properties)) errs.push(...checkSchema(v, `${at}.properties.${k}`, depth + 1));
  }
  if (x.items !== undefined) errs.push(...checkSchema(x.items, `${at}.items`, depth + 1));
  return errs;
}

const typeOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

/** Nothing a reader would see: only spaces, control characters and zero-width characters (or nothing at all). */
// Asked as "is there one visible character?": the anchored form ran out of stack on very long two-byte text.
export const isBlank = (s: string): boolean => !/[^\s\p{Cc}\p{Cf}]/u.test(s);

/** Fields that ask for at least one character and were given only blank text. Not part of `validate`, which also judges
 *  what other systems send and what people type: this is the rule for what SANTO itself is about to send. */
export function blankInputs(v: unknown, s: Schema, at = "input", out: string[] = [], depth = 0): string[] {
  if (out.length >= 20 || depth > 8) return out;
  if (typeof v === "string") { if ((s.minLength ?? 0) >= 1 && v.length >= s.minLength! && isBlank(v)) out.push(`${at}: blank`); }
  else if (Array.isArray(v)) { if (s.items) v.slice(0, 1000).forEach((x, i) => blankInputs(x, s.items!, `${at}[${i}]`, out, depth + 1)); }
  else if (v !== null && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) if (s.properties && Object.hasOwn(s.properties, k)) blankInputs(x, s.properties[k]!, `${at}.${k}`, out, depth + 1);
  }
  return out;
}

/** Problems with a value against a schema. Returns at most 20 messages. */
export function validate(v: unknown, s: Schema, at = "input", out: string[] = [], depth = 0): string[] {
  if (out.length >= 20 || depth > 8) return out;
  if (s.type) {
    const t = typeOf(v);
    // However it was written (1e300, or a fraction JSON.parse rounded off): such a number is not the one that was sent.
    if (s.type === "integer" && Number.isInteger(v) && !Number.isSafeInteger(v)) { out.push(`${at}: a whole number too large to hold exactly`); return out; }
    const ok = s.type === "integer" ? Number.isInteger(v) : s.type === "number" ? t === "number" && Number.isFinite(v as number) : t === s.type;
    if (!ok) { out.push(`${at}: expected ${s.type}, got ${t}`); return out; }
  }
  if (s.const !== undefined && JSON.stringify(v) !== JSON.stringify(s.const)) out.push(`${at}: must equal ${JSON.stringify(s.const)}`);
  if (s.enum && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) out.push(`${at}: must be one of ${s.enum.map((e) => JSON.stringify(e)).join(", ")}`);
  if (typeof v === "string") {
    if (s.minLength !== undefined && v.length < s.minLength) out.push(`${at}: shorter than ${s.minLength}`);
    if (s.maxLength !== undefined && v.length > s.maxLength) out.push(`${at}: longer than ${s.maxLength}`);
    if (s.format && !FORMATS[s.format]!(v)) out.push(`${at}: not a valid ${s.format}`);
  }
  if (typeof v === "number") {
    if (s.minimum !== undefined && v < s.minimum) out.push(`${at}: below ${s.minimum}`);
    if (s.maximum !== undefined && v > s.maximum) out.push(`${at}: above ${s.maximum}`);
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) out.push(`${at}: fewer than ${s.minItems} items`);
    if (s.maxItems !== undefined && v.length > s.maxItems) out.push(`${at}: more than ${s.maxItems} items`);
    if (s.items) v.slice(0, 1000).forEach((x, i) => validate(x, s.items!, `${at}[${i}]`, out, depth + 1));
  }
  if (typeOf(v) === "object") {
    const o = v as Record<string, unknown>;
    for (const r of s.required ?? []) if (!Object.hasOwn(o, r) || o[r] === undefined) out.push(`${at}.${r}: required`);
    const props = s.properties ?? {};
    for (const [k, x] of Object.entries(o)) {
      if (Object.hasOwn(props, k)) validate(x, props[k]!, `${at}.${k}`, out, depth + 1);
      else if (s.additionalProperties === false) out.push(`${at}.${k}: not allowed`);
    }
  }
  return out;
}
