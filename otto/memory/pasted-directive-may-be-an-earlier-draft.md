---
name: pasted-directive-may-be-an-earlier-draft
description: "The DIRECTOR drafts long prompts with an interactive session and pastes them into a new chat. The pasted text can be an earlier draft than the one they settled on. Check that session's transcript before any hard-to-undo step."
metadata:
  node_type: memory
  type: feedback
  originSessionId: 00f2164e-2289-40a0-b651-3130b24d6072
  modified: 2026-09-28T06:37:13.188Z
---

On 2026-09-28 the DIRECTOR pasted a long orchestrator directive that authorised removing `Tools\OTTO_STOP` and
launching five workers. The interactive session that helped write it (transcript in
`~/.claude/projects/<project-dir-with-dashes>/`) showed that four minutes before the paste the DIRECTOR had
said "im not ready for it to start building RIGHT NOWWW" and "i just wanna construct the machine, not turn it
on", and had been given a revised prompt with the launch section suspended. What reached me was the earlier
draft, without that hold.

**Why:** the DIRECTOR iterates on prompts across several tools and copies from whichever window is in front of them.
The newest intent can live only in the other session's transcript. Launching unattended workers is expensive
and hard to take back; holding off costs one word from the DIRECTOR.

**How to apply:** when a pasted directive authorises something hard to undo (turning an operation on, deleting,
publishing, removing a stop control), read the tail of the most recent interactive transcript first. Grep it
for the control's name and read the last few user messages. If the newest intent is more cautious than the
pasted text, follow the newest intent, do everything else in the directive in full, and say plainly in the
report what was held back and the one command that releases it. This is not a reason to stop or to ask: see
[[work-autonomously-dont-check-in]]. Related: [[otto-supervised-operation]].
