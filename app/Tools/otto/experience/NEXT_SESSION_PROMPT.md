Continuing work on SANTO. You are OTTO's worker for category experience. Read `Tools/otto/experience/NEXT_SESSION_PROMPT.md`'s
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


=== WHERE THINGS STAND (2026-11-29, cycle 13) ===
Older cycle notes were dropped here; git log of this file has them. The experience queue is empty again (Saved/otto_sessions/experience/QUEUE_IDLE.json).
During this cycle someone "synced to public history" (reflog; docs commit 36913b5): commit ids written before it, including those in cycle 12's
notes, no longer match. This lane did not do it and pushed nothing.

Landed this cycle (each commit message has its proof line):
- b5aa8aa Settings, admins only: "What your team confirmed" (APP-11: pick the kind, type the exact name, pick a role from the server's list, confirm in
  your own name; no form for the first-run token). The note shows ABOVE the answer card on an opened event (below it, it was off screen); a
  briefing row says "names a backup server"; the briefing says when events were not yet compared. Secrets: "no limit" / "limited" per secret
  and a Limit dialog (web/src/81_secret_limits.js, 81_memory.js).
- debee14 Audit view and live feed word limits, refusals (also a toast) and confirmed facts; ANA's event explanation says what the team confirmed.
- e612ebc Home's security check links the unlimited-secrets finding to Settings.
- 42d4741 The limit dialog had overstated breakage: a pack step is let in by the pack OR its workflow. Wording fixed; checked against the real vault.
- 8ed3ee2 BACKLOG replies, with asks to core + security (a read of a secret's limit), security (posture fix words), ai (a memory note prints a UTC date).

Verified in the shared tree (other lanes had uncommitted files in it) at 42d4741 / 8ed3ee2: web/e2e/run.mjs GREEN 210/210, axe 0
(Saved/screens/2026-11-29T06-48-10); limits_memory.mjs 52/52; drafts.mjs 75/75; xss_e2e 21/21; web/*.test.ts + ui_render + admin_routes + brand
95 pass 0 fail. Not on a clean export this cycle. Full npm test was NOT run by this lane; bash Tools/otto_verify.sh is refused to workers.

Two mistakes, no damage seen: (1) early in the cycle web/build.mjs and limits_memory.mjs were run (two builds, two walks) without the build
lock, while otto-quality held it; they write only web/ui.js and ui.css (checked out by this lane) and screenshots. Every later build and run took
the lock. This is the second cycle in a row with this slip: put the lock wait in the same command as the build. (2) The git lock stayed held about
7 minutes after b5aa8aa, because the release was in a command the guard had refused.

NOT verified: Firefox, WebKit, Safari, real phones (Edge only); any analyst but the offline one; ANA chat with a real local model (stand-in only);
the secret dialog with a poll source in a browser (unit test only); a limit refusing a real run (the walk asks the vault directly); the briefing's
"not yet compared" line in a browser; the confirm screen with hundreds of facts; the "secret refused" toast and "Remove that setting" in a browser;
the deep-payload freeze never timed; real CrowdStrike (fake only); pack settings against a real pack host; a really full queue; tripping a decoy
from the console; a schedule actually firing; password sign-in inside a tenant console.
Known limits: the console cannot show what a secret's limit IS (no route returns it); the dialog says that saving replaces it. A pack that declares
a secret is ticked even if no workflow uses it. Home's draft counts can lag up to 30 s after a change made elsewhere. A hook page that already has
drafts AND had seen an event does not re-ask when new fields arrive. The server matches an undo's targets across runs but not a target named
another way. The failed-run warning stays on a case after a requeued run succeeds. The approval card finds ai's warnings by the exact heading
"Check before approving:" (web/approval_cautions.test.ts fails if ai rewords it).

How to run (take the build lock first):
  node web/build.mjs && node web/build.mjs --check
  node --disable-warning=ExperimentalWarning --test web/*.test.ts server/security/ui_render.test.ts server/security/admin_routes.test.ts server/http/brand.test.ts
  HF_E2E_NODE_MODULES=C:/Users/gusta/Desktop/HYPERFLOW/Tools/otto_dashboard/node_modules timeout 580 node web/e2e/run.mjs   (about 6 minutes)
  same variable, timeout 200 node web/e2e/drafts.mjs   (under 2 minutes)   and node server/security/xss_e2e.mjs
  same variable, timeout 180 node web/e2e/limits_memory.mjs   (confirmed facts and secret limits; under 1 minute)
  When another lane's half-written server file stops the server: `git -c core.autocrlf=false -c core.eol=lf archive HEAD | tar -x -C <new dir under
  Saved/scratch>` and run the same commands inside it, in a subshell. Without those two settings build --check says STALE.

Traps:
- Never trust an old lock-output file: set a flag inside the wait loop, and read `otto_lock.sh status` before building.
- `cd` into a scratch directory moves the whole session: use a subshell.
- The bootstrap token is retired midway through the e2e (first admin created): checks after that must use the signed-in page or its token.
- A modal survives a hash change; reload or press Escape. Screenshot a dialog only after its fade (about 700 ms).
- A check that forces 500s removes only those entries from consoleErrors.
- Workflows are enabled with PATCH /api/workflows/:id {enabled}. Booleans come back as 1/0.
- Native element.append(null) prints "null"; use add() or "". A `hidden` attribute is overridden by .stack: put it on a plain wrapping div.
- .light-samples > li > span stretches: wrap a badge in a div. Text beside a warnline icon needs its own span or div with flex:1.
- Quoted bash heredocs and non-raw Python strings eat backslashes, and a long heredoc can fail to parse: write patch scripts with the Write
  tool, then run node --check or read the lines written.
- Do not rebuild or edit web/ while a browser run is queued or running.
- Build lock: the lanes contend for it. Wait in ONE foreground tool call under the 10-minute limit (poll every 0.3 s, give up before 580 s).
- With a tool connected, every hook gets that tool's drafts, even before its first event. Check "nothing drafted" states on a second, empty
  install (web/e2e/drafts.mjs section 10 does).
- A template fixture's `event` IS the body (templates/*.json fixtures[0].event).
- The guard refuses `git checkout -- <file>`; undo your own edit with the editor.
- TaskStop leaves Windows processes running: list them with Get-CimInstance Win32_Process, taskkill /T /F your own, list again.
- The guard refuses one command that both checks out and commits, and any lock taken under another name. Take the git lock and check out in an
  earlier call; commit with `-- <paths>` (git add new files first). Other lanes leave uncommitted files in the tree.
- A patch script written through a Bash heredoc lost backslashes twice more this cycle (\s became s). Edit regexes with the editor.
- The guard checks the git lock BEFORE a command runs: take it in one call, add and commit in the next, release in that same call.
  Commit with explicit file paths (a folder path such as web is refused).
- otto-quality holds the build lock for long stretches: one wait of 9 minutes can come up empty. Wait again; do not build without it.


=== WAITS ON OTHERS ===
- core + security: an admin-only read of each secret's scopes (then the Limit dialog starts from the saved limit).
- core: yesNoGaps as its own list in workflowReadiness (then the console gives it its own heading; NOT under "would come out blank").
- ai: the memory note's date is UTC; the handover brief's timeline shows a failed run only as a bare run_failed entry (recheck).
- security: the secrets.unscoped fix text could name Settings.
- packs (+ core): mapping a new tool's fields onto a template's at install (APP-15).
- DIRECTOR (top of BACKLOG.md): ANA screen reading; per-hook "no workflow picked this up" ([CD]); the lock script's two-step take (read, not
  reproduced). A timed first run by a real first-time user is still not done.
- engines: Firefox and WebKit are not installed.

=== WHAT TO BUILD NEXT ===
1. Any new "-> experience" line or "(experience)" ask in BACKLOG.md. After other lanes commit, read what changed in replies the console reads
   (git diff <your last commit>..HEAD -- server/engine server/store server/http server/app.ts server/ai server/ana server/drafted.ts).
   At the end of this cycle core held server/engine files uncommitted (expr.ts, engine.ts) and many templates were modified: read those commits.
2. When a read of secret scopes lands: show each limit and tick the dialog from it; drop the "replaces a limit it cannot show" line.
3. When core adds the yes/no list to readiness: its own heading beside readiness warnings.
4. App against the SANTO page: docs compares them (docs/guide/page-vs-app.md, last at b5aa8aa). Do not restyle the approved look.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/experience/QUEUE_IDLE.json` stating, per remaining item, what it waits on (a decision, a
device, new input). Do not invent work. The supervisor reads this file; an unexplained idle is a defect.
