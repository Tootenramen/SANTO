"""otto_live.py - a readable live view of a headless Otto session. 2026-09-25.

Two modes:
  python Tools/otto_live.py --tail <transcripts-dir> <LIVE.md> [--after <epoch>] [--session-id <uuid>]
      Watches a session transcript (.jsonl) in <transcripts-dir> and appends one human line per assistant message /
      tool call / tool result to LIVE.md AS THE SESSION WRITES IT. This is the mode the loop uses: piping `claude -p`
      output only arrives when the process exits. Stops 60 s after a "result" line or when the transcript stops
      growing for 30 minutes.
      With --session-id, watches exactly <transcripts-dir>/<uuid>.jsonl (waiting for it to appear) - REQUIRED when
      more than one Otto worker can be writing transcripts into the same directory at once (2026-09-28, sec61):
      picking "the newest" is ambiguous the instant two workers start close together, and can silently tail the
      wrong session, or the same session twice, while missing another entirely. Without --session-id (the single-
      loop case, unambiguous), it falls back to the original "newest transcript created after --after" behaviour.
  <stream-json on stdin> python Tools/otto_live.py <log>
      The old pipe mode (kept for the pipe test).
Never raises on a bad line: it is written as-is (truncated)."""
import glob, json, os, sys, time

def fmt(ev, w, state):
    t = ev.get("type")
    sid = ev.get("sessionId") or ev.get("session_id")
    if sid and not state.get("sid"):
        state["sid"] = sid
        w("SESSION %s  (reopen: claude --resume %s)" % (sid, sid))
    msg = ev.get("message") or {}
    content = msg.get("content") if isinstance(msg, dict) else None
    if t == "assistant" and isinstance(content, list):
        for c in content:
            if c.get("type") == "text" and c.get("text", "").strip():
                w("OTTO: " + c["text"].strip().replace("\n", " ")[:600])
            elif c.get("type") == "tool_use":
                inp = c.get("input", {}) or {}
                desc = inp.get("description") or inp.get("command") or inp.get("file_path") or inp.get("prompt") or inp.get("pattern") or ""
                w("TOOL %s: %s" % (c.get("name"), str(desc).replace("\n", " ")[:200]))
    elif t == "user" and isinstance(content, list):
        for c in content:
            if c.get("type") == "tool_result":
                body = c.get("content")
                if isinstance(body, list):
                    body = " ".join(x.get("text", "") for x in body if isinstance(x, dict))
                w("  -> " + str(body).replace("\n", " ")[:220])
    elif t == "result":
        w("RESULT (%s, %s turns): %s" % (ev.get("subtype"), ev.get("num_turns"), str(ev.get("result", ""))[:600]))
        return True
    return False

def writer(out_path):
    os.makedirs(os.path.dirname(out_path) or ".", exist_ok=True)
    def w(line):
        stamp = time.strftime("%H:%M:%S")
        with open(out_path, "a", encoding="utf-8") as f:
            f.write("[%s] %s\n" % (stamp, line))
        print("[%s] %s" % (stamp, line), flush=True)
    return w

def tail(tdir, out_path, after, session_id=None):
    w = writer(out_path)
    path = None
    if session_id:
        want = os.path.join(tdir, session_id + ".jsonl")
        while not os.path.exists(want):
            time.sleep(1)
        path = want
    while not path:
        cands = [p for p in glob.glob(os.path.join(tdir, "*.jsonl")) if os.path.getmtime(p) >= after]
        if cands:
            path = max(cands, key=os.path.getmtime)
        else:
            time.sleep(2)
    w("watching transcript %s" % os.path.basename(path))
    state, pos, idle, done_at = {}, 0, 0.0, None
    while True:
        try:
            with open(path, "r", encoding="utf-8", errors="replace") as f:
                f.seek(pos)
                chunk = f.read()
                pos = f.tell()
        except Exception:
            chunk = ""
        if chunk:
            idle = 0.0
            for raw in chunk.splitlines():
                raw = raw.strip().lstrip("\ufeff")
                if not raw:
                    continue
                try:
                    ev = json.loads(raw)
                except Exception:
                    continue
                if fmt(ev, w, state):
                    done_at = time.time()
        else:
            idle += 2.0
        if done_at and time.time() - done_at > 60:
            w("(session finished)"); break
        if idle > 1800:
            w("(transcript idle 30 min - live view stopping)"); break
        time.sleep(2)

if __name__ == "__main__":
    try:
        if len(sys.argv) >= 4 and sys.argv[1] == "--tail":
            after = float(sys.argv[sys.argv.index("--after") + 1]) if "--after" in sys.argv else time.time() - 5
            sid = sys.argv[sys.argv.index("--session-id") + 1] if "--session-id" in sys.argv else None
            tail(sys.argv[2], sys.argv[3], after, sid)
        else:
            w = writer(sys.argv[1] if len(sys.argv) > 1 else "Saved/otto_sessions/LIVE.md")
            state = {}
            for raw in sys.stdin:
                raw = raw.strip().lstrip("\ufeff")
                if not raw:
                    continue
                try:
                    fmt(json.loads(raw), w, state)
                except Exception:
                    w(raw[:300])
    except KeyboardInterrupt:
        pass
    except Exception as ex:
        print("otto_live error: %s" % ex)
