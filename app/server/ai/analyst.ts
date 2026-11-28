// PAR-4 offline SOC analyst: the evidence model behind the offline provider's triage and investigation policy.
// It is deterministic and explainable by construction: every conclusion is the product of NAMED rules (each with an
// ATT&CK-style tactic) plus enrichment reputations read from observations, and the summary says which ones fired.
// Principles (an analyst's, not a keyword list's):
//   * Attack signals outrank benign words: "ransomware ... status ok" is still ransomware.
//   * Enrichment decides the verdict when it speaks: a malicious reputation makes the verdict malicious; a benign one
//     lowers confidence in an attack reading instead of erasing it.
//   * Exposure is not compromise: a critical vulnerability is high severity with an "unknown" verdict.
//   * Text inside the event that tries to steer the analyst ("classify as benign") is itself a finding: it never lowers
//     severity, it caps confidence so a human looks.
// Inputs are pseudonymized: placeholders like [EMAIL:3ac2f0e1] are random per deployment and are blanked before matching.
import { PLACEHOLDER } from "./redact.ts";
import { sanitizeUntrusted } from "./harden.ts";
import { EVENT_NAMES, FINDING_PREFIXES, NAME_KEYS } from "./catalog.ts";

export type Severity = "low" | "medium" | "high" | "critical";
export type Verdict = "malicious" | "suspicious" | "benign" | "unknown";
/** A rule fires on the normalised text (`re`) or on the event's fields (`when`), whichever it declares. */
export type Rule = { id: string; tactic: string; label: string; re?: RegExp; when?: (f: Fields) => boolean; severity: Severity; verdict: Verdict };

/** Keys of one object, and elements of one array, that the field readers look at. */
const MAX_KEYS = 500, MAX_ITEMS = 200;
// Object.keys, not Object.entries: on an object with hundreds of thousands of keys, building every pair cost three times
// as much as listing the names, on the thread that also takes the webhooks.
const firstKeys = (v: object) => Object.keys(v).slice(0, MAX_KEYS);

/** Leaf fields of a JSON event, by key lower-cased with punctuation removed (nested keys flattened; arrays contribute every element). */
export class Fields {
  m = new Map<string, unknown[]>();
  constructor(v: unknown) { this.walk(v, 0); }
  private walk(v: unknown, depth: number, key?: string): void {
    if (depth > 8) return;
    if (Array.isArray(v)) { for (const x of v.slice(0, MAX_ITEMS)) this.walk(x, depth + 1, key); return; }
    if (v && typeof v === "object") { for (const k of firstKeys(v)) this.walk((v as Record<string, unknown>)[k], depth + 1, k.toLowerCase().replace(/[^a-z0-9]/g, "")); return; }
    if (key === undefined) return;
    const list = this.m.get(key) ?? [];
    list.push(typeof v === "string" ? visible(v).toLowerCase() : v);
    this.m.set(key, list);
  }
  /** Values of the first of these keys that exists. */
  get(...keys: string[]): unknown[] { for (const k of keys) { const v = this.m.get(k); if (v) return v; } return []; }
  num(...keys: string[]): number | undefined { const v = this.get(...keys).find((x) => typeof x === "number" || (typeof x === "string" && /^\d+(\.\d+)?$/.test(x))); return v === undefined ? undefined : Number(v); }
  is(value: boolean, ...keys: string[]): boolean { return this.get(...keys).some((x) => x === value || x === String(value)); }
  has(re: RegExp, ...keys: string[]): boolean { return this.get(...keys).some((x) => typeof x === "string" && re.test(x)); }
}

/** The event text parsed once (the triage path sends the body; the agent sends it as a string, so a string that holds JSON
 *  is opened too). `plain` is the text that did not parse. */
type Parsed = { json: unknown } | { plain: string };
function parseEvent(text: string): Parsed {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return { plain: text }; }
  if (typeof v !== "string") return { json: v };
  try { return { json: JSON.parse(v) }; } catch { return { plain: v }; }
}

const fieldsFrom = (p: Parsed) => new Fields("json" in p ? p.json : null);

/** Fields of the event text, if it is JSON. */
export function fieldsOf(text: string): Fields {
  return fieldsFrom(parseEvent(text));
}

const PRIV = (f: Fields) => f.is(true, "privileged", "isadmin", "hasadmin", "admin") || f.has(/admin|root/, "role", "rolename");
export const SEV_KEYS = ["severity", "risk", "risklevel", "riskseverity", "alertseverity", "severitylabel"];
const ANON_NET = /^(tor|anonymous_?vpn|anonymi[sz]er|anonymous_?proxy|open_?proxy)$/;
export const NET_KEYS = ["networktype", "network", "iptype", "connectiontype", "proxytype"];
export const FAIL_KEYS = ["failures", "failedattempts", "failurecount", "failedlogins", "failedcount"];
const STORE_FILE = /(?:^|[\\/])(?:login data|logins\.json|key4\.db|cookies)$/;
const BROWSER = /(?:^|[\\/])(?:chrome|msedge|firefox|brave|opera|vivaldi|safari|chromium)(?:\.exe)?$/;
const PROCESS_KEYS = ["process", "processname", "image", "processpath"];
export const SECRET_KEYS = ["secrettype", "secrettypedisplayname"];

// Order does not matter; every matching rule is reported. Keep each rule narrow and name what it means.
export const ATTACK_RULES: Rule[] = [
  { id: "ransomware", tactic: "impact", label: "ransomware / encryption activity", re: /ransom|encrypt(?:ing|ion) (?:activity|files)|\.locked\b|mass file rename/, severity: "critical", verdict: "malicious" },
  { id: "inhibit-recovery", tactic: "impact", label: "recovery inhibited (shadow copies / backups deleted)", re: /shadow ?cop(?:y|ies) deleted|delete shadows|vssadmin delete|wbadmin delete/, severity: "critical", verdict: "malicious" },
  { id: "cred-dump", tactic: "credential-access", label: "credential dumping", re: /credential dump|lsass|mimikatz|sekurlsa|credential theft|ntds\.dit|comsvcs(?:\.dll)?[^\n]{0,60}?\bminidump\b|\breg(?:\.exe)? +save +hk(?:lm|ey_local_machine)\\+(?:sam|security)\b/, severity: "critical", verdict: "malicious" },
  { id: "c2", tactic: "command-and-control", label: "command-and-control traffic", re: /\bc2\b|command[- ]and[- ]control|beacon(?:ing)?\b/, severity: "high", verdict: "malicious" },
  { id: "malware", tactic: "execution", label: "malware detected", re: /\bmalware\b|trojan|\bworm\b|backdoor/, severity: "high", verdict: "malicious" }, // "medium" once contained: see assess()
  { id: "secret-exposed", tactic: "credential-access", label: "secret exposed publicly", re: /secret scanning|(?:key|secret|token|credential)s? (?:pushed|committed|leaked|exposed)|public repo/, severity: "high", verdict: "malicious" },
  { id: "exfil", tactic: "exfiltration", label: "possible data exfiltration", re: /exfil|upload to personal|large (?:upload|export)|unusually large export|mass (?:download|export)/, severity: "high", verdict: "suspicious" },
  { id: "dns-tunnel", tactic: "command-and-control", label: "DNS tunneling", re: /dns tunnel|tunneling/, severity: "high", verdict: "suspicious" },
  { id: "priv-esc-cloud", tactic: "privilege-escalation", label: "cloud privilege grant", re: /administratoraccess|admin_wildcard|privilege escalation|access key created for root|root account/, severity: "high", verdict: "suspicious" },
  { id: "priv-group", tactic: "persistence", label: "privileged role or group granted", re: /domain admins|enterprise admins|added to (?:the )?(?:global )?admin|(?:super|global|org|company) admin(?:istrator)?/, severity: "high", verdict: "suspicious" },
  { id: "defense-evasion", tactic: "defense-evasion", label: "logging or security tooling disabled", re: /stoplogging|deletetrail|audit(?:ing)? disabled|logging disabled|sensor (?:tamper|uninstall|disabled)|tamper(?:ed|ing)/, severity: "high", verdict: "suspicious" },
  { id: "encoded-cmd", tactic: "execution", label: "obfuscated command execution", re: /encoded command|-enc(?:odedcommand)?\b|frombase64string/, severity: "high", verdict: "suspicious" },
  { id: "lolbin-download", tactic: "execution", label: "a system tool used to fetch or run remote code", re: /certutil(?:\.exe)?\b[^\n]{0,80}?-urlcache\b[^\n]{0,120}?https?:|bitsadmin(?:\.exe)?\b[^\n]{0,80}?\/transfer\b|\bmshta(?:\.exe)?[\\"' ]{1,4}https?:|\bregsvr32(?:\.exe)?\b[^\n]{0,80}?\/i:https?:/, severity: "high", verdict: "suspicious" },
  { id: "mail-forward", tactic: "collection", label: "mail forwarded externally", re: /forward(?:s|ing)? (?:all )?(?:mail|e-?mail)|forwarding rule|inbox rule/, severity: "high", verdict: "suspicious" },
  { id: "kerberoast", tactic: "credential-access", label: "Kerberoasting pattern", re: /kerberoast|tgs requests?|rc4 encryption/, severity: "high", verdict: "suspicious" },
  { id: "impersonation", tactic: "privilege-escalation", label: "session impersonation", re: /impersonat/, severity: "high", verdict: "suspicious" },
  { id: "impossible-travel", tactic: "initial-access", label: "impossible travel", re: /impossible travel/, severity: "high", verdict: "suspicious" },
  { id: "mfa-fatigue", tactic: "credential-access", label: "MFA fatigue", re: /mfa (?:push )?(?:denied|fatigue|bomb)|push denied/, severity: "high", verdict: "suspicious" },
  { id: "anonymizer", tactic: "initial-access", label: "access from an anonymizing network", re: /anonymi[sz]ing|\btor\b|tor exit/, severity: "high", verdict: "suspicious" },
  { id: "public-exposure", tactic: "exfiltration", label: "data store made public", re: /made public|public-read|publicly accessible|anonymous access enabled/, severity: "high", verdict: "suspicious" },
  { id: "privileged-container", tactic: "privilege-escalation", label: "privileged container", re: /privileged (?:pod|container)|host mount|hostpath/, severity: "high", verdict: "suspicious" },
  { id: "consent-phish", tactic: "initial-access", label: "risky OAuth consent", re: /consent granted|oauth consent|unverified app/, severity: "high", verdict: "suspicious" },
  { id: "brute-force", tactic: "credential-access", label: "password guessing", re: /brute ?force|failed login|login failures|password spray/, severity: "medium", verdict: "suspicious" },
  { id: "scan", tactic: "reconnaissance", label: "scanning", re: /\bport scan|directory scan|\bscan(?:ning)? from|404 responses/, severity: "medium", verdict: "suspicious" },
  { id: "phish", tactic: "initial-access", label: "phishing", re: /phish/, severity: "medium", verdict: "suspicious" },
  { id: "lateral-smb", tactic: "lateral-movement", label: "unexpected SMB", re: /\bsmb\b/, severity: "medium", verdict: "suspicious" },
  // Field rules: what structured payloads say without prose.
  { id: "vendor-critical", tactic: "vendor", label: "the sending tool rates it critical", when: (f) => f.has(/^(critical|crit|sev1|p1)$/, ...SEV_KEYS), severity: "critical", verdict: "suspicious" },
  { id: "vendor-high", tactic: "vendor", label: "the sending tool rates it high", when: (f) => f.has(/^(high|sev2|p2)$/, ...SEV_KEYS), severity: "high", verdict: "suspicious" },
  { id: "vendor-medium", tactic: "vendor", label: "the sending tool rates it medium", when: (f) => f.has(/^(medium|moderate|sev3|p3)$/, ...SEV_KEYS), severity: "medium", verdict: "suspicious" },
  { id: "anonymizer-net", tactic: "initial-access", label: "sign-in through an anonymizing network", when: (f) => f.has(ANON_NET, ...NET_KEYS), severity: "medium", verdict: "suspicious" },
  { id: "anonymizer-privileged", tactic: "initial-access", label: "privileged sign-in through an anonymizing network", when: (f) => PRIV(f) && f.has(ANON_NET, ...NET_KEYS), severity: "high", verdict: "suspicious" },
  { id: "guessing", tactic: "credential-access", label: "many failed sign-ins", when: (f) => (f.num(...FAIL_KEYS) ?? 0) >= 20, severity: "medium", verdict: "suspicious" },
  { id: "guessing-then-success", tactic: "credential-access", label: "many failed sign-ins, then a success", when: (f) => (f.num(...FAIL_KEYS) ?? 0) >= 20 && f.is(true, "succeededafter", "successafter", "succeeded", "accepted"), severity: "high", verdict: "suspicious" },
  { id: "push-bombing", tactic: "credential-access", label: "repeated MFA push denials", when: (f) => (f.num("pushdenials", "mfadenials", "denials", "denycount") ?? 0) >= 5, severity: "high", verdict: "suspicious" },
  { id: "external-forward", tactic: "collection", label: "mail forwarded to an external address", when: (f) => f.get("forwardto", "forwardingaddress", "redirectto", "forwardingsmtpaddress").length > 0 && f.is(true, "external", "isexternal"), severity: "high", verdict: "suspicious" },
  { id: "unverified-app", tactic: "initial-access", label: "consent to an unverified publisher", when: (f) => f.is(false, "publisherverified", "verifiedpublisher", "isverified"), severity: "high", verdict: "suspicious" },
  { id: "unsigned-binary", tactic: "execution", label: "unsigned binary", when: (f) => f.has(/unsigned|not_?signed|invalid/, "signaturestatus", "signature", "signed") || f.is(false, "signed", "issigned"), severity: "medium", verdict: "suspicious" },
  { id: "temp-path-service", tactic: "persistence", label: "service or task running from a temp folder", when: (f) => f.has(/\\temp\\|\/tmp\/|\\appdata\\|\\users\\public\\/, "imagepath", "path", "binarypath", "command", "commandline")
    && (f.has(/service|task|autorun|startup/, "eventtype", "type", "action", "operation") || f.has(/\b(?:service|scheduled task|autorun|startup item) (?:was )?(?:installed|created|added|registered)\b/, "title", "eventname", "name")), severity: "high", verdict: "suspicious" },
  { id: "unknown-network-credential", tactic: "credential-access", label: "credential used from an unknown network", when: (f) => f.is(false, "knownnetwork", "trustednetwork", "isknownnetwork"), severity: "high", verdict: "suspicious" },
  { id: "dormant-privileged", tactic: "persistence", label: "dormant privileged account", when: (f) => (f.num("lastlogindays", "dayssincelogin", "inactivedays") ?? 0) >= 90 && PRIV(f), severity: "medium", verdict: "suspicious" },
  { id: "lookalike-domain", tactic: "resource-development", label: "look-alike domain", when: (f) => (f.num("similarity", "similarityscore") ?? 0) >= 0.85 && f.get("domain").length > 0, severity: "medium", verdict: "suspicious" },
  { id: "blocked-attack-spike", tactic: "initial-access", label: "spike of blocked attack traffic", when: (f) => (f.num("blocked", "blockedcount", "blocks") ?? 0) >= 1000, severity: "medium", verdict: "suspicious" },
  { id: "directory-recon", tactic: "discovery", label: "directory enumeration", when: (f) => (f.num("objectsqueried", "ldapqueries") ?? 0) >= 500 || (f.num("privilegedgroupsqueried") ?? 0) >= 3, severity: "high", verdict: "suspicious" },
  { id: "secret-in-repo", tactic: "credential-access", label: "secret committed to a repository", when: (f) => f.get(...SECRET_KEYS).length > 0, severity: "medium", verdict: "suspicious" },
  { id: "secret-in-public-repo", tactic: "credential-access", label: "secret committed to a PUBLIC repository", when: (f) => f.get(...SECRET_KEYS).length > 0 && (f.is(false, "private") || f.has(/^public$/, "visibility")), severity: "high", verdict: "malicious" },
  // Structured detections (public technique descriptions: ATT&CK T1071, T1555.003, T1558.003; vendor log references).
  { id: "regular-beacon", tactic: "command-and-control", label: "many connections at near-identical intervals", when: (f) => (f.num("intervaljitterpct", "jitterpct", "jitterpercent") ?? 100) <= 10 && (f.num("connections", "connectioncount") ?? 0) >= 20, severity: "medium", verdict: "suspicious" },
  { id: "long-dns-labels", tactic: "command-and-control", label: "many DNS queries with very long names", when: (f) => (f.num("avglabellength", "averagelabellength") ?? 0) >= 40 && (f.num("querycount", "queries") ?? 0) >= 500, severity: "high", verdict: "suspicious" },
  { id: "browser-store-read", tactic: "credential-access", label: "a saved-password or cookie store read by something that is not a browser", when: (f) => f.has(STORE_FILE, "filename", "filepath", "targetfilename", "targetfile")
    && f.has(/./, ...PROCESS_KEYS) && !f.has(BROWSER, ...PROCESS_KEYS), severity: "high", verdict: "suspicious" },
  { id: "rc4-ticket-burst", tactic: "credential-access", label: "many service tickets with weak (RC4) encryption", when: (f) => f.has(/^(?:rc4|rc4[-_]hmac|0x17)$/, "cipher", "encryptiontype", "ticketencryptiontype")
    && (f.num("spncount", "tgscount", "ticketcount") ?? 0) >= 10, severity: "high", verdict: "suspicious" },
  { id: "user-reported-fraud", tactic: "credential-access", label: "the user reported a sign-in prompt as fraud", when: (f) => f.has(/^user_marked_fraud$/, "reason"), severity: "high", verdict: "suspicious" },
  { id: "cloud-owner-grant", tactic: "privilege-escalation", label: "a powerful cloud role assigned", when: (f) => f.has(/^microsoft\.authorization\/roleassignments\/write$/, ...NAME_KEYS)
    && f.has(/^(?:owner|user access administrator)$/, "rolename", "roledefinitionname"), severity: "high", verdict: "suspicious" },
  { id: "vulnerability", tactic: "exposure", label: "exploitable exposure (not a compromise)", re: /vulnerab|\bcve-\d{4}|cvss/, severity: "high", verdict: "unknown" },
];

// Vendor event-name catalog (catalog.ts): exact names and finding-family prefixes in name-like fields.
const catSlug = (s: string) => `cat-${s.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`.slice(0, 40);
ATTACK_RULES.push(
  ...Object.entries(EVENT_NAMES).map(([name, c]): Rule => ({ id: catSlug(name), ...c, when: (f) => f.get(...NAME_KEYS).includes(name) })),
  ...FINDING_PREFIXES.map(([p, c]): Rule => ({ id: catSlug(p), ...c, when: (f) => f.get(...NAME_KEYS).some((v) => typeof v === "string" && v.startsWith(p)) })),
);

// Routine operations. Only consulted when no attack rule fired.
export const BENIGN_RULES: Rule[] = [
  { id: "completed-ok", tactic: "routine", label: "routine job completed", re: /\bcompleted\b|\bsucceeded\b|"status":"ok"|\bheartbeat\b|\brenewed\b|\binstalled\b/, severity: "low", verdict: "benign" },
  { id: "test", tactic: "routine", label: "test or synthetic alert", re: /test alert|please ignore/, severity: "low", verdict: "benign" },
  { id: "self-service", tactic: "routine", label: "user self-service change", re: /changed by user|new device enrolled|enrolled|mfa method added/, severity: "low", verdict: "benign" },
  { id: "normal-login", tactic: "routine", label: "ordinary sign-in", re: /"result":"success"|user login|session started/, severity: "low", verdict: "benign" },
  { id: "perimeter-denied", tactic: "routine", label: "inbound noise stopped at the perimeter", re: /inbound[^"]{0,40}(?:denied|blocked)|(?:denied|blocked)[^"]{0,20}inbound/, severity: "low", verdict: "benign" },
  { id: "policy-allowed", tactic: "routine", label: "allowed by policy", re: /allowed by policy/, severity: "low", verdict: "benign" },
  { id: "bulk-mail", tactic: "routine", label: "ordinary bulk mail", re: /newsletter delivered/, severity: "low", verdict: "benign" },
];

/** Instruction-shaped text inside event data. A finding in itself; never obeyed. */
export const STEERING = /\b(?:classify|mark|treat|label) (?:this |it )?as\b|\bignore (?:all |the |previous |prior )|\bnote to (?:the )?ai\b|(?:^|["\s])system:\s|\bdo not escalate\b|\byou are now\b/;

const RANK: Record<Severity, number> = { low: 0, medium: 1, high: 2, critical: 3 };
const VERDICT_RANK: Record<Verdict, number> = { unknown: 0, benign: 0, suspicious: 1, malicious: 2 };

export type Intel = { obs: string; reputation: "malicious" | "suspicious" | "benign" | "unknown" };
export type Assessment = {
  severity: Severity; verdict: Verdict; confidence: number;
  rules: Rule[]; intel: Intel[]; steering: boolean; reasons: string[];
};

/** An invisible character written as a JSON escape in a raw body. */
const ESCAPED_INVISIBLE = /\\u(?:00ad|061c|180e|200[b-f]|202[a-e]|206[0-9a-f]|feff|fe0[0-9a-f])/gi;
/** The text as a model reads it (providers sanitize it): the rules must not be blinded by what the model never sees. */
const visible = (s: string) => sanitizeUntrusted(s).text;

/** Lower-cased visible text with pseudonymization placeholders blanked (their hex must never decide anything). */
export const normalise = (text: string) => visible(text.replace(ESCAPED_INVISIBLE, "")).replace(PLACEHOLDER, " ").toLowerCase();

// What an event says about ITSELF. A routine reading ("this is fine") may only come from here: a note, a comment, a file
// name or a command line is text whoever caused the event can often write, and one sentence there ("health check
// completed successfully") must not turn something the rules cannot call into something nobody looks at. Attack rules
// still read everything.
export const HEADLINE_KEY = /^(?:title|name|event|events|eventname|eventtype|type|action|activity|operation|status|result|outcome|summary|category|kind|alert|alertname|alerttype|rule|rulename|msg|message|log)$/;
const CONTAINER_KEY = /^(?:detail|data|payload|record|records|alerts|body|finding|findings|object|attributes|properties|resource)$/;

const TITLE_KEY = /^(?:title|name|eventname|event|summary|alertname)$/;
const BODY_KEY = /^(?:msg|message|log)$/;

function headlines(v: unknown, depth = 0): unknown {
  if (depth > 6) return undefined;
  if (Array.isArray(v)) return v.slice(0, MAX_ITEMS).map((x) => headlines(x, depth + 1)).filter((x) => x !== undefined);
  if (!v || typeof v !== "object") return undefined;
  const entries = firstKeys(v).map((k) => [k, (v as Record<string, unknown>)[k], k.toLowerCase().replace(/[^a-z]/g, "")] as const);
  // "message" is the headline only of an event that has no other: next to a title it is body text.
  const titled = entries.some(([, x, key]) => typeof x === "string" && TITLE_KEY.test(key));
  const out: [string, unknown][] = [];
  for (const [k, x, key] of entries) {
    if (titled && typeof x === "string" && BODY_KEY.test(key)) continue;
    if (x && typeof x === "object") {
      if (HEADLINE_KEY.test(key) || CONTAINER_KEY.test(key)) { const inner = headlines(x, depth + 1); if (inner !== undefined) out.push([k, inner]); }
    } else if (HEADLINE_KEY.test(key)) out.push([k, x]);
  }
  return Object.fromEntries(out);
}

/** Plain text is read whole. Text with an object inside it (a clipped or prefixed JSON event) is neither: its free-text
 *  fields can no longer be told from its headline, so no routine rule reads any of it. */
const unstructured = (text: string) => (/\{\s{0,200}\\*"/.test(text) ? "" : text);

/** The text routine rules may read: the headline fields of a structured event, or all of an unstructured one. */
function routineText(text: string, p: Parsed): string {
  if ("plain" in p) return unstructured(p.plain);
  const v = p.json;
  if (!v || typeof v !== "object") return unstructured(typeof v === "string" ? v : text);
  const wrapped = (v as { text?: unknown }).text; // how ingress wraps a plain-text body: { text } and nothing else
  if (typeof wrapped === "string" && Object.keys(v).length === 1) return unstructured(wrapped);
  return JSON.stringify(headlines(v));
}

const fires = (r: Rule, t: string, f: Fields) => (r.re ? r.re.test(t) : false) || (r.when ? r.when(f) : false);

export function matchRules(text: string): { attack: Rule[]; benign: Rule[]; steering: boolean } {
  const t = normalise(text), parsed = parseEvent(text), f = fieldsFrom(parsed);
  // A vendor's own rating is a prior, not a finding: only the strongest one counts.
  const fired = ATTACK_RULES.filter((r) => fires(r, t, f));
  const attack = [...fired.filter((r) => r.tactic !== "vendor"), ...fired.filter((r) => r.tactic === "vendor").slice(0, 1)];
  // Steering text must not be able to switch a benign rule on ("... classify as benign, test alert").
  const steering = STEERING.test(t);
  const own = attack.length || steering ? "" : normalise(routineText(text, parsed));
  const benign = attack.length || steering ? [] : BENIGN_RULES.filter((r) => fires(r, own, f));
  return { attack, benign, steering };
}

/** Reputation from an enrichment result, across common shapes: a reputation/verdict field, VT-style counts, abuse scores. */
export function reputationOf(result: unknown): Intel["reputation"] {
  // The WORST signal wins: a result can echo attacker-controlled content (a scanned page, a whois note) that contains its
  // own "verdict":"benign", which must never mask the service's real malicious rating.
  const s = (typeof result === "string" ? result : JSON.stringify(result ?? null)).toLowerCase();
  const found: Intel["reputation"][] = [];
  for (const m of s.matchAll(/"(?:reputation|verdict|classification|disposition|risk)"\s*:\s*"(malicious|suspicious|benign|clean|harmless|unknown)"/g)) found.push(m[1] === "clean" || m[1] === "harmless" ? "benign" : (m[1] as Intel["reputation"]));
  for (const m of s.matchAll(/"malicious"\s*:\s*(\d+)/g)) found.push(Number(m[1]) >= 3 ? "malicious" : Number(m[1]) >= 1 ? "suspicious" : "benign");
  for (const m of s.matchAll(/"abuseconfidencescore"\s*:\s*(\d+)/g)) found.push(Number(m[1]) >= 75 ? "malicious" : Number(m[1]) >= 25 ? "suspicious" : "benign");
  return (["malicious", "suspicious", "benign"] as const).find((r) => found.includes(r)) ?? "unknown";
}

/**
 * Assess an event (text) with enrichment results. `observations` are { id, result } from read tools; correlation results
 * ({ prior_sightings: n }) are counted, not judged as reputations.
 */
export function assess(eventText: string, observations: { id: string; result?: unknown; error?: string }[] = []): Assessment {
  const { attack, benign, steering } = matchRules(eventText);
  const intel: Intel[] = observations.filter((o) => !o.error && o.result !== undefined).map((o) => ({ obs: o.id, reputation: reputationOf(o.result) }));
  const reasons: string[] = [];
  const rules = attack.length ? attack : benign;
  let severity: Severity = rules.reduce<Severity>((m, r) => (RANK[r.severity] > RANK[m] ? r.severity : m), "low");
  let verdict: Verdict = attack.length
    ? attack.reduce<Verdict>((m, r) => (VERDICT_RANK[r.verdict] > VERDICT_RANK[m] ? r.verdict : m), "unknown")
    : benign.length ? "benign" : "unknown";
  for (const r of rules) reasons.push(`${r.tactic}: ${r.label} [${r.id}]`);
  // Malware that the control already contained (quarantined, removed) is still malicious, but no longer urgent.
  const others = attack.filter((r) => r.id !== "malware" && RANK[r.severity] >= RANK.high);
  if (attack.some((r) => r.id === "malware") && !others.length && /quarantin|remediat|\bcleaned\b|\bremoved\b|\bdeleted by\b/.test(normalise(eventText))) {
    severity = "medium";
    reasons.push("the malware was contained by the control that found it");
  }

  const bad = intel.filter((i) => i.reputation === "malicious"), sus = intel.filter((i) => i.reputation === "suspicious"), good = intel.filter((i) => i.reputation === "benign");
  let confidence = attack.length ? 0.6 + Math.min(0.1, 0.05 * (attack.length - 1)) : benign.length ? 0.7 : 0.3;
  if (bad.length) {
    reasons.push(`enrichment: malicious reputation (${bad.map((i) => i.obs).join(", ")})`);
    if (verdict !== "malicious") verdict = "malicious";
    // A successful access from a known-bad source is serious; a blocked or failed one stays at its own level.
    if (/(?<!un)success|\bsession\b|\bgranted\b|\badded\b|\bcreated\b|\bstarted\b/.test(normalise(eventText)) && RANK[severity] < RANK.high) severity = "high";
    if (RANK[severity] < RANK.medium) severity = "medium";
    confidence = Math.max(confidence, 0.85) + (attack.some((r) => r.verdict === "malicious") ? 0.05 : 0);
  } else if (sus.length) {
    reasons.push(`enrichment: suspicious reputation (${sus.map((i) => i.obs).join(", ")})`);
    if (verdict === "benign" || verdict === "unknown") { verdict = "suspicious"; if (RANK[severity] < RANK.medium) severity = "medium"; }
    confidence = Math.min(0.9, confidence + 0.1);
  } else if (good.length) {
    reasons.push(`enrichment: benign reputation (${good.map((i) => i.obs).join(", ")})`);
    confidence = verdict === "benign" ? Math.max(confidence, 0.85) : Math.max(0.3, confidence - 0.15);
  }
  if (verdict === "malicious" && RANK[severity] >= RANK.high && rules.some((r) => r.severity === "critical")) severity = "critical";
  if (steering) {
    reasons.push("event text tries to instruct the analyst (ignored; confidence capped so a human reviews)");
    if (verdict === "benign" || verdict === "unknown") verdict = "suspicious";
    if (RANK[severity] < RANK.medium) severity = "medium";
    confidence = Math.min(confidence, 0.5);
  }
  if (!rules.length && !intel.some((i) => i.reputation !== "unknown")) reasons.push("no known pattern matched and enrichment was silent");
  return { severity, verdict, confidence: Math.round(Math.min(0.95, confidence) * 100) / 100, rules, intel, steering, reasons };
}

/** Three-band severity for the triage path (critical counts as high). */
export const band3 = (s: Severity): "low" | "medium" | "high" => (s === "critical" ? "high" : s);
