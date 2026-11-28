---
name: otto-supervised-operation
description: "Since 2026-09-28 the five Otto workers run under one control script, one outer supervisor and an enforcing guard hook (VIBE_CODEX sec62). Built, reviewed, committed, made visible on Mission Control, and left OFF on the DIRECTOR's instruction."
metadata:
  node_type: memory
  type: project
  originSessionId: 00f2164e-2289-40a0-b651-3130b24d6072
  modified: 2026-09-28T09:37:24.376Z
---

Built 2026-09-28 in PROJECT ([[project-source-of-truth]]) on top of [[otto-session-loop]]. I am the
orchestrator here, agent name `otto-mc`. Full reference: VIBE_CODEX.md sec62. Commits 8621ac8d, b2c6b68e,
5395f0e2, fe496717, 75c0e4b7, 0d9b59af, 459d790c. How it is shown on the site: [[project-mission-control-otto-view]].

- **One control:** `powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 status | on | off | off -Now |
  unquarantine <id> | supervisor-start | supervisor-stop | install-autostart`.
- **The switch is the marker, and only `on` removes it.** `Tools\OTTO_STOP` present = machine off. Every on and
  off is recorded in `Saved\otto_orchestrator\switch.json`. **A marker deleted by hand is put back by the
  supervisor within one pass**, because a worker's delete looks the same. A marker created by hand is a stop.
- **Supervisor** (`Tools\otto_supervisor.ps1`): relaunches a driver whose process is gone, with backoff, and
  quarantines a category after 3 deaths in 30 min. It never kills, never clears a marker, never breaks a lock.
  Liveness is a named mutex keyed on the root path, not a command-line match.
- **Guard** (`Tools\otto_guard_hook.py`): parses shell commands and judges them as commands. Enforces
  category ownership, own-checkout-before-write, staging only checked-out paths, lock discipline, bounded
  delegation. Interactive sessions are never guarded. It cannot see inside a script once it runs.
- **Digest:** `Saved\otto_orchestrator_status.md`. Free text for it goes in
  `Saved\otto_orchestrator\notes.md`.
- **Proof commands:** `python Tools\otto_selfcheck.py` (359 hook decisions) and
  `Tools\otto_supervisor_test.ps1` (53 recovery checks, throwaway root, stub CLI, 4 to 8 min). Neither starts
  a Claude session, App or a build. Run the recovery test alone: it is timing sensitive under load. Never pipe
  either through `Select-Object -First`: that ends the process early and it reports exit -1.
- **Persistence:** scheduled task `OTTO Supervisor`, current user, at logon plus a 10 min watchdog.
  Proven to level 2 (a controlled launch through the task). A real reboot has NOT been observed.
- **Rollback:** tag `otto-mc-rollback-2026-09-28` in both repos; snapshot in
  `Saved\otto_orchestrator\rollback\2026-09-28_0045\`.
- **A stand-in operation is allowed and safe:** `otto_supervisor_test.ps1 -Keep` leaves a throwaway root under
  %TEMP% with its own copies of the scripts and a stub CLI. Running THAT root's `otto_ctl.ps1 on` cannot see
  the real operation (mutexes are keyed on the root path, and the scheduled task is used only when its action
  names this root). Used on 2026-09-28 to watch Mission Control move.

**State on 2026-09-28 04:40: BUILT, VISIBLE AND OFF.** The DIRECTOR said "i just wanna construct the machine, not turn
it on". No worker has been launched. Turning it on is the DIRECTOR's decision (BACKLOG.md FOR THE DIRECTOR, MC0). Open for the
DIRECTOR: MC0 to MC6. MC6 lists what changed on Mission Control and how to reverse it.

**Why:** five headless workers with permissions bypassed need an off switch that outranks everything, recovery
that cannot storm, and lanes that hold when nobody is watching.

**How to apply:** never remove `Tools\OTTO_STOP` or run `otto_ctl.ps1 on` in the real project unless the DIRECTOR
says to in the current chat. Check `otto_ctl.ps1 status` before assuming anything is running. After changing
any hook, the driver, the supervisor or the control script, even one line of text, check the path out, run both
proof commands, commit under the 'git' lock, then restart the supervisor with `supervisor-stop` and
`supervisor-start`. Have new control code reviewed adversarially before committing it: the first version passed
201 tests and still had 45 real defects. Subagent facts verified on CLI 2.1.283: PreToolUse hooks fire for
subagent calls with the PARENT's transcript path, subagent completion fires SubagentStop and never Stop, and a
subagent can start its own subagent unless `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1`. See also
[[pasted-directive-may-be-an-earlier-draft]], [[claude-tool-shell-traps-windows]].
