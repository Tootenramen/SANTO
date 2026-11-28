import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Db } from '../server/db/db.ts';
import { EventStore } from '../server/core/events.ts';
import { SourceRegistry } from '../server/core/sources.ts';
import { ConfigSchema, type Config } from '../server/config.ts';
import { makeWorkstreamFor, type AppContext } from '../server/core/ctx.ts';

export const FIX = new URL('./fixtures/', import.meta.url);
export const fixture = (name: string) => new URL(name, FIX);

export function tempDir(prefix = 'ottomc-'): string {
  const base = join(tmpdir(), 'ottomc-tests');
  mkdirSync(base, { recursive: true });
  return mkdtempSync(join(base, prefix));
}

export function makeCtx(overrides: Record<string, unknown> = {}, dir = tempDir()): AppContext & { cleanup(): void; dir: string } {
  const config: Config = ConfigSchema.parse(overrides);
  const db = new Db(join(dir, 'test.sqlite'));
  db.migrate();
  const ctx = {
    config, db, events: new EventStore(db), sources: new SourceRegistry(db), dataDir: dir, startedAt: new Date().toISOString(), workstreamFor: makeWorkstreamFor(config), dir,
    cleanup() { try { db.close(); } catch { /* closed */ } try { rmSync(dir, { recursive: true, force: true }); } catch { /* locked on Windows */ } },
  };
  for (const sub of ['thumbs', 'backups', 'attachments', 'logs']) mkdirSync(join(dir, sub), { recursive: true });
  return ctx;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor<T>(fn: () => T | undefined | null | false, timeoutMs = 8000, stepMs = 100): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as T;
    if (Date.now() - t0 > timeoutMs) throw new Error(`waitFor timed out after ${timeoutMs} ms`);
    await sleep(stepMs);
  }
}

/** Minimal valid PNG header (signature + IHDR) with the given dimensions: enough for header-only readers. */
export function pngHeader(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b[24] = 8; b[25] = 6;
  return b;
}

/** A watched-app source that watches nothing: what a project with no watch_processes in its profile has. */
export const noApp = {
  state: { running: false, pids: [] as number[], since: null, memKb: 0, building: 0, label: 'app', watching: [] as string[], configured: false },
} as unknown as import('../server/sources/app.ts').AppSource;
