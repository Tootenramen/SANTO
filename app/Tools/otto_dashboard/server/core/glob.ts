// Minimal gitignore-style matcher. Supports: comments, blank lines, negation (!), trailing slash (dir),
// leading slash (anchored), *, **, ?, [...] classes. Matching is case-insensitive (Windows).

export interface IgnoreRule { pattern: string; negate: boolean; dirOnly: boolean; re: RegExp }

function globToRegex(glob: string, anchored: boolean): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const slashAfter = glob[i + 2] === '/';
        re += slashAfter ? '(?:.*/)?' : '.*';
        i += slashAfter ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '[') {
      const end = glob.indexOf(']', i + 1);
      if (end === -1) re += '\\[';
      else { re += '[' + glob.slice(i + 1, end).replace(/\\/g, '\\\\') + ']'; i = end; }
    } else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  const prefix = anchored ? '^' : '^(?:.*/)?';
  return new RegExp(prefix + re + '(?:/.*)?$', 'i');
}

export function parseIgnore(text: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (let raw of text.split(/\r?\n/)) {
    raw = raw.replace(/\s+$/, '');
    if (!raw || raw.startsWith('#')) continue;
    let negate = false;
    if (raw.startsWith('!')) { negate = true; raw = raw.slice(1); }
    let dirOnly = false;
    if (raw.endsWith('/')) { dirOnly = true; raw = raw.slice(0, -1); }
    const anchored = raw.startsWith('/') || raw.includes('/');
    const pat = raw.replace(/^\//, '');
    rules.push({ pattern: (negate ? '!' : '') + raw + (dirOnly ? '/' : ''), negate, dirOnly, re: globToRegex(pat, anchored) });
  }
  return rules;
}

/** relPath uses forward slashes, relative to the ignore file's directory. */
export function isIgnored(rules: IgnoreRule[], relPath: string): boolean {
  let ignored = false;
  for (const r of rules) {
    if (r.re.test(relPath)) ignored = !r.negate;
  }
  return ignored;
}

export function matchesAny(globs: string[], relPath: string): boolean {
  return globs.some((g) => globToRegex(g.replace(/^\//, ''), g.includes('/')).test(relPath));
}
