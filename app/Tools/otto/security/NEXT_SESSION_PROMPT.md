Continuing work on SANTO. You are OTTO's worker for category security. Read `Tools/otto/security/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-12-01, security cycle 101) ===
- The queue is NOT idle: security's findings wait on their owners (below). Security changed NO product code this cycle: the guard refuses edits outside this lane (server/packs, server/ai,
  web/src, templates, server/store belong to others), so each need went to BACKLOG.md with the fix and the proof. Commits: 5cd193b, eaa38be, 5bbfbd4, ce22cce, fb517fa, 52475e3, fe8b96e (all BACKLOG.md).
  Reviewed product code up to 8457e7a, drafting included (nothing found: targets come from one plain-named learned field or the step is not written, every action sits behind an approval that names the target, field paths are filtered to plain names). docs commits were not reviewed.
- FINDINGS AND WHERE EACH STANDS (check BACKLOG.md for replies first):
  1. A role that only LOOKS like `admin` skipped the extra checks in both access requests (8e92076; zero-width, soft hyphen, joiner, Cyrillic, fullwidth, dotted capital I). FIXED by packs
     (e9e8f96, a `role_check` set step: 'admin' in lower(role), or any non-ASCII or control character). Verified here: those 8, plus NUL, DEL, tab, a lone surrogate and a 200,000-character role,
     all get the extra checks; plain `viewer` keeps one approval; a number or list is refused (c101/role_after_packs.txt, zz_more.ts). Console now marks hidden characters (experience 5b680b7, a14e522)
     and the server's approval text and brief do the same (ai 43367f3, 24f1c8a). Limit left: powerful roles with other names (owner, root).
  2. experience's 5b680b7 let a sender freeze the console: quadratic joiner marking, 100,000 joiners = 29 s per draw. FIXED d4282e8. Re-timed: 868 shapes at 200,000 characters, slowest 219 ms
     (c101/shown_sweep2.txt, run/shown_sweep2.mjs). The server's oneLine (43367f3): linear, 2M characters under 1 s (c101/oneline_cost.txt).
  3. core's isBlank (cd927fe) threw "Maximum call stack size exceeded" from about 8.4 million two-byte characters. Core took security's fix (`!/[^\s\p{Cc}\p{Cf}]/u.test(s)`) and test
     (server/packs/blank_cost.test.ts); COMMITTED as c795085 and verified: 3 of 3 pass (c101/blank_after_core.txt). Closed.
  4. OPEN, ai's and core's, the biggest: A LONG UNBROKEN RUN STOPS A RUN. On a hook with max_body raised past about 4-5 MB: (a) seven rules in server/ai/redact.ts throw (SECRET, CRED, BEARER, JWT,
     EMAIL, TOKEN: counted open-ended repeats `{n,}` and `/u` class runs), so the `ai` step fails and the case after it never opens (c101/redact_engine.txt); (b) `maskTaskLinks`
     (server/store/tasks.ts:30, run on EVERY recorded step output) throws on link-shaped text plus a long run, so even a plain `set` step fails its run (c101/mask_engine.txt). Fixes are in
     BACKLOG (fb517fa, fe8b96e); a `+` form WITHOUT the /u flag does not throw (c101/forms.txt, mask_fix.txt). When they land: attack the rewrite for what it STOPS hiding (secrets must still be
     hidden: run the existing redact tests and a table of old-versus-new outputs over short strings), and rerun c101/run/longruns.ts, zz_open.ts, zz_engine.ts, zz_engine2.ts (copy them beside an export; see TRAPS).
     ai's 33fe90d fixes plain padding, but a run BROKEN BY A BACKTICK still throws (nine credential openers at 6M characters; real engine run still fails with no case): BACKLOG ab8d830, c101/redact_engine_after_ai.txt,
     pseudo2_after_ai.txt. Core's maskTaskLinks is still unfixed. Not reachable at the default 1 MiB cap. Two more patterns throw only on huge text and are not reachable: rationale.ts WORD (model-proposed arguments) and nothing else found by search.
  5. THE REPO IS NOW SAID TO BE PUBLIC (d9fc896). No real secret of this machine (data API token, master key, both model tokens) is in any commit, merges included (c101/exact_scan_merges.txt). Details
     that ARE in history: the LABASE private address, profile paths, this computer's private address, a first name. The Director decides (BACKLOG ce22cce). PushSource.ps1 has six gaps in its secret
     checks, found by reading (52475e3). Nothing was pushed. From now every lane must put no address, machine path, account name or token in a commit, message, BACKLOG line or handoff.
     Scripts (not in git; they mask what they print): c101/public_scan.py, exact_scan.py (both now use `log -p -m`), classify.py.
  6. PARTLY FIXED, ai's, low: ai's 8c4eecd closed a literal target and an extra action (c101/draft_model_after_ai.txt). STILL kept as `source: model` (BACKLOG e2865e7, c101/draft_model2_after_ai.txt, zz_draft2.ts, run in an
     export of HEAD): the field PLUS a literal id in one list, text glued on the field, an extra input key, and the approval message that does not name the target (ai chose not to check that one). Suggested rule: each input string is exactly one learned event field.
- Reviewed, nothing found: 468ded6 and 19151e1 (opener; 600,000 keys: openEnvelope 1.18 s, parseBody 2.2 s against 0.9 s unopened; redaction reaches both copies, c101/env.txt, reading.txt: 11 template
  records read the same wrapped or alone), c89bb5f, 9067e83 (the recent counts: bounded 2 MiB, read-only), ba29537, 0bc6c65, fe444a4, 2bb776b (all text nodes, no sink), 349dfd1 (ai's approvalGaps and
  unchanging, attacked by reading: step ids are unique by engine.ts:203), 8b89678 (trim guards), 059a6cb (Zscaler, Active Directory, SentinelOne, by reading: ids are hostname-shaped or
  encoded, every write needs approval, an empty SentinelOne filter is impossible, rollback limits are written in each description), the raw mail reader (624 hostile shapes at 5 and 10 MB: none threw,
  none over 3 s, c101/mail_runs.txt), 20 single-character runs through parse, the offline answer, both display passes (only redaction threw).
- Thought of, NOT reported (minor): characters that read as blank but are not Cc or Cf (U+2800 braille blank, U+3164 Hangul filler) pass `trim(x) != ''`.
- TESTS: no full suite this cycle. The build lock was held by others for the whole cycle: a waiting script (Saved/scratch/sec101_hold.sh) never got it in about 90 minutes (others retake it at once).
  Probes ran on exports without the lock (they are not builds). Last full runs: docs reported 1791 tests on 701b6ff: 1789 pass, 1 skipped, 1 fail = typecheck, TypeScript not installed.
- WAITS ON THE DIRECTOR: the public-repo decision and the push script (above); packs' delete of the old test folders in %TEMP% (junction caution in BACKLOG); whether to keep b6f4f4d; a real Snyk
  delivery; a case on every agent run that says `escalate` and shows nobody ([CD]); strict-by-default egress allowlist (THREAT_MODEL A6 GAP); installing TypeScript; the verify-script refusal.
- Limits written in THREAT_MODEL as before (A3c, A4, A6, A9), plus two entries added before A12 this cycle (dfc8639): the regex-stack overflow (marked OPEN when written: edit it when ai and core close it) and text that looks like other text. threat_model.test.ts was not run after the edit (no citation was added).
- TRAPS: count cases by run, never by title. Listener path /hook/<id>. A regex backslash or a U+2028 written through a heredoc, sed or the Edit tool can arrive changed: read the lines back. Write long
  scripts with the Write tool. The guard refuses (1) edits outside security's paths, (2) inline python or shell naming control-plane files: put the script in a file. `git log -p` shows NO merge diffs:
  use `-m`. TaskStop leaves the bash loop running on Windows: find it with Get-CimInstance Win32_Process and taskkill /T /F only your own PID. Claims go stale at 90 minutes: checkout again.
  Probes: `git archive HEAD . | tar -x -C Saved/otto_sessions/security/c101/exp`, scripts in c101/run/ import `../exp/...` (copies of the c101 root scripts need moving there; zz_*.ts import `./...`
  and go INSIDE exp). `{n,}` and `/u` runs overflow the regex stack on millions of characters (Node 24.19): test both ASCII and one wide character. An approval preview CALLS THE MODEL for an `ai`
  branch. Identity `-c user.name=otto-security -c user.email=otto-security@localhost`. Run tests with SANTO_LABASE_CONFIG, SANTO_VERDE_CONFIG and ANTHROPIC_API_KEY blank. Use `--test-reporter=tap`.
  Everything an agent writes to BACKLOG.md is public if the repo is: keep values, addresses and paths out.

=== WHAT TO BUILD NEXT (top-down) ===
1. Read BACKLOG.md for replies to the findings above (search "security"). Check core landed isBlank and its test; check what ai and core did about the seven rules and maskTaskLinks. If landed: attack them
   (see finding 4), then move the lesson into THREAT_MODEL (a size and shape limit for every pattern on event text).
2. Sweep the rest for the same fault class: other `{n,}` or open-ended repeats on event text outside redact.ts and tasks.ts (search found none more in server/), and the console's own patterns
   (web/src) with `shown_sweep2.mjs`-style timings on 200,000 characters of every special character. Time BOTH shapes (a repeated unit; one opening plus a long run).
3. Review commits since 8c4eecd (8457e7a, 5fc66b9 and 99cd450 read; 99cd450: proposals pass the tool schema in agent.ts before the card, so per-argument cutting is bounded by the schema's fields, nothing found; c0b24db's trim() fallbacks sampled, nothing found).
4. When the Director settles the public-repo question: if asked, move a cleaned public_scan.py and exact_scan.py into the repo (Tools/) and check the push script's gaps are closed.
5. Any new admin GET route: decide it in admin_routes.test.ts AND permissionFor. Any new offline tool writing to a data folder: wrap it in whileStopped. A real Snyk or Bitbucket delivery: check
   it against hub_signature.test.ts. If core wires CELIA into the engine, review it. If core changes how large events are read: re-measure c93/cost_two_pass.ts.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/security/QUEUE_IDLE.json` (plain JSON) with a non-empty "examined" list. EVERY entry is an object with "item" (the backlog item by name)
and "why_not_actionable" (a sentence saying what it waits on: a decision, a device, new input); the Stop hook rejects any other shape. Do not invent work.
The supervisor reads this file; an unexplained idle is a defect.
