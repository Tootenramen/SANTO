// Pack provenance (SEC-11). A pack may ship a DETACHED signature `<pack>.json.sig` so the pack file (and the sha256 the
// engine records for it) stays byte-identical. Trust is explicit and local:
//   * the operator lists publisher keys in a trust file (`{"publishers": {"<name>": ["<raw ed25519 pub, base64url>"]}}`);
//   * the first time a pack id loads with a trusted signature, its signing key is PINNED to that id;
//   * a later version signed by a different key is refused (`key_changed`) until the operator re-pins it (audited);
//   * an unsigned pack loads only when the operator allows unsigned packs, and the decision is visible in its summary.
// The signed message is "santo.pack/1\n" + <pack id> + "\n" + sha256(file bytes), so a signature cannot be moved between packs.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import type { KeyObject } from "node:crypto";

export const PACK_SIG_DOMAIN = "santo.pack/1\n";
export type PackSig = { alg: "Ed25519"; publisher: string; kid: string; sig: string };
export type TrustFile = { publishers: Record<string, string[]> };
export type Pins = Record<string, string>; // pack id -> kid
export type ProvenanceStatus = "trusted" | "unsigned" | "bad_signature" | "unknown_publisher" | "key_changed" | "malformed";
export type Provenance = { status: ProvenanceStatus; pack_id: string; sha256: string; publisher?: string; kid?: string; detail: string };

const rawPub = (k: KeyObject) => Buffer.from(k.export({ format: "jwk" }).x!, "base64url");
export const kidOf = (pubB64: string) => createHash("sha256").update(Buffer.from(pubB64, "base64url")).digest("hex").slice(0, 16);
const pubKey = (b64: string) => createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b64 }, format: "jwk" });
const message = (packId: string, raw: Buffer | string) => Buffer.from(`${PACK_SIG_DOMAIN}${packId}\n${createHash("sha256").update(raw).digest("hex")}`, "utf8");

export function newPublisherKey(): { privatePem: string; pub: string; kid: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pub = rawPub(publicKey).toString("base64url");
  return { privatePem: privateKey.export({ format: "pem", type: "pkcs8" }) as string, pub, kid: kidOf(pub) };
}

export function signPack(raw: Buffer | string, privatePem: string, publisher: string): PackSig {
  const id = (JSON.parse(raw.toString()) as { id?: unknown }).id;
  if (typeof id !== "string") throw new Error("pack has no id");
  const k = createPrivateKey(privatePem);
  const pub = rawPub(createPublicKey(k)).toString("base64url");
  return { alg: "Ed25519", publisher, kid: kidOf(pub), sig: sign(null, message(id, raw), k).toString("base64url") };
}

/** Classifies a pack's provenance. Never throws; `pins` is read, not written (see `pin`). */
export function checkPack(raw: Buffer | string, sigText: string | undefined, trust: TrustFile, pins: Pins): Provenance {
  const sha256 = createHash("sha256").update(raw).digest("hex");
  let id = "";
  try { id = String((JSON.parse(raw.toString()) as { id?: unknown }).id ?? ""); } catch { /* reported below */ }
  if (!id) return { status: "malformed", pack_id: "", sha256, detail: "pack is not JSON with an id" };
  if (sigText === undefined) return { status: "unsigned", pack_id: id, sha256, detail: "no .sig file" };
  let s: PackSig;
  try { s = JSON.parse(sigText) as PackSig; } catch { return { status: "malformed", pack_id: id, sha256, detail: "signature file is not JSON" }; }
  if (s?.alg !== "Ed25519" || typeof s.publisher !== "string" || typeof s.kid !== "string" || typeof s.sig !== "string") return { status: "malformed", pack_id: id, sha256, detail: "signature fields missing" };
  const keys = Object.hasOwn(trust.publishers ?? {}, s.publisher) ? trust.publishers[s.publisher]! : [];
  const pub = keys.find((k) => kidOf(k) === s.kid);
  if (!pub) return { status: "unknown_publisher", pack_id: id, sha256, publisher: s.publisher, kid: s.kid, detail: `no trusted key ${s.kid} for publisher ${s.publisher}` };
  let ok = false;
  try { ok = verify(null, message(id, raw), pubKey(pub), Buffer.from(s.sig, "base64url")); } catch { ok = false; }
  if (!ok) return { status: "bad_signature", pack_id: id, sha256, publisher: s.publisher, kid: s.kid, detail: "signature does not match the pack bytes" };
  if (Object.hasOwn(pins, id) && pins[id] !== s.kid) return { status: "key_changed", pack_id: id, sha256, publisher: s.publisher, kid: s.kid, detail: `pack ${id} is pinned to key ${pins[id]}, signed now by ${s.kid}` };
  return { status: "trusted", pack_id: id, sha256, publisher: s.publisher, kid: s.kid, detail: `signed by ${s.publisher} (${s.kid})` };
}

/** Load decision. Only "trusted" loads by default; "unsigned" loads when the operator allows it. Everything else is refused. */
export function mayLoad(p: Provenance, opts: { allowUnsigned?: boolean } = {}): boolean {
  return p.status === "trusted" || (p.status === "unsigned" && opts.allowUnsigned === true);
}

/** Pins on first trusted load; returns the new pins (pure) and whether anything changed. Re-pinning a different key is `repin`. */
export function pin(pins: Pins, p: Provenance): { pins: Pins; changed: boolean } {
  if (p.status !== "trusted" || Object.hasOwn(pins, p.pack_id)) return { pins, changed: false };
  return { pins: { ...pins, [p.pack_id]: p.kid! }, changed: true };
}
export function repin(pins: Pins, packId: string, kid: string): Pins { return { ...pins, [packId]: kid }; }

/** What an operator should see before enabling a pack: where it can send data, which secrets it reads, which actions act. */
export function packSummary(pack: { id: string; version?: string; egress_hosts?: string[]; secrets?: string[]; actions?: Record<string, { requires_approval?: boolean; http?: { method?: string } }> }, prov: Provenance) {
  const acts = Object.entries(pack.actions ?? {});
  return {
    id: pack.id, version: pack.version ?? "", provenance: prov.status, publisher: prov.publisher ?? null, sha256: prov.sha256,
    egress_hosts: [...(pack.egress_hosts ?? [])].sort(), secrets: [...(pack.secrets ?? [])].sort(),
    approval_gated_actions: acts.filter(([, a]) => a.requires_approval).map(([n]) => n).sort(),
    ungated_write_actions: acts.filter(([, a]) => !a.requires_approval && !["GET", "HEAD"].includes(String(a.http?.method ?? "GET").toUpperCase())).map(([n]) => n).sort(),
  };
}
