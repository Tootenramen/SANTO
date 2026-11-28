#!/usr/bin/env python
"""otto_pretool_hook.py - PreToolUse guard for the Otto loop. 2026-09-25.
The DIRECTOR: NO soak / verification / stills / app launches before the launch threshold of the context
(profile launch_pct, default 3%). A prompt line was not enough (a session launched the app anyway), so this
HARD-BLOCKS those commands (exit 2) while OTTO_LOOP=1 and the transcript is below the threshold. What counts as a
launch is the project's profile (Tools/otto_profile.json: gated_scripts, gated_patterns, glob_prefixes); headless
builds stay allowed, and a command that runs an otto_selftest script is a test and stays gated.

2026-09-28 (VIBE_CODEX.md sec62): naming a gated script is not running it. The command line is split into its
simple commands (the guard hook's parser: quotes, heredocs, substitutions, pipes, nested shells) and each one is
judged by its command word. A command that can only read, lock or commit is let through whatever it names; every
other command is refused when it names a gated script or asks for a game launch, and a pipeline that names one must
be readers from end to end. A stop marker does NOT open the gate: a machine that is winding down has no reason to
launch a game, and a worker can create its own marker."""
import json, os, re, sys
if os.environ.get("OTTO_LOOP") != "1":
    sys.exit(0)
try:
    p = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
    cmd = (p.get("tool_input") or {}).get("command") or ""
    ps = (p.get("tool_name") == "PowerShell")
    pct = os.path.getsize(p.get("transcript_path")) / float(os.environ.get("OTTO_BYTES_PER_PERCENT", "647000"))
except Exception:
    sys.exit(0)
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.environ["OTTO_GUARD_ROOT"]) if os.environ.get("OTTO_GUARD_ROOT") else os.path.dirname(HERE)
sys.path.insert(0, HERE)
try:
    from otto_profile import load_profile
    PROFILE, _perr = load_profile(ROOT)
except Exception:                                   # no profile module: refuse nothing by pattern, launch gate stays
    PROFILE = {"launch_pct": 3, "gated_scripts": ["otto_verify", "otto_soak", "otto_stills", "otto_selftest"],
               "gated_patterns": [], "glob_prefixes": ["otto_"], "build_neutral": {"tools": [], "flags": []}}

# DIRECTOR 2026-09-29: launches open at 3% by default (measured: a worker gains only 2-5% context per hour), one at a
# time via the build/editor lock. The profile (launch_pct) or OTTO_LAUNCH_PCT changes it per project.
LAUNCH_PCT = float(os.environ.get("OTTO_LAUNCH_PCT", PROFILE.get("launch_pct", 3)))
if pct >= LAUNCH_PCT:
    sys.exit(0)


def _compile_all(parts):
    ok = []
    for s in parts:
        try:
            re.compile(s, re.I)
            ok.append(s)
        except re.error:
            pass                                    # a bad pattern in a profile must not take the gate down
    return re.compile("|".join(ok), re.I) if ok else re.compile(r"(?!x)x")


GATED = _compile_all([re.escape(s) for s in PROFILE.get("gated_scripts", [])] + list(PROFILE.get("gated_patterns", [])))
GLOBBED = _compile_all([re.escape(p) + r"[^\s/\\]*[*?$\[]" for p in PROFILE.get("glob_prefixes", [])] +
                       [r"[*?\[][^\s/\\]*\.(?:sh|py|ps1)\b"])
NEUTRAL_TOOLS = [str(t).lower() for t in (PROFILE.get("build_neutral") or {}).get("tools", [])]
NEUTRAL_FLAGS = [str(f).lower() for f in (PROFILE.get("build_neutral") or {}).get("flags", [])]
READERS = ("grep", "egrep", "fgrep", "cat", "head", "tail", "wc", "ls", "dir", "stat", "file", "diff", "cmp", "cd", "pushd",
           "popd", "pwd", "echo", "printf", "test", "[", "true", "sort", "uniq", "cut", "get-content", "gc", "get-childitem",
           "gci", "get-item", "gi", "select-string", "sls", "test-path", "select-object", "measure-object", "sort-object",
           "format-table", "format-list", "out-string", "write-output", "write-host", "resolve-path", "get-filehash", "join-path",
           "split-path")
GIT_SAFE = ("add", "commit", "diff", "log", "show", "status", "blame", "ls-files", "check-ignore", "rev-parse", "grep")


def block():
    sys.stderr.write("BLOCKED by the DIRECTOR: no soak / verification / stills / app launch before %.0f%% of context "
                     "(you are at %.0f%%). Keep building with headless batch jobs; do not test." % (LAUNCH_PCT, pct))
    sys.exit(2)


def legacy():
    """The matcher as it was before the parser, kept for the case where the guard hook cannot be imported."""
    simple = not re.search(r"[;&|`<>\n\r(){}@]|\$\(", cmd)
    lock = re.match(r"^\s*(?:(?:bash|sh)\s+)?\"?(?:\S*[/\\])?Tools[/\\]otto_lock\.sh\"?\s", cmd, re.I)
    reader = re.match(r"^\s*(?:git\s+(?:--no-pager\s+)?(?:add|commit|diff|log|show|status|blame|ls-files|check-ignore|rev-parse)\b"
                      r"|grep\b|cat\b|head\b|tail\b|wc\b|ls\b|stat\b|Get-Content\b|Get-ChildItem\b|Get-Item\b|Select-String\b|Test-Path\b)", cmd, re.I)
    if (GATED.search(cmd) or GLOBBED.search(cmd)) and not (simple and (lock or reader)):
        block()
    sys.exit(0)


try:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import otto_guard_hook as G
except Exception:
    legacy()


def cannot_launch(a):
    """True for a command that reads, locks or commits and has no way to start a program."""
    if not a:
        return True
    b = G.stem(a[0])
    rest = a[1:]
    if b in READERS:
        return True
    if b in ("bash", "sh") and len(a) > 1 and G.base(a[1]) == "otto_lock.sh":
        a, b, rest = a[1:], "otto_lock.sh", a[2:]
    if G.base(a[0]) == "otto_lock.sh":
        return bool(re.search(r"(?:^|/)tools/otto_lock\.sh$", a[0].replace("\\", "/").lower()))
    if b in ("bash", "sh"):
        return len(a) == 3 and a[1] == "-n"                                  # a syntax check runs nothing
    if b in ("python", "python3", "py"):
        return a[1:3] == ["-m", "py_compile"]
    if b == "sed":                                                           # sed -n '1,40p' file; never e / w / r / -i / -f
        opts = [t for t in rest if t.startswith("-")]
        script = [t for t in rest if not t.startswith("-")][:1]
        return all(t in ("-n", "-E", "-r", "-nE", "-nr") for t in opts) and bool(script) and \
            bool(re.match(r"^(?:\d+|\$)?(?:,(?:\d+|\$))?p$", script[0]))
    if b == "rg":
        return not any(t.startswith("--pre") or t.startswith("--hostname-bin") for t in rest)
    if b == "git":
        verb, args, cfg = G.git_parse(a)
        if cfg or verb not in GIT_SAFE:
            return False                                                     # git -c core.pager=... / alias.* can run anything
        flags, longs, paths = G.git_args(args)
        names = [l.split("=", 1)[0] for l in longs]
        if any(len(n) >= 3 and f.startswith(n) for n in names for f in ("--open-files-in-pager", "--ext-diff", "--textconv", "--exec", "--upload-pack")):
            return False
        return not (verb == "grep" and "O" in flags)
    return False


def gated(s, a):
    words = list(s.argv) + [t for op, t in s.redir if not op.startswith(">")]
    if a and NEUTRAL_TOOLS and NEUTRAL_FLAGS and (G.base(a[0]).lower() in NEUTRAL_TOOLS or
                                                  any(G.stem(a[0]).lower().startswith(t) for t in NEUTRAL_TOOLS)):
        words = [w for w in words if w.lower() not in NEUTRAL_FLAGS]         # a build tool's own flag: a build, not a launch
    text = " ".join(w.replace(G.SUB, " ") for w in words)
    return bool(GATED.search(text) or GLOBBED.search(text))


try:
    cmds, opaque = G.commands(cmd, ps)
    if opaque:
        block()
    eff = dict((s.sid, G.unwrap(s.argv)) for s in cmds)
    for s in cmds:
        value = lambda f: ps and f.parent is not None and f.sep == "(" and len(f.argv) == 1 and f.q0      # ('a string')
        if gated(s, eff[s.sid]) and not all(value(f) or cannot_launch(eff[f.sid]) for f in G.family(s, cmds)):
            block()
except SystemExit:
    raise
except Exception:
    legacy()
sys.exit(0)
