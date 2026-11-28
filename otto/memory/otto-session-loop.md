---
name: otto-session-loop
description: "Tools/otto_loop.ps1 + Stop hook: headless Claude Code sessions that work to ~80% context, verify to ~95%, rewrite Tools/NEXT_SESSION_PROMPT.md as the handoff, and restart - built 2026-09-24 so the DIRECTOR never has to ask for a copy-paste prompt again."
metadata:
  type: project
---

Built 2026-09-24 in PROJECT ([[project-source-of-truth]]) after the DIRECTOR asked for "run until 80%, test until 95%,
offload to a new chat, repeat" without prompting him ([[context-budget-calibration]], [[work-autonomously-dont-check-in]]).

- **Driver:** `powershell -ExecutionPolicy Bypass -File Tools\otto_loop.ps1 [-MaxCycles N]`. Each cycle runs
  `claude -p "<Tools/NEXT_SESSION_PROMPT.md>" --dangerously-skip-permissions` with `OTTO_LOOP=1`, logs to
  `Saved/otto_sessions/<stamp>.log`, appends a line to `CYCLES.md`, then restarts from the rewritten prompt file.
  Stop it with a `Tools/OTTO_STOP` file or Ctrl+C.
- **Stop hook** (`.claude/settings.json` -> `Tools/otto_stop_hook.py`), active ONLY when `OTTO_LOOP=1`:
  below 80% it blocks the turn ending ("keep working"); 80-95% it blocks until `Tools/NEXT_SESSION_PROMPT.md` was
  rewritten this session (mtime > transcript ctime); above 95% it allows. Context % = transcript bytes / 647,000
  (calibrated: 47.9 MB transcript = the DIRECTOR's 74%). Override with `OTTO_BYTES_PER_PERCENT`; runaway guard
  `OTTO_MAX_BLOCKS` (400). Interactive sessions are never blocked.
- **Live view + Mission Control (2026-09-25):** piping `claude -p` output only arrives when the process exits, so
  `Tools/otto_live.py --tail` watches the session TRANSCRIPT (`~/.claude/projects/<root-with-dashes>/*.jsonl`,
  written line by line) and appends one readable line per message/tool/result to `Saved/otto_sessions/LIVE.md`.
  `Tools/otto_mc.ps1` is the BBS-style dashboard (context bar, phase, locks, git, the feed) the loop opens in its
  own window; it needs a UTF-8 BOM or PowerShell 5.1 mangles the box art. The DIRECTOR wants to follow line by line.
- **Handoff file:** `Tools/NEXT_SESSION_PROMPT.md` carries the caps-lock header (keep verbatim), HOW TO WORK, WHERE
  THINGS STAND, WHAT TO BUILD NEXT. Every session must rewrite the last two sections before it ends.
- Tested headless-only with fake transcripts (5 decisions right); the first real cycle should be watched.

**How to apply:** when a session is one of these cycles (the prompt says so), never end the turn early; at ~80%
run the verification pass, rewrite the handoff file, commit, SendUserFile the report and stills, then end.
