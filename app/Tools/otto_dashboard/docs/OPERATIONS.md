# Operations

## Where things live

| Path | What |
|---|---|
| `%LOCALAPPDATA%\OttoMissionControl\<project>\mission-control.sqlite` (+ `-wal`, `-shm`) | the database |
| `…\config.json` | settings (see `config.example.json`) |
| `…\backups\mc-<time>.sqlite` + `.json` manifest (+ `-attachments\`) | app backups |
| `…\thumbs\` | generated thumbnails (bounded, LRU-pruned) |
| `…\briefings\` | rendered speech clips (cache, pruned to 400) |
| `…\voices\` | Piper engine and voice models |
| `…\logs\app-<date>.log`, `action-<id>.log`, `service-stdout.log` | redacted app logs, action output |
| `…\hook-secret` | per-install secret for the optional Claude hooks |

## Backup

Settings → Backups → **Back up now** (or `POST /api/backups`). Uses `VACUUM INTO` (consistent while the service
runs), copies attachments, writes a manifest with row counts and sha256. The newest N are kept
(`retention.backupsKeep`, default 10).

## Restore (tested)

Settings → Backups → **Restore…** → type `RESTORE`. The backup is verified with `PRAGMA integrity_check`, then
scheduled; on the next start, before the database opens, the current file is kept as
`mission-control.sqlite.pre-restore-<time>` and the backup is swapped in. Restart the service to apply.
`test/core.test.ts` → "backup + tested restore recovers journal rows and attachments" exercises this path.

## Retention

Only app caches are pruned automatically (thumbnails by size, speech clips by count, backups by count).
Events are kept; the 1M-event test (`docs/perf-1m.json`) shows the UI queries stay fast at that size.

## Export

- Journal: Markdown or JSON (with revisions) — Journal → Markdown / JSON.
- Morning report: `#/report`, printable.
- Decisions: answers export into the project (`docs/DECISIONS_INBOX.md`) is a gated action with a diff and commit.
- Diagnostics: Settings → Diagnostics → download (redacted).

## Deleting data (app data only)

Settings → Privacy offers, each behind a typed confirmation:
thumbnail cache · Claude session events · assistant history · notifications.

Effects: rows leave the database **and** the search index; summaries computed later no longer see them;
existing app backups still contain them until pruned; sources may re-ingest what still exists on disk (purge
session events, switch to metadata-only mode, restart → re-ingested without excerpts).
The app never deletes project files, Z: evidence, git history, Claude memory files or archives.

## Pause / disconnect

Settings → Sources → **Pause ingestion** stops every adapter (history stays; the UI shows a banner).
Per-source enable/disable is saved to `disabledSources` and applies after a restart.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Page shows "service is not reachable" | start it (`npm start` or `scripts\start.ps1`); check `…\logs\` |
| A view says "Mission Control was updated" | reload — the UI was rebuilt while the tab was open |
| Evidence shows *unmounted* | mount the evidence drive, create the folder, or turn off Settings → Evidence drive → "Simulate unmounted" |
| Watched app *disconnected* | expected until `Tools/otto_profile.json` names `watch_processes`; restart after editing it |
| Git shows *error* | `git` must be on PATH; check `project.root` in config |
| No voices | Windows speech must be installed; Piper needs `voices\piper\piper.exe` + `.onnx` + `.onnx.json` |
| Port 4719 in use | change `port` in config.json and restart |
