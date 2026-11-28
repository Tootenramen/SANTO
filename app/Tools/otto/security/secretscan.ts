// SANTO-SEC-3: local, offline scan of git-tracked files for secret-shaped strings. Prints file:line:kind ONLY, never the value.
// Usage (from the repo root): node --disable-warning=ExperimentalWarning Tools/otto/security/secretscan.ts   (exit 0 clean, 1 findings)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const RULES: [string, RegExp][] = [
  ["anthropic-key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["openai-style-key", /\bsk-[A-Za-z0-9]{32,}/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ["aws-access-key", /\bAKIA[0-9A-Z]{16}\b/],
  ["slack-token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["private-key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ["bearer-literal", /authorization["']?\s*[:=]\s*["']?bearer\s+[A-Za-z0-9._~+/=-]{24,}/i],
  ["assign-secret", /\b(?:api[_-]?key|secret|token|password)["']?\s*[:=]\s*["'][A-Za-z0-9._~+/=-]{24,}["']/i],
];
const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64e6 }).split("\0").filter(Boolean);
let n = 0;
for (const f of files) {
  let t: string;
  try { t = readFileSync(f, "utf8"); } catch { continue; }
  if (t.length > 2_000_000 || t.includes("\0")) continue;
  t.split("\n").forEach((line, i) => {
    for (const [kind, re] of RULES) if (re.test(line)) { console.log(`${f}:${i + 1}:${kind}`); n++; break; }
  });
}
console.log(n ? `${n} finding(s); values deliberately not printed` : "clean");
process.exit(n ? 1 : 0);
