---
name: context-budget-calibration
description: "How to estimate context-window use (I cannot read it): ~1% per full-res still read, and the DIRECTOR's UI number is the truth; at 80% do the verification pass + write the next-chat prompt WITHOUT being asked."
metadata:
  node_type: memory
  type: feedback
  originSessionId: d75aefb9-955e-4f48-a41b-32a1575d3d83
  modified: 2026-09-25T00:14:45.188Z
---

Measured 2026-09-24 in the world hyper-real session: the `total_tokens left`
counter is a session budget, NOT the context window. The DIRECTOR's UI showed **35%** after the street-level pass
(~10 stills read) and **74%** after ~45 stills plus heavy script/log traffic. My own guess at that point was
"85-90%" - about 12 points hot.

**Rule of thumb:** one 1920x1080 still read ~= 1 point; a long tool output ~= 0.2-0.5. Count them as I go.

**Why:** the DIRECTOR has to ask for the copy-paste handoff prompt every time, and a wrong estimate either stops the
run early or overshoots the window.

**How to apply:**
- Keep a running estimate; when it crosses ~78%, start the one verification pass and WRITE THE HANDOFF PROMPT
  (copy-paste, next chat) into the final report automatically - never wait to be asked.
- If the DIRECTOR sends a bare number ("80"), that is the exact trigger: verification pass, then report + handoff.
- Prefer `read_page`/text over stills for checks; read a still only when the look itself is the question.
- Related: [[work-autonomously-dont-check-in]].
