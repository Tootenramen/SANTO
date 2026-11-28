# Integrations: capabilities and limitations

Each source also shows its limitations in Settings → Sources.

## Git
**Can:** every commit on every ref with author, UTC time, message, proof line, numstat; branches, worktrees,
remotes; the working tree (staged/unstaged/untracked/renamed/deleted) with the LFS flag and the holder of any
`otto_lock.sh` checkout covering the path; text diffs on demand; LFS pointers (oid + size); file history; links to
BACKLOG items, verification runs and evidence folders.
**Cannot / by design:** no remote PRs or CI; never renders a binary as text; never writes except a gated
BACKLOG/decisions commit of exactly one path; uses `--no-optional-locks`.

## Project files
**Can:** watch the configured subtrees (`project.watch`, default `src lib app packages tests docs Tools scripts
config`, missing names skipped) and root files; created/modified/reverted/deleted events with hashes for text;
startup reconcile; the project `.gitignore` honoured; vendored folders (`project.vendorPrefixes`) labelled
*vendor, patch-only*.
**Limitations:** binary content is metadata only; changes made while the service was stopped are INFERRED with the
file mtime; recursive watching of very large new trees is bounded by the configured scope.

## BACKLOG.md and authority documents
**Can:** milestones and priority bands, items with `[x]` / `[ ]`, `[DIRECTOR]` open/answered, proof lines,
evidence paths, commit hashes, "blocked on" dependencies and "Next:" lines; history from every committed version;
bible status tags and registers; the knowledge document by section only.
**Limitations:** item identity is section + title, so retitling an item makes it a new card; column placement
beyond ticked / `[DIRECTOR]` / blocked is INFERRED.

## otto_lock.sh
**Can:** global locks, per-path checkouts, `broken.log`; take / release / checkout / checkin events; stale after
90 minutes; the four concurrency lanes with conflict detection; write-back uses the real script to check out and
check in.
**Limitations:** release time is when the file vanished (immediate via the directory watcher, within 5 s if the
watcher misses it); releases while the app was stopped are INFERRED.

## The OTTO machine
**Can:** the switch record, the supervisor's status, each lane's driver and session state, cycles, the guard's
refusals, quarantines, incidents and proof files (selfcheck and supervisor test results), read from
`Saved/otto_orchestrator/` and `Saved/otto_sessions/`. One plain sentence per worker for every state it can be in.
**Limitations:** read-only; it never starts, stops or changes the machine.

## Evidence folder
**Can:** `nightly/<stamp>/RESULTS.md` (verdict, exact counts, suite check lines, suites passed, the tree commit),
`REPORT.md` numbered decisions, `<kind>/<stamp>/RESULT.md` harness runs of any kind, task folders, stills with
dimensions and suspect detection, backup zips (time from name), handoff prompts; sha256 up to 256 MB.
**Limitations:** an unmounted evidence drive keeps history but cannot preview files; zips over the limit record size
only; capture time is the file mtime unless a report states it; frozen archives (`project.frozenArchives`) are never
read.

## The watched application
**Can:** process presence, pids and memory for the names in `watch_processes` (globs), and a build indicator from
`watch_build_regex`, both from `Tools/otto_profile.json`; start/stop events; it feeds the lanes and the checks on
gated verification runs ("no app running", "no build running").
**Limitations:** process-observed only (tasklist, no admin); it knows no engine and starts nothing. With no
profile entry it says it is not watching anything.

## Claude Code
**Can:** transcripts (`~/.claude/projects/<slug>/<id>.jsonl`): prompts (redacted excerpts), tool calls with target
path and redacted command, tool errors, subagent records, usage tokens once per API message, files edited, last
message; live processes from `~/.claude/sessions/<pid>.json`; memory files with revision history; "session stopped
on a stop condition" (INFERRED from the last message); an optional hooks feed (gated install).
**Limitations:** no hidden reasoning (thinking blocks are never read); "live" = process running, activity = last
transcript write; relevance to this project is INFERRED (cwd or `claude.relevanceKeywords`); memory history starts
when the app first saw each file.

## System
**Can:** free space per configured drive against the stop line, and mount state.
**Limitations:** no per-process GPU or CPU accounting.

## AI provider
**None (default):** computed evidence digests, nothing leaves the machine.
**Local Claude Code CLI:** `claude -p --output-format json --tools "" --no-session-persistence --max-budget-usd
<cap> --system-prompt ... --json-schema ...` with the redacted, previewed context on stdin. Answers must cite
evidence ids; uncited facts are demoted; the daily budget is enforced from recorded costs.
**Limitation:** a live request consumes your plan's usage.

## Voices
Piper (neural, offline) from the app's voices folder; Windows WinRT speech with SSML; System.Speech fallback. No
cloud TTS, no voice cloning.

## Notifications
In-app always; opt-in Windows toasts; optional ntfy URL. Generic text only. Quiet hours and an hourly digest.
