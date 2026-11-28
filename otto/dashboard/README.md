# Mission Control

The factory's command center for an OTTO project: a local-first, read-only-by-default dashboard, permanent project
journal and evidence-grounded assistant. It reads the project, git, the evidence folder, Claude Code activity, the
watched application and OTTO's own control-plane state, and turns them into one live, searchable, cited record,
without ever becoming a competing source of truth.

> The project's rule applies to the app: **proof or it didn't happen.** Every number links to its evidence, every
> link records how it was made, and anything inferred is labelled INFERRED.

- Opens at the address it prints, a stable port per project in 4720-4799 (also written to `Saved/otto_mission_control_url.txt`); bound to 127.0.0.1 only; pin it with `port` in `config.json`
- Read-only by default; every write to the project is a gated action you approve (diff, lock check, commit)
- Works fully offline with no AI provider

## The home page

The first thing you see is the **factory board**: is the machine on, what each lane is doing, how many tasks are
done, how many gates are green, what waits on the director, and a feed of what just happened grouped by lane. It
lands light (a DARK button switches it, remembered per browser) and reads only what the app already knows. Below it
the overview continues: attention cards, the next step, milestones, agents and what changed since your last visit.

## Everything else

| View | What it is |
|---|---|
| Overview | the board, then attention, next step, milestones, active now |
| Otto | who is doing what: the cast, the timeline, switches, trouble, proof |
| Live Activity | every event, filtered and grouped |
| Decisions | what waits on you, with the recommendation and your answer |
| Journal | a permanent, searchable project journal, with exports |
| Board / Roadmap | the backlog as cards, and milestone progress |
| Bible & Knowledge | the intent and fact documents, read section by section |
| Git & Changes | commits, working tree, diffs, file history, locks |
| Verification | verdict trend, suite check counts per suite, runs, harness runs, disks |
| Agents | sessions, memory ledger, lanes and locks |
| Artifacts | evidence stills, reports and folders |
| JARVIS | the assistant and the spoken briefing |
| Requirements | what is verified in this app, and what is not |
| Settings | sources, notifications, backups, privacy |

## Why there is a local service

A browser tab cannot watch files on disk, run `git status`, read `.otto_locks/` or see whether the watched
application is running. So Mission Control is two parts:

1. **The service** (`server/`, Node 24): read-only ingestion adapters, a SQLite database (WAL + FTS5), the gated
   action runner, the spoken-briefing engine and a small HTTP API with a live event stream. It runs at
   below-normal priority so it never competes with a build or a verification run.
2. **The UI** (`web/`, React + Tailwind + Radix): served by the service from `dist/web`.

## Requirements

| | |
|---|---|
| Windows 10/11 | the process and lock adapters use `tasklist` and Git Bash |
| Node.js 24+ | uses the built-in `node:sqlite` and native TypeScript type stripping, no native build tools |
| Git | `git` and Git Bash (used to call `otto_lock.sh`) |

## Run it

Deployed by `otto_init.ps1` into `<project>/Tools/otto_dashboard/`, it finds its project by its own location.

```powershell
cd <project>\Tools\otto_dashboard
npm install
npm run build:web
npm start            # prints the address, e.g. http://127.0.0.1:4731
```
Or point it anywhere: `OTTO_ROOT=<project path> npm start`. Data lives outside the project, in
`%LOCALAPPDATA%\OttoMissionControl\<project>` (override with `OTTO_MC_DATA_DIR`).

## What it needs from the project

| File | Used for |
|---|---|
| `Tools/otto_categories.json` | the lanes (one card each) and who owns what |
| `Tools/otto_profile.json` | what the watched application and its build are (`watch_processes`, `watch_build_regex`, `watch_label`) |
| `Saved/otto_orchestrator/`, `Saved/otto_sessions/` | the machine's own state: switch, status, history, cycles |
| `.otto_locks/` | checkouts and global locks |
| `BACKLOG.md`, `00_BIBLE.md`, `00_RULES.md` | the board, the decisions, the milestones |
| `<evidence root>/nightly/<stamp>/RESULTS.md` | verification reports (default `<project>/Saved/otto_evidence`) |
| `<evidence root>/<kind>/<stamp>/RESULT.md` | harness runs of any kind |

Report format: `## VERDICT: GREEN - N checks passed, M failed`, `### Passed` / `### Failed` lists, suite lines
`<suite> SELFTEST PASS | N checks` and `SUITES GREEN - p / t suites`.

## Tests

```powershell
npm run typecheck
npm test            # 43 tests; set OTTO_LOCK_SH if otto_lock.sh is not beside this folder
```

## Honest limits

See the **Requirements** view, which is generated from `docs/REQUIREMENTS.json`. In short: Windows-first; the
assistant works offline by default; a real week of live data has not been run through this edition.
