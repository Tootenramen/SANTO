# OTTO - a universal project automation suite

OTTO runs unattended `claude -p` development sessions on any project, under rules, locks, a guard, a supervisor and
a kill switch, and makes them prove their work instead of claiming it. **Mission Control** is its command center.

It was distilled from a real project (an agent-built game: ~109k lines of code in 26 days) and then made engine-,
language- and project-neutral. Nothing in this folder knows what you are building. One file,
`Tools/otto_profile.json`, tells it what *your* project launches and builds.

## Quick start

```
powershell -ExecutionPolicy Bypass -File otto_init.ps1 -Target C:\code\myapp -Profile node-web
```

That copies the control plane into `myapp\Tools`, wires the hooks, installs the profile, writes starter
`CLAUDE.md` / `00_RULES.md` / `BACKLOG.md` / `00_BIBLE.md` (only if missing), leaves the machine **OFF**, and runs the
proof suite in the target. `-DryRun` shows what it would do. It never overwrites an existing file without `-Force`,
and never commits, pushes or starts anything.

Then, in the target: edit `Tools/otto_categories.json` (your lanes), `Tools/otto_profile.json` (what launches /
builds), fill `CLAUDE.md`, put real items in `BACKLOG.md`, and:

```
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 status
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 on        # the only thing that removes the stop marker

cd Tools\otto_dashboard                                               # Mission Control (Node 24)
npm install ; npm run build:web ; npm start                           # prints its address; also in Saved/otto_mission_control_url.txt
```
No Node 24 or no appetite for `npm install`? `node Tools\otto_dashboard_lite\otto_dashboard.mjs --root .` is a
zero-dependency view of the same machine.

## Mission Control

The restored command center, with every view it had, minus anything engine-specific. Its **home page is the factory
board**: machine state, a four-tile strip (tasks done, workers up, gates green, what waits on you), one character card
per lane (drawn from the registry the moment you land, marked *queued* until the machine reports), and a feed grouped
by lane with Waiting, Trouble, Proof and Cost tabs. It lands light; a DARK button switches it.

Also: Otto (who is doing what), Live Activity, Decisions, Journal, Board, Roadmap, Bible & Knowledge, Git & Changes,
**Verification** (verdict trend, per-suite check counts, runs, harness runs, disks), Agents, Artifacts, JARVIS
(assistant and spoken briefing), Requirements, Settings. Read-only by default; every write to the project is a gated
action with a diff, lock checks and a commit. Each project gets its own stable port in 4720-4799 and its own data
directory under `%LOCALAPPDATA%\OttoMissionControl`.

## Verified (2026-10-11)

| Check | Result |
|---|---|
| Syntax: all `.py`, all `.ps1` (PowerShell AST), `bash -n`, all `.json`, `node --check` | 0 failures |
| Hook decisions: `tests/otto_selfcheck.py` (guard, stop, pretool, subagent, profile, cost), in a throwaway deploy | **383 / 383** |
| Supervisor recovery: `tests/otto_supervisor_test.ps1` (relaunch, backoff, quarantine, markers, usage-limit waits) | **53 / 53** |
| `otto_init.ps1` into empty folders (generic, node-web, python-service): dry run writes nothing; the proof passes in the target | verified |
| Mission Control in a **freshly deployed** project: `tsc` 0 errors, `npm run build:web`, `npm test` | **43 / 43** |
| Mission Control run from that deployed folder with no environment set: found its own project, its port and its data dir | verified |
| Database upgrade v3 -> v4 on an existing database (with an automatic backup) | verified |
| Every view opened in a browser against a fixture built from a real supervisor digest | renders, no application errors |
| A week of unattended operation of this exact tree | **NOT DONE** |
| Mission Control against a large real verification history; the watched-app source with a real process; gated harness runs | **NOT DONE** (see its Requirements view) |

While verifying, the original regression suite turned out to have **37 stale failures**: the launch threshold had been
changed to 3% and the gate tests still assumed 80%. They now pin the threshold explicitly and one new case tests the
default.

## What is in this folder

| Folder / file | What it is |
|---|---|
| `otto_init.ps1` | deploys OTTO into a project (above) |
| `core/` | `otto_ctl` (the one control) - `otto_loop` (the cycle driver) - `otto_supervisor` - governor / rotate / report - `otto_cost.py` - `otto_live.py` - `otto_mc.ps1` (terminal dashboard) - default `otto_categories.json`, `otto_profile.json`, `otto_pricing.json` |
| `hooks/` | `otto_guard_hook.py` (ownership, checkout, lock, delegation) - `otto_stop_hook.py` (context gate + handoff) - `otto_pretool_hook.py` (launch gate) - `otto_subagent_hook.py` - `otto_profile.py` (shared profile loader) - `settings.json` / `hooks.json` wiring |
| `locks/otto_lock.sh` | per-path checkouts (subtree conflicts both ways) and global locks |
| `tests/` | the 383-decision selfcheck and the 53-check supervisor test; `fixtures/` are their test data |
| `agents/` | `otto-impl` and `otto-scout` subagent definitions (Claude and Codex) |
| `profiles/` | worked examples: `node-web`, `python-service` |
| `dashboard/` | **Mission Control**: Node 24 server + React app, its own 43 tests and docs (`dashboard/README.md`) |
| `dashboard-lite/` | one Node file and one HTML page, no dependencies, read-only, localhost-only |
| `docs/` | `00_RULES.md` (the ten rules) - `CLAUDE.md` (orientation template) - the full reference for the supervised operation |
| `examples/` | the handoff-prompt template |
| `memory/` | the lessons, as written down: the session loop, the supervised operation, the autonomy rule, context budgeting, a pasted-directive trap, shell traps |
| `provenance/` | the sanitizer scripts, the Mission Control port scripts, and test evidence |

## How it works

1. **A rules file the agents obey.** Decide-don't-ask, six ask-first items, stop conditions, proof or it didn't happen.
2. **Lanes.** READ unlimited - CODE many, each on its own checkout - ASSET exactly 1 - BUILD exactly 1.
3. **A structural guard.** A hook outside the agent's control enforces category ownership, own-checkout-before-write,
   lock discipline and bounded delegation, and has its own regression suite.
4. **A handoff loop.** A session works to ~80% context, verifies to ~95%, rewrites its own handoff prompt, and restarts.
5. **A kill switch.** `Tools/OTTO_STOP` is the machine's off switch; only `otto_ctl.ps1 on` removes it, and the
   supervisor puts back a marker a worker deleted. A supervisor relaunches dead drivers with backoff, quarantines a
   category after repeated deaths, and never kills anything.
6. **A proof gate.** One verification command, one verdict, one evidence folder.
7. **The profile.** `launch_pct`, `gated_scripts`, `gated_patterns`, `glob_prefixes`, `build_tools`,
   `build_neutral`, `watch_*`. Wrong types are ignored and reported in `guard_errors.log`, never raised.
8. **Cost.** `otto_cost.py` appends one CSV row per finished session. It ships **no prices** (it will not invent them):
   fill `otto_pricing.json`, or Mission Control says costs are unpriced.

## Known gaps (honest)

- **Never run unattended for a week.** The proof is correct decisions and recovery in a harness, not a long
  production run. The first real run should be one category, supervised, for a few hours.
- **No container isolation.** Workers run with permissions bypassed on the host, protected by the hooks. For untrusted
  code, wrap the loop in a container or VM.
- **Windows-first.** The control plane is PowerShell and `bash` (Git Bash); Mission Control reads processes with
  `tasklist`. A POSIX port is the largest missing piece for non-Windows use.
- **The `claude -p` CLI is the only worker runtime**, and `--dangerously-skip-permissions` is how it runs headless.
- **Task intake is one markdown backlog** (checkboxes and a FOR THE DIRECTOR section), not a ticket board.
- **No agent-quality baseline** (error rate, fix-commit ratio) beyond cost; no A/B of prompts.
- **Internal identifier `cd`** (the director's short code) remains in Mission Control's server and tests as a field
  and node name. It is not user-visible.
- **`otto_mc.ps1`, `otto_governor`, `otto_rotate`, `otto_report`** parse-check but have no dedicated tests.
- **A real reboot restarting the supervisor** was never observed on the originating machine (a controlled launch was).
- **Prose in `docs/VIBE_CODEX_sec62_otto.md` and `memory/`** was machine-sanitized; it is accurate on mechanism but
  may read oddly in places. Rewrite it for your project.

## Provenance

Two mechanical passes (`provenance/otto_sanitize.py`, `provenance/otto_universalize.py`) removed project, assistant,
engine and game names from the control plane. Mission Control was restored from its original source and had its
engine-specific parts removed by hand, one site at a time, guided by the type-checker and tests
(`provenance/mission_control_port/`). The unsanitized first extraction and the engine-specific pieces that were
removed are kept outside this folder at `C:\Users\gusta\Documents\OTTO_archive\`.
