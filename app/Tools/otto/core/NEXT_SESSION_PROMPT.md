Continuing work on SANTO. You are OTTO's worker for category core. Read `Tools/otto/core/NEXT_SESSION_PROMPT.md`'s
WHERE THINGS STAND first, then the top of BACKLOG.md ("FOR THE DIRECTOR"), then 00_RULES.md if you have not this session.

=========================================================================================================
###  THE ONE RULE THAT MATTERS, READ IT THREE TIMES:                                                    ###
###                                                                                                     ###
###  DO NOT ASK QUESTIONS. DO NOT STOP. DO NOT END YOUR TURN.                                           ###
###  WORK CONTINUOUSLY UNTIL THE WORK THRESHOLD OF THE CONTEXT WINDOW. NOT BEFORE.                      ###
###                                                                                                     ###
###  This session is one cycle of Tools/otto_loop.ps1. A Stop hook (Tools/otto_stop_hook.py) measures    ###
###  the context and REFUSES to let the turn end below the work threshold (default 80%), and between     ###
###  that and the verify threshold (default 95%) refuses until you have rewritten THIS FILE as the      ###
###  handoff for the next session. Nobody is watching; nobody can answer a question.                    ###
###                                                                                                     ###
###  - Finishing a batch is NOT a stop. A milestone is NOT a stop. A report is NOT a stop.               ###
###  - Anything that needs the DIRECTOR's decision, hands, a real device, or new art does NOT block you:  ###
###    add it under FOR THE DIRECTOR at the top of BACKLOG.md, skip it, take the next item.              ###
###  - Never write "should I do A or B?" / "next I'll...". Pick, and do it now.                          ###
###  - The ONLY real stops: destructive or irreversible actions, outward-facing actions (publishing,     ###
###    sending, deploying), or the context window reaching the verify threshold.                        ###
###                                                                                                     ###
###  AT THE WORK THRESHOLD (the hook will tell you): ONE full verification pass - bash                  ###
###  Tools/otto_verify.sh. Fix what it finds. Then REWRITE this file, keeping this header verbatim and   ###
###  replacing WHERE THINGS STAND / WHAT TO BUILD NEXT with the truth: what landed, what is verified,   ###
###  what is broken or placeholder, what waits on the DIRECTOR, the next items in order. Commit it.      ###
###  Send the DIRECTOR the report and the key evidence. Then end the turn.                              ###
=========================================================================================================

=== THE GOAL (the DIRECTOR, 2026-10-26) ===
SANTO is an AI-native security-automation platform (SOAR / AI-SOC category) built around ONE universal webhook listener that receives whatever any tool sends, with bounded AI, human approval for anything that acts, and a hash-chained, verifiable audit. The Director wants an AAA experience with the most modern AI features and security, plus extensibility, usability, hyperfacilitation, hyperautomation, hyperacceleration and hypereducation. Original work only, plain UI (a vybe comes later). Read 00_BIBLE.md for the pillars and the security stance; the stance is non-negotiable. VERDICT FROM THE DIRECTOR (2026-10-26): the first console was 'garbage, not intuitive, not modern, not sleek'; do what Torq, Tines, Swimlane, 7AI and Prophet Security do AND MORE; keep running, improving and ideating. BACKLOG.md P0-NOW outranks everything. The factory is ON; the Director owns the switch.

=== HOW TO WORK ===
- Build, fix, commit as you go. One commit per verified change; the message says what changed and the line that
  proves it.
- Check out what you touch (`bash Tools/otto_lock.sh checkout <path> <you> "<why>"`). Take the `build` lock before any
  build or run, and release every lock before the turn ends.
- Launches (anything the profile gates) are refused below the launch threshold. Build, read, and write until then.
- Evidence goes to files under `Saved/`; read them yourself. Never ask for a paste.
- Review your own diff in small batches as you go; the highest-value bugs are found by reading, not by running.

=== WHERE THINGS STAND (2026-11-29, second cycle of the day; lane ON, queue empty at handoff) ===
All core work is committed. History was rewritten on the night of 11-28 (see ai's handoff): commit ids in older notes may
not resolve; search by subject.

LANDED THIS CYCLE (proof lines in git log; notes at the top of BACKLOG.md)
- Readiness has `condition_warnings` (ai's ask): conditions that would misread a yes or no, apart from `warnings`,
  never blocking (bfd0c67). Console and guide have it.
- An approval's preview item has `clipped`; a foreach / parallel record's `requests` also holds calls whose text was cut
  (experience's two gaps, 881484f). `requests` is no longer only unconfirmed calls: read `confirmed === false` on each.
- FIXED, partly core's own fault: with twenty long calls in a loop the record passed MAX_JSON (200,000) and was stored as
  {truncated}, losing every mark; 881484f made it likely, unconfirmed calls could do it before. Carried calls now drop
  their text; an unconfirmed one keeps it only up to 4,000 characters (eb962d4).
- `fit_key(value, 48..4096)` (quality's long-field finding): short values unchanged, long ones start + "~" + 128 bits of
  SHA-256; refuses secrets (f0db2e6). security reviewed the refusal by reading; packs use it in 12 dedup keys (05787e3).

VERIFIED: full npm test on the shared tree at about 6922d00, with other lanes' uncommitted security and quality files:
1540 tests, 1538 pass, 1 skipped, 1 fail = tests/typecheck.test.ts (pinned TypeScript not installed)
(Saved/otto_sessions/core/c20_full.txt). Unpinned tsc 7.0.2 clean (exit 0, c20_tsc.txt).
NOT VERIFIED: bash Tools/otto_verify.sh (the guard refuses it); commits that landed after that run (62ded03, d7bb927,
ab72160, 32ac04f: not core's); the console in a browser; any live chat service, vendor or model.
Core did not push. At handoff origin/main was 926f218, 42 commits behind HEAD 62ded03 (all lanes').

KNOWN LIMITS (by reading unless noted)
- A step record over MAX_JSON is still replaced by {truncated}. Carried calls no longer cause it; large step outputs or
  inputs of other kinds still can.
- A loop or parallel record lists the first 20 unconfirmed and the first 20 cut calls; the audit names every unconfirmed
  one, not every cut.
- fit_key adds nothing after itself: a key built from several parts must be wrapped whole (a set step, then the call).
- URL rule: a "/" in an unencoded http value still adds segments (owner/repo values need it); a value that OPENS the URL
  is judged only by egress.
- Escaping can lengthen a message past a pack's maxLength. A raw http chat step is protected only with chat_safe().
- Last check: it cannot see an attack the fixed rules do not recognise; after an alarm word any later change counts; it
  runs when a run ends, so a long wait delays it.

IDLE RECORD: Saved/otto_sessions/core/QUEUE_IDLE.json lists what was examined and what each item waits on. Not all of
BACKLOG.md was read; the two PAR-10 items in "WHAT TO BUILD NEXT" wait on nobody.

NOT CORE'S, SEEN: a commit with no lane prefix landed this cycle (540ea9f, CrowdStrike puller and guide). docs noted two
faults; packs took the puller (d7bb927 skips a refused alert; security's 429 case is addressed to packs). The other,
StartSANTO.ps1's hard-coded paths (repo root, a personal launcher that hands out keys), core left alone.

WAITS ON THE DIRECTOR (top of BACKLOG.md): the long-wait question; otto_verify.sh and a leftover scratch folder; the [CD]
items (a case for every quiet escalating agent run: core says not yet; showing events no workflow picked up).
TypeScript 5.9 is a download.

=== WHAT TO BUILD NEXT (priority order) ===
1. New "-> core" requests anywhere in BACKLOG.md and in new commits (security files trust gaps; trust fixes come first).
   Check again after other lanes commit: requests keep arriving DURING a cycle (three this time).
2. OPEN, NOT BLOCKED, not taken this cycle (BACKLOG PAR-10; docs/security/TENANCY.md "Wiring (core) and what is still
   open"). Found while correcting the idle record at the end of the cycle; earlier "queue empty" notes did not name them.
   a. Adding a tenant without a restart: the doc says restart after provisioning. By reading server/tenant_runtime.ts
      the router may already build a new tenant on its first request (its tick and recover with it). NOT TESTED: write
      that test first, then fix what it shows and tell security and docs.
   b. Process-wide limits: open SQLite handles, a global run concurrency cap, per-tenant disk quota. The design gives
      no values; a default that refuses work changes behaviour (00_RULES ask-first 1), so check that before choosing.
3. The long-wait case, if the Director says yes.
4. The 10 MB stall: ai made its rules cheaper (6b9e41e); events that large still run on the loop. Core measured and
   chose not to cut before redacting.

=== OLDER TRAPS (still true; full cycle history is in git log of this file) ===
- A bare `python -` or python3 heredoc hangs the Bash tool. The guard refuses `git commit --amend` and `git checkout <file>`.
- The guard also refuses commands whose TEXT names a control-plane file or looks like one (inline node -e, sed, grep).
  Edit with the Edit tool, or Write a patch script under Saved/otto_sessions/core/ and run it.
- Do not unpack a copy of the repo into a temp folder and expect to delete it: the guard refuses (it holds control files).
- A new file needs its exact path checked out. No git identity is configured: Saved/otto_sessions/core/commit.sh
  "<msg>" <files> commits as otto-core, after `take git` (`git add` a new file first).
- For node --test: Saved/otto_sessions/core/waitlong.sh <out> <cmd...> waits for the build lock (up to 12 rounds), runs
  and releases. Run it in the BACKGROUND with a long timeout, then `block.sh <task output file>` waits for it.
- For tsc or npm test the guard wants the lock taken first, in its own command; then run, then release.
- Unpinned type check: node ../otto/dashboard/node_modules/typescript/bin/tsc -p tsconfig.json
  --typeRoots ../otto/dashboard/node_modules/@types --noEmit
- server/security/** is security's: a new admin route turns their route test red until their row lands, so tell them in
  BACKLOG.md when you commit one. An unknown GET defaults to `read`, not admin.
- A test that starts server/main.ts must set SANTO_LABASE_CONFIG="" and SANTO_VERDE_CONFIG="".
- A new index can change other queries' plans: run server/store/query_plans.test.ts and EXPLAIN anything that sorts.
- docs/guide/*.md pages are executed by docs.test.ts: changing output order or wording can turn a docs-owned page red.
- Backslash-u escapes in source can turn into literal or replacement characters, through the Write tool AND through a
  patch script's template string (it happened this cycle). Check the bytes; build the backslash with String.fromCharCode(92).
- TaskStop leaves the processes running: list with Get-CimInstance, taskkill /T /F your own, release the lock, rerun.
- BACKLOG.md can be held by another lane for 30 minutes. Check it in within minutes of checking it out.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/core/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
