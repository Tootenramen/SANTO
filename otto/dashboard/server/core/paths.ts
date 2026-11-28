import { realpathSync, existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';

/** Windows paths compare case-insensitively; normalise separators and case for comparisons only. */
export function normKey(p: string): string {
  return resolve(p).replace(/[\\/]+/g, '\\').replace(/\\$/, '').toLowerCase();
}

export function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

export function isInside(child: string, parent: string): boolean {
  const c = normKey(child);
  const p = normKey(parent);
  return c === p || c.startsWith(p + '\\');
}

export class PathDenied extends Error {
  constructor(msg: string) { super(msg); this.name = 'PathDenied'; }
}

/**
 * Resolve a path that must live inside one of `roots`, defending against `..`, absolute escapes,
 * symlinks and Windows junctions: the real (link-resolved) path must ALSO be inside a root.
 */
export function safeResolve(roots: string[], target: string, base?: string): string {
  if (target.includes('\0')) throw new PathDenied('NUL in path');
  const abs = base ? resolve(base, target) : resolve(target);
  const lexicalOk = roots.some((r) => isInside(abs, r));
  if (!lexicalOk) throw new PathDenied(`outside configured roots: ${abs}`);
  if (existsSync(abs)) {
    let real: string;
    try { real = realpathSync.native(abs); } catch { throw new PathDenied(`cannot resolve: ${abs}`); }
    const realRoots = roots.map((r) => { try { return realpathSync.native(r); } catch { return r; } });
    if (!realRoots.some((r) => isInside(real, r))) throw new PathDenied(`link/junction escapes roots: ${abs} -> ${real}`);
  }
  return abs;
}

export function relUnder(root: string, abs: string): string {
  const r = resolve(root);
  const a = resolve(abs);
  if (!isInside(a, r)) return toPosix(a);
  return toPosix(a.slice(r.length).replace(/^[\\/]+/, ''));
}

export { sep };
