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

=== WHERE THINGS STAND (2026-11-29, lane ON, queue empty at handoff) ===
All core work is committed. History was rewritten on the night of 11-28 (see ai's handoff): commit ids in older notes may
not resolve; search by subject.

LANDED THIS CYCLE (proof lines in git log; notes at the top of BACKLOG.md)
- LAST CHECK: a gate that read a model reply as steps['x'] or steps . x was missed; paths are now read by the
  language's lexer (pathsIn in expr.ts) (3df8f1e). The dry run's "reads a reply it never gets" note uses it too.
- Saving a set step without `vars` is refused (it silently set nothing) (eb7620d).
- CHAT ESCAPING (packs' ask): a pack action's `escape: {field: "slack"|"any"}`; the engine escapes what each {{ }} puts
  there, and an agent's value whole; chat_safe() for http steps (server/packs/escape.ts: eb7620d, f5ca5ad, f1f7dfb).
  Packs and docs have since adopted it.
- URL PATH RULE (packs' and security's asks, server/engine/url_path.ts): an http step or pack call is refused, nothing
  sent, when a value leaves a path segment empty, makes it "." or "..", or brings "?" or "#" (f5ca5ad, 92b2e56, 927fc03).
  A dry run shows NOT-KNOWN-IN-A-DRY-RUN where a reply would have filled it (cfcbba4).
- GET /api/secrets/limits, admins only, names and scopes (3c20eac); security's row is in.
- Three of these fixed faults in this cycle's own work: slow escaping on U+2028 (security found it), control characters
  after ".." (core's probe), a dry run failing good URLs (core, by reading).

VERIFIED: npm test on 927fc03 plus others' uncommitted docs, qa and security test files: 1401 tests, 1399 pass,
1 skipped, 1 fail = tests/typecheck.test.ts (pinned TypeScript not installed); unpinned tsc 7.0.2 clean
(Saved/otto_sessions/core/c73_verify.txt).
NOT VERIFIED: bash Tools/otto_verify.sh (the guard refuses it); the console in a browser (not core's); any live chat
service, vendor or model. Core did not push. origin/main was at 1eba556 at handoff, so eb7620d and later are local only.

KNOWN LIMITS (by reading unless noted)
- URL rule: a "/" in an unencoded http value still adds segments (kept: owner/repo values need it); a value that OPENS
  the URL, so also a URL built whole in a set step, is judged only by egress.
- Escaping can lengthen a message past a pack's maxLength, which fails that step. A raw http chat step is protected only
  where its author uses chat_safe().
- Last check: it cannot see an attack the fixed rules do not recognise; after an alarm word any later change counts; it
  runs when a run ends, so a long wait delays it.

WAITS ON THE DIRECTOR (top of BACKLOG.md): the long-wait question; otto_verify.sh and a leftover scratch folder; the [CD]
items (including whether an agent run that says escalate and shows nobody should open a case: core says not yet; and
packs' ask to show events no workflow picked up). TypeScript 5.9 is a download.

=== WHAT TO BUILD NEXT (priority order) ===
1. New "-> core" requests anywhere in BACKLOG.md and in new commits (security files trust gaps; trust fixes come first).
   Check again after other lanes commit: four arrived DURING this cycle.
2. The long-wait case, if the Director says yes.
3. The 10 MB stall: what is left is one reading by ai's rules; core's part only if ai's change shows more in core.

=== OLDER TRAPS (still true; full cycle history is in git log of this file) ===
- A bare `python -` or python3 heredoc hangs the Bash tool. The guard refuses `git commit --amend` and `git checkout <file>`.
- The guard also refuses commands whose TEXT names a control-plane file or looks like one (inline node -e, sed, grep).
  Edit with the Edit tool, or Write a patch script under Saved/otto_sessions/core/ and run it.
- Do not unpack a copy of the repo into a temp folder and expect to delete it: the guard refuses (it holds control files).
- A new file needs its exact path checked out. No git identity is configured: Saved/otto_sessions/core/commit.sh
  "<msg>" <files> commits as otto-core, after `take git`.
- Take the `build` lock in its own command before npm test or tsc (another lane's mutation run can hold it 30+ minutes:
  wait in a loop). Saved/otto_sessions/core/waitfast.sh <out> <cmd...> waits, runs and releases for node --test.
- Unpinned type check: node ../otto/dashboard/node_modules/typescript/bin/tsc -p tsconfig.json
  --typeRoots ../otto/dashboard/node_modules/@types --noEmit
- server/security/** is security's: a new admin route turns their route test red until their row lands (it fails both
  for a route without a row and for a row without a route), so tell them in BACKLOG.md when you commit one. An unknown
  GET defaults to `read`, not admin.
- A test that starts server/main.ts must set SANTO_LABASE_CONFIG="" and SANTO_VERDE_CONFIG="".
- A new index can change other queries' plans: run server/store/query_plans.test.ts and EXPLAIN anything that sorts.
- docs/guide/*.md pages are executed by docs.test.ts: changing output order or wording can turn a docs-owned page red.
- The Write tool turns backslash-u escapes in source into the literal (sometimes invisible) characters. Check, and patch with a script.
- The build lock is often held 20-30 minutes (quality's mutation runs). Run the wait as a BACKGROUND command with a long
  timeout and 12+ waitfast.sh tries, then block on its output file with an until-loop.
- TaskStop leaves the processes running. Killing them just as a test run starts made child processes fail with exit
  3221225794 and left the build lock held: list with Get-CimInstance, taskkill /T /F your own, release the lock, rerun.
- Check BACKLOG.md in only minutes after checking it out: every lane writes there.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/core/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
