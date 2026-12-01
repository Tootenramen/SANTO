// Some senders wrap the record a playbook reads inside their own delivery envelope. Opening it is done here, once, so that
// templates, triggers and what is learned about a source read the same fields however the record was delivered.
// Only what is read changes: the stored bytes and their sha256 are the envelope as it arrived.
//
// Known today, both from Amazon EventBridge, which by default sends the whole event with the record under "detail":
// - a CloudTrail record: its fields are ADDED at the top; every field of the envelope keeps its value, and where both use
//   a name the envelope's is the one at the top;
// - a GuardDuty finding, whose names the template does not read: the five it reads are added under its names. The one
//   field of the envelope that gives way is "account": it becomes the finding's own, which under a delegated
//   administrator is not the account whose event bus sent it.
// In both, "detail" stays, so a condition written against detail.* still works. The match is deliberately narrow: another
// body with a "detail" object is left exactly as sent.

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** GuardDuty: the name read, and where the finding has it, under "detail". */
const FINDING: [string, string][] = [["finding_id", "id"], ["detector_id", "service.detectorId"], ["type", "type"], ["severity", "severity"], ["account", "accountId"]];

type Delivery = { kind: "cloudtrail" | "guardduty"; envelope: Obj; record: Obj };

function deliveryIn(v: unknown): Delivery | undefined {
  if (!isObj(v) || v.version !== "0") return undefined;
  const type = v["detail-type"], source = v.source, d = v.detail;
  if (typeof type !== "string" || typeof source !== "string" || !source.startsWith("aws.") || !isObj(d)) return undefined;
  if (type.endsWith(" via CloudTrail")) return typeof d.eventName === "string" ? { kind: "cloudtrail", envelope: v, record: d } : undefined;
  if (source !== "aws.guardduty" || type !== "GuardDuty Finding") return undefined;
  return typeof d.id === "string" && isObj(d.service) && typeof d.service.detectorId === "string" ? { kind: "guardduty", envelope: v, record: d } : undefined;
}

const at = (o: Obj, path: string): unknown => path.split(".").reduce<unknown>((x, k) => (isObj(x) && Object.hasOwn(x, k) ? x[k] : undefined), o);

/** The parsed body as workflows read it. */
export function openEnvelope(parsed: unknown): unknown {
  const found = deliveryIn(parsed);
  if (!found) return parsed;
  const { kind, envelope, record } = found;
  // What is added comes first: a learned shape has a size limit, and these are what templates look for.
  // Two spreads, not a filtered copy: on a record with very many keys this takes under half the time. The envelope still wins.
  if (kind === "cloudtrail") return { ...record, ...envelope };
  const named = Object.fromEntries(FINDING.map(([as, from]) => [as, at(record, from)] as const).filter(([, v]) => v !== undefined));
  return { ...named, ...envelope, ...(named.account === undefined ? {} : { account: named.account }) };
}

/** A hook's redact_paths as they must be applied to these bytes. A person writes the path they see on an opened event
 *  ("userIdentity.arn", or "account" for a finding's), but redaction works on the bytes as sent, where it is under
 *  "detail", for a finding under another name: every place the value is read from is redacted. */
export function envelopeRedactPaths(raw: Buffer, paths: string[]): string[] {
  let sent: unknown;
  try { sent = JSON.parse(raw.toString("utf8")); } catch { return paths; }
  const found = deliveryIn(sent);
  if (!found) return paths;
  const renamed = found.kind === "guardduty" ? FINDING.filter(([as]) => paths.includes(as)).map(([, from]) => `detail.${from}`) : [];
  return [...paths, ...paths.map((p) => `detail.${p}`), ...renamed];
}
