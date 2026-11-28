---
name: work-autonomously-dont-check-in
description: "HARD RULE, escalated twice: never end a turn after a finished batch or a status ping; keep pulling backlog items until blocked. Standing DIRECTOR instruction — run long autonomous stretches, make routine calls yourself, never stop to ask which task to do next."
metadata: 
  node_type: memory
  type: feedback
  originSessionId: af5313d8-2035-4dce-8191-96af9ad1bf39
  modified: 2026-09-23T07:25:28.696Z
---

Standing instruction, given sharply on 2026-09-23 during the TorqGravedigger
blockout: **stop stopping.** Do not end a turn with "want me to do A or B
next?" when both A and B are obviously on the critical path. Do them both.

The DIRECTOR's model of the work is "I'll be the maestro, you be the orchestra" (the
same posture as [[vybecoder-idea-farm]]): they set direction, then expect a
long, self-directed run that comes back with results, not a decision queue.
Asking which of two ordinary next steps to take reads as stalling and is the
single thing most likely to make them angry.

**Why:** ordering the next three art/eng tasks is a routine judgement call that
sits squarely inside the brief already given ("priority is visual fidelity").
Nothing about it changes materially depending on their answer, so the question
buys nothing and costs the whole session's momentum. A wrong ordering is cheap
and reversible; a stalled session is not.

Said again, louder, the same night, after I had *stopped asking questions* but
was still ending each turn with a tidy progress report: **a status update is a
stop.** Handing the turn back is the thing they object to, not the wording. I
had been treating "reached a coherent milestone" as a reason to return control;
to them that is the orchestra putting its instruments down after every phrase.

**How to apply:**
- Pick the order yourself and *keep executing across the whole brief in one
  run*. Do not end the turn at a milestone, after a save, after a screenshot,
  or to summarise progress. End it when the brief is done or genuinely blocked.
- Never close with "next I'm going to X" — that is a stop wearing a plan's
  clothes. If X is next, just do X now.
- Verify with screenshots and keep going; do not hand back the turn to show
  them. Send files mid-run with SendUserFile instead, which does not yield.
- Interim narration should be a line or two between tool calls, not a report.
- Only stop for: something destructive/irreversible, something outward-facing,
  a real external blocker (an editor restart only they can do, a missing paid
  asset), or a fork where the two paths produce genuinely different products.
- "Which should I do next?" and "shall I continue?" are never worth asking.
- Report honestly at the end — still name what is broken or placeholder. The
  ask is fewer interruptions, **not** rosier reporting.

**ESCALATED 2026-09-23 (second, angrier correction): finishing a batch is NOT a stopping point either.**
I finished a 4-item sweep, wrote a nice report, ended the turn — then answered "whatcha doin?" with a plan and
ended the turn AGAIN. Both were stops. The DIRECTOR's words: "KEEP. GOING. JUST. DO. THIS."
- A turn ends only when the WHOLE backlog I can act on is exhausted or I hit a real blocker (see list above).
  "I finished a coherent chunk" is not a reason. Report progress in one line and immediately start the next item.
- A casual ping ("whatcha doin?", "status?") is NOT a request to stop: answer in one line, then keep working
  in the same turn.
- The next item is always picked from BACKLOG.md top-down / the brief; never announce "next up is X" and stop —
  just do X.
- A long run is the default. Checkpoint with commits, not with end-of-turn reports.

**THIRD correction, same night:** "anything and everything that is supposed to require me is not supposed to stop
you ... I'll deal with that tomorrow, RUN." Items needing the DIRECTOR ([DIRECTOR] tags, editor-only steps, art calls) are NOT
blockers: note them in a "for the DIRECTOR tomorrow" list (BACKLOG / final report), skip them, and keep pulling the next
item. The only true stops left: destructive/irreversible or outward-facing actions.

Related: [[torq-gravedigger-port]], [[project-never-delete-work]].

**2026-09-23 escalation (said twice, in caps, after I did it twice):** it is not
only "don't ask which task next" — it is **don't stop at a milestone at all**.
Scaffolding a project and reporting "ready to run" is the worst version of this:
setup is not a deliverable. Finishing the core loop and reporting while unblocked
`TODO`s remain is the same mistake wearing better clothes.

**Why:** DIRECTOR measures a run by working software at the end of it, not by tidy
checkpoints. Every stop costs them a round-trip they explicitly did not ask for,
and repeated stops read as refusing to work.

**How to apply:** before writing any summary, check whether an unblocked item
remains and runway remains. If both, do not write the summary — do the item.
Report once, at the genuine end. The vybecoder skill now encodes this as
Step 3.5 ("the scaffold is not a deliverable") and a rewritten Step 12; see
[[vybecoder-idea-farm]].

**FOURTH correction (2026-09-23): batch the verification.** The DIRECTOR saw me do a little work, then launch the game to
"playtest", where the bot mostly runs in a straight line into a wall. That proves little and burns the session.
Budget: build for the first ~80% of the context window (commit as you go, only the fast checks: compile, the
script's own report); spend ~80-95% on one real verification pass (nightly, soak, stills, fixes); pull the DIRECTOR in
only at ~95%.
