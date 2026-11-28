import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Stable short id derived from parts. Used so re-ingesting the same source event yields the same row. */
export function stableId(...parts: Array<string | number | null | undefined>): string {
  return sha256(parts.map((p) => String(p ?? '')).join('␟')).slice(0, 32);
}

/** Streamed sha256 of a file. Opens with Node's default share mode (read/write/delete shared on Windows),
 *  so it never blocks the editor or git from writing the same file. */
export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const s = createReadStream(path, { highWaterMark: 1 << 20 });
    s.on('data', (c) => h.update(c));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}
