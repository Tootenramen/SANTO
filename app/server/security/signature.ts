// Inbound webhook authentication. Constant-time comparisons; timestamped schemes reject replays outside the window.
import { createHmac } from "node:crypto";
import { safeEqual } from "./secrets.ts";

export type AuthMode = "santo" | "github" | "slack" | "bearer" | "none";
export const REPLAY_WINDOW_SECONDS = 300;

export type Verdict = { ok: boolean; reason: string };

const hex = (secret: string, data: string | Buffer) => createHmac("sha256", secret).update(data).digest("hex");

function h(headers: Record<string, string | string[] | undefined>, name: string): string {
  const v = headers[name];
  return Array.isArray(v) ? (v[0] ?? "") : (v ?? "");
}

export function sign(secret: string, body: Buffer | string, nowSeconds: number): string {
  const b = typeof body === "string" ? Buffer.from(body) : body;
  return `t=${nowSeconds},v1=${hex(secret, Buffer.concat([Buffer.from(`${nowSeconds}.`), b]))}`;
}

/**
 * The headers each scheme can authenticate from: a request carrying NONE of them cannot pass `verify`, so ingress may refuse it
 * before reading the body. Kept next to `verify` so the two cannot drift (server/security/ingress_precheck.test.ts checks it).
 */
export const SCHEME_HEADERS: Record<AuthMode, readonly string[]> = {
  none: [], bearer: ["authorization"], github: ["x-hub-signature-256", "x-hub-signature"], slack: ["x-slack-signature"],
  santo: ["x-santo-signature", "stripe-signature"],
};

export function verify(mode: AuthMode, secret: string, body: Buffer, headers: Record<string, string | string[] | undefined>, nowMs: number): Verdict {
  const now = Math.floor(nowMs / 1000);
  switch (mode) {
    case "none":
      return { ok: true, reason: "unauthenticated-by-config" };
    case "bearer": {
      const a = h(headers, "authorization");
      return a.startsWith("Bearer ") && safeEqual(a.slice(7), secret) ? { ok: true, reason: "bearer" } : { ok: false, reason: "bad-bearer" };
    }
    case "github": {
      // Some senders put the same HMAC-SHA256 under the older name (Snyk and Bitbucket Cloud document it). It is read only
      // when the -256 header is absent. GitHub's own value there is SHA-1, which the "sha256=" test below refuses.
      const s = h(headers, "x-hub-signature-256") || h(headers, "x-hub-signature");
      if (!s.startsWith("sha256=")) return { ok: false, reason: "missing-signature" };
      return safeEqual(s.slice(7), hex(secret, body)) ? { ok: true, reason: "github-hmac" } : { ok: false, reason: "bad-signature" };
    }
    case "slack": {
      const ts = h(headers, "x-slack-request-timestamp");
      const s = h(headers, "x-slack-signature");
      if (!/^\d{1,12}$/.test(ts) || !s.startsWith("v0=")) return { ok: false, reason: "missing-signature" };
      if (Math.abs(now - Number(ts)) > REPLAY_WINDOW_SECONDS) return { ok: false, reason: "stale-timestamp" };
      return safeEqual(s.slice(3), hex(secret, Buffer.concat([Buffer.from(`v0:${ts}:`), body]))) ? { ok: true, reason: "slack-hmac" } : { ok: false, reason: "bad-signature" };
    }
    case "santo": {
      // `t=<unix>,v1=<hex>`; also accepts Stripe-style headers, which use the same signed-payload format.
      const s = h(headers, "x-santo-signature") || h(headers, "stripe-signature");
      const t = /(?:^|,)t=(\d{1,12})(?:,|$)/.exec(s)?.[1];
      const v1 = /(?:^|,)v1=([0-9a-f]{64})(?:,|$)/.exec(s)?.[1];
      if (!t || !v1) return { ok: false, reason: "missing-signature" };
      if (Math.abs(now - Number(t)) > REPLAY_WINDOW_SECONDS) return { ok: false, reason: "stale-timestamp" };
      return safeEqual(v1, hex(secret, Buffer.concat([Buffer.from(`${t}.`), body]))) ? { ok: true, reason: "santo-hmac" } : { ok: false, reason: "bad-signature" };
    }
  }
  return { ok: false, reason: "unknown-mode" };
}
