import { z } from 'zod';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { basename, join, parse as parsePath } from 'node:path';
import { homedir } from 'node:os';

// Configuration lives in the DATA dir (outside the repo and outside OneDrive), never in the project.
// Defaults are generic; config.json overrides them. The project root is where OTTO was deployed.

/** The project this Mission Control watches: OTTO_ROOT, else the project it is deployed in
 *  (<root>/Tools/otto_dashboard/server), else the working directory. */
function defaultRoot(): string {
  if (process.env.OTTO_ROOT) return process.env.OTTO_ROOT;
  try {
    const up = join(import.meta.dirname, '..', '..', '..');
    if (existsSync(join(up, 'Tools', 'otto_profile.json'))) return up;
  } catch { /* import.meta.dirname is Node >= 20.11 */ }
  return process.cwd();
}
const ROOT = defaultRoot();
/** A stable port per project (4720-4799), so several OTTO projects on one machine do not fight over one address.
 *  `port` in config.json pins it. The server prints the URL it chose and writes it to Saved/otto_mission_control_url.txt. */
function defaultPort(root: string): number {
  let h = 0;
  for (const ch of root.toLowerCase().replace(/[\\/]+$/, '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return 4720 + (h % 80);
}
const slug = (p: string) => p.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(-60) || 'project';

export const DATA_DIR = process.env.OTTO_MC_DATA_DIR || join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'OttoMissionControl', slug(ROOT));

const HOME = homedir();

const WorkstreamRule = z.object({ match: z.string(), workstream: z.string() });

export const ConfigSchema = z.object({
  port: z.number().int().min(1024).max(65535).default(defaultPort(ROOT)),
  host: z.literal('127.0.0.1').default('127.0.0.1'),
  timezone: z.string().default('system'),
  theme: z.enum(['dark', 'light', 'system']).default('dark'),
  density: z.enum(['comfortable', 'compact']).default('comfortable'),
  skin: z.enum(['none', 'jarvis', 'bbs']).default('none'),
  demo: z.boolean().default(false),
  disabledSources: z.array(z.string()).default([]),
  actions: z.object({
    agentName: z.string().regex(/^[a-z0-9][a-z0-9-]{1,30}$/).default('mission-control'),
    inboxFile: z.string().default('docs/DECISIONS_INBOX.md'),
    bash: z.string().default('C:\\Program Files\\Git\\bin\\bash.exe'),
  }).prefault({}),

  project: z.object({
    root: z.string().default(ROOT),
    name: z.string().default(basename(ROOT) || 'project'),
    frozenArchives: z.array(z.string()).default([]),
    authorityDocs: z.array(z.string()).default(['CLAUDE.md', '00_RULES.md', 'BACKLOG.md', '00_BIBLE.md', 'KNOWLEDGE.md', 'AGENTS.md']),
    archiveDir: z.string().default('docs/archive'),
    // Directories under root to watch. A name that does not exist is skipped, so this list can be generous.
    watch: z.array(z.string()).default(['src', 'lib', 'app', 'packages', 'tests', 'test', 'docs', 'Tools', 'scripts', 'config']),
    // Relative to root, gitignore syntax. The project's own .gitignore is ALSO applied.
    exclude: z.array(z.string()).default([
      '**/node_modules/', '**/dist/', '**/build/', '**/.git/', '**/__pycache__/', '**/.venv/', '**/target/', '.otto_locks/', '**/Saved/',
      '**/*.tmp', '**/*~',
    ]),
    contentMetadataOnly: z.array(z.string()).default(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.psd', '.mp4', '.mov', '.wav', '.mp3', '.ogg', '.zip', '.dll', '.exe', '.pdb', '.fbx', '.glb', '.bin']),
    vendorPrefixes: z.array(z.string()).default(['vendor', 'third_party', 'node_modules']),
    workstreams: z.array(WorkstreamRule).default([
      { match: 'Tools/otto_', workstream: 'Automation' },
      { match: 'Tools/otto_verify', workstream: 'Verification' },
      { match: 'tests', workstream: 'Tests' },
      { match: 'docs', workstream: 'Docs' },
      { match: 'BACKLOG.md', workstream: 'Planning' },
      { match: '00_BIBLE.md', workstream: 'Bible' },
    ]),
  }).prefault({}),

  evidence: z.object({
    root: z.string().default(join(ROOT, 'Saved', 'otto_evidence')),
    simulateUnmounted: z.boolean().default(false),
    hashMaxBytes: z.number().default(256 * 1024 * 1024),
  }).prefault({}),

  claude: z.object({
    home: z.string().default(join(HOME, '.claude')),
    sessionMode: z.enum(['summary', 'metadata']).default('summary'),
    relevanceKeywords: z.array(z.string()).default([basename(ROOT) || 'project']),
    maxExcerpt: z.number().default(600),
  }).prefault({}),

  system: z.object({
    diskStopGb: z.number().default(40),
    lockStaleMin: z.number().default(90),
    drives: z.array(z.string()).default([parsePath(ROOT).root || 'C:\\']),
  }).prefault({}),

  ai: z.object({
    provider: z.enum(['none', 'claude-cli']).default('none'),
    claudeCommand: z.string().default('claude'),
    model: z.string().default(''),
    maxUsdPerRequest: z.number().min(0).max(5).default(0.25),
    dailyUsdBudget: z.number().min(0).max(50).default(2),
    maxContextChars: z.number().default(24000),
    requirePreview: z.boolean().default(true),
  }).prefault({}),

  notifications: z.object({
    enabled: z.boolean().default(false),
    desktop: z.boolean().default(true),
    quietStart: z.string().default('23:00'),
    quietEnd: z.string().default('07:00'),
    digest: z.boolean().default(false),
    ntfyTopicUrl: z.string().default(''),
    kinds: z.object({
      nightlyRed: z.boolean().default(true), decision: z.boolean().default(true),
      agentStopped: z.boolean().default(true), diskLow: z.boolean().default(true), staleLock: z.boolean().default(true),
    }).prefault({}),
  }).prefault({}),

  retention: z.object({
    thumbnailsMaxMb: z.number().default(512),
    backupsKeep: z.number().default(10),
  }).prefault({}),
});

export type Config = z.infer<typeof ConfigSchema>;

const CONFIG_PATH = () => join(DATA_DIR, 'config.json');

export function ensureDataDir(): void {
  for (const d of ['', 'thumbs', 'backups', 'attachments', 'exports', 'logs']) mkdirSync(join(DATA_DIR, d), { recursive: true });
}

export function loadConfig(): { config: Config; path: string; errors: string[] } {
  ensureDataDir();
  const p = CONFIG_PATH();
  let raw: unknown = {};
  const errors: string[] = [];
  if (existsSync(p)) {
    try { raw = JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '')); }  /* PowerShell 5.1 writes a BOM */ catch (e) { errors.push(`config.json unreadable: ${(e as Error).message} - using defaults`); }
  }
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    errors.push(`config.json invalid: ${parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ')} - using defaults`);
    return { config: ConfigSchema.parse({}), path: p, errors };
  }
  return { config: parsed.data, path: p, errors };
}

export function saveConfig(next: unknown): Config {
  const cfg = ConfigSchema.parse(next);
  const p = CONFIG_PATH();
  writeFileSync(p + '.tmp', JSON.stringify(cfg, null, 2));
  renameSync(p + '.tmp', p);
  return cfg;
}
