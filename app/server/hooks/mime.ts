// PAR-8 email trigger, parsing half: a raw RFC 822 / MIME message (what inbound-mail services such as SES, Mailgun or
// SendGrid can POST to a webhook) becomes a structured event body. Dependency-free and bounded: at most 200 parts, nesting
// depth 8, headers 64 KB. Attachments are described (name, type, size, sha256), never inlined; HTML is kept as text for
// the workflow (it is untrusted data like any event field, never rendered as HTML by the console).
import { createHash } from "node:crypto";

export const MIME_LIMITS = { parts: 200, depth: 8, headerBytes: 65_536, textChars: 200_000 };

export type Attachment = { filename: string | null; content_type: string; size: number; sha256: string };
export type ParsedEmail = {
  from: string; duplicate_from: boolean; to: string[]; cc: string[]; reply_to: string | null; subject: string; date: string | null; message_id: string | null;
  headers: Record<string, string>; text: string; html: string; attachments: Attachment[]; urls: string[];
  auth: { spf: string | null; dkim: string | null; dmarc: string | null };
};

type Part = { headers: Record<string, string>; body: Buffer };

function splitHead(raw: Buffer): { head: string; body: Buffer } {
  const s = raw.toString("latin1");
  const m = /\r?\n\r?\n/.exec(s);
  if (!m) return { head: s.slice(0, MIME_LIMITS.headerBytes), body: Buffer.alloc(0) };
  return { head: s.slice(0, Math.min(m.index, MIME_LIMITS.headerBytes)), body: raw.subarray(m.index + m[0].length) };
}

/** Unfold and parse headers; repeated headers are joined with ", " (lowercase names). */
function parseHeaders(head: string, first?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    if (!/^[!-9;-~]+$/.test(k)) continue;
    const v = decodeWords(line.slice(i + 1).trim());
    if (first && first[k] === undefined) first[k] = v;
    out[k] = out[k] === undefined ? v : `${out[k]}, ${v}`;
  }
  return out;
}

/** RFC 2047 encoded words (=?charset?B|Q?...?=). Unknown charsets fall back to latin1. */
export function decodeWords(s: string): string {
  return s.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=(\s+(?==\?))?/g, (_m, cs: string, enc: string, txt: string) => {
    const bytes = enc.toUpperCase() === "B" ? Buffer.from(txt, "base64") : qp(txt.replace(/_/g, " "), true);
    return decodeCharset(bytes, cs);
  });
}

function decodeCharset(b: Buffer, cs: string | undefined): string {
  const c = (cs ?? "utf-8").toLowerCase();
  try { return new TextDecoder(c === "us-ascii" ? "utf-8" : c).decode(b); } catch { return b.toString("latin1"); }
}

function qp(s: string, header = false): Buffer {
  const t = header ? s : s.replace(/=\r?\n/g, "");
  const out: number[] = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) { out.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(t.charCodeAt(i) & 0xff);
  }
  return Buffer.from(out);
}

function param(v: string | undefined, name: string): string | null {
  if (!v) return null;
  const m = new RegExp(`(?:^|;)\\s*${name}\\*?=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i").exec(v);
  if (!m) return null;
  const raw = m[1] ?? m[2] ?? "";
  const ext = /^([^']*)'[^']*'(.*)$/.exec(raw); // RFC 2231 charset''percent-encoded
  if (ext && new RegExp(`${name}\\*=`, "i").test(v)) { try { return decodeURIComponent(ext[2]!); } catch { return ext[2]!; } }
  return decodeWords(raw);
}

function decodeBody(p: Part): Buffer {
  const cte = (p.headers["content-transfer-encoding"] ?? "").toLowerCase().trim();
  if (cte === "base64") return Buffer.from(p.body.toString("latin1").replace(/[^A-Za-z0-9+/=]/g, ""), "base64");
  if (cte === "quoted-printable") return qp(p.body.toString("latin1"));
  return p.body;
}

function walk(raw: Buffer, depth: number, acc: { text: string[]; html: string[]; attachments: Attachment[]; parts: number }, top?: Part) {
  if (++acc.parts > MIME_LIMITS.parts || depth > MIME_LIMITS.depth) return;
  const part: Part = top ?? (() => { const { head, body } = splitHead(raw); return { headers: parseHeaders(head), body }; })();
  const ct = part.headers["content-type"] ?? "text/plain";
  const type = ct.split(";")[0]!.trim().toLowerCase();
  if (type.startsWith("multipart/")) {
    const b = param(ct, "boundary");
    if (!b) return;
    const s = part.body.toString("latin1");
    const pieces = s.split(new RegExp(`\\r?\\n?--${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:--)?[ \\t]*\\r?\\n?`));
    for (const piece of pieces.slice(1)) { if (piece.trim() === "") continue; walk(Buffer.from(piece, "latin1"), depth + 1, acc); }
    return;
  }
  if (type === "message/rfc822") { walk(decodeBody(part), depth + 1, acc); return; }
  const disp = part.headers["content-disposition"] ?? "";
  const filename = param(disp, "filename") ?? param(ct, "name");
  const data = decodeBody(part);
  if (/^attachment/i.test(disp) || filename || !type.startsWith("text/")) {
    acc.attachments.push({ filename, content_type: type, size: data.length, sha256: createHash("sha256").update(data).digest("hex") });
    return;
  }
  const txt = decodeCharset(data, param(ct, "charset") ?? undefined);
  (type === "text/html" ? acc.html : acc.text).push(txt);
}

const addrs = (v: string | undefined) => {
  const out: string[] = [];
  if (!v) return out;
  let start = 0, quoted = false;
  for (let i = 0; i <= v.length && out.length < 100; i++) {
    const c = i < v.length ? v[i] : ",";
    if (c === '"') quoted = !quoted;
    else if (c === "," && (!quoted || i === v.length)) {
      const piece = v.slice(start, i).trim();
      if (piece) out.push(piece);
      start = i + 1;
    }
  }
  return out;
};

/** Split on ';' outside quoted strings and (nested) comments; comments are blanked (RFC 8601 resinfo). */
export function resinfos(v: string): string[] {
  const out: string[] = []; let cur = "", depth = 0, q = false;
  for (let i = 0; i < v.length; i++) {
    const c = v[i]!;
    if (c === "\\" && (q || depth) && i + 1 < v.length) { if (q) cur += c + v[i + 1]; i++; continue; }
    if (q) { cur += c; if (c === '"') q = false; continue; }
    if (depth) { if (c === "(") depth++; else if (c === ")") depth--; continue; }
    if (c === '"') { q = true; cur += c; } else if (c === "(") { depth++; cur += " "; } else if (c === ";") { out.push(cur); cur = ""; } else cur += c;
  }
  out.push(cur); return out;
}

/** Parse a raw message. Never throws on malformed input: missing pieces come back empty. */
export function parseEmail(raw: Buffer, opts: { authservId?: string | null } = {}): ParsedEmail {
  const { head, body } = splitHead(raw);
  const first: Record<string, string> = Object.create(null);
  const headers = parseHeaders(head, first);
  const acc = { text: [] as string[], html: [] as string[], attachments: [] as Attachment[], parts: 0 };
  try { walk(raw, 0, acc, { headers, body }); } catch { /* best effort: keep what parsed */ }
  const text = acc.text.join("\n").slice(0, MIME_LIMITS.textChars);
  const html = acc.html.join("\n").slice(0, MIME_LIMITS.textChars);
  const urls = [...new Set(`${text}\n${html}`.match(/https?:\/\/[^\s"'<>)\]]{1,2000}/g) ?? [])].slice(0, 200);
  // RFC 8601: only the first (receiver-prepended) Authentication-Results counts; in each ';' resinfo only the leading
  // method=result token is a verdict. Property values (smtp.mailfrom=...) are sender-controlled data.
  const verdicts: Record<string, string> = Object.create(null);
  // CORE-19: with a configured receiver authserv-id, a header from anyone else (the sender's own) gives no verdicts.
  const infos = resinfos((first["authentication-results"] ?? "").toLowerCase());
  const want = opts.authservId?.trim().toLowerCase();
  const trusted = !want || (infos[0] ?? "").trim().split(/\s+/)[0] === want;
  for (const info of trusted ? infos.slice(1) : []) {
    const m = /^\s*([a-z][a-z0-9-]*)\s*=\s*([a-z]+)\b/.exec(info);
    if (m && verdicts[m[1]!] === undefined) verdicts[m[1]!] = m[2]!;
  }
  const verdict = (k: string) => verdicts[k] ?? null;
  const duplicateFrom = (head.match(/^from:/gim) ?? []).length > 1;
  return {
    from: first.from ?? "", duplicate_from: duplicateFrom, to: addrs(headers.to), cc: addrs(headers.cc), reply_to: headers["reply-to"] ?? null,
    subject: headers.subject ?? "", date: headers.date ?? null, message_id: headers["message-id"] ?? null,
    headers: Object.fromEntries(Object.entries(headers).slice(0, 100).map(([k, v]) => [k, v.slice(0, 2000)])),
    text, html, attachments: acc.attachments, urls, auth: { spf: verdict("spf"), dkim: verdict("dkim"), dmarc: verdict("dmarc") },
  };
}
