# Requirements checklist

Generated from `docs/REQUIREMENTS.json` (also shown in the app under **Requirements**). Updated 2026-10-11.

**38 verified · 9 implemented, not yet verified · 1 blocked · 4 deferred** (52 total)

- ✅ verified — exercised with real data or an automated test; evidence named
- 🟦 implemented — built and wired, not yet proven end to end
- ⛔ blocked — cannot be done or proven without something outside the app
- ⏸ deferred — intentionally not done yet

## §0 Known facts

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 0.1 | Verify the project root, git, authority docs, locks, evidence folder, logs, Claude Code files and runtimes | ✅ verified | Inspection at start-up of a real project: git history, locks, evidence folder, Claude Code transcripts, Node 24, Python 3.13, git. |
| 0.2 | Frozen archives never read; docs/archive labelled archive | ✅ verified | Evidence adapter skips configured frozen archives; excerpt endpoint refuses them; archive docs indexed with [ARCHIVE] and shown with an archive badge. |

## §3 Architecture

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 3.1 | Data dir outside the project and outside OneDrive: %LOCALAPPDATA%\OttoMissionControl\<project> | ✅ verified | server/config.ts DATA_DIR (override OTTO_MC_DATA_DIR); the database and config.json live there, never in the project. |
| 3.2 | TypeScript, React (Vite), Tailwind, Radix, SQLite WAL + FTS5, zod, migrations, typed APIs, lockfile | ✅ verified | node:sqlite (no native build), migrations v1→v2 applied with automatic backup copy; tsc server + web clean; package-lock.json committed. |
| 3.3 | localhost only; one command to start; clean shutdown; sleep recovery | ✅ verified | Binds 127.0.0.1:4719; npm start; POST /api/system/shutdown checkpoints the DB; timer-drift resume reconcile. |
| 3.4 | Optional Windows autostart | 🟦 implemented | scripts/install-autostart.ps1 (per-user task, start.ps1 restart loop). Not installed: persistent configuration is the DIRECTOR's call. |
| 3.5 | Remote/phone access only as explicit opt-in with auth + TLS | ⏸ deferred | Not built; the service refuses non-local Host headers. Phone push (ntfy, generic text) is the only outbound channel and is off. |

## §4 Source of truth

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 4.1 | BACKLOG.md is the board; app-only fields marked and stored separately with history + undo | ✅ verified | Board API derives cards from backlog_items; card_meta/card_history with undo; UI badges 'app-only move'. |
| 4.2 | Write-back: diff, approval, otto_lock.sh checkout/checkin, commit only that path, commit hash recorded; refuse when held or dirty | ✅ verified | test/adapters.test.ts 'BACKLOG write-back' against a real git repo with the real otto_lock.sh: committed only BACKLOG.md, left staged work alone, refused when another agent held it and when the file had uncommitted edits. Not run against the live game repo (no write requested). |
| 4.3 | Never mark done from a file change or commit | ✅ verified | Done column only from [x] in BACKLOG.md; an app-only move to Done shows a warning that the file still says [ ]. |

## §5 Ingestion

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 5.1 | Git: commits, numstat, proof lines, diffs, LFS as binaries, working tree, worktrees, dirty tree attention | ✅ verified | 36 commits ingested; tree dirty (5 LFS binaries + 1 untracked source file) surfaced in Overview and briefing; LFS diff returns pointer, never text. |
| 5.2 | Project files: watched scope, exclusions (.gitignore, vendor packs), metadata-only binaries, debounce, retries, restart reconcile, no duplicates | ✅ verified | Live: docs/MISSION_CONTROL_VERIFY_SCRATCH.md created/modified/reverted/deleted → exactly 4 events, visible 0.9–1.3 s after each write, file removed afterwards. Test: restart re-ingests nothing; vendor-pack path ignored; .env metadata only. |
| 5.3 | Claude Code: transcripts (verified format), memory with history, live sessions, tool calls, files, commands, errors, tokens where present; redaction; metadata-only mode | ✅ verified | 43 transcripts (29 relevant), 12 memory files; test proves usage counted once per API message, thinking never read, curl/API-key secrets absent from DB bytes. |
| 5.4 | Claude Code hooks as a gated opt-in (fast, non-blocking, fail-open) | 🟦 implemented | hooks.install plan shows settings.json diff; scripts/claude-hook.mjs 2 s cap, always exit 0, secret-authenticated. Not installed (edits Claude settings; DIRECTOR approval needed). |
| 5.5 | Lock activity first-class; >90 min stale | ✅ verified | Live: real Tools/otto_lock.sh take/release of 'mc-verify' visible in ~20 ms; 5 real stale checkouts (otto-agent, 103 min) flagged; test with a 2 h-old claim. |
| 5.6 | Engine log tail, crash reports, build-log parsing and an MCP probe: removed in the universal edition (OTTO is engine-neutral) | ⏸ deferred | Removed 2026-10-11 on purpose: nothing engine-specific ships. The watched-application source (5.10) keeps process awareness; a project that wants a log tail adds its own source. |
| 5.7 | MCP current level / PIE state with a live editor: removed with 5.6 | ⏸ deferred | Removed 2026-10-11 with the engine integration. |
| 5.8 | Optional engine telemetry plugin: not part of the universal edition | ⏸ deferred | Designed in docs/INTEGRATIONS.md for the original project; not carried over. |
| 5.9 | System health: free space per drive against the stop line, evidence drive mounted | ✅ verified | statfs per configured drive; disk-low events fire at the configured stop line. GPU sampling was engine-gated and was removed. |
| 5.10 | Human entries: quick capture Ctrl+J with kinds incl. playtest build ref and REFERENCE tag | ✅ verified | QuickCapture + POST /api/journal; test: journal entry searchable; revisions on edit/hide/restore. |
| 5.11 | Backfill history from day one with coverage per day | ✅ verified | Full git history, every committed BACKLOG.md version (77 backlog events), all Z: nightlies/reports, all transcripts/logs; Settings → Sources coverage heatmap with gap hatching. |
| 5.12 | Watched application: processes named by watch_processes / watch_build_regex in Tools/otto_profile.json, with lock and lane awareness | 🟦 implemented | server/sources/app.ts; type-checked and wired into actions, lanes and the loop view. Exercised in tests only with nothing watched. |

## §6 Evidence

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 6.1 | Normalized event with provenance, confidence, redaction, content hash, source refs; links store method | ✅ verified | docs/DATA_MODEL.md; link methods hash_in_backlog/hash_in_report/path_in_message/backlog_diff in use. |
| 6.2 | Timezone display with UTC on hover | ✅ verified | dayRange and localDate tested against a named IANA zone; every time shows UTC on hover. |
| 6.3 | Flag suspect evidence (47×904 captures) | ✅ verified | 10 real lookdev stills (47×904 / 47×879) flagged; Overview attention item; briefing warns; test on generated PNG headers. |

## §7 Views

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 7.1 | Overview, Live Activity, Board, Decisions, Journal, Git, Verification, Agents, Roadmap, Bible & Knowledge, Artifacts, Search, Settings, Requirements, Morning report | ✅ verified | All views render; the home board and every nav view were opened in a browser against a fixture project (2026-10-11). Earlier per-view screenshots predate the universal edition and are not shipped. |
| 7.2 | Decisions inbox: open [DIRECTOR] + latest REPORT.md numbered decisions with recommendation and ASK FIRST tags | ✅ verified | 13 waiting: 12 from nightly/2026-09-12_1601/REPORT.md (e.g. #1 ladder, #11 not yet · money+publishing) + M3 airport district. |
| 7.3 | Kanban drag-and-drop with keyboard alternative, saved filters, custom columns | 🟦 implemented | dnd-kit pointer + keyboard sensors and a per-card 'Move to' select; not yet walked with a keyboard-only session. |
| 7.4 | Per-commit visuals only from real captures; before/after only for true pairs | 🟦 implemented | Commit detail shows stills from nightlies at that tree or evidence folders named in the message; slider only for the same capture slot + resolution in consecutive nightlies. |

## §8 JARVIS

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 8.1 | Grounded answers with citations; FACT/HYPOTHESIS/RECOMMENDATION; gaps; untrusted data; no provider = graceful | ✅ verified | Computed digest with evidence ids by default; uncited model facts demoted; system prompt treats evidence as data. |
| 8.2 | Local Claude Code CLI as zero-new-cost provider (verified supported), preview, budgets | ✅ verified | claude 2.1.268 -p --output-format json --tools "" --no-session-persistence --max-budget-usd --json-schema returned structured {ok:true} for USD 0.006. Provider left at 'none' by default. |
| 8.3 | Spoken briefing with a voice-reactive orb; Anger Translator style | ✅ verified | 12 cited sentences from real data; Piper (alan/joe) + WinRT voices; orb state 'speaking' with measured output volume; pre-rendered, 'Brief me' responds in 54 ms. |

## §9 Notifications

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 9.1 | Opt-in desktop/phone notifications with quiet hours, digest, generic text | 🟦 implemented | Notifier + Windows toast + ntfy; test covers quiet hours and no notifications for backfill. Desktop toast not fired (notifications are off by default). |

## §10 Actions

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 10.1 | Allow-listed gated actions with exact command, lock checks, typed confirmation, audit log, cancellation; never shell/force-push/reset/delete/publish/spend | ✅ verified | Test: unknown kind 'shell.exec' refused; wrong confirmation refused; blocked plans cannot be approved. Harness actions (verify, verify_quick, soak) are planned and checked but not executed by the app's own tests; editor start/stop actions were removed. |

## §11 Design

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 11.1 | Premium dark-default UI, light/system, density, skins, Lucide icons, motion with reduced-motion, Luro-style charts, cinematic captures | ✅ verified | Design tokens with validated chart violet; JARVIS HUD + BBS skins; Lumina viewer on real stills; reduced-motion honoured (see VERIFICATION.md). |

## §12 Accessibility

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 12.1 | WCAG 2.2 AA: keyboard, focus, contrast, labels, dialogs, drag alternatives, status not by colour alone | ✅ verified | axe-core WCAG 2.2 AA scan of 16 views × dark/light: 0 violations after fixes; keyboard walk 40/40 with visible focus; reduced motion honoured; docs/screenshots/summary.json. Automated checks only — no screen-reader session. |

## §13 Security

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 13.1 | Host/Origin/CSRF, path + junction guard, redaction, safe rendering, CSP | ✅ verified | Tests: DNS-rebinding Host 421, cross-site 403, junction escape refused, seeded secrets absent from DB bytes; live POST without CSRF → 403; CSP blocked the axe injection until the harness bypassed it. |
| 13.2 | App deletes only its own data with confirmation; explains effects | ✅ verified | Settings → Privacy purge actions require 'DELETE APP DATA'; effects text; journal delete hides + keeps revisions. |

## §14 Reliability

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 14.1 | Backup + tested restore | ✅ verified | Test 'backup + tested restore recovers journal rows and attachments'; migration backup mission-control.sqlite.pre-v2.bak created on the real DB. |
| 14.2 | Large history (1M events) responsive | ✅ verified | docs/perf-1m.json: newest page 0.6 ms, filter by source 0.6 ms, page 500k deep 0.5 ms, day range 13 ms, FTS 34 ms, facets 117 ms; 145 MB RSS. |
| 14.3 | Budgets: backend RAM < 400 MB; UI interactive < 2 s; file event visible < 2 s | ✅ verified | RSS 100–112 MB with full history; file events visible in 0.9–1.3 s; UI interactive times in docs/screenshots/summary.json. |
| 14.4 | Budget: idle CPU < 1% | 🟦 implemented | NOT MET: 2.0% of one core over 120 s (Get-Process CPU time, 103 MB), down from 2.4–3.9% after profiling (spawn/watch costs cut). Measured while a Claude session wrote its transcript continuously. See VERIFICATION.md. |
| 14.5 | No measurable slowdown of the project's build or verification command (off vs on) | ⛔ blocked | Needs a real build lane. Mitigations in place: below-normal priority, --no-optional-locks, shared-read file access, no binaries read. |

## §15 Demo

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 15.1 | Demo mode: synthetic, labelled, separate DB, one-click reset | 🟦 implemented | demo.sqlite with [DEMO] records and a banner; reset in Settings. Not screenshotted. |

## §16 Universal edition

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 16.1 | Engine-neutral: no engine-specific source, route, view, fixture or test remains | ✅ verified | 2026-10-11: type-check 0 errors, 43 server tests pass; a search of server/ and web/ for engine and game terms finds only the original schema migrations, which create the engine-health tables and version 4 then drops them. |
| 16.2 | Home page is the factory board: lanes from the registry, four tiles, feed grouped by lane, waiting, trouble, proof; lands light | ✅ verified | Rendered in a browser against a fixture project built from a real supervisor digest; no console errors; the previous overview sections remain below it. |
| 16.3 | Verification view (replaces the engine health view): verdict trend, suite check counts per suite, runs and harness runs, disks | 🟦 implemented | Type-checked and built; harness kinds are discovered from <kind>/<stamp>/RESULT.md. Not yet exercised with a large real history. |
| 16.4 | Report parsing is suite-based: '<suite> SELFTEST PASS \| N checks' lines and 'SUITES GREEN - p / t suites' | ✅ verified | test/parsers.test.ts asserts exact counts on the green and red fixtures. |

## §17 Verification

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 17.1 | BACKLOG.md parser exact counts from the real file | ✅ verified | 6 milestones, 4 bands, 47 items, 23 ticked, 24 open, 1 open [DIRECTOR], 6 answered; independent regex agrees. |
| 17.2 | A new commit appears with correct metadata, numstat, diff and LFS binaries | ✅ verified | Write-back test commit ingested; real history shows LFS files as binary pointers. |
| 17.3 | Playwright screenshots of every view, light and dark | ✅ verified | scripts/screenshots.ts with the installed Edge: 32 screenshots (16 views × 2 themes) + mobile, 0 console errors, interactive 0.60–1.08 s; docs/screenshots. |

## §18 Deliverables

| # | Requirement | Status | Evidence |
|---|---|---|---|
| 18.1 | README, architecture, data model, integrations with limitations, operations, verification, config example, requirements checklist | ✅ verified | README.md, docs/*.md, config.example.json, REQUIREMENTS.md, this file. |
