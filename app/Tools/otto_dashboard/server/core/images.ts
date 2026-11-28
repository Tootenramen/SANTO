import { openSync, readSync, closeSync } from 'node:fs';

/** Read image dimensions from the header only (PNG IHDR / JPEG SOF / WebP), without decoding. */
export function imageSize(path: string): { width: number; height: number } | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const buf = Buffer.alloc(65536);
    const n = readSync(fd, buf, 0, buf.length, 0);
    const b = buf.subarray(0, n);
    if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (b.length >= 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = b.toString('ascii', 12, 16);
      if (chunk === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
      if (chunk === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      if (chunk === 'VP8L') { const v = b.readUInt32LE(21); return { width: 1 + (v & 0x3fff), height: 1 + ((v >> 14) & 0x3fff) }; }
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        const len = b.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
        i += 2 + len;
      }
    }
    return null;
  } catch { return null; } finally { if (fd !== null) closeSync(fd); }
}

/**
 * Evidence sanity for captured stills. A capture from a squeezed editor viewport (real case: 47x904 on
 * 2026-09-13) must never be presented as a normal still.
 */
export function suspectStill(w: number, h: number, siblings: Array<{ width: number; height: number }>): string | null {
  const reasons: string[] = [];
  const aspect = w / h;
  if (w < 160 || h < 160) reasons.push(`implausibly small for a capture (${w}×${h})`);
  if (aspect < 0.25 || aspect > 5) reasons.push(`extreme aspect ratio ${aspect.toFixed(3)} (${w}×${h}) - typical of a squeezed/collapsed editor viewport`);
  const others = siblings.filter((s) => !(s.width === w && s.height === h));
  if (others.length >= 2) {
    const counts = new Map<string, number>();
    for (const s of siblings) counts.set(`${s.width}x${s.height}`, (counts.get(`${s.width}x${s.height}`) ?? 0) + 1);
    const [mode] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const [mw, mh] = mode[0].split('x').map(Number);
    if (mode[0] !== `${w}x${h}` && (w < mw * 0.25 || h < mh * 0.25)) reasons.push(`far smaller than the folder's usual capture size ${mw}×${mh}`);
  }
  return reasons.length ? reasons.join('; ') : null;
}
