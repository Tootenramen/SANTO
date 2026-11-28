import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../config.ts';
import { redactText } from './redact.ts';

// The app's own diagnostic log (not the activity telemetry). Redacted, rotated by date.
function write(level: string, msg: string): void {
  const line = `${new Date().toISOString()} ${level.padEnd(5)} ${redactText(msg)}`;
  if (level !== 'debug' || process.env.OTTO_MC_DEBUG) console.log(line);
  try { appendFileSync(join(DATA_DIR, 'logs', `app-${line.slice(0, 10)}.log`), line + '\n'); } catch { /* data dir may not exist yet */ }
}

export const log = {
  debug: (m: string) => write('debug', m),
  info: (m: string) => write('info', m),
  warn: (m: string) => write('warn', m),
  error: (m: string) => write('error', m),
};
