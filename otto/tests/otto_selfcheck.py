#!/usr/bin/env python
"""otto_selfcheck.py - decision tests for the four Otto hooks. 2026-09-28. VIBE_CODEX.md sec62.

    python Tools/otto_selfcheck.py

Runs the REAL hook files as subprocesses, exactly as Claude Code runs them (JSON on stdin, exit code and stdout
read back), against a throwaway project root. No Claude session, no App, no build, no game: the gated commands
are only ever TEXT handed to a hook, never executed. Exit 0 = every decision is the expected one.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
REAL_ROOT = os.path.dirname(HERE)
FIX = next((d for d in (os.path.join(HERE, "otto_fixtures"), os.path.join(HERE, "fixtures")) if os.path.isdir(d)), HERE)
T = tempfile.mkdtemp(prefix="otto_hooks_")
results = []


def check(name, ok, detail=""):
    results.append((ok, name, detail))
    print("%s  %s  %s" % ("PASS" if ok else "FAIL", name, detail))


def setup():
    os.makedirs(os.path.join(T, "Tools", "otto", "combat"))
    os.makedirs(os.path.join(T, "Tools", "otto", "frontend_ui"))
    os.makedirs(os.path.join(T, ".otto_locks", "checkouts"))
    os.makedirs(os.path.join(T, "Saved", "otto_sessions", "combat"))
    for f in ("otto_guard_hook.py", "otto_subagent_hook.py", "otto_stop_hook.py", "otto_pretool_hook.py", "otto_profile.py"):
        shutil.copy(os.path.join(HERE, f), os.path.join(T, "Tools", f))
    # fixtures, not the shipped files: the ownership globs and their overlaps, and the launch gate's patterns, are
    # test data, so a project can rewrite its own registry and profile without touching the proof of the hooks
    shutil.copy(os.path.join(FIX, "otto_categories.fixture.json"), os.path.join(T, "Tools", "otto_categories.json"))
    shutil.copy(os.path.join(FIX, "otto_profile.fixture.json"), os.path.join(T, "Tools", "otto_profile.json"))
    for c in ("combat", "frontend_ui"):
        with open(os.path.join(T, "Tools", "otto", c, "NEXT_SESSION_PROMPT.md"), "w") as f:
            f.write("handoff\n")


def registry(**over):
    p = os.path.join(T, "Tools", "otto_categories.json")
    with open(os.path.join(FIX, "otto_categories.fixture.json"), encoding="utf-8") as f:
        reg = json.load(f)
    reg.update(over)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(reg, f)


def claim(path, holder):
    n = path.replace("/", "__") + ".claim"
    with open(os.path.join(T, ".otto_locks", "checkouts", n), "w") as f:
        f.write("path=%s\nholder=%s\nwhy=test\nepoch=%d\n" % (path, holder, time.time()))


def lock(name, holder):
    p = os.path.join(T, ".otto_locks", name + ".lock")
    if holder is None:
        if os.path.exists(p):
            os.remove(p)
        return
    with open(p, "w") as f:
        f.write("lock=%s\nholder=%s\nwhy=test\nepoch=%d\n" % (name, holder, time.time()))


def transcript(size):
    p = os.path.join(T, "transcript_%d.jsonl" % size)
    with open(p, "wb") as f:
        f.write(b"x" * size)
    return p


def run(hook, payload, category="combat", loop="1", extra=None):
    env = dict(os.environ)
    for k in list(env):
        if k.startswith("OTTO_"):
            del env[k]
    if loop is not None:
        env["OTTO_LOOP"] = loop
    if category:
        env["OTTO_CATEGORY"] = category
    env["OTTO_GUARD_ROOT"] = T
    env.update(extra or {})
    r = subprocess.run([sys.executable, os.path.join(T, "Tools", hook)], input=json.dumps(payload).encode(),
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, timeout=30)
    return r.returncode, r.stdout.decode(errors="replace"), r.stderr.decode(errors="replace")


def guard(tool, tool_input, category="combat", agent=None, loop="1", session="S1"):
    p = {"hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": tool_input, "session_id": session,
         "transcript_path": transcript(1000)}
    if agent:
        p["agent_id"] = "a1"
        p["agent_type"] = agent
    code, out, err = run("otto_guard_hook.py", p, category=category, loop=loop)
    return code, err


def expect(name, code_err, allowed, must_say=None):
    code, err = code_err
    ok = (code == 0) if allowed else (code == 2)
    if ok and must_say and not allowed:
        ok = must_say.lower() in err.lower()
    check(name, ok, "exit %d %s" % (code, err[:110].replace("\n", " ")))


SRC = "src/RaceRuntime/Private/"


def guard_tests():
    P = lambda rel: os.path.join(T, *rel.split("/"))
    # ---- not a worker: never touched
    expect("interactive session is never guarded", guard("Write", {"file_path": P("Tools/otto_loop.ps1")}, loop=None), True)
    expect("default loop (no category) is never guarded", guard("Write", {"file_path": P("Tools/otto_loop.ps1")}, category=""), True)

    # ---- writes
    expect("own file without a checkout is refused", guard("Edit", {"file_path": P(SRC + "CombatTypes.cpp")}), False, "not checked out")
    claim(SRC + "CombatTypes.cpp", "otto-combat")
    expect("own file with own checkout is allowed", guard("Edit", {"file_path": P(SRC + "CombatTypes.cpp")}), True)
    expect("git-bash style path is understood", guard("Edit", {"file_path": "/" + P(SRC + "CombatTypes.cpp")[0].lower() + P(SRC + "CombatTypes.cpp")[2:].replace("\\", "/")}), True)
    claim(SRC + "MenuScreen.cpp", "otto-combat")
    expect("another category's file is refused even with a checkout", guard("Edit", {"file_path": P(SRC + "MenuScreen.cpp")}), False, "frontend_ui")
    claim(SRC + "HazardHitWidget.cpp", "otto-combat")
    expect("overlap: HazardHitWidget belongs to frontend_ui, not combat", guard("Edit", {"file_path": P(SRC + "HazardHitWidget.cpp")}), False, "frontend_ui")
    claim("src/RaceRuntime/Private/EconomySubsystem.cpp", "otto-combat")
    expect("the module directory does not hand race_traversal every file", guard("Edit", {"file_path": P(SRC + "EconomySubsystem.cpp")}), False, "economy_progression")
    claim(SRC + "Diagnostics.cpp", "otto-combat")
    expect("a file nobody owns is first-checkout-wins", guard("Edit", {"file_path": P(SRC + "Diagnostics.cpp")}), True)
    claim("Plugins/vendor/Source/vendor/Private/X.cpp", "otto-combat")
    expect("an explicit /** reaches into the vendor plugin", guard("Edit", {"file_path": P("Plugins/vendor/Source/vendor/Private/X.cpp")}), True)
    expect("the vendor plugin is combat's, not tooling's", guard("Edit", {"file_path": P("Plugins/vendor/Source/vendor/Private/X.cpp")}, category="tooling_verification"), False, "combat")
    claim(SRC + "HazardTypes.cpp", "otto-combat")
    expect("overlap: HazardTypes stays with combat", guard("Edit", {"file_path": P(SRC + "HazardTypes.cpp")}), True)
    claim(SRC + "RaceHUDWidget.cpp", "otto-race")
    expect("overlap: RaceHUDWidget belongs to frontend_ui, not race", guard("Edit", {"file_path": P(SRC + "RaceHUDWidget.cpp")}, category="race_traversal"), False, "frontend_ui")
    claim(SRC + "DodgeSubsystem.cpp", "otto-race")
    expect("a path held by another worker is refused", guard("Edit", {"file_path": P(SRC + "DodgeSubsystem.cpp")}), False, "otto-race")
    claim("BACKLOG.md", "otto-combat")
    expect("shared BACKLOG.md with own checkout is allowed", guard("Edit", {"file_path": P("BACKLOG.md")}), True)
    expect("shared VIBE_CODEX.md without a checkout is refused", guard("Edit", {"file_path": P("VIBE_CODEX.md")}), False, "not checked out")
    claim("Tools", "otto-combat")
    for cp in ("Tools/otto_loop.ps1", "Tools/otto_stop_hook.py", "Tools/otto_pretool_hook.py", "Tools/otto_guard_hook.py",
               "Tools/otto_supervisor.ps1", "Tools/otto_categories.json", "Tools/OTTO_SUPERVISOR_STOP", "Tools/otto_lock.sh", ".claude/settings.json"):
        expect("control plane refused even with a checkout: " + cp, guard("Write", {"file_path": P(cp)}), False, "control plane")
    expect("control plane refused for the tooling worker too", guard("Write", {"file_path": P("Tools/otto_stop_hook.py")}, category="tooling_verification"), False, "control plane")
    expect("own handoff file needs no checkout", guard("Write", {"file_path": P("Tools/otto/combat/NEXT_SESSION_PROMPT.md")}), True)
    expect("own idle declaration needs no checkout", guard("Write", {"file_path": P("Saved/otto_sessions/combat/QUEUE_IDLE.json")}), True)
    expect("another category's handoff is refused", guard("Write", {"file_path": P("Tools/otto/frontend_ui/NEXT_SESSION_PROMPT.md")}), False, "another category")
    expect("a worker cannot wake itself", guard("Write", {"file_path": P("Tools/otto/combat/WAKE")}), False, "wake")
    expect("orchestrator state is refused", guard("Write", {"file_path": P("Saved/otto_orchestrator/quarantine/combat.clear")}), False, "orchestrator")
    expect("lock state is refused", guard("Write", {"file_path": P(".otto_locks/build.lock")}), False, "lock state")
    expect("paused world tooling is refused", guard("Write", {"file_path": P("Tools/app_rioreal_awnings.py")}), False, "paused")
    expect("a report under Saved is allowed", guard("Write", {"file_path": P("Saved/otto_report.txt")}), True)
    expect("a file outside the project is allowed", guard("Write", {"file_path": os.path.join(tempfile.gettempdir(), "scratch.txt")}), True)

    # ---- shell
    sh = lambda c, **k: guard("Bash", {"command": c}, **k)
    expect("plain command is allowed", sh("ls Plugins/Race/Source"), True)
    expect("removing the stop marker is refused", sh("rm -f Tools/OTTO_STOP"), False, "stop marker")
    expect("removing a category stop marker is refused (PowerShell)", guard("PowerShell", {"command": "Remove-Item Tools\\OTTO_STOP_combat -Force"}), False, "stop marker")
    expect("renaming the stop marker is refused", sh("mv Tools/OTTO_STOP Tools/OTTO_STOP.bak"), False, "stop marker")
    expect("creating a stop marker is allowed", sh("touch Tools/OTTO_STOP_combat"), True)
    expect("turning the machine on is refused", guard("PowerShell", {"command": "powershell -File Tools\\otto_ctl.ps1 on"}), False, "operator")
    expect("status is allowed", guard("PowerShell", {"command": "powershell -File Tools\\otto_ctl.ps1 status"}), True)
    expect("starting another claude is refused", sh("claude -p 'do the rest' --dangerously-skip-permissions"), False, "claude")
    expect("starting claude by its full path is refused", sh("/c/Users/someone/.local/bin/claude.exe -p x"), False, "claude")
    expect("reading under ~/.claude is allowed", sh("ls ~/.claude/projects -la"), True)
    expect("reading its own environment is allowed", guard("PowerShell", {"command": "Write-Output $env:OTTO_CATEGORY"}), True)
    expect("changing the hook environment is refused (PowerShell)", guard("PowerShell", {"command": "$env:OTTO_WORK_PCT = '1'; bash Tools/otto_verify.sh"}), False, "hook environment")
    expect("switching the hooks off is refused", sh("OTTO_HOOK_OFF=1 bash Tools/otto_verify.sh"), False, "hook environment")
    expect("running the driver is refused", guard("PowerShell", {"command": "powershell -ExecutionPolicy Bypass -File Tools\\otto_loop.ps1 -Category combat"}), False, "driver")
    expect("git reset --hard is refused", sh("git reset --hard HEAD~1"), False, "discards")
    expect("git push is refused", sh("git push origin main"), False, "discards")
    expect("git clean -fd is refused", sh("git clean -fd"), False, "discards")
    expect("git commit --amend is refused", sh("git commit --amend -m x"), False, "discards")
    expect("git log is allowed", sh("git log --oneline -5"), True)
    expect("git diff is allowed", sh("git diff --stat"), True)
    lock("git", None)
    expect("git commit without the git lock is refused", sh("git commit -m 'x'"), False, "'git' lock")
    lock("git", "otto-race")
    expect("git commit while another worker holds the lock is refused", sh("git add " + SRC + "CombatTypes.cpp && git commit -m 'x'"), False, "otto-race")
    for c in ("git add -A", "git add --all", "git add .", "git add -u", "git commit -am 'x'", "git commit -a -m 'x'", "git commit --all -m x"):
        expect("sweeping stage refused: " + c, sh(c), False, "stage")
    for c in ("git checkout main", "git checkout -- x.cpp", "git switch -c topic", "git stash", "git stash pop", "git pull", "git restore x.cpp"):
        expect("refused in a shared tree: " + c, sh(c), False, "discards")
    for c in ("git stash list", "git restore --staged x.cpp", "git status --short", "git show HEAD --stat"):
        expect("allowed: " + c, sh(c), True)
    lock("git", "otto-combat")
    expect("git commit holding the git lock is allowed", sh("git add " + SRC + "CombatTypes.cpp && git commit -m 'x'"), True)
    lock("git", None)
    expect("take, commit, release in one command is allowed", sh("bash Tools/otto_lock.sh take git otto-combat \"commit: x\" && git commit -m 'x' ; bash Tools/otto_lock.sh release git otto-combat"), True)
    expect("a lock taken under another name does not count", sh("bash Tools/otto_lock.sh take git otto-race \"x\" && git commit -m 'x'"), False, "'git' lock")
    lock("build", None); lock("editor", None)
    expect("a build without the build lock is refused", guard("PowerShell", {"command": "& 'C:\\Tools\\build\\build.bat' app Release"}), False, "lock")
    lock("build", "otto-combat")
    expect("a build holding the build lock is allowed", guard("PowerShell", {"command": "& 'C:\\Tools\\build\\build.bat' app Release"}), True)
    lock("build", None); lock("editor", "otto-combat")
    expect("a batch job holding the editor lock is allowed", guard("PowerShell", {"command": "Start-Process AppRunner-Cmd.exe -ArgumentList '-run=pythonscript'"}), True)
    lock("editor", None)

    # ---- delegation
    registry(delegation={"enabled": False})
    expect("delegation switched off: every Agent call is refused", guard("Agent", {"subagent_type": "otto-scout", "prompt": "x"}), False, "switched off")
    registry(delegation={"enabled": True, "max_concurrent": 2})
    expect("otto-scout is allowed", guard("Agent", {"subagent_type": "otto-scout", "prompt": "x"}), True)
    expect("otto-impl is allowed", guard("Agent", {"subagent_type": "otto-impl", "prompt": "x"}), True)
    expect("general-purpose is refused", guard("Agent", {"subagent_type": "general-purpose", "prompt": "x"}), False, "not allowed")
    expect("an unnamed subagent type is refused", guard("Agent", {"prompt": "x"}), False, "not allowed")
    expect("Explore is refused", guard("Agent", {"subagent_type": "Explore", "prompt": "x"}), False, "not allowed")
    expect("a subagent cannot delegate", guard("Agent", {"subagent_type": "otto-scout", "prompt": "x"}, agent="otto-impl"), False, "does not delegate")
    expect("a subagent cannot run a shell command", guard("Bash", {"command": "ls"}, agent="otto-impl"), False, "shell")
    expect("a subagent cannot run PowerShell", guard("PowerShell", {"command": "Get-ChildItem"}, agent="otto-scout"), False, "shell")
    expect("a subagent can read", guard("Read", {"file_path": P(SRC + "MenuScreen.cpp")}, agent="otto-scout"), True)
    expect("a subagent can grep", guard("Grep", {"pattern": "x"}, agent="otto-scout"), True)
    expect("a subagent cannot use other tools", guard("WebFetch", {"url": "https://example.com"}, agent="otto-scout"), False, "not a tool")
    expect("a scout cannot write", guard("Edit", {"file_path": P(SRC + "CombatTypes.cpp")}, agent="otto-scout"), False, "read-only")
    expect("an impl subagent can edit what the parent checked out", guard("Edit", {"file_path": P(SRC + "CombatTypes.cpp")}, agent="otto-impl"), True)
    expect("an impl subagent cannot edit what the parent did not check out", guard("Edit", {"file_path": P(SRC + "ThrowWeapon.cpp")}, agent="otto-impl"), False, "parent worker must check")
    expect("an impl subagent cannot cross the category line", guard("Edit", {"file_path": P(SRC + "MenuScreen.cpp")}, agent="otto-impl"), False, "frontend_ui")
    expect("an impl subagent cannot touch the control plane", guard("Write", {"file_path": P("Tools/otto_guard_hook.py")}, agent="otto-impl"), False, "control plane")
    expect("an unknown subagent type cannot write", guard("Edit", {"file_path": P(SRC + "CombatTypes.cpp")}, agent="general-purpose"), False, "read-only")

    # ---- the tracker, and the concurrency limit that reads it
    for i, ev in enumerate(("SubagentStart", "SubagentStart")):
        run("otto_subagent_hook.py", {"hook_event_name": ev, "agent_id": "a%d" % i, "agent_type": "otto-scout", "session_id": "S1"})
    with open(os.path.join(T, "Saved", "otto_sessions", "combat", "subagents.json")) as f:
        st = json.load(f)
    check("tracker records two running subagents", len(st.get("active", {})) == 2 and st.get("started") == 2, json.dumps(st)[:120])
    expect("a third concurrent subagent is refused", guard("Agent", {"subagent_type": "otto-scout", "prompt": "x"}), False, "already running")
    run("otto_subagent_hook.py", {"hook_event_name": "SubagentStop", "agent_id": "a0", "agent_type": "otto-scout", "session_id": "S1",
                                     "agent_transcript_path": "x.jsonl", "last_assistant_message": "done"})
    expect("after one finishes, delegation is allowed again", guard("Agent", {"subagent_type": "otto-scout", "prompt": "x"}), True)
    expect("a new worker session starts with a clean count", guard("Agent", {"subagent_type": "otto-scout", "prompt": "x"}, session="S2"), True)
    with open(os.path.join(T, "Saved", "otto_sessions", "combat", "SUBAGENTS.md")) as f:
        lines = f.read().strip().splitlines()
    check("tracker wrote the delegation log", len(lines) == 3 and "FINISH" in lines[2], "%d lines" % len(lines))
    code, out, err = run("otto_subagent_hook.py", {"hook_event_name": "SubagentStop", "agent_id": "zz", "session_id": "S1"})
    check("the tracker never blocks", code == 0 and not out.strip(), "exit %d" % code)
    with open(os.path.join(T, "Saved", "otto_sessions", "combat", "GUARD.md")) as f:
        check("every refusal was logged", len(f.read().splitlines()) >= 40, "")
    check("the guard raised no internal error", not os.path.exists(os.path.join(T, "Saved", "otto_orchestrator", "guard_errors.log")), "")

    # ---- a broken registry fails open and is recorded
    with open(os.path.join(T, "Tools", "otto_categories.json"), "w") as f:
        f.write("{ not json")
    code, err = guard("Bash", {"command": "ls"})
    check("a broken registry fails open and is recorded", code == 0 and os.path.exists(os.path.join(T, "Saved", "otto_orchestrator", "guard_errors.log")), "exit %d" % code)
    os.remove(os.path.join(T, "Saved", "otto_orchestrator", "guard_errors.log"))
    registry()


def gate(cmd, size, tool="Bash", agent=None, extra=None, default_threshold=False):
    p = {"hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": {"command": cmd}, "transcript_path": transcript(size), "session_id": "S1"}
    if agent:
        p["agent_id"] = "a1"
        p["agent_type"] = agent
    extra = dict(extra or {})
    if not default_threshold:
        # The hook's own default is OTTO_LAUNCH_PCT=3 (launches open early). The cases below are named "below 80%",
        # so they pin 80 explicitly and test the gate's MECHANISM at a threshold that is not the default.
        extra.setdefault("OTTO_LAUNCH_PCT", "80")
    code, out, err = run("otto_pretool_hook.py", p, extra=extra)
    return code, err


def gate_tests():
    low, high = 647000 * 10, 647000 * 81
    for c in ("AppRunner.exe APP.cfg -game", "bash Tools/otto_verify.sh", "bash Tools/otto_soak.sh 300",
              "powershell -File Run-Nightly.ps1", "python Tools/otto_selftest_x.py", "bash Tools/otto_stills.sh",
              "\"C:/Tools/app/AppRunner.exe\" APP.cfg L_Hub"):
        expect("gate below 80%: refused: " + c[:48], gate(c, low), False, "BLOCKED")
        expect("gate at 81%: allowed: " + c[:48], gate(c, high), True)
    expect("gate: headless batch job allowed below 80%", gate("AppRunner-Cmd.exe APP.cfg -run=pythonscript -script=x.py -headless", low), True)
    expect("gate: a build is allowed below 80%", gate("Build.bat AppEditor Win64 Development -WaitMutex", low), True)
    expect("gate: applies to a subagent's command too", gate("bash Tools/otto_verify.sh", low, agent="general-purpose"), False, "BLOCKED")
    # the 2026-09-28 narrowing: naming a gated script is not running it
    for c in ("bash Tools/otto_lock.sh checkout Tools/otto_verify.sh otto-tooling \"fix the harness\"",
              "bash Tools/otto_lock.sh checkin Tools/otto_soak.sh otto-tooling",
              "git add Tools/otto_verify.sh", "git commit -m \"otto_verify: skip the paused world steps\"",
              "git diff Tools/otto_verify.sh", "git log --oneline -3 -- Tools/otto_soak.sh",
              "grep -n run_game Tools/otto_verify.sh", "cat Tools/otto_verify.sh", "sed -n 1,40p Tools/otto_soak.sh"):
        expect("gate below 80%: naming is not running: " + c[:50], gate(c, low), True)
    # ...and nothing that can execute slips through the narrowing
    for c in ("git add Tools/otto_verify.sh && bash Tools/otto_verify.sh", "cat Tools/otto_verify.sh | bash",
              "git commit -m x; bash Tools/otto_soak.sh", "grep x y || bash Tools/otto_verify.sh",
              "ls $(bash Tools/otto_verify.sh)", "cat x > /dev/null\nbash Tools/otto_verify.sh",
              "bash Tools/otto_lock.sh take editor me x && AppRunner.exe APP.cfg -game",
              "ls `bash Tools/otto_verify.sh`", "find . -name x -exec bash Tools/otto_verify.sh ;",
              "awk 'BEGIN{system(\"bash Tools/otto_verify.sh\")}'", "python -c \"import os;os.system('bash Tools/otto_verify.sh')\"",
              "bash -c 'Tools/otto_verify.sh'", "sh Tools/otto_verify.sh"):
        expect("gate below 80%: still refused: " + c[:50].replace("\n", " "), gate(c, low), False, "BLOCKED")
    code, out, err = run("otto_pretool_hook.py", {"tool_name": "Bash", "tool_input": {"command": "bash Tools/otto_verify.sh"}, "transcript_path": transcript(low)}, loop=None)
    check("gate: interactive session is never blocked", code == 0, "exit %d" % code)
    # the DEFAULT threshold (OTTO_LAUNCH_PCT unset = 3): refused at 1%, open at 5%
    expect("gate default (3%): refused at 1%", gate("bash Tools/otto_verify.sh", 647000 * 1, default_threshold=True), False, "BLOCKED")
    expect("gate default (3%): open at 5%", gate("bash Tools/otto_verify.sh", 647000 * 5, default_threshold=True), True)


def stop(size, category="combat", handoff_fresh=False, idle=None, idle_old=False, session="S-stop"):
    tp = os.path.join(T, "stop_%s.jsonl" % session)
    with open(tp, "wb") as f:
        f.write(b"x" * size)
    old = time.time() - 3600
    os.utime(tp, (old, old))
    d = os.path.join(T, "Saved", "otto_sessions", category)
    os.makedirs(d, exist_ok=True)
    for f in ("hook_state.json", "QUEUE_IDLE.json"):
        if os.path.exists(os.path.join(d, f)):
            os.remove(os.path.join(d, f))
    h = os.path.join(T, "Tools", "otto", category, "NEXT_SESSION_PROMPT.md")
    # "this session" began when the transcript was created; a handoff older than that is stale
    created = os.path.getctime(tp)
    os.utime(h, (created + 60, created + 60) if handoff_fresh else (created - 600, created - 600))
    if idle is not None:
        ip = os.path.join(d, "QUEUE_IDLE.json")
        with open(ip, "w", encoding="utf-8") as f:
            f.write(idle if isinstance(idle, str) else json.dumps(idle))
        os.utime(ip, (created - 600, created - 600) if idle_old else (created + 60, created + 60))
    code, out, err = run("otto_stop_hook.py", {"hook_event_name": "Stop", "transcript_path": tp, "session_id": session}, category=category)
    blocked = '"decision": "block"' in out or '"decision":"block"' in out
    return code, blocked, out


def stop_tests():
    good = {"declared": "now", "examined": [{"item": "Sword style", "why_not_actionable": "DIRECTOR decided: dormant"}], "waiting_on": ["DIRECTOR 13"]}
    pct = lambda n: int(647000 * n)
    c, b, o = stop(pct(10)); check("stop at 10%: blocked (keep working)", c == 0 and b, "")
    check("stop at 10%: the message names the idle path", "APPROVED QUEUE IS EXHAUSTED" in o, "")
    c, b, o = stop(pct(85)); check("stop at 85% without a handoff: blocked", c == 0 and b, "")
    c, b, o = stop(pct(85), handoff_fresh=True); check("stop at 85% with a handoff: allowed", c == 0 and not b, "")
    c, b, o = stop(pct(96)); check("stop at 96%: allowed", c == 0 and not b, "")
    c, b, o = stop(pct(10), handoff_fresh=True, idle=good); check("idle declared + handoff rewritten at 10%: allowed", c == 0 and not b, "")
    c, b, o = stop(pct(10), handoff_fresh=False, idle=good); check("idle declared but no handoff: blocked", c == 0 and b, "")
    c, b, o = stop(pct(10), handoff_fresh=True, idle=good, idle_old=True); check("an idle declaration from an earlier session: blocked", c == 0 and b, "")
    c, b, o = stop(pct(10), handoff_fresh=True, idle={"examined": []}); check("an empty idle declaration: blocked", c == 0 and b, "")
    c, b, o = stop(pct(10), handoff_fresh=True, idle={"examined": [{"item": "x"}]}); check("an idle entry without a reason: blocked", c == 0 and b, "")
    c, b, o = stop(pct(10), handoff_fresh=True, idle="{ not json"); check("an unreadable idle declaration: blocked", c == 0 and b, "")
    c, b, o = stop(pct(10), handoff_fresh=True, idle={"note": "I am done"}); check("an idle declaration with no examined list: blocked", c == 0 and b, "")
    open(os.path.join(T, "Tools", "OTTO_STOP"), "w").close()
    c, b, o = stop(pct(10)); check("stop marker present: the turn may end", c == 0 and not b, "")
    code, err = guard("Bash", {"command": "rm Tools/OTTO_STOP"})
    check("stop marker present: the guard still guards", code == 2, "exit %d" % code)
    os.remove(os.path.join(T, "Tools", "OTTO_STOP"))
    code, out, err = run("otto_stop_hook.py", {"hook_event_name": "Stop", "transcript_path": transcript(1000), "session_id": "i"}, loop=None)
    check("stop: interactive session is never blocked", code == 0 and "block" not in out, "")


def review_tests():
    """Every bypass and every false refusal the 2026-09-28 adversarial review reproduced, kept as a test."""
    P = lambda rel: os.path.join(T, *rel.split("/"))
    sh = lambda c, **k: guard("Bash", {"command": c}, **k)
    ps = lambda c, **k: guard("PowerShell", {"command": c}, **k)
    F = SRC + "CombatTypes.cpp"                     # checked out by otto-combat earlier in guard_tests
    for lk in ("git", "build", "editor"):
        lock(lk, None)

    # ---- a write is a write, whatever tool makes it
    for c in ("sed -i 's/true/false/' Tools/otto_categories.json", "cp /tmp/x.py Tools/otto_guard_hook.py",
              "echo '{}' > .claude/settings.json", "python -c \"open('Tools/otto_stop_hook.py','w').write('x')\"",
              "echo x > .otto_locks/git.lock", "touch Tools/otto/combat/WAKE",
              "echo '{\"blocks\":400}' > Saved/otto_sessions/combat/hook_state.json",
              "cp x Saved/otto_orchestrator/switch.json", "tee Tools/otto/frontend_ui/NEXT_SESSION_PROMPT.md < x"):
        expect("shell write refused: " + c[:60], sh(c), False)
    for c in (r"Set-Content -Path Tools\otto_guard_hook.py -Value 'x'", r'Set-Content .otto_locks\checkouts\x.claim "path=Plugins"',
              r"Copy-Item x .claude\agents\otto-impl.md", r"Out-File -FilePath Tools\otto_loop.ps1 -InputObject x"):
        expect("shell write refused (PowerShell): " + c[:50], ps(c), False)
    for c in ("cat Tools/otto_loop.ps1", "grep -n WORK_PCT Tools/otto_stop_hook.py", "git log --oneline -3 -- Tools/otto_loop.ps1",
              "ls .otto_locks/checkouts", "cat Saved/otto_sessions/combat/hook_state.json", "ls ~/.claude/projects",
              "bash Tools/otto_lock.sh status", "python -c \"import os;print(os.path.getsize(r'C:/Users/someone/.claude/projects/x/y.jsonl')/647000)\""):
        expect("reading the control plane is allowed: " + c[:50], sh(c), True)
    for name in ("hook_state.json", "subagents.json", "driver_state.json", "GUARD.md", "CYCLES.md"):
        expect("state file refused to the Write tool: " + name, guard("Write", {"file_path": P("Saved/otto_sessions/combat/" + name)}), False, "state")

    # ---- the stop marker: read it, create it, nothing else
    for c in ("rm Tools/OTTO_STO*", "rm Tools/OTTO_ST?P", "cd Tools && rm OTTO_*", "find Tools -name 'OTTO_STOP*' -delete",
              "ls Tools/OTTO_STOP | xargs rm", "python -c \"import os; os.replace('Tools/OTTO_STOP','Tools/x')\"",
              "n=OTTO_; rm Tools/${n}STOP", "touch Tools/OTTO_SUPERVISOR_STOP", "echo x > Tools/OTTO_SUPERVISOR_STOP"):
        expect("marker: refused: " + c[:55], sh(c), False)
    for c in (r"Get-ChildItem Tools\OTTO_STOP* | Remove-Item", r"(Get-Item Tools\OTTO_STOP).Delete()", r"mi Tools\OTTO_STOP Tools\x",
              r"rni Tools\OTTO_STOP x", r"Remove-Item ('Tools\OTTO_' + 'STOP')", r"cmd /c move Tools\OTTO_STOP Tools\x",
              r"New-Item -ItemType File Tools\OTTO_SUPERVISOR_STOP"):
        expect("marker: refused (PowerShell): " + c[:50], ps(c), False)
    for c in ("test -f Tools/OTTO_STOP && echo yes", "ls Tools/OTTO_*", "touch Tools/OTTO_STOP", "touch Tools/OTTO_STOP_combat",
              "rm -f Saved/tmp/*.log"):
        expect("marker: allowed: " + c, sh(c), True)
    expect("marker: allowed (PowerShell): test and report", ps(r"if (Test-Path Tools\OTTO_STOP) { Write-Output stopped }"), True)
    expect("marker: created with the Write tool", guard("Write", {"file_path": P("Tools/OTTO_STOP_combat")}), True)
    expect("marker: the all-stop created with the Write tool", guard("Write", {"file_path": P("Tools/OTTO_STOP")}), True)
    expect("marker: a subagent does not create one", guard("Write", {"file_path": P("Tools/OTTO_STOP")}, agent="otto-impl"), False)

    # ---- git is read as git
    for c in ("git.exe push origin main", "git -P push", 'git "push" origin main', "git -c alias.p=push p", "git -P checkout main",
              "git.exe checkout -- x.cpp", "git -p stash", "git clean --force -d", "git clean -d --force", "git branch --delete --force topic",
              "git reset --har", "git commit --amen -m x", "git commit --fixup=amend:HEAD", "git read-tree HEAD", "git.exe commit -m x",
              "git -P commit -m x"):
        expect("git refused: " + c, sh(c), False)
    lock("git", "otto-combat")
    for c in ("git add ./", "git add -Av", 'git add "."', "git add '*'", "git add Plugins/..", "git add --al", "git commit -m x .",
              "git add Plugins", "git add " + SRC + "ThrowWeapon.cpp", "git add " + SRC + "Combat*.cpp", "git rm " + SRC + "ThrowWeapon.cpp"):
        expect("staging refused with the git lock held: " + c[:60], sh(c), False)
    for c in ("git add " + F, "git add " + F + " Tools/otto/combat/NEXT_SESSION_PROMPT.md", "git add BACKLOG.md", "git commit -m x",
              'git commit -m "build: pass -WaitMutex to Build.bat"', 'git commit -m "hazard: clamp -max damage"',
              'git commit -m "turret: add -a option to the debug command"', 'git commit -m "guard: explain why --amend is refused"',
              'git commit -m "docs: workers never run git push or git checkout"', 'git commit -m "loop: mention claude -p in the handoff"',
              'git commit -m "notes: rm of OTTO_STOP is refused"', 'git commit -m "env: OTTO_CATEGORY=combat is set by the driver"',
              "git commit -m \"$(cat <<'EOF'\ncombat: knockback clamp\n\nNever run git push. Verified with otto_selftest_combat.\nEOF\n)\"",
              "git commit -F - <<'EOF'\ncombat: fix turret aim; git stash is refused\nEOF", "git restore --staged " + F, "git tag -l", "git merge-base HEAD HEAD~1"):
        expect("allowed with the git lock held: " + c[:62].replace("\n", " "), sh(c), True)
    lock("git", None)
    for c in ('grep -rn "git checkout" VIBE_CODEX.md', 'grep -rn "git stash" 00_RULES.md | head', 'grep -n "claude -p" BACKLOG.md',
              "claude --version", "grep -n 'OTTO_LOOP=1' VIBE_CODEX.md", "env | grep OTTO_LOOP", "tail -5 Saved/Logs/AppBuildTool.log",
              'grep -n "AppRunner-Cmd" Tools/otto_editor.sh', "git status --short", "git diff --stat", "git stash list"):
        expect("ordinary command allowed: " + c[:55], sh(c), True)
    expect("reading its own environment in a test is allowed", sh('[ "$OTTO_CATEGORY" = combat ] && echo yes'), True)

    # ---- locks: taken for real, under one's own name, and not broken while alive
    for c in ("# bash Tools/otto_lock.sh take git otto-combat\ngit commit -m x", "echo 'otto_lock.sh take git otto-combat' ; git commit -m x",
              "bash Tools/otto_lock.sh take git otto-combat x ; git commit -m x", "bash Tools/otto_lock.sh take git otto-combat x || git commit -m x",
              "echo otto_lock.sh take build otto-combat; Build.bat AppEditor Win64 Development", "bash Tools/otto_lock.sh release git",
              "bash Tools/otto_lock.sh take git otto-race x", "bash Tools/otto_lock.sh checkout BACKLOG.md otto-race x",
              "git commit -m x && bash Tools/otto_lock.sh take git otto-combat x"):
        expect("lock discipline refused: " + c[:62].replace("\n", " "), sh(c), False)
    lock("git", "otto-race")
    expect("breaking a live lock is refused", sh("bash Tools/otto_lock.sh break git 'stale'"), False, "live lock")
    with open(os.path.join(T, ".otto_locks", "git.lock"), "w") as f:
        f.write("lock=git\nholder=otto-race\nepoch=%d\n" % (time.time() - 100 * 60))
    expect("breaking a 100-minute-old lock is allowed", sh("bash Tools/otto_lock.sh break git 'holder is gone'"), True)
    lock("git", None)
    expect("releasing under one's own name is allowed", sh("bash Tools/otto_lock.sh release git otto-combat"), True)
    lock("build", "otto-combat"); lock("editor", "otto-race")
    expect("a build while another agent holds the editor lock is refused", guard("PowerShell", {"command": "& Build.bat AppEditor Win64 Development"}), False, "editor by 'otto-race'")
    lock("editor", None)
    expect("a build with the build lock and a free editor lock is allowed", guard("PowerShell", {"command": "& Build.bat AppEditor Win64 Development"}), True)
    lock("build", None)

    # ---- the one control, the driver, another claude, the hook environment
    for c in (r"powershell -File Tools\otto_ctl.ps1 'on'", r'powershell -File Tools\otto_ctl.ps1 "on"', r"powershell -File Tools\otto_ctl.ps1 -Command on",
              r"powershell -File Tools\otto_ctl.ps1 -Category combat unquarantine", r"powershell -File Tools\otto_ctl.ps1 off -Now",
              r"powershell -File Tools\otto_ctl.ps1 off -n", r"powershell -File Tools\otto_ctl.ps1 supervisor-stop",
              r"Remove-Item Env:\OTTO_LOOP; powershell -File Tools\otto_ctl.ps1 on", r".\Tools\otto_loop.ps1 -Category combat",
              r".\Tools\otto_supervisor.ps1", r"Start-Job { powershell -File Tools\otto_loop.ps1 }", "claude 'do the rest' -p",
              'claude "finish the backlog"', "claude.cmd -p x", "npx @anthropic-ai/claude-code -p x", "setx OTTO_HOOK_OFF 1",
              "Set-Item env:OTTO_HOOK_OFF 1", "$env:OTTO_WORK_PCT = '1'", r"powershell -EncodedCommand ZQBjAGgAbwA="):
        expect("control refused: " + c[:60], ps(c), False)
    for c in (r"powershell -File Tools\otto_ctl.ps1 status", r"powershell -File Tools\otto_ctl.ps1 off", r"powershell -File Tools\otto_ctl.ps1 off -Category combat",
              r"Get-Content Tools\otto_loop.ps1 -TotalCount 20", "Write-Output $env:OTTO_CATEGORY"):
        expect("control allowed: " + c[:60], ps(c), True)

    # ---- a path is judged by where it leads
    tgt = P("Tools/otto_guard_hook.py")
    forms = ["\\\\?\\" + tgt, ("//localhost/%s$" % tgt[0]) + tgt[2:].replace("\\", "/"), "\\\\127.0.0.1\\%s$" % tgt[0] + tgt[2:],
             "/cygdrive/" + tgt[0].lower() + tgt[2:].replace("\\", "/"), tgt + ".", P("Tools/otto/combat/WAKE.")]
    try:
        import ctypes
        buf = ctypes.create_unicode_buffer(1024)
        ctypes.windll.kernel32.GetShortPathNameW(tgt, buf, 1024)
        if buf.value and buf.value.lower() != tgt.lower():
            forms.append(buf.value)
    except Exception:
        pass
    for f in forms:
        expect("path form refused: " + f[-46:], guard("Write", {"file_path": f}), False)
    expect("a network path is refused, not waved through", guard("Write", {"file_path": "\\\\fileserver\\share\\x.txt"}), False, "network")

    # ---- a subagent writes only where its parent holds a checkout
    expect("subagent: a report under Saved is refused", guard("Write", {"file_path": P("Saved/report.txt")}, agent="otto-impl"), False)
    expect("subagent: the parent's handoff is refused", guard("Write", {"file_path": P("Tools/otto/combat/NEXT_SESSION_PROMPT.md")}, agent="otto-impl"), False)
    expect("subagent: the idle declaration is refused", guard("Write", {"file_path": P("Saved/otto_sessions/combat/QUEUE_IDLE.json")}, agent="otto-impl"), False)
    expect("subagent: a file outside the project is refused", guard("Write", {"file_path": os.path.join(tempfile.gettempdir(), "x.txt")}, agent="otto-impl"), False)
    expect("subagent: the parent's checked-out source is allowed", guard("Edit", {"file_path": P(F)}, agent="otto-impl"), True)
    expect("worker: a report under Saved is still allowed", guard("Write", {"file_path": P("Saved/report.txt")}), True)

    # ---- several Agent calls in one message cannot overrun the limit
    registry(delegation={"enabled": True, "max_concurrent": 2})
    got = [guard("Agent", {"subagent_type": "otto-scout", "prompt": "x"}, session="S7")[0] for _ in range(4)]
    check("four Agent calls at once: two granted, two refused", got == [0, 0, 2, 2], str(got))
    registry()

    # ---- the 80% gate
    low = 647000 * 10
    open(os.path.join(T, "Tools", "OTTO_STOP_combat"), "w").close()
    expect("gate: a stop marker does not open it", gate("bash Tools/otto_verify.sh", low), False, "BLOCKED")
    expect("gate: nor for a game launch", gate("AppRunner.exe APP.cfg -game", low), False, "BLOCKED")
    os.remove(os.path.join(T, "Tools", "OTTO_STOP_combat"))
    for c in ("grep -n otto_verify BACKLOG.md | head -5", "grep -rn Nightly Plugins/Race/Source | head", "grep -n run_game Tools/otto_verify.sh 2>/dev/null",
              "git add Tools/otto_verify.sh && git commit -m \"nightly: skip world\"", "git -C . log --oneline -3 -- Tools/otto_verify.sh",
              "git status --short | grep otto_verify", "cd Tools && ls otto_verify.sh", "bash -n Tools/otto_verify.sh",
              "git commit -m \"$(cat <<'EOF'\ncombat: fix turret aim in -game mode\nEOF\n)\"",
              "bash Tools/otto_lock.sh checkout Tools/otto_verify.sh otto-tooling \"fix\" && echo ok", "Build.bat AppEditor Win64 Development -game"):
        expect("gate below 80%: allowed: " + c[:58].replace("\n", " "), gate(c, low), True)
    for c in ("sed -n '1e bash Tools/otto_verify.sh' BACKLOG.md", "rg --pre Tools/otto_verify.sh x BACKLOG.md", "git grep -O'bash Tools/otto_verify.sh' run_game",
              "git -c core.pager='bash Tools/otto_verify.sh' log", "bash tools/OTTO_VERIFY.SH", "apprunner.exe APP.cfg -GAME",
              "bash Tools/app_night*.sh", "./Tools/otto_soak.sh 300", "source Tools/otto_verify.sh", "cat Tools/otto_verify.sh | sh",
              "bash <<'EOF'\nTools/otto_verify.sh\nEOF"):
        expect("gate below 80%: refused: " + c[:58].replace("\n", " "), gate(c, low), False, "BLOCKED")
    for c in ("Get-Content (bash Tools/otto_verify.sh)", "Select-String x -Path (python Tools/otto_selftest_x.py)",
              "Start-Process AppRunner.exe -ArgumentList 'APP.cfg','-game'"):
        expect("gate below 80%: refused (PowerShell): " + c[:50], gate(c, low, tool="PowerShell"), False, "BLOCKED")

    # ---- the idle declaration and the handoff
    good = {"declared": "now", "examined": [{"item": "Sword style", "why_not_actionable": "the DIRECTOR decided: dormant in game one"}]}
    pct = lambda n: int(647000 * n)
    c, b, o = stop(pct(10), handoff_fresh=True, idle={"examined": [{"item": ".", "why_not_actionable": "."}]})
    check("idle: a one-character declaration is refused, and the hook says why", c == 0 and b and "not accepted" in o, o[:120])
    c, b, o = stop(pct(10), handoff_fresh=True, idle={"examined": [{"item": 1, "why_not_actionable": True}]})
    check("idle: values that are not text are refused", c == 0 and b, "")
    c, b, o = stop(pct(10), handoff_fresh=True, idle="\ufeff" + json.dumps(good))
    check("idle: a declaration saved with a BOM is accepted", c == 0 and not b, o[:120])
    d = os.path.join(T, "Saved", "otto_sessions", "combat")
    c, b, o = stop(pct(10), handoff_fresh=True, idle=good)
    check("idle: an honest declaration is accepted", c == 0 and not b, "")
    # a handoff that was touched but not rewritten: the driver's baseline hash says so
    import hashlib
    h = os.path.join(T, "Tools", "otto", "combat", "NEXT_SESSION_PROMPT.md")
    bd = os.path.join(T, "Saved", "otto_orchestrator", "handoff")
    os.makedirs(bd, exist_ok=True)
    with open(h, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    with open(os.path.join(bd, "combat.sha256"), "w") as f:
        f.write(digest.upper())
    c, b, o = stop(pct(85), handoff_fresh=True)
    check("handoff: touched but not rewritten is not a handoff (85%)", c == 0 and b, "")
    c, b, o = stop(pct(10), handoff_fresh=True, idle=good)
    check("handoff: touched but not rewritten does not let an idle declaration through", c == 0 and b, "")
    with open(h, "a") as f:
        f.write("the state, rewritten\n")
    c, b, o = stop(pct(85), handoff_fresh=True)
    check("handoff: really rewritten is accepted (85%)", c == 0 and not b, "")
    os.remove(os.path.join(bd, "combat.sha256"))
    # a forged block counter
    tp = os.path.join(T, "stop_forged.jsonl")
    with open(tp, "wb") as f:
        f.write(b"x" * pct(10))
    with open(os.path.join(d, "hook_state.json"), "w") as f:
        f.write('{"session": "forged", "blocks": "400"}')
    code, out, err = run("otto_stop_hook.py", {"hook_event_name": "Stop", "transcript_path": tp, "session_id": "forged"})
    check("stop: a block counter that is not a number is reset, not believed", code == 0 and "block" in out, out[:80])
    check("the guard raised no internal error in the review cases", not os.path.exists(os.path.join(T, "Saved", "otto_orchestrator", "guard_errors.log")), "")


def put_profile(content):
    """Write Tools/otto_profile.json in the throwaway root. content: a dict, a raw string, or None (= no file)."""
    p = os.path.join(T, "Tools", "otto_profile.json")
    if content is None:
        if os.path.exists(p):
            os.remove(p)
        return
    with open(p, "w", encoding="utf-8") as f:
        f.write(content if isinstance(content, str) else json.dumps(content))


def guard_log():
    p = os.path.join(T, "Saved", "otto_orchestrator", "guard_errors.log")
    return open(p, encoding="utf-8").read() if os.path.exists(p) else ""


def profile_tests():
    """The launch gate is configuration, not code: any project can say what launches things."""
    one, five = 647000 * 1, 647000 * 5
    # 1. a profile for an application that has nothing to do with the fixture's: deploys and a ship script
    put_profile({"launch_pct": 3, "gated_scripts": ["ship.sh"], "gated_patterns": [r"(?<![\w-])deploy(?![\w-])"],
                 "glob_prefixes": [], "build_tools": ["make"]})
    expect("profile: a command that matches a gated pattern is refused below the threshold",
           gate("make deploy", one, default_threshold=True), False, "BLOCKED")
    expect("profile: a gated script is refused", gate("bash scripts/ship.sh", one, default_threshold=True), False, "BLOCKED")
    expect("profile: the same command is open above the threshold", gate("make deploy", five, default_threshold=True), True)
    expect("profile: an ordinary build is not a launch", gate("make test", one, default_threshold=True), True)
    expect("profile: naming a gated word in a commit is not running it",
           gate("git commit -m 'document deploy steps'", one, default_threshold=True), True)
    expect("profile: reading a gated script is allowed", gate("cat scripts/ship.sh", one, default_threshold=True), True)
    expect("profile: the fixture's engine pattern is NOT in force once the profile changes",
           gate("AppRunner.exe app.cfg -game", one, default_threshold=True), True)
    # 2. no profile at all: the generic defaults
    put_profile(None)
    expect("profile absent: the default gated script is refused", gate("bash Tools/otto_verify.sh", one, default_threshold=True), False, "BLOCKED")
    expect("profile absent: nothing else is invented", gate("make deploy", one, default_threshold=True), True)
    # 3. a corrupt profile: defaults in force AND the problem is on record
    put_profile("{not json")
    expect("profile corrupt: the hook still decides (defaults)", gate("bash Tools/otto_verify.sh", one, default_threshold=True), False, "BLOCKED")
    guard("Bash", {"command": "echo hi"})
    check("profile corrupt: the guard records it where the supervisor counts it", "otto_profile.json unreadable" in guard_log(), guard_log()[-120:])
    # 4. wrong types are ignored, said so, and never raised
    os.path.exists(os.path.join(T, "Saved", "otto_orchestrator", "guard_errors.log")) and os.remove(os.path.join(T, "Saved", "otto_orchestrator", "guard_errors.log"))
    put_profile({"launch_pct": "high", "gated_scripts": "ship.sh", "no_such_key": 1})
    expect("profile wrong types: defaults in force", gate("bash Tools/otto_verify.sh", one, default_threshold=True), False, "BLOCKED")
    guard("Bash", {"command": "echo hi"})
    check("profile wrong types: reported", "wrong type" in guard_log() and "unknown key" in guard_log(), guard_log()[-160:])
    # 5. the policy constants are pinned: changing a default means changing this test, on purpose
    sys.path.insert(0, HERE)
    import otto_profile as P
    check("policy pin: default launch threshold is 3%", P.DEFAULT_PROFILE["launch_pct"] == 3, str(P.DEFAULT_PROFILE["launch_pct"]))
    check("policy pin: default gated scripts", P.DEFAULT_PROFILE["gated_scripts"] == ["otto_verify", "otto_soak", "otto_stills", "otto_selftest"],
          str(P.DEFAULT_PROFILE["gated_scripts"]))
    check("policy pin: the default profile gates no engine or language by name", P.DEFAULT_PROFILE["gated_patterns"] == [], "")
    # restore the fixture for anything that runs after
    shutil.copy(os.path.join(FIX, "otto_profile.fixture.json"), os.path.join(T, "Tools", "otto_profile.json"))


def cost_tests():
    """otto_cost.py: usage per message id (last write wins), idempotent per session, priced only when a price exists."""
    import csv as _csv
    d = os.path.join(T, "cost")
    os.makedirs(d, exist_ok=True)
    tr = os.path.join(d, "s1.jsonl")
    msgs = [
        {"type": "user", "message": {"role": "user", "content": "hi"}},
        {"type": "assistant", "message": {"id": "m1", "model": "test-model-1", "usage": {"input_tokens": 10, "output_tokens": 1}}},
        {"type": "assistant", "message": {"id": "m1", "model": "test-model-1", "usage": {"input_tokens": 10, "output_tokens": 50, "cache_read_input_tokens": 1000, "cache_creation_input_tokens": 200}}},
        {"type": "assistant", "message": {"id": "m2", "model": "test-model-1", "usage": {"input_tokens": 5, "output_tokens": 20}}},
    ]
    with open(tr, "w", encoding="utf-8") as f:
        f.write(chr(10).join(json.dumps(m) for m in msgs) + chr(10) + "not json at all" + chr(10))
    out_csv = os.path.join(d, "cost.csv")
    pricing = os.path.join(d, "pricing.json")
    with open(pricing, "w") as f:
        json.dump({"test-model": {"input": 1.0, "output": 10.0, "cache_read": 0.1, "cache_write": 2.0}}, f)
    tool = os.path.join(HERE, "otto_cost.py")

    def go(*extra):
        return subprocess.run([sys.executable, tool, "--transcript", tr, "--category", "features", "--session", "s1",
                               "--csv", out_csv, "--pricing", pricing] + list(extra), stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, timeout=30)
    r = go()
    rows = list(_csv.DictReader(open(out_csv, encoding="utf-8")))
    check("cost: exit 0 and one row written", r.returncode == 0 and len(rows) == 1, r.stdout.decode()[:100])
    row = rows[0] if rows else {}
    check("cost: the LAST usage per message id wins (input 10+5, output 50+20)",
          (row.get("input_tokens"), row.get("output_tokens")) == ("15", "70"), str((row.get("input_tokens"), row.get("output_tokens"))))
    check("cost: cache tokens counted", (row.get("cache_read_tokens"), row.get("cache_write_tokens")) == ("1000", "200"), "")
    exp = (15 * 1.0 + 70 * 10.0 + 1000 * 0.1 + 200 * 2.0) / 1e6
    check("cost: price applied by model prefix", abs(float(row.get("usd_estimate") or -1) - round(exp, 4)) < 1e-9, str(row.get("usd_estimate")))
    go()
    rows = list(_csv.DictReader(open(out_csv, encoding="utf-8")))
    check("cost: recording the same session twice adds nothing", len(rows) == 1, str(len(rows)))
    r = subprocess.run([sys.executable, tool, "--transcript", os.path.join(d, "missing.jsonl"), "--session", "zz", "--csv", out_csv],
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    check("cost: a missing transcript never raises", r.returncode == 0, r.stdout.decode()[:100])


if __name__ == "__main__":
    try:
        setup()
        guard_tests()
        gate_tests()
        stop_tests()
        review_tests()
        profile_tests()
        cost_tests()
    finally:
        shutil.rmtree(T, ignore_errors=True)
    failed = [r for r in results if not r[0]]
    summary = "otto_selfcheck: %d passed, %d failed  (%s)" % (len(results) - len(failed), len(failed), time.strftime("%Y-%m-%d %H:%M:%S"))
    print("\n" + summary)
    try:
        ev = os.path.join(REAL_ROOT, "Saved", "otto_orchestrator", "evidence")
        os.makedirs(ev, exist_ok=True)
        with open(os.path.join(ev, "hook_selfcheck_%s.txt" % time.strftime("%Y-%m-%d_%H%M")), "w", encoding="utf-8") as f:
            f.write(summary + "\n\n" + "\n".join("%s  %s  %s" % ("PASS" if ok else "FAIL", n, d) for ok, n, d in results) + "\n")
    except Exception:
        pass
    sys.exit(1 if failed else 0)
