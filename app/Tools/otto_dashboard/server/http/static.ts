import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../../dist/web/', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
};

export function serveStatic(req: IncomingMessage, res: ServerResponse, url: URL): void {
  if (!['GET', 'HEAD'].includes(req.method || '')) { res.writeHead(405); res.end(); return; }
  let rel = decodeURIComponent(url.pathname);
  if (rel.includes('\0')) { res.writeHead(400); res.end(); return; }
  rel = normalize(rel).replace(/^([\\/])+/, '');
  let file = join(DIST, rel);
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  const missing = !rel || !existsSync(file) || statSync(file).isDirectory();
  // A missing hashed asset means the page is running an older build: answer 404 so the UI can detect it and
  // reload, instead of serving index.html as JavaScript (which blanks the app).
  // check the URL path, not `rel`: path.normalize uses backslashes on Windows
  if (missing && url.pathname.startsWith('/assets/')) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('asset not found (the UI was rebuilt - reload)'); return; }
  if (missing) file = join(DIST, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Mission Control UI is not built. Run: npm run build:web');
    return;
  }
  const isAsset = rel.startsWith('assets/');
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache' });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
}
