Continuing work on SANTO. You are OTTO's worker for category packs. Read `Tools/otto/packs/NEXT_SESSION_PROMPT.md`'s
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

=== WHERE THINGS STAND (2026-12-01, packs session after the one that ended at c7cdd0b) ===
This session (all proof is under Saved/otto_sessions/packs/c22/):
- e9e8f96: a role that only LOOKS like admin (an unseen character inside the word, a Cyrillic or fullwidth letter, a dotted
  capital I, control characters) was granted after one approval in both access requests (security's finding, 5cd193b). A
  first step role_check now marks a role that holds 'admin' or has any non-ASCII or control character (urlencode contains
  %C %D %E %F %0 %1 %7F); plain roles keep one approval. Cost: a real accented role gets the extra checks too. Rule:
  templates/blank_writes.test.ts (failed in both templates before, role_before.txt).
- 18f17e2: the GuardDuty lab says nothing needs setting on an EventBridge target (core's opener 468ded6); the test holds
  every fixture sent as the whole event.
- 8b89678: a value of only spaces or unseen characters counts as missing: 43 templates use core's trim() in every blank
  test (131 edits). Sent as spaces it reached 14 writes after approval (spaces_before.txt). blank_writes.test.ts now also
  runs with such values.
- c0b24db: found by reading what core's cd927fe changes. SANTO now refuses a blank pack input, and the templates' fallbacks
  (default(x, 'not in the event'), the event id as a paging key) applied only to missing or empty values. With a source,
  title, hostname or account of only spaces the page was REFUSED, and with a key field of only spaces every such alert got
  one dedup key (only the first paged). 24 fallbacks in 13 templates now use the trimmed value (only where the result is
  already text: str or fit_key). templates/dedup_key.test.ts runs both with empty and spaces-only fields (20 cases failed
  before, dedup_before.txt). New packs/target_inputs.test.ts: every required text input of every pack refuses blank text.
- BACKLOG notes: 82eb580, 873e289.
Verified:
- templates, packs, server/packs and docs.test.ts suites on the final tree: 678/678 (c22/dedup_after.txt), on a tree that
  also held other lanes' uncommitted files.
- Full npm test, clean clone of 398cedf (everything above, brute-force-login included): 1897 tests, 1895 pass, 1 skipped,
  1 fail = typecheck, pinned TypeScript not installed; unpinned tsc 0 errors (c22/full2.txt, full2_tsc.txt). An earlier
  clone of de23105: 1892, 1890 pass (c22/full.txt). bash Tools/otto_verify.sh: refused by the guard.
- 398cedf: brute-force-login is gated too (24 templates in all); packs changed the one expected line in
  docs/guide/templates.md because it was the only thing in the way.
- Probe c22/refused_probe.mjs, 340 changed runs (c22/refused.txt): a spaces-only field behaves like an absent one.
Unproven: nothing has run against a live vendor API, chat service, AWS, GitHub, Snyk or CrowdStrike. No browser was used.
- 21005e9: 23 templates no longer ask for an approval whose action has no target (blank, spaces or absent): the approval and
  the action are skipped and a case unnamed_<step> says why. templates/target_gate.test.ts (both tests failed before); the
  four suites 680/680 (c22/gate_after3.txt). gate.mjs in c22/ did it from the probe's list. Not run in a full npm test.
Still open: lost-device-lock, phishing-triage detonate and the SMS page are left ungated by reason (LEFT in
templates/target_gate.test.ts); powerful roles not named
admin (owner, root) get one approval; installed copies of a template keep their old steps; hand-written and drafted
workflows have the same equality holes (asked of core and ai); a pack input with no minLength could be blank (none today:
every required text input has a format or minLength). Older limits: vendors' own constants and known-good lists match
exactly (a different spelling fails toward an alert); missing_fields, card_missing, blank_fields and blank_writes change one
field at a time; card_target does not follow lookup outputs; chat escaping does not cover webhook.post_json, paging, SMS or
mail packs or ticket titles; at a hook limit of 1 request a minute the puller does not advance.
Waits on the DIRECTOR (BACKLOG, FOR THE DIRECTOR): a real Snyk delivery; whether and how to delete leftover temp folders
(read security's junction caution first); security's note that the repository is said to be public: from now no machine
path, address or account name in a commit, a note or this file. Older rows, not rechecked: [CD] a trigger that needs the
deciding field starts no run when it is absent; joining repeated "NOT judged" cases; the MAY_STOP lookups; endpoint-
isolation files no ticket after a failed containment; a requeue of a failed run would send approved actions again; Okta has
no accepted_when; vendor credentials; a person with a browser for blocked sources.
This session left clones of the repo in new tmp.* folders under the system temp folder (c22/clone.txt, clone2.txt).

Helpers (gitignored, Saved/otto_sessions/packs/): run_tests.sh <out> [files] (build lock; PACKS_WAIT), node_locked.sh
<script> <out>, full_export.sh <appdir> <testout> <tscout> (use git clone of the toplevel into "$(mktemp -d)/c" and pass
.../c/app; copy uncommitted files into it to test them), c22/*.mjs (the text edits made this session, each aborts on a
missing anchor), c22/refused_probe.mjs.
The lock is often busy for hours: queue a run with run_in_background and PACKS_WAIT=5400, then wait with
`until grep -q <marker> <file>; do read -t 10 <> <(:); done` (foreground waits end at 10 minutes; do not poll).
TRAPS: never wrap a locked script in `timeout`. Heredocs eat backslashes: use the Write/Edit tools for regexes and for any
invisible character (build them with String.fromCharCode). git add, commit included, needs `otto_lock.sh take git
otto-packs` first, in a separate call; release it at once. The guard needs literal paths in git add and git commit, wants
the checkout in its own call before a Write, refuses `git checkout --`, refuses a command naming tsc without the build lock,
and refuses agents, so no page can be fetched (WebSearch works). Many files are CRLF; the edit scripts keep line endings.
A condition is at most 500 characters. Template summaries are copied into docs/guide/templates-catalog.md and tested: do not
reword a summary without docs.

=== WHAT TO BUILD NEXT (priority order; pull top-down, never stop between items) ===
0. Read the top of BACKLOG.md for new asks to packs (none were open at the end of this session).
1. Run a full npm test on a clean clone with the final tree (full_export.sh), say the result in BACKLOG, and compare with
   the last full run (1763, 1760 pass, 1 skipped, 2 fail = typecheck not installed and a flaky test since fixed).
2. If security attacks the role conditions again, fix what it finds. If core adds a way to say a role is "plain text", use it
   in place of the urlencode test.
3. (done: brute-force-login gated, full run on 398cedf.) Rerun a full npm test on a clean clone after any further change.
4. With a real Snyk delivery: make snyk-critical-issue read it (newIssues is a list).
5. If the Director asks: the five decision lookups open an "UNKNOWN" case and still ask; gate or trim the urlscan scan.
6. SANTO-PACKS-2 remainder: onboarding (experience lane) and a timed real first-time user (needs a person).
7. Re-read the BLOCKED sources in docs/market/CAPABILITIES.md (needs a person with a browser), then check_sources.mjs.
8. When the Director supplies credentials: promote packs from SIMULATED to verified.
9. Otherwise deepen existing templates. Questions that found faults: what does the vendor's own delivery look like, and
   does it start the template? What leaves SANTO when a field is absent, blank, spaces, a list or differently written, and
   which approval does that spelling skip? What did core change about inputs, and which template fallback no longer applies?
The queue was declared idle after 398cedf: Saved/otto_sessions/packs/QUEUE_IDLE.json lists each item and who it waits on.
Check BACKLOG first: if docs, security or core answered, the idle declaration is stale. Open-ended deepening (item 9) is
still possible; the passes this session found faults by asking what changed upstream (core's blank rule) and by probing.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/packs/QUEUE_IDLE.json` with an "examined" list of {item, why_not_actionable} entries. Do not invent work.
