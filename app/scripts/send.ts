// node --disable-warning=ExperimentalWarning scripts/send.ts <hook-url> <secret> '<json or text>' [content-type]
// Signs the body the way the listener expects (t=<unix>,v1=hmac) and POSTs it. Pass '-' as the secret for auth=none hooks.
import { sign } from "../server/security/signature.ts";

const [url, secret, body, ct = "application/json"] = process.argv.slice(2);
if (!url || !secret || body === undefined) { console.error("usage: send.ts <hook-url> <secret|-> <body> [content-type]"); process.exit(2); }
const headers: Record<string, string> = { "content-type": ct };
if (secret !== "-") headers["x-santo-signature"] = sign(secret, body, Math.floor(Date.now() / 1000));
const r = await fetch(url, { method: "POST", headers, body });
console.log(r.status, await r.text());
