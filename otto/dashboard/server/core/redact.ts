// Secret redaction. Applied before anything is stored and again before anything is sent to an AI provider.
// Conservative by design: a false positive costs a few characters of context, a false negative leaks a key.

const RULES: Array<{ name: string; re: RegExp; keepPrefix?: number }> = [
  { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { name: 'anthropic-key', re: /\bsk-ant-[A-Za-z0-9_\-]{10,}/g },
  { name: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9_\-]{20,}/g },
  { name: 'github-token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { name: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'google-api-key', re: /\bAIza[0-9A-Za-z_\-]{35}\b/g },
  { name: 'stripe-key', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_\-]{8,}\.eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}/g },
  { name: 'bearer', re: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/\-]{16,}=*/g, keepPrefix: 1 },
  { name: 'url-credentials', re: /\b([a-z][a-z0-9+.\-]*:\/\/)[^\s:@/]+:[^\s@/]+@/gi, keepPrefix: 1 },
  // curl -u user:pass / --user user:pass, and --password <value>
  { name: 'cli-credentials', re: /((?:^|\s)(?:-u|--user)\s+[^\s:]+:)([^\s"']+)/g, keepPrefix: 1 },
  { name: 'cli-password', re: /((?:^|\s)--(?:password|passwd|token|api-key)[= ]\s*)([^\s"']+)/gi, keepPrefix: 1 },
  // KEY=VALUE / "key": "value" where the key names a secret
  {
    name: 'assignment',
    re: /\b([A-Za-z0-9_.\-]*(?:password|passwd|pwd|secret|token|api[_\-]?key|apikey|access[_\-]?key|private[_\-]?key|client[_\-]?secret|auth)[A-Za-z0-9_.\-]*)(["']?\s*[:=]\s*["']?)([^\s"',;]{6,})/gi,
    keepPrefix: 2,
  },
];

export interface RedactionResult { text: string; count: number; kinds: string[] }

export function redact(input: string | null | undefined): RedactionResult {
  if (!input) return { text: input ?? '', count: 0, kinds: [] };
  let text = input;
  let count = 0;
  const kinds = new Set<string>();
  for (const rule of RULES) {
    text = text.replace(rule.re, (...m: unknown[]) => {
      count++;
      kinds.add(rule.name);
      if (rule.keepPrefix) {
        const groups = m.slice(1, 1 + rule.keepPrefix).map((g) => String(g ?? ''));
        return `${groups.join('')}[REDACTED:${rule.name}]`;
      }
      return `[REDACTED:${rule.name}]`;
    });
  }
  return { text, count, kinds: [...kinds] };
}

export function redactText(input: string | null | undefined): string {
  return redact(input).text;
}

/** Files whose content must never be read into the database, whatever their location. */
export function isSecretFile(path: string): boolean {
  const base = path.replace(/\\/g, '/').split('/').pop()!.toLowerCase();
  return (
    base === '.env' || base.startsWith('.env.') || base.endsWith('.pem') || base.endsWith('.key') ||
    base.endsWith('.pfx') || base.endsWith('.p12') || base === '.credentials.json' || base === 'credentials.json' ||
    base === 'id_rsa' || base === 'id_ed25519' || base.endsWith('.keystore') || base === '.npmrc' || base === '.netrc'
  );
}

/** Recursively redact every string in a JSON-able value. */
export function redactDeep<T>(value: T): { value: T; count: number } {
  let count = 0;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') { const r = redact(v); count += r.count; return r.text; }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(v)) o[k] = walk(val);
      return o;
    }
    return v;
  };
  return { value: walk(value) as T, count };
}
