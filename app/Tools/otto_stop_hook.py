#!/usr/bin/env python
"""otto_stop_hook.py - the "no early stopping" enforcer for the Otto session loop. 2026-09-24.

Claude Code runs this as a Stop hook every time the session tries to end its turn. It reads the hook JSON on stdin
(transcript_path, stop_hook_active), measures the transcript, and answers:

  < WORK_PCT   (80)  -> BLOCK: "keep working" (the turn cannot end)
  80..VERIFY_PCT(95) -> BLOCK unless Tools/NEXT_SESSION_PROMPT.md was rewritten during this session (the handoff);
                        the reason tells the session to run the verification pass and write the handoff
  >= VERIFY_PCT      -> ALLOW (the window is nearly full; the driver starts the next session from the handoff file)

Only active when OTTO_LOOP=1 (set by Tools/otto_loop.ps1); interactive sessions are never blocked.
Calibration: the transcript (JSONL, images inlined) for a session the DIRECTOR's UI read as 74% was 47.9 MB, so
BYTES_PER_PERCENT defaults to 647,000. Override with OTTO_BYTES_PER_PERCENT. A Tools/OTTO_STOP file (stops
EVERY worker - the emergency all-stop), or a per-worker Tools/OTTO_STOP_<category> file (set OTTO_CATEGORY
to match), or OTTO_HOOK_OFF=1, disables blocking. Blocks are capped at MAX_BLOCKS per session (a runaway guard).

PARALLEL WORKERS (2026-09-28, VIBE_CODEX.md sec61): when OTTO_CATEGORY is set, the handoff and state files are
per-category (Tools/otto/<category>/NEXT_SESSION_PROMPT.md, Saved/otto_sessions/<category>/hook_state.json)
so N workers never share, and therefore never race on, the same handoff or block counter. Unset (or the single
original loop), it falls back to the original shared Tools/NEXT_SESSION_PROMPT.md / Saved/otto_hook_state.json.

AN EXHAUSTED QUEUE IS A VALID STATE (2026-09-28, VIBE_CODEX.md sec62). Below 80% the hook used to have one
answer, "keep working", even for a worker whose every approved item is done, decided, or waiting on the DIRECTOR. That
forces a session to invent work, which the project forbids. A worker may now end below 80% when BOTH hold:
  - it wrote Saved/otto_sessions/<category>/QUEUE_IDLE.json DURING THIS SESSION, valid JSON with a non-empty
    "examined" list in which every entry names an "item" and says "why_not_actionable";
  - it rewrote its handoff file during this session (the same test the 80-95% band applies).
The driver then rests (idle-queue) instead of starting another session. Nothing else about pacing changed: a worker
with actionable work and no declaration is still held to 80%, and the declaration is on disk for the DIRECTOR to read.
Category workers only; the single default loop has no idle state.

Exit 0 with {"decision":"block","reason":...} to block, or plain exit 0 to allow. Never exits non-zero.
"""
import hashlib
import json
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CATEGORY = os.environ.get("OTTO_CATEGORY", "")
if CATEGORY:
    HANDOFF = os.path.join(ROOT, "Tools", "otto", CATEGORY, "NEXT_SESSION_PROMPT.md")
    STATE = os.path.join(ROOT, "Saved", "otto_sessions", CATEGORY, "hook_state.json")
    CATEGORY_STOP_FILE = os.path.join(ROOT, "Tools", "OTTO_STOP_" + CATEGORY)
    IDLE = os.path.join(ROOT, "Saved", "otto_sessions", CATEGORY, "QUEUE_IDLE.json")
else:
    HANDOFF = os.path.join(ROOT, "Tools", "NEXT_SESSION_PROMPT.md")
    STATE = os.path.join(ROOT, "Saved", "otto_hook_state.json")
    CATEGORY_STOP_FILE = None
    IDLE = None
STOP_FILE = os.path.join(ROOT, "Tools", "OTTO_STOP")
WORK_PCT = float(os.environ.get("OTTO_WORK_PCT", "80"))
VERIFY_PCT = float(os.environ.get("OTTO_VERIFY_PCT", "95"))
BYTES_PER_PERCENT = float(os.environ.get("OTTO_BYTES_PER_PERCENT", "647000"))
MAX_BLOCKS = int(os.environ.get("OTTO_MAX_BLOCKS", "400"))


def allow():
    sys.exit(0)


def block(reason):
    print(json.dumps({"decision": "block", "reason": reason}))
    sys.exit(0)


def main():
    # Enforce ONLY inside the driver loop (otto_loop.ps1 sets OTTO_LOOP=1). Interactive sessions - the DIRECTOR's
    # own, or Otto chatting with him - must be able to end a turn normally.
    if (os.environ.get("OTTO_LOOP") != "1" or os.environ.get("OTTO_HOOK_OFF") == "1" or os.path.exists(STOP_FILE)
            or (CATEGORY_STOP_FILE and os.path.exists(CATEGORY_STOP_FILE))):
        allow()
    try:
        payload = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
    except Exception:
        allow()
    transcript = payload.get("transcript_path") or ""
    session = payload.get("session_id") or "unknown"
    try:
        size = os.path.getsize(transcript)
        started = os.path.getctime(transcript)
    except Exception:
        allow()
    pct = size / BYTES_PER_PERCENT

    # per-session block counter (runaway guard)
    state = {}
    try:
        with open(STATE) as f:
            state = json.load(f)
    except Exception:
        state = {}
    if not isinstance(state, dict) or state.get("session") != session:
        state = {"session": session, "blocks": 0}
    if not isinstance(state.get("blocks", 0), int):
        state["blocks"] = 0
    if state.get("blocks", 0) >= MAX_BLOCKS:
        allow()

    def record_block():
        state["blocks"] = state.get("blocks", 0) + 1
        state["last_pct"] = round(pct, 1)
        state["at"] = time.strftime("%Y-%m-%d %H:%M:%S")
        try:
            os.makedirs(os.path.dirname(STATE), exist_ok=True)
            with open(STATE, "w") as f:
                json.dump(state, f)
        except Exception:
            pass

    handoff_fresh = False
    try:
        handoff_fresh = os.path.getmtime(HANDOFF) > started
        # The driver records the handoff's hash before it starts a session. A handoff that was only touched has a
        # new time and the same words: that is not a rewrite.
        baseline = os.path.join(ROOT, "Saved", "otto_orchestrator", "handoff", (CATEGORY or "default") + ".sha256")
        if handoff_fresh and os.path.isfile(baseline):
            with open(HANDOFF, "rb") as f:
                now_hash = hashlib.sha256(f.read()).hexdigest()
            with open(baseline, encoding="utf-8-sig") as f:
                handoff_fresh = now_hash.lower() != f.read().strip().lower()
    except Exception:
        handoff_fresh = False

    idle_declared = False
    idle_problem = ""
    if IDLE and os.path.isfile(IDLE):
        try:
            if os.path.getmtime(IDLE) > started:
                with open(IDLE, "rb") as f:
                    raw = f.read()
                # Windows PowerShell 5.1 writes UTF-8 with a BOM (Set-Content -Encoding utf8) or UTF-16 (>, Out-File)
                if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
                    text = raw.decode("utf-16")
                else:
                    text = raw.decode("utf-8-sig")
                decl = json.loads(text)
                examined = decl.get("examined") if isinstance(decl, dict) else None
                text_ok = lambda v, n: isinstance(v, str) and len(v.strip()) >= n
                if not (isinstance(examined, list) and len(examined) >= 1):
                    idle_problem = "it has no non-empty \"examined\" list"
                elif not all(isinstance(e, dict) and text_ok(e.get("item"), 3) and text_ok(e.get("why_not_actionable"), 12)
                             for e in examined):
                    idle_problem = ("every entry of \"examined\" needs an \"item\" (text, the backlog item by name) and a "
                                    "\"why_not_actionable\" (text, a sentence)")
                else:
                    # DIRECTOR 2026-09-29: "get close to 80%, then test until 95% on EVERYTHING". An item that only waits on
                    # the 80% gate is not exhausted work: it becomes actionable at 80%, so the session keeps going.
                    gated = [e for e in examined if re.search(r"80\s*%|80 percent|\bgated?\b|\bgate opens?\b",
                                                                str(e.get("why_not_actionable", "")), re.I)]
                    if gated:
                        idle_problem = ("%d of your entries wait only on the 80%% gate (for example %r): that work is "
                                        "actionable once you reach 80%%, so the queue is not exhausted. Keep building and "
                                        "reviewing what you own until ~80%%, then run every proof pass up to 95%%"
                                        % (len(gated), str(gated[0].get("item", ""))[:60]))
                    else:
                        idle_declared = True
        except Exception as e:
            idle_declared = False
            idle_problem = "it could not be read as JSON (%s)" % str(e)[:80]

    if pct >= VERIFY_PCT:
        allow()
    if pct < WORK_PCT:
        if idle_declared and handoff_fresh:
            allow()
        record_block()
        if idle_problem or (idle_declared and not handoff_fresh):
            block("Otto loop: you declared your queue exhausted, and the declaration was not accepted: %s. Correct %s "
                  "(plain JSON) and rewrite the handoff, then end the turn. Do not invent work." % (
                      idle_problem or "the handoff file was not rewritten during this session", IDLE))
        block("Otto loop: context is at ~%.0f%% (below the %.0f%% work threshold). Do NOT end the turn. Pull the next "
              "unblocked item from BACKLOG.md / the brief and keep working. Anything needing the DIRECTOR goes to the FOR THE DIRECTOR "
              "list; it does not stop you. ONLY if every approved item in your scope is done, decided or blocked: follow "
              "IF YOUR APPROVED QUEUE IS EXHAUSTED in your prompt (declare it in QUEUE_IDLE.json, rewrite the handoff); "
              "never invent work to fill the window." % (pct, WORK_PCT))
    if not handoff_fresh:
        record_block()
        block("Otto loop: context is at ~%.0f%% (past the %.0f%% work threshold). Before the turn can end: (1) run "
              "your category's own verification pass (bash Tools/otto_verify.sh at minimum; add a soak/stills pass "
              "only if your category's own prompt names one) and fix what it finds; (2) REWRITE %s with the current "
              "state, what is verified, what is broken/placeholder, what waits on the DIRECTOR, and the next items; "
              "(3) take the 'git' lock, commit, release it; (4) send the DIRECTOR the report and key evidence. Then end "
              "the turn." % (pct, WORK_PCT, HANDOFF))
    allow()


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        sys.exit(0)
