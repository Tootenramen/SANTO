# Architecture

```
┌──────────────────────────── this machine ─────────────────────────────────────────────────────────┐
│                                                                                                   │
│  PROJECT (git+LFS)    Z:\...\APP_BACKUPS     ~/.claude            watched app            │
│  files · BACKLOG · docs      nightly · harness ·       transcripts ·        process presence ·     │
│  .otto_locks · git            stills · zips             memory · sessions    build activity         │
│        │                            │                        │                     │               │
│        ▼                            ▼                        ▼                     ▼               │
│  ┌──────────────────── Mission Control service (Node 24, below-normal priority) ────────────────┐ │
│  │ adapters: files · git · docs/backlog · locks · evidence · app(processes, build)               │ │
│  │           claude(transcripts, memory, live pids, scheduled tasks) · system(disk)              │ │
│  │   └─► EventStore (idempotent ids, redaction, FTS indexing) ──► SQLite WAL + FTS5              │ │
│  │   └─► bus ──► SSE /api/stream ──► open tabs                                                   │ │
│  │ insights (next step, attention, milestones) · journal · decisions · board (app-only fields)   │ │
│  │ actions (allow-listed, planned → approved → audited) · briefing (Piper / WinRT speech)        │ │
│  │ assistant (computed digest | local Claude CLI) · notifier · backups                           │ │
│  │ HTTP 127.0.0.1:4719  (Host allow-list · Origin · CSRF · CSP)                                  │ │
│  └───────────────────────────────────────────────────────────────────────────────────────────────┘ │
│                                         ▲                                                          │
│                                         │  same-origin fetch + EventSource                          │
│                               React UI (dist/web)                                                  │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

## Principles

1. **The project is the authority.** BACKLOG.md *is* the board; the app stores only app-only fields
   (column overrides, labels, notes, owner, dependencies) and history. "Done" means ticked with a proof line
   in the file (or marked done by the DIRECTOR in the file) — never a commit or a file change.
2. **Read-only by default.** Writes happen only through `server/actions/actions.ts`: a fixed allow-list of
   kinds with zod-validated parameters and a fixed argv. Plan → exact steps + diff + lock checks → typed
   confirmation code → execution → audit log (separate from telemetry) → resulting commit hash as evidence.
3. **Provenance on everything.** Every event is OBSERVED, INFERRED or MANUAL with a confidence and a source
   reference (file + line, commit, folder). Links store their method (`hash_in_backlog`, `hash_in_report`,
   `path_in_message`, `same_transcript`, `backlog_diff`, `touches_file`, `manual`). Correlation is never
   presented as cause.
4. **Never slow the game.** The service lowers its own priority, children run below normal, git uses
   `--no-optional-locks` (never takes `index.lock`), files are read with shared access and never held open,
   binaries are never read, and polling intervals widen when nothing is running.

## Ingestion

| Adapter | Mechanism | Idempotency |
|---|---|---|
| files | `fs.watch` (ReadDirectoryChangesW) per configured subtree + startup reconcile (size, mtime, sha256 for text ≤ 8 MB) | event id = hash(path, kind, content hash); identical re-saves update metadata only; a hash seen before = `file.reverted` |
| git | watch `.git/logs`; `git status` 2.5 s after a watched project file changes, 60 s fallback poll, 2 min full refresh; `git log --all --numstat`, `status --porcelain=v2` | commit hash; tree transitions keyed by fingerprint |
| docs/backlog | on file change; history replayed from every committed version of BACKLOG.md | snapshot sha; tick/add/remove/answer events keyed by item key + commit |
| locks | read `.otto_locks/*.lock`, `checkouts/*.claim`, `broken.log`, `editor_session` on a `.otto_locks` watcher event, 5 s fallback poll (skipped when the directory signature is unchanged) | key + epoch + holder |
| evidence | Z: walk every 5 min + recursive watch; RESULTS.md / REPORT.md / RESULT.md parsers; PNG/JPEG/WebP header sizes; background sha256 | artifact id = hash(path); runs keyed by stamp + verdict |
| app-processes | shared `tasklist` poll (5 s while a Claude session runs, 15 s idle); names from `Tools/otto_profile.json` | pid transitions |
| claude | JSONL transcripts read incrementally by byte offset; usage counted once per API message id; `~/.claude/sessions/<pid>.json` for live processes; memory files with revisions | session id + tool_use id |
| system | `statfs` every 60 s | state transitions |

Backfill on first run: full git history, every committed BACKLOG.md version, every nightly/harness report on
Z:, all transcripts and memory files. Backfilled events are marked
quiet (no live pushes, no notifications).

## Storage

SQLite via `node:sqlite` (no native module): WAL, `synchronous=NORMAL`, `busy_timeout=5000`, FTS5 with
`unicode61 remove_diacritics 2`. Migrations are append-only, each in a transaction, with a file copy taken
before any pending migration. See `docs/DATA_MODEL.md`.

## Security model

| Threat | Defence |
|---|---|
| A website in another tab calling the API | Origin check + per-process CSRF token (only readable same-origin) + `Sec-Fetch-Site` check on writes |
| DNS rebinding | `Host` must be exactly `127.0.0.1:4719` or `localhost:4719` |
| Network exposure | binds 127.0.0.1 only; remote access is not implemented (would need auth + TLS + a private VPN) |
| Path traversal / junctions | `safeResolve` checks both the lexical and the real (link-resolved) path against configured roots; frozen archives denied |
| HTML injection from logs/docs/filenames | React escaping everywhere; markdown rendered server-side with `html:false`; FTS snippets highlighted without HTML; strict CSP (`script-src 'self'`) |
| Secrets in collected data | redaction before storage and before AI: API keys, tokens, JWTs, private keys, URL and CLI credentials, KEY=VALUE secrets; `.env`/key files are metadata-only |
| Prompt injection via repo text | assistant system prompt declares all evidence untrusted; only cited evidence ids survive; uncited "facts" are demoted |
| Arbitrary command execution | no shell endpoint; actions are an allow-list with fixed argv; child processes spawned without a shell; speech text passes via environment variables |
| Claude hooks | installing them is a gated action with a settings.json diff; the hook script is fail-open (2 s cap, always exit 0, never prints) and authenticates with a per-install secret |

## Reliability

Source states: connected / disconnected / stale / unmounted / unsupported / permission denied / error /
paused, each with last success time and limitations. Retries with backoff, bounded SSE queues (slow clients
drop messages rather than grow memory), idempotent ingestion, resume-from-sleep reconcile, per-view error
boundaries, stale-build detection (missing chunk → 404 → reload), app DB backups with integrity-checked
restore applied at the next start.

## Spoken briefing

`server/briefing/briefing.ts` computes the script from the database (nightly verdict and checks, self-test
counts vs asserted values, commits and ticks since, suspect stills, dirty tree, stale locks, open decisions,
next BACKLOG item). Each segment carries citations. Rendering: Piper (JSON-lines batch per voice/style) or
WinRT speech (SSML) through PowerShell, cached per utterance. The UI feeds the audio through a WebAudio
AnalyserNode and drives orb-ui's controlled `Orb` with the real RMS loudness.
