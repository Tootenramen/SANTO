// Sealed secrets: AES-256-GCM with a master key from SANTO_KEY (base64url, 32 bytes) or data/master.key
// (created on first run). Nothing secret is ever stored or logged in the clear.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function loadMasterKey(dataDir: string): Buffer {
  const env = process.env.SANTO_KEY;
  if (env) {
    const k = Buffer.from(env, "base64url");
    if (k.length !== 32) throw new Error("SANTO_KEY must be 32 bytes, base64url");
    return k;
  }
  mkdirSync(dataDir, { recursive: true });
  const p = join(dataDir, "master.key");
  if (existsSync(p)) {
    const k = Buffer.from(readFileSync(p, "utf8").trim(), "base64url");
    if (k.length !== 32) throw new Error("data/master.key is corrupt");
    return k;
  }
  const k = randomBytes(32);
  writeFileSync(p, k.toString("base64url"), { mode: 0o600 });
  return k;
}

// With `aad` the value is sealed as "v2" and bound to that context (e.g. the secret's name and version): moving the
// ciphertext to another row, or opening it with another context, fails authentication. Without it: "v1", as before.
export function seal(key: Buffer, plaintext: string, aad?: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  if (aad !== undefined) c.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
  return [aad === undefined ? "v1" : "v2", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}

export function open(key: Buffer, sealed: string, aad?: string): string {
  const [v, iv, tag, ct] = sealed.split(".");
  if (!iv || !tag || !ct || Buffer.from(tag, "base64url").length !== 16) throw new Error("bad sealed value");
  if (v === "v2" ? aad === undefined : v !== "v1" || aad !== undefined) throw new Error(`sealed value version ${v} does not match the context`);
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  if (aad !== undefined) d.setAAD(Buffer.from(aad, "utf8"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

export function safeEqual(a: string, b: string): boolean {
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
}
