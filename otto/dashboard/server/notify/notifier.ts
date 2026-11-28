import type { AppContext } from '../core/ctx.ts';
import type { EventRow } from '../core/events.ts';
import { run } from '../core/proc.ts';
import { stableId } from '../core/hash.ts';
import { nowIso } from '../db/db.ts';
import { bus } from '../core/bus.ts';
import { log } from '../core/log.ts';

// Opt-in notifications. Text is deliberately generic: no file names, prompts, commands or error text ever
// leaves the app in a notification (lock screens and phone pushes are not private).

type Kind = 'nightlyRed' | 'decision' | 'agentStopped' | 'diskLow' | 'staleLock';

const GENERIC: Record<Kind, { title: string; body: string }> = {
  nightlyRed: { title: 'OTTO: nightly is RED', body: 'Open Mission Control for the failed checks.' },
  decision: { title: 'OTTO: a decision is waiting on you', body: 'Open the Decisions inbox.' },
  agentStopped: { title: 'OTTO: an agent stopped', body: 'An agent session ended on a stop condition. Open Mission Control.' },
  diskLow: { title: 'OTTO: disk below the stop line', body: 'Free space is under the 00_RULES threshold.' },
  staleLock: { title: 'OTTO: stale lock', body: 'A lock or checkout is older than 90 minutes.' },
};

export function kindFor(ev: Pick<EventRow, 'type' | 'occurred_at' | 'summary'>): Kind | null {
  const recent = Date.now() - Date.parse(ev.occurred_at) < 24 * 3600_000;
  switch (ev.type) {
    case 'nightly.red': return recent ? 'nightlyRed' : null;
    case 'decision.raised': case 'backlog.cd_open': return 'decision';
    case 'claude.session_stopped': return 'agentStopped';
    case 'system.disk_low': return 'diskLow';
    case 'lock.stale': return 'staleLock';
    default: return null;
  }
}

export function inQuietHours(now: Date, start: string, end: string): boolean {
  const m = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const s = sh * 60 + sm;
  const e = eh * 60 + em;
  return s <= e ? m >= s && m < e : m >= s || m < e;
}

export class Notifier {
  private queue: Array<{ id: string; kind: Kind }> = [];
  private timer: NodeJS.Timeout | null = null;
  private ctx: AppContext;
  constructor(ctx: AppContext) {
    this.ctx = ctx;
    ctx.events.onInsert((ev) => this.onEvent(ev));
  }
  start(): void { this.timer = setInterval(() => void this.flushDigest(), 60_000); }
  stop(): void { if (this.timer) clearInterval(this.timer); }

  private onEvent(ev: EventRow): void {
    const kind = kindFor(ev);
    if (!kind) return;
    const cfg = this.ctx.config.notifications;
    const id = stableId('notif', ev.id);
    const g = GENERIC[kind];
    // always recorded in-app (the inbox is local and private); external delivery is opt-in
    this.ctx.db.run('INSERT OR IGNORE INTO notifications (id, at, kind, title, body, event_id, delivered, read_at) VALUES (?,?,?,?,?,?,NULL,NULL)', id, nowIso(), kind, g.title, g.body, ev.id);
    bus.publish('notification', { id, kind, title: g.title, body: g.body, eventId: ev.id });
    if (!cfg.enabled || !cfg.kinds[kind]) return;
    if (cfg.digest || inQuietHours(new Date(), cfg.quietStart, cfg.quietEnd)) { this.queue.push({ id, kind }); return; }
    void this.deliver(id, g.title, g.body);
  }

  private async flushDigest(): Promise<void> {
    const cfg = this.ctx.config.notifications;
    if (!this.queue.length || inQuietHours(new Date(), cfg.quietStart, cfg.quietEnd)) return;
    if (cfg.digest && new Date().getMinutes() !== 0) return; // digest: at most hourly
    const items = this.queue.splice(0);
    const kinds = [...new Set(items.map((i) => i.kind))];
    await this.deliver(items[0].id, `OTTO: ${items.length} update(s) while you were away`, kinds.map((k) => GENERIC[k].title.replace('OTTO: ', '')).join(' · '));
    for (const i of items.slice(1)) this.ctx.db.run('UPDATE notifications SET delivered = ? WHERE id = ?', 'digest', i.id);
  }

  async deliver(id: string, title: string, body: string): Promise<{ desktop: string; ntfy: string }> {
    const cfg = this.ctx.config.notifications;
    let desktop = 'skipped';
    let ntfy = 'skipped';
    if (cfg.desktop) {
      const ps = `[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null;
$t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);
$x = $t.GetElementsByTagName('text'); $x.Item(0).AppendChild($t.CreateTextNode($env:OTTO_T)) > $null; $x.Item(1).AppendChild($t.CreateTextNode($env:OTTO_B)) > $null;
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($t))`;
      const r = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 15_000, env: { ...process.env, OTTO_T: title, OTTO_B: body } });
      desktop = r.code === 0 ? 'ok' : `failed: ${r.stderr.slice(0, 120)}`;
    }
    if (cfg.ntfyTopicUrl && /^https:\/\//.test(cfg.ntfyTopicUrl)) {
      try {
        const res = await fetch(cfg.ntfyTopicUrl, { method: 'POST', body, headers: { Title: title, Tags: 'project' } });
        ntfy = res.ok ? 'ok' : `HTTP ${res.status}`;
      } catch (e) { ntfy = `failed: ${(e as Error).message}`; }
    }
    this.ctx.db.run('UPDATE notifications SET delivered = ? WHERE id = ?', `desktop:${desktop}; ntfy:${ntfy}`, id);
    log.info(`notification ${id}: desktop ${desktop}, ntfy ${ntfy}`);
    return { desktop, ntfy };
  }
}
