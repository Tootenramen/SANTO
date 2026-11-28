// Claude Code hook -> Mission Control. Installed ONLY through the app's gated "Install hooks" action.
// Contract: fast (2 s hard cap), non-blocking, fail-open. It never prints to stdout (so it can never inject
// context into a session) and ALWAYS exits 0, whatever happens.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { request } from 'node:http';

const done = () => process.exit(0);
setTimeout(done, 2000).unref();
try {
  const dataDir = process.env.OTTO_MC_DATA_DIR || join(process.env.LOCALAPPDATA || '', 'ProjMissionControl');
  const secret = readFileSync(join(dataDir, 'hook-secret'), 'utf8').trim();
  let port = 4719;
  try { port = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8')).port || 4719; } catch { /* default */ }
  const chunks = [];
  process.stdin.on('data', (c) => chunks.push(c));
  process.stdin.on('end', () => {
    try {
      const raw = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      // forward only what the dashboard shows; never tool responses or transcripts
      const input = raw.tool_input || {};
      const body = JSON.stringify({
        hook_event_name: raw.hook_event_name, session_id: raw.session_id, cwd: raw.cwd, tool_name: raw.tool_name,
        tool_input: { file_path: input.file_path, path: input.path, command: typeof input.command === 'string' ? input.command.slice(0, 1000) : undefined },
      });
      const req = request({ host: '127.0.0.1', port, path: '/api/hooks/claude', method: 'POST', timeout: 1500, headers: { 'Content-Type': 'application/json', 'X-PROJECT-Hook': secret, Host: `127.0.0.1:${port}` } }, (res) => { res.resume(); res.on('end', done); });
      req.on('error', done);
      req.on('timeout', () => { req.destroy(); done(); });
      req.end(body);
    } catch { done(); }
  });
  process.stdin.on('error', done);
} catch { done(); }
