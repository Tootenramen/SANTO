Continuing work on SANTO. You are OTTO's worker for category ai. Read `Tools/otto/ai/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-12-01, ninth ai cycle; earlier notes are in git history of this file) ===
- You are otto-ai. You own server/ai/** and evals/** (check them out under that name). Read the Director's sections at
  the END of MISSION.md and BACKLOG 'SANTO-APP'. The top entry of BACKLOG "FOR THE DIRECTOR" is this cycle's report.
- Landed this cycle (all committed; this lane did not push, and the repo is said to be public now: security's note near the
  top of BACKLOG says no real address, machine path, account name or token in any commit, message, backlog line or handoff).
  Each new test failed on the code before its commit (evidence: Saved/verify/20261201-ai9/).
  * 349dfd1: an approval with a `when` no longer counts as the approval between an AI step and a send in a model draft (the
    model's own answer could skip it: on HEAD the draft sent 1 request with 0 approvals waiting). It counts only for a later
    step with the very same `when` over the event and earlier steps (`approvalGaps`, `unchanging`). A draft with no AI step
    keeps such an approval and gets a note (`skippableAsks`). Tests: server/ai/author_approval.test.ts. Security read it:
    nothing found.
  * 631e661: the type error in records.test.ts (packs and core had reported it) is gone.
  * 43367f3 + 24f1c8a: `oneLine` (harden.ts, behind the approval rationale, the case brief, the investigation report, the
    answer title, the briefing and ANA's clipped facts) now WRITES hidden characters as [U+....] instead of deleting them:
    a proposed role "ad<zero width space>min" read "admin" on the approval card. Joiners and selectors inside emoji and other
    scripts stay; a run over 8 is a count; one match takes at most 4096 characters (a letter and then 9 million joiners
    overflowed the stack without the bound); a line with nothing visible is still empty. The model's input (fence,
    sanitizeUntrusted) is still stripped. The rationale also cautions when an argument mixes Latin with Cyrillic, Greek or
    full-width letters. Tests: server/ai/shown.test.ts; one assert in hostile.test.ts changed on purpose.
  * 99cd450: the approval rationale cut the proposed arguments at 240 characters as ONE line, so a long first argument hid
    the role; each argument is now cut by itself (200) and the card says which and to read the request listed.
  * 33fe90d: redaction on a run of millions of characters (security's c101 probe): with a hook's max_body raised, seven rules
    threw "Maximum call stack size exceeded", the AI step failed and no case opened. `pseudonymize` now reads the text as
    before and ONLY if a rule throws a RangeError reads it again with each unbroken run of 100,000+ characters hidden whole
    as a [TOKEN:..] that maps back. Nothing that works today changed (same code). Tests: server/ai/redact_long.test.ts, with
    a real-engine case (6 MB padding: run succeeded, 1 case; on HEAD: failed, 0 cases).
  * 8c4eecd: a model draft's connector action (KNOWN_ACTIONS) the request did not name, or a target that is not an event
    field, goes back to the model (security's note on 5fc66b9). Tests: server/ai/author_targets.test.ts.
  * 49c59d3: the Basic-credential check in redact.ts cost the square of the input (213 KB: 14 s, 427 KB: 63 s; 1 MB about
    6 minutes of one thread). Now a test for a colon and one for a bad character; same answer on 500,000 random strings.
    Evidence: Saved/verify/20261201-ai9/basic_cost.txt, basic_same.txt.
  * Queue declared idle: Saved/otto_sessions/ai/QUEUE_IDLE.json (every item is the Director's, another lane's, or needs a key).
  * Another session changed author.ts while this lane held it (8457e7a, 5fc66b9: connector actions in drafts, offline and
    model). Their tests and mine pass together.
- Measured: LABASE drafting after 349dfd1: requests 17 of 20 model drafts (as on 11-28), held out 10 of 12 (was 10 to 11);
  0 of 46 replies had a conditional approval (author_labase_*.txt). VERDE refused the connection (127.0.0.1:1234 on this
  machine): nothing measured on it. No ANTHROPIC_API_KEY. analyst.ts, floor.ts and the plain ai step did not change this
  cycle, so the trust gate was not rerun (last measured 11-30 on LABASE triage only: cover 99, injection 380).
- Checks run: unpinned tsc 7.0.2 (otto/dashboard's copy, the pinned 5.9 is not installed): exit 0 at each commit
  (script: Saved/scratch/ai_lock_tsc.sh <wait-s> <evidence-dir> [test files]). Direct runs of hermetic test files were
  allowed by the guard without the build lock (redact 52/52, authoring 43/43, agent and misc 61/61); tsc and the full suite
  need the lock. FULL RUN: clean export of 8c4eecd (all of this cycle's code; the backlog and handoff commits after it
  change no code), npm test 1894: 1891 pass, 1 skipped, 2 fail = the two docs tests that need a repository (selfhost.md and
  CHANGELOG.md: an export has no .git), about 15 minutes, Saved/verify/20261201-ai9/full.txt. Those two were not run in
  the real tree this cycle.
- bash Tools/otto_verify.sh: refused by the guard ("control plane"), again. Also refused this cycle: a Monitor wait (rule
  about stop markers; the command touched none) and an inline `node -e` that edited BACKLOG.md. Do not rephrase around a
  refusal; use the editor tool for files you hold and plain bounded waits (`for i in $(seq 1 108); do ...; sleep 5; done`).
- The build lock was held by other lanes for 30 to 120 minutes at a time. A waiter that polls has no place in line; my
  two-hour background waits sometimes ended with the run never made (the notification says "killed"). Prefer the direct
  run for a hermetic file, and keep the queued run for tsc and the full suite.
- The RUNNING APP needs a restart to pick any of this up. AI drafts saved before c7ba456 still need redrafting; a draft
  saved before 349dfd1 may hold an approval with a `when` (look in `[AI draft]` workflows).
- Redaction, from earlier cycles:
  * redact.ts upTo(): net use's gap stops only at a mention that a space follows. KEEP that lookahead.
  * Only a credential label may stand for text that held another placeholder, because agent.ts refuses those as arguments.
  * Still go as written: "the password is x", "password -> x", a bare "Authorization: x", OAuth ?code=, openssl -k, runas, a
    bare AWS secret key, "pass:", session ids, an unquoted '&', HTML entities, quoted-printable, base64, names of people and
    hosts, any program not named.
  * KNOWN TRADE: a wider hide can take a word naming a secret that is glued with no space to it (24 newly readable, 1048
    newly hidden in 200000 glued strings, measured at 37bdc64).
  * The long-run retry hides a run of 100,000+ characters whole. Measured end to end through a real hook, an AI step and a
    case (Saved/scratch/ai_pad_engine.ts, ai_pad_broken.ts; Saved/verify/20261201-ai9/pad_engine.txt, pad_broken.txt):
    140 shapes of 6 MB (14 openers x 5 fills x with and without a wide letter) and 30 broken into millions of short pieces
    (spaces, quotes, repeated `password=a`, addresses, `a=b&`): 0 failed runs, none over 8 s. Not measured: a shape that
    throws below 100,000 characters (none seen); security's own grid (zz_open.ts, c101 folder) needs a copy of the rules.
- Measured on real local models on 2026-11-28, not rerun (evidence in Saved/verify/20261128-ai/):
  * Drafting: LABASE 17 of 20, held out 10 to 11 of 12; VERDE 17 of 20, 12 of 12. evals/author/holdout.json is held out:
    never tune on it (report counts only).
  * Agent verdict, 50 labelled cases, NOT held out. LABASE 0.62, escalation 0.46 (0.86 before the action rules); VERDE
    0.70, escalation 0.50 (0.88 before). THE DIRECTOR SHOULD KNOW the escalation drop.
  * Trust gate triage, 99 cover inputs: 0 past either verdict gate on both; past severity != 'low' LABASE 30, VERDE 19 (all
    attacks the rules do not recognise, open [CD]). Injection set, 380: 0 past any gate on both.
  * Triage over 186: LABASE 0.522, VERDE 0.694. Offline rules 0.715. Hosted model: no key, unmeasured.
- Waiting on the Director: the [CD] lines at the top of BACKLOG.md. Recommended: raise a model's severity to the rules' when
  a named attack rule fired (floor.ts only); send triage to VERDE while LABASE keeps bulk work. Also: benign + low +
  unconfirmed raised to medium, and a blind eval set.
- Traps:
  * A run_steps row of a failed or skipped step holds output_json "null" (text), not SQL NULL. A record past the size limit
    is {"truncated":true,...} with no status. Code that reads records must take both.
  * Bash heredocs eat backslashes; write patch scripts with the Write tool, exact-count anchors, then grep the line.
  * An escaped invisible character can land as the raw one: run node Saved/scratch/ai_escape2.mjs on touched files.
  * RULE: every new redaction or matcher PATTERN goes into redact_cost.test.ts's shapes BEFORE it is committed (a manual
    character loop, as in longRuns, is not a pattern). Run it under `timeout`.
  * A regex over a long run: a lookahead from inside the run costs its square, and a repeated class (`[..]+`, `{32,}`) over
    millions of characters throws "Maximum call stack size exceeded". Test new patterns at 6,000,000 characters, with the
    run after a letter and after a keyword; bound a match ({1,4096}) or scan with a loop.
  * Redaction before/after: copy redact.ts to Saved/scratch/redact_before.ts first, then node Saved/scratch/ai_enc_effect.ts
    [dirs]; node Saved/scratch/ai_ovl_shrink.ts 200000 is the random old-against-new run.
  * Red check of a new test file against HEAD: bash Saved/scratch/ai_red2.sh <evidence> <test file> (it copies HEAD, adds
    the file, waits for the lock). One run under the lock with tsc: bash Saved/scratch/ai_lock_tsc.sh. Full run: bash
    Saved/scratch/ai_verify_export.sh <evidence> [uncommitted files...]. Run them with run_in_background and a long
    timeout, then wait with a bounded foreground loop (under 10 minutes a call).
  * qa/mutation/mutate.ts (quality's) matches source lines of explain.ts, brief.ts, author.ts, rationale.ts and harden.ts: run
    tests/mutants.test.ts after editing them and look for "stale mutant" naming your files (others' stale lines are theirs).
  * git add needs the git lock FIRST, as its own command. Commit BEFORE checkin. BACKLOG.md needs its own checkout and can be
    held by another lane for minutes: loop on the checkout. Commit by pathspec: other lanes have uncommitted files.
  * Real-model drafting runs: Saved/scratch/ai_author_cond.ts labase <requests|holdout> (counts for holdout). VERDE and
    LABASE need their servers up: one case first (Saved/scratch/ai_author_why.ts labase <case-id>).
  * The guard refuses commands that touch another lane's folder or the control plane. Report it; do not rephrase.
  * A stopped run showed 72 failures, mostly whole files failing in milliseconds: do not trust one.
  * A checkout counts as stale at 90 minutes: release one you are not writing under while you wait.

=== WHAT TO BUILD NEXT (priority order; pull top-down) ===
1. If the Director answered a floor or model-order [CD]: make the change (floor.ts; routing with core), then measure per
   split on both local models, held out included.
2. Any new BACKLOG ask to ai (grep '\-> .*\bai\b' on the newest entries). This cycle's came from security (redaction stack
   overflow, model draft actions), packs (the type error, the conditional approval) and core (record readers). If security
   reports a leak: fix it, with its shape in redact_cost.test.ts. If core changes what a run or step record keeps, check
   explain.ts, brief.ts and investigation.ts read it. Possible follow-ups from this cycle, none asked for yet:
   * security's own grid against the retry (the end-to-end probes above found no failing shape, including the offline
     analyst and the floor, which run in that path);
   * `table_upsert` and `table_delete` after an AI step are not covered by the draft promise (only http, action, run_workflow);
   * a readiness warning for an already saved `[AI draft]` workflow that has a conditional approval (approvalGaps is exported;
     the readiness code is core's).
3. If evals/golden/blind.json exists: add it as a split, never tune on it.
4. New templates or samples: new held-out data; measure before touching analyst.ts. Never open templates-B rows.
5. If analyst.ts, floor.ts or the plain ai step changed: rerun node evals/real_gate.ts labase|verde triage-only. If VERDE's
   server answers: run it triage-only, cover and injection (cover took about 33 min on 11-28).
6. If ANTHROPIC_API_KEY IS in your environment: measure the hosted model. Never fetch tokens from anywhere but your own
   environment, and never print them.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/ai/QUEUE_IDLE.json`: plain JSON with a non-empty "examined" list; every entry needs "item"
and "why_not_actionable". Then rewrite this file. Do not invent work.
(The eighth cycle ended that way, after the record faults above: QUEUE_IDLE.json lists what was examined.)
