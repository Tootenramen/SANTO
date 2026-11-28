# Verification of this edition (2026-10-11)

What was run against the universal edition, what it showed, and what has **not** been done. The original build's
verification report described engine integrations that no longer exist, so it was replaced rather than edited.

## Run

| Check | Result |
|---|---|
| `tsc` on the server and tests, `tsc` on the web app | 0 errors |
| `npm test` (43 tests: ingestion adapters, parsers, operation reader, loop reader, actions, core) | 43 / 43 pass |
| `npm run build:web` | builds |
| The server started against a fixture project made from a real supervisor digest and history | boots, schema v4, all sources start |
| The home board and navigation opened in a browser | renders, no console errors |
| Search of `server/` and `web/` for engine and game terms | only the original schema migrations, which create then drop the engine-health tables |

## What the tests assert (kept from the original build)

BACKLOG counts and write-back (a tick requires proof; other bytes untouched), `[DIRECTOR]` open vs answered,
REPORT.md decisions in all formats, nightly RESULTS green and red with exact numbers, harness RESULT.md, Bible
registers, the file watcher (create / modify / revert / delete appear exactly once; restart adds nothing),
transcripts (usage counted once per message, secrets redacted), locks via the real `otto_lock.sh`, git write-back
(commits only the one path; refuses when checked out or dirty), the operation reader (history kinds, cycles,
guard refusals, the cast), backup and tested restore, and the spoken briefing text.

## Not done

- **A week of live data.** This edition has been run against a fixture, not against a project that ran unattended.
- **The Verification view with a large real history** (type-checked and built; opened against a small fixture).
- **The watched-application source with a real watched process** (exercised in tests with nothing watched).
- **Gated harness runs** (`verify`, `verify_quick`, `soak`) are planned and their checks computed by the tests, but
  not executed by the app's own tests.
- **Accessibility audit** of the new board (the original app was axe-checked; the board has not been re-run).
- **Performance** against the 1M-event database: the schema change was not re-measured (`docs/perf-1m.json` is the
  original build's measurement).

## Method

Evidence goes to files; nothing is described from memory. A requirement is marked verified only with an automated
test or a named inspection (see `docs/REQUIREMENTS.json`, shown in the app under Requirements).
