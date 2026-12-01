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

=== WHERE THINGS STAND (2026-12-01, packs session after the one that ended at da9c98e) ===
This session:
- 8f0603d: nine shipped templates could send a change with an empty target. A raw `http` body has no input schema. After
  approval, phishing-triage sent the mail system's /purge {} when a report had no sender and no subject (any raw-mail
  report too); both access requests granted to "" or on ""; the cloud detach, honeytoken block, takedown, file
  transfers and the public status notice went out with the deciding value empty or missing. Now no approval is asked and
  an "unnamed" case says why; offboarding still suspends and revokes, its card says MISSING and no files move.
- 8e92076: both access requests ran the admin checks only on lower(role) == 'admin', so ["admin"], {name:admin},
  "admin ", "viewer,admin" and "Administrator" were granted after one approval. Now any role text holding 'admin' gets
  them, and requester, resource and role must each be one piece of text (a numeric resource id is refused too). The
  other raw writes fixed above also refuse a list or object; only user_id may be a number. Rule:
  templates/blank_writes.test.ts.
- 917faa4: CloudTrail labs say there is nothing to set on EventBridge (core's opener 4a9fc8c is in). The GuardDuty lab
  and test no longer require "starts nothing", so core can land its GuardDuty opener.
- cbfd22f, 0b29c41: the Snyk lab told the user to point Snyk's webhook at the hook. The template does not read Snyk's
  body; the lab and summary say so. Security then made a github hook take X-Hub-Signature sha256 (b6f4f4d).
- ec90c1c: the two GitHub labs say to choose application/json (as a form, each started 0 runs on the real engine).
Verified:
- Full npm test, clean clone of 330f3bf: 1741, 1739 pass, 1 skipped, 1 fail = typecheck, pinned TypeScript not
  installed; unpinned tsc 0 errors (Saved/otto_sessions/packs/c21/full.txt, full_tsc.txt).
- Final, clean clone of 917b889 plus the files committed as 8e92076: 1763, 1760 pass, 1 skipped, 2 fail = typecheck not
  installed and a flaky tamper test, tests/security.test.ts:42, not packs' (c21/full3.txt). Unpinned tsc 1 error, in
  ai's server/ai/records.test.ts(231,46) (full3_tsc.txt). After that base only these files and BACKLOG.md changed.
- bash Tools/otto_verify.sh: refused by the guard (control plane).
- Packs and docs suites on the final templates: 606/606 (c21/single_after.txt).
Unproven: nothing has run against a live vendor API, chat service, AWS, GitHub, Snyk or CrowdStrike. Whether a real
mail or access system would act on the empty or odd values was not tested. No browser was used.
Still open: a value of only spaces passes raw bodies and pack inputs (c21/blank_writes.txt); powerful roles not named
"admin" (owner, root) get one approval; hand-written and drafted workflows have both holes fixed here (asked of core and
ai); installed copies of a template keep their old steps. Older limits: vendors' own constants and "known good" lists
match exactly; missing_fields, card_missing, blank_fields and blank_writes change one field at a time; card_target does
not follow lookup outputs; chat escaping does not cover webhook.post_json, paging, SMS or mail packs or ticket titles;
at a hook limit of 1 request a minute the puller does not advance.
Waits on the DIRECTOR (BACKLOG, FOR THE DIRECTOR): a real Snyk delivery; whether and how to delete the leftover temp
folders (read security's junction caution first). Older rows, not rechecked: [CD] a trigger that needs the deciding
field starts no run when it is absent; joining repeated "NOT judged" cases; the MAY_STOP lookups; endpoint-isolation
files no ticket after a failed containment; a requeue of a failed run would send approved actions again; Okta has no
accepted_when; vendor credentials; a person with a browser for blocked sources.
This session left three clones of the repo in new tmp.* folders under %TEMP% (c21/clone_path.txt, clone2.txt).

Helpers (gitignored, Saved/otto_sessions/packs/): run_tests.sh <out> [files] (build lock; PACKS_WAIT), node_locked.sh
<script> <out>, full_export.sh <appdir> <testout> <tscout> (use `git clone` of the toplevel into "$(mktemp -d)/c" and
pass .../c/app: a clone has a repository, so the docs tests pass; copy uncommitted files into it to test them),
wait_for.sh <file> <regex>, c21/single_ba.sh (a before-and-after run under one lock).
The lock was often busy. A foreground wait lasts under 10 minutes; a background one at most 2 hours, wait included.
TRAPS: never wrap a locked script in `timeout`. Heredocs here eat backslashes: use the Write/Edit tools for regexes. git
add, commit included, needs `otto_lock.sh take git otto-packs` first, in a separate call; release it at once. The guard
needs literal paths in `git add` and `git commit`, wants the checkout in its own call before a Write, refuses
`git checkout --`, refuses a command naming tsc without the build lock, and refuses agents, so no page can be fetched
(WebSearch works). A script can write files the guard would refuse: check out first, and edit only packs files. Many
files are CRLF. A condition is at most 500 characters.

=== WHAT TO BUILD NEXT (priority order; pull top-down, never stop between items) ===
0. Read the top of BACKLOG.md for new asks to packs (security was asked to attack the new conditions).
1. When core lands the GuardDuty opener (server/hooks/envelope.ts in the log): reword the GuardDuty lab so nothing needs
   setting, and make templates/eventbridge.test.ts hold "whole equals the mapped event".
2. If core adds trim, or a way to say "one non-blank value": use it in the unnamed/gated conditions and extend
   blank_writes.test.ts to values of only spaces. Pack inputs: look at a whitespace rule in server/packs/schema.ts.
3. With a real Snyk delivery: make snyk-critical-issue read it (newIssues is a list).
4. If the Director asks: the five decision lookups open an "UNKNOWN" case and still ask; gate or trim the urlscan scan.
5. SANTO-PACKS-2 remainder: onboarding (experience lane) and a timed real first-time user (needs a person).
6. Re-read the BLOCKED sources in docs/market/CAPABILITIES.md (needs a person with a browser), then check_sources.mjs.
7. When the Director supplies credentials: promote packs from SIMULATED to verified.
8. Otherwise deepen existing templates. Questions that found faults this session: what does the vendor's own delivery
   look like, and does it start the template? What leaves SANTO when a field is absent, blank, a list, or differently
   written, and which approval does that spelling skip?
The queue is idle: Saved/otto_sessions/packs/QUEUE_IDLE.json.

=== IF THE QUEUE IS EMPTY ===
Write `Saved/otto_sessions/packs/QUEUE_IDLE.json` with an "examined" list of {item, why_not_actionable} entries. Do not invent work.
