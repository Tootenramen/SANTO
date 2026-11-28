#!/usr/bin/env python
"""otto_subagent_hook.py - keeps every delegation on the record. 2026-09-28. VIBE_CODEX.md sec62.

Registered for SubagentStart and SubagentStop. A subagent a worker starts is tracked work, not a side channel:
  Saved/otto_sessions/<category>/subagents.json   who is running right now (the guard reads this for its limit)
  Saved/otto_sessions/<category>/SUBAGENTS.md     one line per start and per finish, with the duration

It never blocks anything. In particular it does NOT apply the parent's 80% rule to a subagent: that rule measures
the worker session's own context window, and a short investigation has no business being held open until the
parent's window fills. Verified 2026-09-28 on CLI 2.1.283: a subagent finishing fires SubagentStop, never Stop,
so Tools/otto_stop_hook.py (registered under Stop only) does not run for subagents.

Active only when OTTO_LOOP=1 and OTTO_CATEGORY is set. Always exits 0.
"""
import json
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if os.environ.get("OTTO_GUARD_ROOT"):
    ROOT = os.path.abspath(os.environ["OTTO_GUARD_ROOT"])
CATEGORY = os.environ.get("OTTO_CATEGORY", "")


def locked(path, fn):
    """Two subagents can start in the same second. A lock directory makes the read-modify-write atomic."""
    lock = path + ".lock"
    got = False
    for _ in range(60):
        try:
            os.mkdir(lock)
            got = True
            break
        except FileExistsError:
            try:
                if time.time() - os.path.getmtime(lock) > 10:      # a hook that died holding it
                    os.rmdir(lock)
            except Exception:
                pass
            time.sleep(0.05)
        except Exception:
            break
    try:
        fn()
    finally:
        if got:
            try:
                os.rmdir(lock)
            except Exception:
                pass


def main():
    if os.environ.get("OTTO_LOOP") != "1" or not CATEGORY:
        return
    p = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
    event = p.get("hook_event_name") or ""
    aid = p.get("agent_id") or ""
    if event not in ("SubagentStart", "SubagentStop") or not aid:
        return
    d = os.path.join(ROOT, "Saved", "otto_sessions", CATEGORY)
    os.makedirs(d, exist_ok=True)
    state_path = os.path.join(d, "subagents.json")
    now = time.time()
    line = []

    def update():
        try:
            with open(state_path, encoding="utf-8") as f:
                st = json.load(f)
        except Exception:
            st = {}
        if st.get("session") != p.get("session_id"):
            # a new worker session: whatever the last one left behind is not running any more
            st = {"session": p.get("session_id"), "active": {}, "started": 0, "finished": 0}
        st.setdefault("active", {})
        if event == "SubagentStart":
            st["active"][aid] = {"type": p.get("agent_type"), "started": now}
            st["started"] = int(st.get("started", 0)) + 1
            line.append("- %s  START   %s  %s  (now running: %d)" % (time.strftime("%Y-%m-%d %H:%M:%S"), p.get("agent_type"), aid, len(st["active"])))
        else:
            a = st["active"].pop(aid, None)
            st["finished"] = int(st.get("finished", 0)) + 1
            secs = int(now - a["started"]) if a else -1
            last = str(p.get("last_assistant_message") or "").replace("\n", " ")[:160]
            line.append("- %s  FINISH  %s  %s  %ss  transcript %s  | %s" % (
                time.strftime("%Y-%m-%d %H:%M:%S"), p.get("agent_type"), aid, secs, p.get("agent_transcript_path") or "?", last))
        st["updated"] = time.strftime("%Y-%m-%d %H:%M:%S")
        tmp = state_path + ".%d.tmp" % os.getpid()
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(st, f)
        os.replace(tmp, state_path)

    locked(state_path, update)
    if event == "SubagentStart":
        ppath = os.path.join(ROOT, "Saved", "otto_orchestrator", "delegation", CATEGORY + ".pending.json")

        def use_grant():
            try:
                with open(ppath, encoding="utf-8") as f:
                    pend = json.load(f)
            except Exception:
                return
            g = sorted(pend.get("granted") or [])
            if pend.get("session") == p.get("session_id") and g:
                pend["granted"] = g[1:]
                with open(ppath + ".tmp", "w", encoding="utf-8") as f:
                    json.dump(pend, f)
                os.replace(ppath + ".tmp", ppath)

        if os.path.exists(ppath):
            locked(ppath, use_grant)
    if line:
        with open(os.path.join(d, "SUBAGENTS.md"), "a", encoding="utf-8") as f:
            f.write(line[0] + "\n")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
    sys.exit(0)
