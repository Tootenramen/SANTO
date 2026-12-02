// Pseudonymize identifying values before any text leaves for a model. Placeholders are keyed HMACs (stable within a
// deployment, not reversible without the salt) so a model can still correlate "the same address" across a prompt.
import { createHmac } from "node:crypto";

// A secret that no secret-named key announces with ':' or '=': in a command line, a header, markup, a link, or in quotes
// with spaces in it. In these, group 1 is what stays readable (the model needs to see what was run) and the rest of the
// match is hidden. Each starts at a literal word and bounds every gap, or one event of that word repeated would stall.
const CH = String.raw`(?:[^\s"'\\]|\\(?!["']))`; // one character of a bare argument; a backslash that ends no quote
const NAMES = "password|passwd|pwd|passphrase|passcode|secret|api[_-]?key|apikey|access[_-]?key|private[_-]?key|account[_-]?key|token";
const ahead = (label: string, flags: string, ...parts: string[]): [string, RegExp] => [label, new RegExp(parts.join(""), flags)];
const FLAG = String.raw`((?<![\w-])(?:--(?:password|passwd|pass|secret|token|api-?key|client-secret|ftp-password|http-password|proxy-password)|-password)(?:[ \t]{1,8}|=)`;
/** Inside quotes: anything up to the closing quote, however many backslashes escape it. */
const inQuotes = (q: string) => String.raw`(?!\{\{)(?:[^${q}\\\r\n\u2004-\u2008]|\\+(?=[^\\${q}\r\n])){4,300}(?=\\*${q})`;
/** What may stand between a program's name and its switch: up to `max` characters of the same line, and not over
 *  another mention of the program. That mention is a start of its own and reaches the same switch, so what is hidden is
 *  the same; without the stop, an event that repeats the name cost `max` steps at every one of them. */
const upTo = (max: number, program: string) => String.raw`(?:(?!\b${program}(?:\.exe)?\b)[^\r\n]){0,${max}}?`;
/** A program's own switch for a password: the program, then within one line the switch, then the secret. */
const tool = (flags: string, program: string, flag: string) =>
  ahead("CRED", flags, String.raw`(\b${program}(?:\.exe)?\b`, upTo(300, program), String.raw`[ \t]${flag}(?:\\*["'])?)(?![-$\s"'\\])`, CH, "{3,300}");
const CONTEXT_RULES: [string, RegExp][] = [
  ...['"', "'"].map((q) => ahead("CRED", "gi", String.raw`((?:${NAMES})(?:\\*["'])?\s{0,8}[:=]\s{0,8}\\*${q})`, inQuotes(q))),
  // The rules for command lines take only a space or a tab between words. A command is one line, and the second reading
  // takes the \f in \\fs01 for a line end.
  // --password x, -Password "x y"
  ...['"', "'"].map((q) => ahead("CRED", "gi", FLAG, String.raw`\\*${q})(?!\$)`, inQuotes(q))),
  ahead("CRED", "gi", FLAG, String.raw`)(?![-$<%\[(])`, CH, "{4,300}"),
  ahead("CRED", "gi", String.raw`(ConvertTo-SecureString(?:[ \t]{1,8}-(?:String|AsPlainText|Force)){0,3}[ \t]{1,8}\\*["'])(?!\$)[^"'\\\r\n\u2004-\u2008]{3,300}(?=\\*["'])`),
  ahead("CRED", "g", String.raw`(\bcurl(?:\.exe)?\b`, upTo(300, "curl"), String.raw`[ \t](?:-u|--user)(?:[ \t]{1,8}|=)?(?:\\*["'])?[^\s:"'\\]{1,100}:)(?!\$)`, CH, "{1,300}"),
  ahead("CRED", "g", String.raw`(\bsshpass[ \t]{1,8}-p[ \t]{0,8}(?:\\*["'])?)(?![-$])`, CH, "{3,300}"),
  ahead("CRED", "gi", String.raw`(\bpsexec(?:64)?(?:\.exe)?\b`, upTo(300, "psexec(?:64)?"), String.raw`[ \t]-p[ \t]{1,8}(?:\\*["'])?)(?![-$])`, CH, "{3,300}"),
  ahead("CRED", "g", String.raw`(\bmysql(?:dump|admin)?(?:\.exe)?\b`, upTo(300, "mysql(?:dump|admin)?"), String.raw`[ \t]-p)(?![-$\s"'\\])`, CH, "{3,300}"),
  // net user NAME PASSWORD /add, net use SHARE PASSWORD /user:NAME. Without the switch it reads like prose.
  ahead("CRED", "gi", String.raw`(\bnet1?(?:\.exe)?[ \t]{1,8}user[ \t]{1,8}[^\s"'\\\/]{1,100}[ \t]{1,8}(?:\\*["'])?)(?![\/*$])`, CH, "{3,200}", String.raw`(?=(?:\\*["'])?[ \t]{1,8}\/[a-z])`),
  // net use has no switch between the gap and the value, so its gap stops only at a mention that a space follows: that
  // one reaches the same value.
  ahead("CRED", "gi", String.raw`(\bnet1?(?:\.exe)?[ \t]{1,8}use\b`, upTo(200, String.raw`net1?(?:\.exe)?[ \t]{1,8}use(?=[ \t])`), String.raw`[ \t](?:\\*["'])?)(?![\/\\*$])`, CH, "{3,200}", String.raw`(?=(?:\\*["'])?[ \t]{1,8}\/u(?:ser)?:)`),
  // <Password>x</Password>, <Data Name="Password">x</Data>
  ahead("CRED", "gi", String.raw`((?:password|passwd|passphrase|secret|token)(?:\\*["'])?\s{0,8}>)(?![\s<])[^<\r\n\u2004-\u2008]{3,300}(?=<\\?\/)`),
  // {"name": "password", "value": "x"}
  ahead("CRED", "gi", String.raw`("(?:name|key)\\*"\s{0,8}:\s{0,8}\\*"[^"\\\r\n]{0,60}?(?:password|passwd|secret|token|authorization|api[_-]?key|cookie)\\*"\s{0,8},\s{0,8}\\*"value\\*"\s{0,8}:\s{0,8}\\*")`, inQuotes('"').replace("300", "2000")),
  ahead("CRED", "gi", String.raw`(\b(?:set-)?cookie(?:\\*["'])?\s{0,8}:\s{0,8}(?:\\*["'])?)(?=[^\s"'\\=;]{1,100}=)[^"'\\\r\n\u2004-\u2008]{6,4000}`),
  // A shared access signature, and chat webhook addresses, whose last part is the whole credential.
  ahead("CRED", "gi", String.raw`([?&]sig=)[^&\s"'\\]{8,2000}`),
  ahead("SECRET", "g", String.raw`(\bhooks\.slack\.com\/(?:services|triggers)\/)[A-Za-z0-9\/_-]{20,200}`),
  ahead("SECRET", "g", String.raw`(\bdiscord(?:app)?\.com\/api\/webhooks\/\d{1,25}\/)[\w-]{20,200}`),
  ahead("SECRET", "g", String.raw`(\b(?:outlook\.office(?:365)?\.com\/webhook|webhook\.office\.com\/webhookb2)\/)[\w@.\/-]{20,300}`),
  // More programs whose own switch is what says "password". The program must be named: /p: is a build setting to one
  // and a password to another.
  tool("g", String.raw`(?:plink|pscp|psftp)`, String.raw`-pw[ \t]{1,8}`),
  tool("gi", "winrs", String.raw`[-\/]p(?:assword)?:`),
  tool("gi", String.raw`[xw]?freerdp3?`, String.raw`\/p:`),
  tool("gi", "cmdkey", String.raw`\/pass:`),
  tool("gi", "schtasks", String.raw`\/r?p[ \t]{1,8}`),
  tool("g", String.raw`(?:docker|podman|helm[ \t]{1,8}registry)[ \t]{1,8}login`, String.raw`-p[ \t]{1,8}`),
  tool("g", String.raw`(?:sqlcmd|osql|bcp)`, String.raw`-P[ \t]{0,8}`),
  tool("g", String.raw`7z[ar]?`, "-p"),
  tool("g", String.raw`(?:un)?zip`, String.raw`-P[ \t]{1,8}`),
  tool("g", String.raw`smb(?:client|map|get)`, String.raw`(?:-U[ \t]{0,8}|--user=)(?:\\*["'])?[^\s%"'\\]{1,100}%`),
  tool("g", "lftp", String.raw`-u[ \t]{1,8}(?:\\*["'])?[^\s,"'\\]{1,100},`),
  ahead("CRED", "g", String.raw`(\bhtpasswd(?:\.exe)?[ \t]{1,8}-[a-zA-Z]{0,8}b[a-zA-Z]{0,8}[ \t]{1,8}(?:-[a-zA-Z]{1,8}[ \t]{1,8}){0,3}[^\s]{1,200}[ \t]{1,8}[^\s"'\\]{1,100}[ \t]{1,8}(?:\\*["'])?)(?![-$])`, CH, "{3,300}"),
  ahead("CRED", "g", String.raw`(\becho[ \t]{1,8}(?:\\*["'])?)(?![-$])`, CH, "{3,200}", String.raw`(?=(?:\\*["'])?[ \t]{0,8}\|[ \t]{0,8}sudo[ \t]{1,8}-S\b)`),
  // openssl's "-passin pass:x"
  ahead("CRED", "g", String.raw`([ \t]-(?:pass|passin|passout)[ \t]{1,8}(?:\\*["'])?pass:)`, CH, "{3,300}"),
  // Vendors' key headers whose name does not hold one of the words above.
  ahead("CRED", "gi", String.raw`((?<![\w-])(?:x-auth-key|ocp-apim-subscription-key|x-functions-key|x-goog-api-key)(?:\\*["'])?\s{0,8}[:=]\s{0,8}(?:\\*["'])?)(?![\s$<{\[])`, CH, "{8,2000}"),
  // <add key="DbPassword" value="x" />: the key must END in the word, or "PasswordPolicyUrl" would lose its address.
  ahead("CRED", "gi", String.raw`(<add[ \t]{1,8}key=\\*"[^"\\\r\n]{0,60}?(?:password|passwd|pwd|secret|token|api[_-]?key|connectionstring)\\*"[ \t]{1,8}value=\\*")`, inQuotes('"')),
  // "pass" and "pw" are also verdicts and counts (spf=pass, pass=12), so the value needs a digit or a symbol.
  ahead("CRED", "gi", String.raw`("(?:pass|pw)\\*"\s{0,8}:\s{0,8}\\*")(?=[^"\\\r\n]{0,100}?[0-9!@#$%^*])`, inQuotes('"')),
  ahead("CRED", "gi", String.raw`((?<![\w.-])(?:pass|pw)=(?:\\*["'])?)(?![$%{<\[])(?=[^\s"'\\&;,]{0,100}?[0-9!@#%^*])[^\s"'\\&;,]{6,200}`),
];

// Every rule must stay linear on hostile text (hostile.test.ts): this runs on whole events, on the loop ingress shares.
// Order matters: credentials first (a URL password would otherwise be half-eaten by EMAIL, a Slack token split by CARD).
const RULES: [string, RegExp][] = [
  // A PEM private key, to its end line or, cut short, as far as key text goes. First: the rule for a secret-named field
  // ("private_key": "-----BEGIN ...") would take the first word only and leave the key.
  ["SECRET", /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?:[A-Za-z0-9+/=\s:,.()\\]|-(?!----))*(?:-----END [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----)?/g],
  // user:password in a URL (only the userinfo is replaced).
  ["URLCRED", /(?<=:\/\/)[^\s:@/?#]+:[^\s@/?#]+(?=@)/g],
  // A password with a "?" or "#" written as it is. "host:8443?next=a@b" is a port and a query, so digits then one of
  // those (or an empty port) are not taken for one.
  ["URLCRED", /(?<=:\/\/)[^\s:@/?#]{1,100}:(?!\d{0,5}[?#])[^\s@/?#]{0,200}[?#][^\s@/]{0,200}(?=@)/g],
  ...CONTEXT_RULES,
  // The VALUE of a secret-named key, in key=value, key: value and JSON forms ("api_key": "..."), also when the JSON is
  // itself a string inside the event (\"password\": \"...\"). "access_token: Bearer x": the credential is x, and the
  // scheme before it goes with it, or the scheme alone was hidden and x was sent.
  ["CRED", /(?=[^\s"'\\,;&}]{4})(?<=\b\w*(?:password|passwd|pwd|passphrase|secret|client[_-]?secret|secret[_-]?key|api[_-]?key|apikey|access[_-]?key|private[_-]?key|token|auth[_-]?token|access[_-]?token|refresh[_-]?token|passcode|account[_-]?key|shared[_-]?access[_-]?key)\\?["']?\s*[:=]\s*\\?["']?)(?:(?:bearer|basic|token|api-?key|ssws|oauth)[ \t]{1,8}(?=[^\s"'\\,;&}]{8}))?[^\s"'\\,;&}]{4,}/gi],
  // Vendor credentials recognisable by prefix (Slack, GitHub, GitLab, OpenAI/Anthropic-style, Stripe, Google API keys).
  ["SECRET", /\b(?:xox[abprse]-[A-Za-z0-9-]{10,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{30,}|SG\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{30,64})/g],
  // AWS access key ids (20 chars: too short for TOKEN).
  ["KEYID", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  // Authorization with a scheme other than Bearer or Basic (Token, ApiKey, Okta's SSWS...). After the rules that know
  // a vendor's key by its prefix, so that such a key keeps their label.
  ahead("CRED", "gi", String.raw`(\bauthorization(?:\\*["'])?\s{0,8}[:=]\s{0,8}(?:\\*["'])?(?:token|api-?key|ssws|oauth|key|splunk|digest|geniekey|zoho-oauthtoken)[ \t]{1,8})`, CH, "{8,2000}"),
  // The name may hold letters of any alphabet, apostrophes between its parts (o'brien) and Entra's guest mark
  // (user_gmail.com#EXT#@tenant). A start right after any name character and an apostrophe is inside a name, never a new
  // one: allowing it after ".'" made a.'a.'a.' cost the square of its length (quality).
  ["EMAIL", /(?<![\p{L}\p{N}._%+-])(?<![\p{L}\p{N}._%+-]')[\p{L}\p{N}._%+-]+(?:'[\p{L}\p{N}._%+-]+)*(?:#[Ee][Xx][Tt]#)?@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu],
  ["IPV4", /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g],
  // IPv6: the full 8-group form, or a compressed form with "::" and a group after it (times like 15:04:05 never match).
  ["IPV6", /\b(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}\b|(?:\b[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?::[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}\b/gi],
  ["MAC", /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi],
  ["BEARER", /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g],
  // The same written another way (header names and schemes have no case). A digit tells it from "the bearer instruments".
  ["BEARER", /\b(?:bearer|BEARER)\s+(?=[A-Za-z._~+/=-]{0,200}\d)[A-Za-z0-9._~+/=-]{8,}/g],
  // After the header's own name there is no prose to spare: any bearer value goes, a digit in it or not.
  ahead("BEARER", "gi", String.raw`(\bauthorization(?:\\*["'])?\s{0,8}[:=]\s{0,8}(?:\\*["'])?bearer[ \t]{1,8})`, CH, "{8,2000}"),
  // An Authorization header's Basic value: base64 of name:password (isBasic tells it from the English word).
  ["BEARER", /\b[Bb][Aa][Ss][Ii][Cc]\s+[A-Za-z0-9+/]{8,}={0,2}(?![A-Za-z0-9+/=])/g],
  ["JWT", /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*?eyJ[A-Za-z0-9_-]{5})[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g],
  ["CARD", /\b(?:\d[ -]?){13,19}\b/g],
  ["SSN", /\b\d{3}-\d{2}-\d{4}\b/g],
  // Phone numbers with separators (MFA push targets, SMS): +1 (415) 555-0132, 415.555.0132. Bare digit runs are not phones.
  ["PHONE", /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/g],
  ["TOKEN", /\b[A-Za-z0-9_-]{32,}\b/g],
];

// File hashes are public indicators the model must be able to read (and a model may recognise a famous one), but a bare
// 32/40/64-hex string can also be an API secret. So a hash stays visible only when its own key names it a hash
// (sha256: ..., "md5": "...", file_hash=...) and its length is exactly md5/sha1/sha256; anything else stays a TOKEN.
const HASH_HEX = /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i;
const HASH_KEY = /\b\w*(?:md5|sha-?1|sha-?256|imphash|hash)\w*\\?["']?\s*[:=]\s*\\?["']?$/i;
const SECRETISH = /secret|key|token|pass|api|auth|cred|salt|sign/i;
function isNamedHash(m: string, offset: number, whole: string): boolean {
  if (!HASH_HEX.test(m)) return false;
  const k = HASH_KEY.exec(whole.slice(Math.max(0, offset - 40), offset));
  return !!k && !SECRETISH.test(k[0]); // "secret_hash_key", "password_hash", "hmac_signing_hash" stay hidden
}

// In JSON text a line break is the two characters \ and n, and the n glues itself to what follows: "\n10.0.0.7" has no
// word boundary before the 10, so addresses, keys and card numbers at the start of a line went to the model as they were.
// While the rules run, each such escape is one rare space character, and afterwards it is the escape again. Only in
// text that looks like JSON, whole or after some words (elsewhere \n is part of a Windows name), and only an escape:
// after an even number of backslashes the letter is the sender's own. JSON kept as a string inside JSON, however deep,
// is left to the second reading below.
const LOOKS_JSON = /^\s*[[{"]|\{\s*"[^"\n]{0,200}"\s*:/;
const ESCAPES = "bfnrt", STAND_INS = "\u2004\u2005\u2006\u2007\u2008";
const STAND_IN = /[\u2004-\u2008]/g;
const hideEscapes = (s: string) => s.replace(/(?<!\\)((?:\\\\)*)\\([bfnrt])/g, (_m, pairs: string, c: string) => pairs + STAND_INS[ESCAPES.indexOf(c)]);
const showEscapes = (s: string) => s.replace(STAND_IN, (c) => `\\${ESCAPES[STAND_INS.indexOf(c)]}`);


// Other encodings glue themselves to a value the same way (src%3D10.0.0.7, a six-character escape of "<" or "=" as
// some JSON writers make them, a terminal colour code), and
// some stand inside one (jane%40corp.example, password%3D...). So what the first reading left is read once more as it
// would be decoded, and what is found there is hidden as it was written. In the order below: a colour code, however its
// escape is written; a backslash escape at any depth; a percent escape, encoded up to four times.
// A match may start only at the first backslash of a run, or a long run would cost the square of its length.
const ENCODED = /\u001b\[[0-9;?]{0,16}[A-Za-z]|(?<!\\)\\+(?:(?:u001[bB]|x1[bB]|033|e)\[[0-9;?]{0,16}[A-Za-z]|u([0-9a-fA-F]{4})|x([0-7][0-9a-fA-F])|[bfnrt]|(\/))|%(?:25){0,3}(?:1[bB](?:\[|%5[bB])[0-9;?]{0,16}[A-Za-z]|((?:[cC][2-9a-fA-F]|[dDeE][0-9a-fA-F]|[fF][0-4])(?:%[89abAB][0-9a-fA-F]){1,3})|([0-7][0-9a-fA-F]))/g;

// In JSON the first reading has read a line end behind one backslash. A piece with nothing else encoded, the usual log,
// is not read twice. This must match wherever ENCODED matches anything but that, and like it may start only at the
// first backslash of a run.
const NOT_READ_YET = /\u001b|%[0-9a-fA-F]{2}|(?<!\\)(?:\\[ux/e0]|\\{2,}[bfnrtuxe0/])/;

/** The text as decoded, and where each decoded piece came from: [start, end] there, then [start, end] as written. */
function decodedView(raw: string): { view: string; edits: [number, number, number, number][] } {
  const edits: [number, number, number, number][] = [], parts: string[] = [];
  let done = 0, length = 0;
  for (const m of raw.matchAll(ENCODED)) {
    const [all, unicode, byte, slash, utf8, percent] = m;
    const hex = unicode ?? byte ?? percent;
    let char = slash ?? (hex ? String.fromCharCode(parseInt(hex, 16)) : "\n"); // line ends and colour codes: a break
    if (utf8) try { char = decodeURIComponent(`%${utf8}`); } catch { continue; } // not UTF-8: left as written
    if (char < " ") char = "\n";
    parts.push(raw.slice(done, m.index), char);
    length += m.index - done;
    edits.push([length, length + char.length, m.index, m.index + all.length]);
    length += char.length;
    done = m.index + all.length;
  }
  parts.push(raw.slice(done));
  return { view: parts.join(""), edits };
}

/** Where a position in the decoded text is in the text as written. Inside a decoded piece: that piece's start or end. */
function asWritten(edits: [number, number, number, number][], at: number, isEnd: boolean): number {
  let lo = 0, hi = edits.length; // the first edit that does not lie wholly before `at`
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (isEnd ? edits[mid][1] < at : edits[mid][1] <= at) lo = mid + 1;
    else hi = mid;
  }
  const next = edits[lo];
  if (next && (isEnd ? next[0] < at : next[0] <= at)) return isEnd ? next[3] : next[2];
  const last = edits[lo - 1];
  return last ? last[3] + (at - last[1]) : at;
}

/** False for "basic authentication": what follows the word must decode to printable text with a colon in it. */
// "user:password" with no control character in it. Written as a test for a colon and one for a bad character, not as one
// pattern with a colon between two runs: that costs its square on many colons and a bad character at the end.
const CONTROL = /[\u0000-\u001f\ufffd]/;
const isBasic = (m: string) => {
  if (!/^basic/i.test(m)) return true;
  const decoded = Buffer.from(m.slice(5).trim(), "base64").toString("utf8");
  return decoded.includes(":") && !CONTROL.test(decoded);
};

/** Labels a tool argument may never carry (agent.ts refuses them). Only such a placeholder may stand for text that held
 *  another one, so that a placeholder an argument may carry never maps back to a credential. */
const CREDENTIAL = new Set(["URLCRED", "CRED", "SECRET", "BEARER", "JWT", "CARD", "SSN"]);

/** An unbroken run this long is no text anyone wrote. It is hidden whole, as a token, but only when the rules cannot read
 *  the text as it is (see `pseudonymize`): the rules' own patterns run out of stack on a run of millions of characters. */
const LONG_RUN = 100_000;
/** What ends a run: white space (the whole of JavaScript's \s, by code), a quote, a backslash or a backtick. */
const endsRun = (c: number) => c <= 0x20 || c === 0x22 || c === 0x27 || c === 0x5c || c === 0x60 || (c >= 0x7f && c <= 0xa0) || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000 || c === 0xfeff;
/** [from, to) of every run of at least LONG_RUN characters. A loop, not a pattern: a pattern is what ran out of stack. */
function longRuns(text: string): [number, number][] {
  const runs: [number, number][] = [];
  let from = -1;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || endsRun(text.charCodeAt(i))) {
      if (from >= 0 && i - from >= LONG_RUN) runs.push([from, i]);
      from = -1;
    } else if (from < 0) from = i;
  }
  return runs;
}

/** `map`, when given, collects placeholder -> original so trusted code (never the model) can map a value back.
 *  The text is read as it is. Only if a rule then runs out of stack (a body raised to millions of characters, with one
 *  unbroken run in it), it is read again with each run of LONG_RUN characters or more hidden whole: where the first reading
 *  answers nothing changes, and where it did not, the event is read instead of stopping the step that asked. */
export function pseudonymize(text: string, salt: string, map?: Map<string, string>): { text: string; count: number } {
  const first = map && new Map<string, string>();
  try {
    const r = once(text, salt, first, false);
    if (map && first) for (const [k, v] of first) map.set(k, v);
    return r;
  } catch (e) {
    if (!(e instanceof RangeError) || !longRuns(text).length) throw e;
    const again = map && new Map<string, string>();
    const r = once(text, salt, again, true);
    if (map && again) for (const [k, v] of again) map.set(k, v);
    return r;
  }
}

function once(input: string, salt: string, map: Map<string, string> | undefined, collapse: boolean): { text: string; count: number } {
  let text = input;
  let count = 0;
  const made = new Map<string, string>(); // placeholder -> what it stands for, as the sender wrote it
  // The keyed hash was half the cost of a large event that hides much, and most of what such an event hides repeats.
  // Where little repeats, looking costs time and saves none, so after a fair try it stops.
  const known = new Map<string, string>(); // label and original -> placeholder
  let looked = 0, found = 0;
  const hide = (label: string, original: string) => {
    count++;
    const of = label + original;
    const look = looked < 4_000 || found * 4 > looked;
    let ph: string | undefined;
    if (look) {
      looked++;
      ph = known.get(of);
      if (ph !== undefined) found++;
    }
    if (ph === undefined) {
      ph = `[${label}:${createHmac("sha256", salt).update(of).digest("hex").slice(0, 8)}]`;
      if (look && known.size < 2_000) known.set(of, ph);
    }
    made.set(ph, original);
    map?.set(ph, original);
    return ph;
  };
  if (collapse) {
    const parts: string[] = [];
    let done = 0;
    for (const [from, to] of longRuns(text)) parts.push(text.slice(done, from), hide("TOKEN", text.slice(from, to))), done = to;
    text = parts.join("") + text.slice(done);
  }
  // Text that already holds one of the stand-ins is read as it is, so that nothing of the sender's is rewritten.
  const json = LOOKS_JSON.test(text) && text.search(STAND_IN) < 0;
  const skipped = (label: string, m: string, offset: number, whole: string) =>
    (label === "TOKEN" && isNamedHash(m, offset, whole)) || (label === "BEARER" && !isBasic(m));
  /** A piece of the output as the sender wrote it, and whether it held a placeholder of ours. */
  const unhide = (piece: string) => {
    let held = false;
    const written = piece.replace(PLACEHOLDER, (ph) => {
      const original = made.get(ph);
      if (original === undefined) return ph; // the sender's own text
      held = true;
      return original;
    });
    return { written, held };
  };
  const onlyOurs = (piece: string) => !piece.replace(PLACEHOLDER, (ph) => (made.has(ph) ? "" : ph)).trim();
  /** The second reading, over all the first one left. It only ever hides more: matches that overlap are hidden as one,
   *  all of both, under a credential's label if either is a credential. A match that takes in a placeholder of ours takes
   *  all of it; one that starts inside it is dropped, and the rule reads again what came after; one that holds nothing
   *  else adds nothing. */
  const readDecoded = (text: string) => {
    if (json && !NOT_READ_YET.test(text)) return text;
    const { view, edits } = decodedView(text);
    if (!edits.length) return text;
    const ours: [number, number][] = [];
    for (const m of text.matchAll(PLACEHOLDER)) if (made.has(m[0])) ours.push([m.index, m.index + m[0].length]);
    /** The first of them that ends after `at`. */
    const after = (at: number) => {
      let lo = 0, hi = ours.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ours[mid][1] <= at) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const found: { from: number; to: number; label: string; rank: number }[] = [];
    let rank = 0;
    for (const [label, re] of RULES) {
      rank++;
      const rankHere = CREDENTIAL.has(label) ? rank : rank + RULES.length;
      /** A match of this rule over view[start, end]. */
      const take = (start: number, end: number) => {
        const from = asWritten(edits, start, false);
        let to = asWritten(edits, end, true), i = after(from);
        let touches = false;
        for (; i < ours.length && ours[i][0] < to; i++) {
          touches = true;
          to = Math.max(to, ours[i][1]);
        }
        if (!(touches && onlyOurs(text.slice(from, to)))) found.push({ from, to, label, rank: rankHere });
      };
      for (const m of view.matchAll(re)) {
        if (skipped(label, m[0], m.index, view)) continue;
        const start = m.index + (m[1]?.length ?? 0), end = m.index + m[0].length; // group 1 stays readable
        const from = asWritten(edits, start, false), i = after(from);
        if (i >= ours.length || ours[i][0] >= from) { take(start, end); continue; }
        // It started inside a placeholder (see readAfter). A placeholder holds nothing encoded, so it ends in the view at
        // the next "]". Split at the placeholders first: no piece can start inside one again, however many there are.
        let at = view.indexOf("]", start) + 1;
        if (at <= 0 || at >= end) continue;
        for (const [n, part] of view.slice(at, end).split(PLACEHOLDER_SPLIT).entries()) {
          if (n % 2 === 0) for (const again of part.matchAll(re)) take(at + again.index + (again[1]?.length ?? 0), at + again.index + again[0].length);
          at += part.length;
        }
      }
    }
    const joined: typeof found = [];
    for (const f of found.sort((a, b) => a.from - b.from || a.rank - b.rank)) {
      const last = joined.at(-1);
      if (!last || f.from >= last.to) { joined.push(f); continue; }
      last.to = Math.max(last.to, f.to);
      if (f.rank < last.rank) { last.label = f.label; last.rank = f.rank; }
    }
    const out: string[] = [];
    let done = 0;
    for (const f of joined) {
      const { written, held } = unhide(text.slice(f.from, f.to));
      // Only a credential's placeholder may stand for another one (see CREDENTIAL).
      out.push(text.slice(done, f.from), hide(held && !CREDENTIAL.has(f.label) ? "CRED" : f.label, written));
      done = f.to;
    }
    out.push(text.slice(done));
    return out.join("");
  };
  /** "[SECRET:" itself reads as a secret-named field, so a match may start inside a placeholder and take the text after
   *  it, a "token=x" perhaps, that no other match can then reach. The same rule reads that text again, each piece
   *  between placeholders by itself: one pass, however many of them there are. */
  const readAfter = (label: string, re: RegExp, taken: string, show: (s: string) => string) =>
    taken.split(PLACEHOLDER_SPLIT).map((part, i) => (i % 2 ? part : part.replace(re, (m: string, ...rest: unknown[]) => {
      const keep = rest.length > 2 ? (rest[0] as string) : "";
      return skipped(label, m, rest.at(-2) as number, rest.at(-1) as string) ? m : keep + hide(label, show(m.slice(keep.length)));
    }))).join("");
  /** All the rules over one piece of text. `show` turns a match back into the text as it was: a card or phone pattern
   *  allows spaces, so a match may run over a line end. */
  const apply = (piece: string, show: (s: string) => string) => {
    let out = piece;
    for (const [label, re] of RULES) {
      out = out.replace(re, (m: string, ...rest: unknown[]) => {
        const keep = rest.length > 2 ? (rest[0] as string) : ""; // group 1, in the rules that have one
        if (skipped(label, m, rest.at(-2) as number, rest.at(-1) as string)) return m;
        // A match that holds nothing but placeholders made just now ("private_key": "[SECRET:..]") is hidden already.
        // One that holds more is hidden whole: the rest of a password or a cookie must not stay because a part of it was
        // hidden first.
        const secret = m.slice(keep.length);
        const { written, held } = unhide(secret);
        if (held && onlyOurs(secret)) return m;
        const at = (rest.at(-2) as number) + keep.length, whole = rest.at(-1) as string, from = Math.max(0, at - 10);
        const open = whole.slice(from, at + 1).lastIndexOf("[");
        if (open >= 0 && from + open < at) {
          // A placeholder is under 20 characters: never search the rest of the text for the "]".
          const tag = whole.slice(from + open, from + open + 24);
          const ph = tag.slice(0, tag.indexOf("]") + 1);
          if (made.has(ph)) {
            // The match started inside a placeholder: that stays, and what the match took after it is read again.
            const cut = from + open + ph.length - at;
            return keep + secret.slice(0, cut) + readAfter(label, re, secret.slice(cut), show);
          }
        }
        return keep + hide(label, show(written));
      });
    }
    return show(out);
  };
  let out = json ? apply(hideEscapes(text), showEscapes) : apply(text, (s) => s);
  // The second reading runs after the first, over what it left: a typed backslash (CORP\\tsmith) looks like an escape,
  // and the first reading has already taken such a name whole.
  out = readDecoded(out);
  return { text: out, count };
}

const PLACEHOLDER_SPLIT = /(\[(?:URLCRED|CRED|SECRET|KEYID|EMAIL|IPV4|IPV6|MAC|BEARER|JWT|CARD|SSN|PHONE|TOKEN):[0-9a-f]{8}\])/;
export const PLACEHOLDER = /\[(?:URLCRED|CRED|SECRET|KEYID|EMAIL|IPV4|IPV6|MAC|BEARER|JWT|CARD|SSN|PHONE|TOKEN):[0-9a-f]{8}\]/g;

/** Replace known placeholders with their originals. Unknown placeholders stay as they are. */
export function depseudonymize(text: string, map: Map<string, string>): string {
  return text.replace(PLACEHOLDER, (ph) => map.get(ph) ?? ph);
}
