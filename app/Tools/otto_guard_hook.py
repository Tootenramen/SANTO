#!/usr/bin/env python
"""otto_guard_hook.py - PreToolUse guard for supervised Otto workers. 2026-09-28. VIBE_CODEX.md sec62.

The worker prompts state the lane rules. This hook enforces them, for the worker and for anything it delegates to,
because a rule that lives only in a prompt is advice. Registered in .claude/settings.json for the tools that can
change something: Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit|Agent|Task. It costs about 160 ms a call, in
every session in this project, so reads (Read, Grep, Glob) are deliberately not routed through it. What a subagent
may use beyond those is fixed by its agent definition, which the runtime enforces (verified live 2026-09-28).

Active only when OTTO_LOOP=1 and OTTO_CATEGORY is set (a category worker started by Tools/otto_loop.ps1).
Interactive sessions, the orchestrator and the single default loop are never touched.
Unlike the pacing hooks it stays active while a stop marker exists: a lane does not stop being a lane because the
machine is winding down.

WHAT IT REFUSES (exit 2, with the reason and what to do instead):

  Delegation (the Agent tool)
    - any subagent type that is not in the registry's delegation.allowed_agent_types
    - a subagent starting a subagent
    - more concurrent subagents than delegation.max_concurrent
    - everything, when delegation.enabled is false

  Anything a SUBAGENT does other than read, and for otto-impl, edit
    - Bash / PowerShell: builds, git, locks and launches stay with the parent worker
    - every tool outside delegation.subagent_tools

  Writes (Edit, Write, MultiEdit, NotebookEdit), by the worker or its otto-impl subagent
    - the control plane: the hooks, the driver, the supervisor, the registry, .claude
    - .otto_locks and .git (locks go through Tools/otto_lock.sh, history through git)
    - another category's owned files, another category's prompt or log directory, the orchestrator's state
    - the state files the driver and the hooks keep (hook_state.json, subagents.json, driver_state.json, ...)
    - paused scopes (registry paused_paths)
    - a path covered by someone else's checkout
    - a project path the worker has not checked out itself
    - a network or device path, which cannot be proved to be outside the project
    A path is RESOLVED before it is judged: an 8.3 short name, a device-path prefix or a localhost share that
    leads to a project file is that project file.
    A worker may CREATE a stop marker (Tools/OTTO_STOP, Tools/OTTO_STOP_<id>): stopping is always allowed.
    A subagent writes only where its parent holds a checkout: not under Saved/, not outside the project.

  Shell commands (Bash, PowerShell), by the worker. They are judged as COMMANDS, not as text: the line is split
  into its simple commands, and what is inside a commit message or a grep pattern is not a command.
    - anything but reading or creating a stop marker, by name, by glob or by a name built in a variable
    - creating the supervisor's stop marker; otto_ctl.ps1 with anything but status or off; off -Now
    - starting another claude CLI, running the driver or the supervisor, assigning the hook environment
    - a command that can write and names the control plane, lock state, .claude, .git, the orchestrator's state,
      another category's directory or a state file; a redirect into any of them
    - destructive or outward git: reset --hard, clean -f, push, pull, rebase, filter-branch, restore, branch -D,
      tag -d, commit --amend, git -c alias.*
    - git that moves the SHARED working tree under the other workers: checkout, switch, stash
    - sweeping stages: git add -A / --all / -u / . and git commit -a. Five workers share one index, so a sweep
      commits another worker's half-finished edit
    - staging, removing or moving a path the worker holds no checkout for
    - git add / commit / merge / cherry-pick / revert / tag / rm / mv without holding the 'git' lock
    - a build or batch job without the 'build' or 'editor' lock, or while another agent holds EITHER of them:
      they are two files, and a build beside a batch job is one machine doing two things to the same DLLs
    - taking, releasing or checking in under another name; breaking a lock that is held and under 90 min old
  A command that takes the lock itself, earlier in the same line and joined by && all the way, is accepted.

Every refusal is appended to Saved/otto_sessions/<category>/GUARD.md. The hook fails OPEN on its own errors
(a guard bug must not freeze five workers) and records the error in Saved/otto_orchestrator/guard_errors.log,
which the supervisor digest counts.
"""
import json
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if os.environ.get("OTTO_GUARD_ROOT"):       # tests point the guard at a throwaway root
    ROOT = os.path.abspath(os.environ["OTTO_GUARD_ROOT"])
CATEGORY = os.environ.get("OTTO_CATEGORY", "")
WRITE_TOOLS = ("Edit", "Write", "MultiEdit", "NotebookEdit")
SHELL_TOOLS = ("Bash", "PowerShell")
AGENT_TOOLS = ("Agent", "Task")

DEFAULT_DELEGATION = {
    "enabled": False,
    "allowed_agent_types": ["otto-scout", "otto-impl"],
    "write_agent_types": ["otto-impl"],
    "subagent_tools": ["Read", "Grep", "Glob", "Edit", "Write", "MultiEdit"],
    "max_concurrent": 2,
}
DEFAULT_CONTROL_PLANE = ["Tools/otto_*", "Tools/OTTO_*", "Tools/otto_lock.sh", ".claude/**"]

# The project profile (Tools/otto_profile.json, defaults in otto_profile.py) is the ONE place a project says which
# commands launch things, which tools build, and what to watch. This file knows nothing about any particular engine.
# A missing or unreadable profile = the defaults; the problem is recorded in guard_errors.log, never raised (the
# guard fails open on its own errors).
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    from otto_profile import load_profile as _load_profile, DEFAULT_PROFILE
    PROFILE, PROFILE_ERROR = _load_profile(ROOT)
except Exception as _e:                         # the module itself is missing: say so, run on a minimal default
    DEFAULT_PROFILE = {}
    PROFILE = {"launch_pct": 3, "gated_scripts": [], "gated_patterns": [], "glob_prefixes": [], "build_tools": [],
               "build_neutral": {"tools": [], "flags": []}, "paused_message": "work in these paths is on hold"}
    PROFILE_ERROR = "otto_profile.py could not be imported (%s)" % _e


UNRESOLVED = "\x00unresolved"     # a network or device path: it cannot be proved to be outside the project


def _real(p):
    try:
        return os.path.realpath(p)          # resolves 8.3 short names, junctions and symlinks
    except Exception:
        return os.path.normpath(p)


def norm(path):
    """Project-relative path with forward slashes, None when the path is outside the project, UNRESOLVED when it is
    a network or device path. The path is RESOLVED before it is compared: an 8.3 short name, a \\\\?\\ prefix, a
    \\\\localhost\\C$ share or a /cygdrive spelling of a project file is still that project file."""
    if not path:
        return None
    p = str(path).strip().strip('"')
    m = re.match(r"^/(?:cygdrive/|mnt/)?([a-zA-Z])/(.*)$", p)          # Git Bash / Cygwin / WSL spelling
    if m:
        p = m.group(1).upper() + ":/" + m.group(2)
    if os.sep == "\\":
        p = p.replace("/", "\\")
        m = re.match(r"^\\\\[?.]\\(?:UNC\\)?(.*)$", p)                  # \\?\C:\x, \\.\C:\x, \\?\UNC\host\share
        if m:
            p = m.group(1) if re.match(r"^[a-zA-Z]:", m.group(1)) else "\\\\" + m.group(1)
        m = re.match(r"^\\\\([^\\]+)\\([a-zA-Z])\$(?:\\(.*))?$", p)     # \\host\C$\x: an admin share of a local drive
        if m and m.group(1).lower() in ("localhost", "127.0.0.1", "::1", "[::1]", ".",
                                        os.environ.get("COMPUTERNAME", "\x00").lower()):
            p = m.group(2).upper() + ":\\" + (m.group(3) or "")
        if p.startswith("\\\\"):
            return UNRESOLVED
    if not os.path.isabs(p):
        p = os.path.join(ROOT, p)
    p = os.path.normpath(p)
    # Windows drops trailing dots and spaces from a name and reads 'x::$DATA' as x: compare what it will open
    drive, rest = os.path.splitdrive(p)
    parts = []
    for c in rest.split(os.sep):
        c2 = c.split(":", 1)[0].rstrip(". ") if os.sep == "\\" else c
        parts.append(c2 if c2 else c)
    p = _real(drive + os.sep.join(parts))
    root = _real(ROOT)
    if os.path.normcase(p) == os.path.normcase(root):
        return ""
    if not os.path.normcase(p).startswith(os.path.normcase(root) + os.sep):
        return None
    return p[len(root) + 1:].replace("\\", "/")


def glob_re(glob):
    """A glob names files. '*' stays inside one path component, '**' crosses them. 'Race*' therefore matches
    RaceTypes.h and not the module directory RaceRuntime (which would hand race_traversal the whole module)."""
    out = []
    i = 0
    g = glob.replace("\\", "/")
    while i < len(g):
        if g.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif g.startswith("**", i):
            out.append(".*")
            i += 2
        elif g[i] == "*":
            out.append("[^/]*")
            i += 1
        elif g[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(g[i]))
            i += 1
    return re.compile("^" + "".join(out) + "$", re.IGNORECASE)


def specificity(glob):
    """Longer literal text wins: RaceHUD* outranks Race*, HazardHitWidget* outranks Hazard*."""
    return len(re.sub(r"[*?]", "", glob))


def load_registry():
    with open(os.path.join(ROOT, "Tools", "otto_categories.json"), encoding="utf-8") as f:
        return json.load(f)


def owner_of(rel, reg):
    """(owner, glob). owner is a category id, 'orchestrator', 'shared' or None. The most specific glob wins."""
    best = (None, None, -1)
    groups = [(c.get("id"), c.get("owns") or []) for c in reg.get("categories", [])]
    groups.append(("shared", reg.get("shared") or []))
    groups.append(("orchestrator", (reg.get("orchestrator") or {}).get("owns") or DEFAULT_CONTROL_PLANE))
    for who, globs in groups:
        for g in globs:
            if glob_re(g).match(rel):
                s = specificity(g) + (1000 if who == "orchestrator" else 0)
                if s > best[2]:
                    best = (who, g, s)
    return best[0], best[1]


def agent_name(reg):
    for c in reg.get("categories", []):
        if c.get("id") == CATEGORY:
            return c.get("agent") or ("otto-" + CATEGORY)
    return "otto-" + CATEGORY


def read_kv(path):
    d = {}
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                if "=" in line:
                    k, v = line.rstrip("\r\n").split("=", 1)
                    d[k] = v
    except Exception:
        pass
    return d


def claims():
    out = []
    d = os.path.join(ROOT, ".otto_locks", "checkouts")
    try:
        for n in os.listdir(d):                     # os.listdir sees dot-files; a claim on .claude is a claim
            if n.endswith(".claim"):
                kv = read_kv(os.path.join(d, n))
                if kv.get("path"):
                    out.append((kv["path"].strip("/"), kv.get("holder", "")))
    except Exception:
        pass
    return out


def covers(claim, rel):
    c, r = claim.lower(), rel.lower()
    return c == r or r.startswith(c + "/") or c.startswith(r + "/")


def lock_holder(name):
    return read_kv(os.path.join(ROOT, ".otto_locks", name + ".lock")).get("holder", "")


def log_refusal(tool, reason, who):
    try:
        d = os.path.join(ROOT, "Saved", "otto_sessions", CATEGORY)
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "GUARD.md"), "a", encoding="utf-8") as f:
            f.write("- %s  %s  %s  %s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), who, tool, reason.replace("\n", " ")[:400]))
    except Exception:
        pass


def refuse(tool, reason, who="worker"):
    log_refusal(tool, reason, who)
    sys.stderr.write("REFUSED by the Otto guard (VIBE_CODEX.md sec62): " + reason)
    sys.exit(2)


def check_write(tool, rel, reg, me, who):
    own_private = "Tools/otto/%s/" % CATEGORY
    own_logs = "Saved/otto_sessions/%s/" % CATEGORY
    low = rel.lower() + ("/" if not rel.endswith("/") else "")
    if low.startswith(".git/"):
        refuse(tool, "'%s' is inside .git. History changes go through git, under the 'git' lock." % rel, who)
    if low.startswith(".otto_locks/"):
        refuse(tool, "'%s' is lock state. Use bash Tools/otto_lock.sh (checkout / checkin / take / release)." % rel, who)
    if who != "worker" and (low.startswith(own_private.lower()) or low.startswith("saved/")
                            or low.startswith("intermediate/") or low.startswith("binaries/")):
        refuse(tool, "'%s': a subagent edits only source paths its parent worker has checked out. The handoff, the idle "
                     "declaration and reports under Saved/ are the worker's own to write." % rel, who)
    if low.startswith(own_private.lower()) or low.startswith(own_logs.lower()):
        if os.path.basename(rel).upper() == "WAKE":
            refuse(tool, "a worker does not wake itself; WAKE is the orchestrator's signal.", who)
        if low.startswith(own_logs.lower()) and os.path.basename(rel).lower() in STATE_FILES:
            refuse(tool, "'%s' is state the driver and the hooks keep (block counter, delegation count, refusal log). "
                         "It is not a worker's to write." % rel, who)
        return
    if low.startswith("tools/otto/"):
        refuse(tool, "'%s' is another category's handoff directory." % rel, who)
    if low.startswith("saved/otto_sessions/"):
        refuse(tool, "'%s' is another worker's log directory." % rel, who)
    if low.startswith("saved/otto_orchestrator"):
        refuse(tool, "'%s' is the orchestrator's state." % rel, who)
    if low.startswith("saved/") or low.startswith("intermediate/") or low.startswith("binaries/"):
        return
    if who == "worker" and tool == "Write" and re.match(r"^tools/otto_stop(?:_[a-z0-9_]+)?$", rel.lower()):
        return                          # a stop marker: a worker may always stop itself, or everything
    owner, glob = owner_of(rel, reg)
    if owner == "orchestrator":
        refuse(tool, "'%s' is control plane (%s): the hooks, driver, supervisor, registry and stop markers belong to "
                     "the orchestrator. If it needs changing, describe the problem under FOR THE DIRECTOR in BACKLOG.md." % (rel, glob), who)
    for g in reg.get("paused_paths") or []:
        if glob_re(g).match(rel):
            refuse(tool, "'%s' is paused project-wide (%s): %s." % (rel, g, PROFILE["paused_message"]), who)
    if owner and owner not in ("shared", CATEGORY):
        refuse(tool, "'%s' belongs to the '%s' category (%s), not to '%s'. Do not edit it. If your work needs a change "
                     "there, write the need under FOR THE DIRECTOR in BACKLOG.md and take a different item." % (rel, owner, glob, CATEGORY), who)
    mine = False
    for cpath, holder in claims():
        if covers(cpath, rel):
            if holder == me:
                mine = True
            else:
                refuse(tool, "'%s' is covered by a checkout of '%s' held by '%s'. It is not yours right now; take a "
                             "different item." % (rel, cpath, holder), who)
    if not mine:
        hint = "" if who == "worker" else " (a subagent cannot take it: the parent worker must check the path out before delegating)"
        refuse(tool, "'%s' is not checked out by %s%s. First run: bash Tools/otto_lock.sh checkout %s %s \"<why>\""
               % (rel, me, hint, rel, me), who)


# ---------------------------------------------------------------------------------------------------------------
# Shell commands are judged as COMMANDS, not as text. The command line is split into simple commands (quotes
# removed, heredoc bodies dropped, substitutions and nested shells judged as the commands they are), and every rule
# looks at the command word and its arguments. A word inside a commit message or a grep pattern is therefore not a
# command, and a command is recognised whatever its spelling: git.exe, a quoted verb, a short option, a glob.
# What this still cannot see: a name built at run time from variables, and what a script does once it runs.
# ---------------------------------------------------------------------------------------------------------------
HEREDOC = re.compile(r"<<-?[ \t]*(['\"]?)([A-Za-z_]\w*)\1([^\n]*)\n.*?^[ \t]*\2[ \t]*\r?$", re.S | re.M)
HERESTRING_PS = re.compile(r"@(['\"])[ \t]*\r?\n.*?\r?\n\1@", re.S)
SUB = "\ufffc"          # stands in an argument for a substitution, which is judged as its own command


class Seg(object):
    __slots__ = ("argv", "sep", "parent", "sid", "pos", "redir", "q0")

    def __init__(self, sid, sep, parent, pos):
        self.argv, self.sep, self.parent, self.sid, self.pos, self.redir = [], sep, parent, sid, pos, []
        self.q0 = False                     # the first word was written in quotes: in PowerShell, a value


def _heredoc(cmd, m):
    """A heredoc is data (a commit message, a file body) unless it is fed to an interpreter: then it is code. For a
    shell the body is read as commands; for python, perl, node it rides along as one quoted word, so the rules that
    look for a name inside inline code see it."""
    line = cmd[:m.start()]
    line = line[max(line.rfind(c) for c in ";|&\n(") + 1:]
    words = [w for w in line.split() if not re.match(r"^[A-Za-z_]\w*=", w)]
    who = stem(words[0].strip("'\"")) if words else ""
    body = m.group(0)[m.group(0).find("\n") + 1:]
    body = body[:body.rfind("\n") + 1] if "\n" in body else ""
    if who in ("bash", "sh", "zsh", "dash", "ksh"):
        return m.group(3) + "\n" + body
    if who in ("python", "python3", "py", "perl", "ruby", "node", "powershell", "pwsh", "cmd"):
        return " '" + body.replace("'", '"').replace("\n", " ") + "' " + m.group(3)
    return m.group(3)


def segments(cmd, ps=False, parent=None, out=None, base_pos=0):
    """Every simple command in the text, in the order it was written. ps=True reads PowerShell quoting."""
    if out is None:
        out = []
    cmd = HEREDOC.sub(lambda m: _heredoc(cmd, m), cmd)
    cmd = HERESTRING_PS.sub("''", cmd)
    n = len(cmd)
    st = {"cur": Seg(len(out), "", parent, base_pos), "tok": [], "has": False, "q": None, "redir": None, "qtok": False}
    out.append(st["cur"])
    stack = []

    def endtok():
        if st["has"]:
            t = "".join(st["tok"])
            if st["redir"]:
                st["cur"].redir.append((st["redir"], t))
                st["redir"] = None
            else:
                if not st["cur"].argv:
                    st["cur"].q0 = st["qtok"]
                st["cur"].argv.append(t)
        st["tok"], st["has"], st["qtok"] = [], False, False

    def endseg(sep, i):
        endtok()
        st["redir"] = None
        p = st["cur"].parent
        st["cur"] = Seg(len(out), sep, p, base_pos + i)
        out.append(st["cur"])

    def push(kind, i):
        stack.append((kind, st["cur"], st["tok"], st["has"], st["q"], st["redir"]))
        outer = st["cur"]
        st["cur"] = Seg(len(out), "(", outer.sid, base_pos + i)
        out.append(st["cur"])
        st["tok"], st["has"], st["q"], st["redir"] = [], False, None, None

    def pop():
        endtok()
        kind, cur, tok, has, q, redir = stack.pop()
        st["cur"], st["tok"], st["has"], st["q"], st["redir"] = cur, tok, True, q, redir
        st["tok"].append(SUB)

    i = 0
    while i < n:
        c = cmd[i]
        nx = cmd[i + 1] if i + 1 < n else ""
        q = st["q"]
        if q == "'":
            if c == "'":
                if ps and nx == "'":
                    st["tok"].append("'")
                    i += 1
                else:
                    st["q"] = None
            else:
                st["tok"].append(c)
        elif q == '"':
            if c == '"':
                st["q"] = None
            elif ps and c == "`" and nx:
                st["tok"].append(nx)
                i += 1
            elif not ps and c == "\\" and nx and nx in '"\\$`\n':
                if nx != "\n":
                    st["tok"].append(nx)
                i += 1
            elif c == "$" and nx == "(":
                push(")", i)
                i += 1
            elif not ps and c == "`":
                if stack and stack[-1][0] == "`":
                    pop()
                else:
                    push("`", i)
            else:
                st["tok"].append(c)
        elif c in " \t\r":
            endtok()
        elif c == "\n":
            endseg("\n", i)
        elif c == "\\" and not ps:
            if nx == "\n":
                i += 1
            elif nx:
                st["tok"].append(nx)
                st["has"] = True
                i += 1
        elif c == "`":
            if ps:
                if nx and nx not in "\r\n":
                    st["tok"].append(nx)
                    st["has"] = True
                i += 1
                if nx == "\r" and cmd[i + 1:i + 2] == "\n":
                    i += 1
            elif stack and stack[-1][0] == "`":
                pop()
            else:
                push("`", i)
        elif c in "'\"":
            st["q"] = c
            if not st["has"]:
                st["qtok"] = True
            st["has"] = True
        elif c == "#" and not st["has"]:
            j = cmd.find("\n", i)
            i = (n if j < 0 else j) - 1
        elif c == ";":
            endseg(";", i)
        elif c == "&":
            if nx == "&":
                endseg("&&", i)
                i += 1
            elif nx == ">":
                st["tok"], st["has"] = [], False
            else:
                endseg("&", i)
        elif c == "|":
            if nx == "|":
                endseg("||", i)
                i += 1
            else:
                endseg("|", i)
                if nx == "&":
                    i += 1
        elif c == "(":
            if st["tok"] and st["tok"][-1] in ("$", "@"):
                st["tok"].pop()
            push(")", i)
        elif c == ")":
            if stack and stack[-1][0] == ")":
                pop()
            else:
                endseg(";", i)
        elif c == "{":
            if st["tok"] and st["tok"][-1] == "$":
                j = cmd.find("}", i)
                j = n - 1 if j < 0 else j
                st["tok"].append(cmd[i:j + 1])
                i = j
            else:
                if st["tok"] and st["tok"][-1] == "@":
                    st["tok"].pop()
                endseg("{", i)
        elif c == "}":
            endseg("}", i)
        elif c in "<>":
            t = "".join(st["tok"])
            if st["has"] and re.match(r"^[0-9*]+$", t):       # 2> , *>
                st["tok"], st["has"] = [], False
            endtok()
            op = c
            while i + 1 < n and cmd[i + 1] == c:
                op += c
                i += 1
            if cmd[i + 1:i + 2] == "&" and re.match(r"^&[0-9-]", cmd[i + 1:i + 3] + " "):   # 2>&1
                i += 2
                while i < n and (cmd[i].isdigit() or cmd[i] == "-"):
                    i += 1
                i -= 1
            elif cmd[i + 1:i + 2] == "(":
                pass                                          # <( ... ) process substitution: judged as a command
            else:
                if cmd[i + 1:i + 2] == "|":
                    i += 1
                st["redir"] = op[:2]
        else:
            st["tok"].append(c)
            st["has"] = True
        i += 1
    endtok()
    while stack:                                              # an unclosed substitution
        kind, cur, tok, has, q, redir = stack.pop()
        st["cur"], st["tok"], st["has"], st["redir"] = cur, tok, True, redir
        endtok()
    return out


def base(tok):
    return tok.replace("\\", "/").rstrip("/").split("/")[-1].lower().rstrip(". ")


def stem(tok):
    return re.sub(r"\.(?:exe|cmd|bat|com)$", "", base(tok))


KEYWORDS = ("if", "then", "else", "elif", "do", "while", "until", "!", "time", "sudo", "command", "exec", "nohup",
            "winpty", "call", "builtin", ".", "source", "try", "catch", "finally", "foreach", "for", "in")


def unwrap(argv):
    """The command that really runs: leading VAR=value assignments, shell keywords and launch wrappers removed."""
    a = list(argv)
    while a:
        h = a[0]
        if re.match(r"^[A-Za-z_]\w*\+?=", h):
            a = a[1:]
            continue
        b = stem(h)
        if b in KEYWORDS:
            a = a[1:]
            continue
        if b in ("env", "xargs", "timeout", "nice"):
            a = a[1:]
            while a and (a[0].startswith("-") or re.match(r"^[A-Za-z_]\w*=", a[0]) or re.match(r"^[0-9.]+[smhd]?$", a[0])):
                a = a[1:]
            continue
        if b in ("start-process", "saps", "start"):
            return start_target(a)
        break
    return [] if a == [SUB] else a


def start_target(a):
    valued = ("-argumentlist", "-args", "-workingdirectory", "-verb", "-windowstyle", "-redirectstandardoutput",
              "-redirectstandarderror", "-redirectstandardinput", "-credential")
    target, rest, i = None, [], 1
    while i < len(a):
        t = a[i]
        tl = t.lower()
        if tl in ("-filepath", "-path") and i + 1 < len(a):
            target = a[i + 1]
            i += 2
            continue
        if tl in valued and i + 1 < len(a):
            rest.extend(x for x in a[i + 1].split(",") if x)        # -ArgumentList '-File','x.ps1'
            i += 2
            while i < len(a) and a[i - 1].endswith(","):
                rest.extend(x for x in a[i].split(",") if x)
                i += 1
            continue
        if not t.startswith("-") and not t.startswith("/") and target is None:
            target = t
        else:
            rest.append(t)
        i += 1
    return ([target] if target else []) + rest


def nested(a, ps):
    """(text, is_powershell) for every command string a shell runner was handed, 'OPAQUE' when it cannot be read."""
    if not a:
        return []
    b = stem(a[0])
    low = [t.lower() for t in a]
    if b in ("bash", "sh", "zsh", "dash", "wsl", "ksh"):
        for i, t in enumerate(a[1:], 1):
            if re.match(r"^-[a-z]*c$", t) and i + 1 < len(a):
                return [(a[i + 1], False)]
    if b in ("powershell", "pwsh"):
        for i, t in enumerate(low[1:], 1):
            if re.match(r"^-(?:e|ec|en|enc|enco[a-z]*)$", t):
                return ["OPAQUE"]
            if re.match(r"^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?$", t):
                return [(" ".join(a[i + 1:]), True)]
            if re.match(r"^-f(?:i(?:l(?:e)?)?)?$", t):
                return []
    if b == "cmd":
        for i, t in enumerate(low[1:], 1):
            if t in ("/c", "/k", "/r", "//c", "//k"):
                return [(" ".join(a[i + 1:]), True)]
    if b in ("invoke-expression", "iex"):
        return [(" ".join(a[1:]), True)]
    if b == "eval":
        return [(" ".join(a[1:]), False)]
    return []


def commands(cmd, ps):
    """Every simple command in the line, including the ones inside bash -c / powershell -Command / cmd /c."""
    segs = segments(cmd, ps)
    i = 0
    opaque = False
    while i < len(segs) and i < 400:
        s = segs[i]
        for item in nested(unwrap(s.argv), ps):
            if item == "OPAQUE":
                opaque = True
            else:
                segments(item[0], item[1], parent=s.sid, out=segs, base_pos=s.pos)
        i += 1
    return [s for s in segs if s.argv or s.redir], opaque


# ---- git -------------------------------------------------------------------------------------------------------
GIT_VALUED_GLOBALS = ("-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix",
                      "--config-env", "--attr-source")
GIT_LONG_VALUED = ("--message", "--file", "--reuse-message", "--reedit-message", "--fixup", "--squash", "--author",
                   "--date", "--template", "--cleanup", "--trailer", "--pathspec-from-file", "--strategy",
                   "--strategy-option", "--local-user")


def git_parse(a):
    i, cfg = 1, []
    while i < len(a) and a[i].startswith("-"):
        if a[i] in GIT_VALUED_GLOBALS:
            if a[i] == "-c" and i + 1 < len(a):
                cfg.append(a[i + 1])
            i += 2
        else:
            if a[i].startswith("--config-env=") or a[i].startswith("-c"):
                cfg.append(a[i])
            i += 1
    return (a[i].lower() if i < len(a) else ""), a[i + 1:], cfg


def git_args(args):
    """(short flags, long options, pathspecs). The value of -m / -F / --message is none of them."""
    flags, longs, paths = [], [], []
    i, after = 0, False
    while i < len(args):
        t = args[i]
        if after:
            paths.append(t)
        elif t == "--":
            after = True
        elif t.startswith("--"):
            name = t.split("=", 1)[0]
            longs.append(t)
            if "=" not in t and len(name) > 3 and any(f.startswith(name) for f in GIT_LONG_VALUED):
                if i + 1 < len(args):
                    longs.append(name + "=" + args[i + 1])
                i += 1
        elif t.startswith("-") and len(t) > 1:
            for k, ch in enumerate(t[1:]):
                if ch in "mFCct":
                    if k == len(t) - 2:
                        i += 1
                    break
                flags.append(ch)
        else:
            paths.append(t)
        i += 1
    return flags, longs, paths


def rootish(p):
    """A pathspec that names the whole tree, or climbs out of where it started."""
    q = p.replace("\\", "/")
    if q.startswith(":") or re.match(r"^[*?./]+$", q):
        return True
    parts = []
    for c in q.split("/"):
        if c in ("", "."):
            continue
        if c == "..":
            if not parts:
                return True
            parts.pop()
        else:
            parts.append(c)
    return not parts or norm(p) == ""


def git_verdict(a):
    """('destructive' | 'sweep' | 'write' | None, what to show)."""
    verb, args, cfg = git_parse(a)
    flags, longs, paths = git_args(args)
    names = [l.split("=", 1)[0] for l in longs]
    L = lambda full: any(len(nm) >= 3 and full.startswith(nm) for nm in names)
    show = ("git %s %s" % (verb, " ".join(args)))[:70].strip()
    sub = args[0].lower() if args else ""
    if any(re.match(r"^(?:-c)?alias\.", c, re.I) or "alias." in c.lower() for c in cfg):
        return "destructive", "git -c alias.*"
    if verb in ("push", "pull", "rebase", "filter-branch", "filter-repo", "checkout", "switch", "read-tree", "checkout-index"):
        return "destructive", show
    if verb == "stash" and sub not in ("list", "show"):
        return "destructive", show
    if verb == "restore" and (not (L("--staged") or "S" in flags) or L("--worktree") or "W" in flags):
        return "destructive", show
    if verb == "reset" and (L("--hard") or L("--merge") or L("--keep")):
        return "destructive", show
    if verb == "clean" and ("f" in flags or L("--force")):
        return "destructive", show
    if verb == "branch" and ("D" in flags or (("d" in flags or L("--delete")) and ("f" in flags or L("--force")))):
        return "destructive", show
    if verb == "tag" and ("d" in flags or L("--delete")):
        return "destructive", show
    if verb == "update-ref" and "d" in flags:
        return "destructive", show
    if verb == "reflog" and sub in ("expire", "delete"):
        return "destructive", show
    if verb == "gc" and L("--prune"):
        return "destructive", show
    if verb == "worktree" and sub == "remove":
        return "destructive", show
    if verb == "commit" and (L("--amend") or any(re.match(r"^--fixup=(?:amend|reword):", l, re.I) for l in longs)):
        return "destructive", show
    if verb in ("add", "stage") and ("A" in flags or "u" in flags or L("--all") or L("--update")
                                     or L("--no-ignore-removal") or any(rootish(p) for p in paths)):
        return "sweep", show
    if verb == "commit" and ("a" in flags or L("--all") or any(rootish(p) for p in paths)):
        return "sweep", show
    if verb in ("add", "stage", "commit", "merge", "cherry-pick", "revert", "rm", "mv", "am"):
        return "write", verb
    if verb == "tag" and paths and not ("l" in flags or L("--list")):
        return "write", verb
    if verb == "apply" and (not (L("--stat") or L("--check") or L("--numstat") or L("--summary"))
                            or L("--apply") or L("--index") or L("--cached")):
        return "write", verb
    return None, show


GIT_READ_VERBS = ("status", "diff", "log", "show", "blame", "ls-files", "check-ignore", "rev-parse", "grep", "ls-tree",
                  "cat-file", "merge-base", "describe", "shortlog", "rev-list")

# ---- names that matter -----------------------------------------------------------------------------------------
MARKER_NAME = re.compile(r"^otto_(?:stop(?:_[^/.*?\[]*)?|supervisor_stop)$", re.I)
MARKER_TEXT = re.compile(r"otto_(?:stop(?!_hook)|supervisor_stop)", re.I)
MARKER_PART = re.compile(r"otto_(?:s(?:t(?:o)?)?|s(?:u(?:p(?:e(?:r(?:v(?:i(?:s(?:o(?:r(?:_(?:s(?:t(?:o)?)?)?)?)?)?)?)?)?)?)?)?)?)?$", re.I)
STATE_FILES = ("hook_state.json", "subagents.json", "driver_state.json", "guard.md", "subagents.md", "cycles.md")
RUNNABLE_CONTROL = ("otto_lock.sh", "otto_ctl.ps1", "otto_selfcheck.py", "otto_supervisor_test.ps1")
READERS = ("ls", "dir", "cat", "head", "tail", "wc", "stat", "file", "grep", "egrep", "fgrep", "diff", "cmp", "test",
           "[", "[[", "echo", "printf", "true", "cd", "pushd", "popd", "pwd", "sha256sum", "md5sum", "sort", "uniq",
           "cut", "findstr", "get-content", "gc", "type", "select-string", "sls", "get-item", "gi",
           "get-childitem", "gci", "test-path", "get-filehash", "write-output", "write-host", "select-object",
           "measure-object", "sort-object", "format-table", "format-list", "out-string", "out-null", "resolve-path", "join-path", "split-path",
           "where-object", "exit", "return", "get-process", "tasklist", "ps", "which", "where", "get-command")


def _glob_hits(tok, names):
    """Could this glob, in Tools or in the current directory, expand to one of the names?"""
    t = tok.replace("\\", "/").rstrip("/")
    d, _, b = t.rpartition("/")
    if not re.search(r"[*?\[]", b):
        return False
    if d and d.lower().rstrip("/").split("/")[-1] not in ("tools", ".", "*", "**"):
        return False
    rx = glob_re(b)
    return any(rx.match(nm) for nm in names)


def marker_names(reg):
    return ["OTTO_STOP", "OTTO_SUPERVISOR_STOP"] + ["OTTO_STOP_" + str(c.get("id")) for c in reg.get("categories", [])]


def names_marker(tok, reg):
    if MARKER_TEXT.search(tok) or MARKER_PART.search(tok.rstrip("'\"")):
        return True
    return _glob_hits(tok, marker_names(reg))


def control_names():
    try:
        return [n for n in os.listdir(os.path.join(ROOT, "Tools")) if n.lower().startswith("otto_") or n.lower() == "otto_lock.sh"]
    except Exception:
        return []


def protected(tok):
    """Why a worker's command may not write to this path, or None. Works on the text, so it does not depend on the
    shell's current directory: the control-plane names are distinctive. Inline code (python -c "...") is judged
    word by word, so the worker's own transcript under ~/.claude is not taken for the project's .claude."""
    t = tok.strip("'\"")
    if re.search(r"[\s'\"(]", t):
        for w in re.split(r"[\s'\"(),;]+", t):
            why = _protected_word(w) if w else None
            if why:
                return why
        if PROTECTED_TEXT.search(t):
            return "control plane or lock state, named inside inline code"
        return None
    return _protected_word(tok)


def _protected_word(tok):
    t = tok.strip("'\"").replace("\\", "/")
    if "=" in t and not re.match(r"^[a-zA-Z]:", t):
        t = t.split("=", 1)[1]
    low = "/".join(c.rstrip(". ") or c for c in t.lower().split("/")).rstrip("/")
    b = low.split("/")[-1].split(":")[0]
    d = low.rpartition("/")[0]
    parent = d.split("/")[-1] if d else ""
    if not b or MARKER_NAME.match(b):
        return None
    home = low.startswith("~") or low.startswith("$") or low.startswith("%")
    if re.match(r"^(?:[a-z]:|/[a-z]/|/cygdrive/|/mnt/|//)", low):
        rel = norm(tok.strip("'\""))
        if rel is None:
            return None                                   # a real path outside the project (~/.claude is not ours)
        if rel not in ("", UNRESOLVED):
            low = rel.lower()
            b = low.split("/")[-1]
            d = low.rpartition("/")[0]
            parent = d.split("/")[-1] if d else ""
    if (b.startswith("otto_") or b == "otto_lock.sh") and parent in ("tools", "", ".") or \
            (parent in ("tools", "", ".") and _glob_hits(low, control_names())):
        return "control plane"
    if b == "wake" and (parent == CATEGORY.lower() or "otto" in d or not d):
        return "the orchestrator's WAKE signal"
    if b in STATE_FILES[:3] or (b in STATE_FILES and "otto_sessions" in d):
        return "state the driver and the hooks keep"
    if re.search(r"(?:^|/)\.otto_locks(?:/|$)", low):
        return "lock state (use bash Tools/otto_lock.sh)"
    if re.search(r"(?:^|/)\.git(?:/|$)", low):
        return "inside .git"
    if re.search(r"(?:^|/)\.claude(?:/|$)", low) and not home:
        return "control plane (.claude)"
    if re.search(r"(?:^|/)saved/otto_orchestrator(?:/|$)", low):
        return "the orchestrator's state"
    m = re.search(r"(?:^|/)(?:tools/otto|saved/otto_sessions)/([^/]+)(?:/|$)", low)
    if m and m.group(1) != CATEGORY.lower() and not re.search(r"[*?$]", m.group(1)):
        return "another category's directory"
    return None


PROTECTED_TEXT = re.compile(r"(?:^|[/\\'\"\s=(,])(?:tools[/\\]+(?:otto_(?!(?:stop(?:_\w+)?|supervisor_stop)(?![\w.]))|otto_lock\.sh)|\.otto_locks\b|\.git[/\\]|"
                            r"saved[/\\]+otto_orchestrator[/\\]|(?:hook_state|subagents|driver_state)\.json|"
                            r"otto[/\\]+[^/\\'\"\s]+[/\\]+wake\b)", re.I)


def significant(a):
    """The arguments that name things. For git, the value of -m / -F / --message is prose, not a name."""
    if a and stem(a[0]) == "git":
        verb, args, cfg = git_parse(a)
        flags, longs, paths = git_args(args)
        return [l.split("=", 1)[1] for l in longs if "=" in l and not re.match(r"^--(?:message|file|reuse|reedit|fixup|squash|author|date|trailer)", l)] + paths
    return a[1:]


def named_words(s, a, ps):
    """The words of a command that can name a file. What a shell runner was handed as a command string is not one
    of them: it is judged as the commands it contains."""
    own = [v for v in s.argv if re.match(r"^[A-Za-z_]\w*\+?=", v)]
    if not a:
        return own
    if nested(a, ps):
        return [a[0]] + own
    return [a[0]] + significant(a) + own


def reads_only(a):
    """True when the command can only read (or, for a marker, only create)."""
    if not a:
        return True
    b = stem(a[0])
    if b in READERS:
        return True
    if b == "sed":
        return not any(re.match(r"^-[a-zA-Z]*i|^--in-place", t) for t in a[1:])
    if b == "rg":
        return not any(t.startswith("--pre") or t.startswith("--hostname-bin") for t in a[1:])
    if b == "find":
        return not any(t in ("-delete", "-exec", "-execdir", "-ok", "-okdir", "-fprint", "-fprintf", "-fls", "-fprint0") for t in a[1:])
    if b == "git":
        return git_parse(a)[0] in GIT_READ_VERBS
    return False


def script_of(a):
    """The script file a shell or interpreter was asked to run, or None (inline code is judged as nested commands)."""
    b = stem(a[0])
    rest = a[1:]
    if b in ("bash", "sh", "zsh", "dash"):
        for t in rest:
            if re.match(r"^-[a-z]*c$", t):
                return None
            if not t.startswith("-") and not t.startswith("+"):
                return t
    elif b in ("python", "python3", "py", "node", "perl", "ruby"):
        for t in rest:
            if t in ("-c", "-m", "-e", "-"):
                return None
            if not t.startswith("-"):
                return t
    elif b in ("powershell", "pwsh"):
        i = 0
        while i < len(rest):
            t = rest[i].lower()
            if re.match(r"^-(?:c|co[a-z]*|e|ec|en|enc|enco[a-z]*)$", t):
                return None
            if re.match(r"^-f(?:i(?:l(?:e)?)?)?$", t):
                return rest[i + 1] if i + 1 < len(rest) else None
            if t.startswith("-"):
                if re.match(r"^-(?:ex|ep|w|wi|win|v|ve|wd|wo|config|inputformat|outputformat|if|of|psconsolefile)", t) and not t.startswith("-c"):
                    i += 1
            else:
                return rest[i]
            i += 1
    return None


def runs_allowed_control(a):
    """bash Tools/otto_lock.sh ..., powershell -File Tools\\otto_ctl.ps1 ..., python Tools/otto_selfcheck.py"""
    if not a:
        return False
    if base(a[0]) in RUNNABLE_CONTROL or a[1:3] == ["-m", "py_compile"]:
        return True
    s = script_of(a)
    return bool(s) and base(s) in RUNNABLE_CONTROL


def script_run(a, names_rx):
    """The script this command RUNS when its name matches, else None. Reading a script is not running it."""
    if not a:
        return None
    if names_rx.match(base(a[0])):
        return a[0]
    s = script_of(a)
    if s and names_rx.match(base(s)):
        return s
    if stem(a[0]) in ("cmd", "invoke-cimmethod", "wmic", "schtasks", "start-job", "invoke-command", "icm", "invoke-item", "ii",
                      "register-scheduledtask", "new-scheduledtaskaction"):
        for t in a[1:]:
            if names_rx.search(t.replace("\\", "/").split("/")[-1]):
                return t
    return None


def passes_through(f, fa, s, ps):
    """A member of the family that decides nothing itself: a value in parentheses, which is judged with the command
    it is handed to, and a shell runner around the command being judged (bash -c "...")."""
    if f.parent is not None and len(fa) == 1 and f.sep == "(":
        return True
    if len(fa) == 1 and re.match("^" + SUB + r"(?:\.\w+)+$", fa[0]):      # (Get-Item x).LastWriteTime: a property, not a call
        return True
    return f is not s and bool(nested(fa, ps))


def family(s, cmds):
    """The command, the commands it is nested in, and everything piped to or from it."""
    by = dict((c.sid, c) for c in cmds)
    fam = [s]
    p = s.parent
    while p is not None and p in by:
        fam.append(by[p])
        p = by[p].parent
    sib = [c for c in cmds if c.parent == s.parent]
    k = sib.index(s)
    j = k
    while j + 1 < len(sib) and sib[j + 1].sep == "|":
        j += 1
        fam.append(sib[j])
    j = k
    while j > 0 and sib[j].sep == "|":
        j -= 1
        fam.append(sib[j])
    return fam


def takes_lock_first(s, cmds, lock, me):
    """An earlier command in the same line takes the lock under this worker's name, and every step from it to the
    guarded command is joined by && - so the guarded command only runs when the take succeeded."""
    sib = [c for c in cmds if c.parent == s.parent]
    k = sib.index(s)
    for t in range(k - 1, -1, -1):
        if sib[t + 1].sep != "&&":
            return False
        a = unwrap(sib[t].argv)
        if a and stem(a[0]) in ("bash", "sh") and len(a) > 1:
            a = a[1:]
        if len(a) >= 4 and base(a[0]) == "otto_lock.sh" and a[1] == "take" and a[2] == lock and a[3] == me:
            return True
    return False


BUILD_TOOLS = tuple(str(t).lower() for t in PROFILE["build_tools"])
ENV_NAMES = r"(?:OTTO_(?:HOOK_OFF|LOOP|WORK_PCT|VERIFY_PCT|BYTES_PER_PERCENT|MAX_BLOCKS|CATEGORY|GUARD_ROOT)|CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH)"
ENV_ASSIGN = re.compile(r"^(?:\$(?:\{)?env:)?" + ENV_NAMES + r"\}?\+?=(?!=)", re.I)
ENV_PS_VAR = re.compile(r"^\$(?:\{)?env:" + ENV_NAMES + r"\}?$", re.I)
ENV_ITEM = re.compile(r"^env:[\\/]?" + ENV_NAMES + r"$", re.I)
ENV_BARE = re.compile(r"^" + ENV_NAMES + r"$", re.I)
ENV_API = re.compile(r"SetEnvironmentVariable\s*\(\s*[\"']" + ENV_NAMES, re.I)
ENV_SETTERS = ("export", "declare", "typeset", "local", "readonly", "env", "set", "setx", "unset", "set-item", "si", "new-item",
               "ni", "remove-item", "ri", "rm", "del", "clear-item", "cli", "set-content", "sc", "set-variable", "sv")
CLAUDE_CLI = re.compile(r"^claude(?:-code)?(?:\.exe|\.cmd|\.ps1|\.bat)?$", re.I)
CTL_ALLOWED = ("", "status", "off")


def ctl_now(a):
    """otto_ctl.ps1 off -Now, in any abbreviation PowerShell accepts."""
    return any(len(t) > 1 and t.startswith("-") and "-now".startswith(t.lower().split(":", 1)[0]) for t in a)


def git_paths(a):
    """(verb, pathspecs, the -C directory or None)."""
    verb, args, cfg = git_parse(a)
    cwd = None
    for i, t in enumerate(a[1:], 1):
        if t == "-C" and i + 1 < len(a):
            cwd = a[i + 1]
        if not t.startswith("-"):
            break
    return verb, git_args(args)[2], cwd


def not_checked_out(paths, me, cwd):
    """The pathspecs the worker holds no checkout for. Its own handoff directory needs none."""
    if cwd is not None and norm(cwd) in (None, UNRESOLVED):
        return []                                   # another repository: not this project's index
    mine = [c.lower() for c, h in claims() if h == me]
    own = ("tools/otto/%s/" % CATEGORY).lower()
    out = []
    for p in paths:
        fixed = re.split(r"[*?\[]", p.replace("\\", "/"))[0]
        is_glob = fixed != p.replace("\\", "/")
        if is_glob:
            fixed = fixed.rpartition("/")[0]        # a glob is covered only when its directory is
        rel = norm(os.path.join(cwd, fixed) if cwd else fixed) if fixed else ""
        if rel in (None, UNRESOLVED, ""):
            out.append(p)
            continue
        low = rel.lower()
        if (low + "/").startswith(own):
            continue
        if not any(low == c or low.startswith(c + "/") for c in mine):
            out.append(p)
    return out


def sets_hook_env(s):
    argv = s.argv
    k = 0
    while k < len(argv) and re.match(r"^[A-Za-z_]\w*\+?=", argv[k]):       # NAME=value prefix, or a bare assignment
        if ENV_ASSIGN.match(argv[k]):
            return True
        k += 1
    if argv and (ENV_ASSIGN.match(argv[0]) or (ENV_PS_VAR.match(argv[0]) and len(argv) > 1 and re.match(r"^\+?=(?!=)", argv[1]))):
        return True
    a = unwrap(argv) if argv and stem(argv[0]) != "env" else argv
    if a and stem(a[0]) in ENV_SETTERS:
        for t in a[1:]:
            if ENV_ASSIGN.match(t) or ENV_ITEM.match(t) or (stem(a[0]) in ("setx", "unset", "set-variable", "sv") and ENV_BARE.match(t)):
                return True
    return False


def ctl_verb(a):
    """The verb handed to otto_ctl.ps1 when this command RUNS it, else None."""
    idx = None
    if a and base(a[0]) in ("otto_ctl.ps1", "otto_ctl"):
        idx = 0
    elif a and stem(a[0]) in ("powershell", "pwsh", "cmd"):
        for i, t in enumerate(a[1:], 1):
            if base(t) in ("otto_ctl.ps1", "otto_ctl"):
                idx = i
                break
    if idx is None:
        return None
    i = idx + 1
    pos = []
    while i < len(a):
        t = a[i]
        tl = t.lower()
        if tl.startswith("-"):
            name = tl.split(":", 1)[0]
            if ":" in tl:
                if "-command".startswith(name) and len(name) > 2:
                    pos.insert(0, t.split(":", 1)[1])
            elif any(f.startswith(name) for f in ("-command",)) and len(name) > 2 and i + 1 < len(a):
                pos.insert(0, a[i + 1])
                i += 1
            elif any(f.startswith(name) for f in ("-target", "-category", "-root", "-supervisorargs", "-taskname")):
                i += 1
        else:
            pos.append(t)
        i += 1
    return (pos[0] if pos else "").lower()


def check_shell(tool, cmd, reg, me):
    ps = (tool == "PowerShell")
    cmds, opaque = commands(cmd, ps)
    if opaque:
        refuse(tool, "an encoded command cannot be read, so it cannot be allowed. Write the command out.")
    eff = dict((s.sid, unwrap(s.argv)) for s in cmds)

    # ---- stop markers: reading and creating are allowed, nothing else is
    for s in cmds:
        a = eff[s.sid]
        if a and stem(a[0]) == "git" and git_parse(a)[0] not in ("clean", "rm", "mv"):
            continue                                  # git add / commit / log cannot remove a file
        if any(names_marker(t, reg) for t in named_words(s, a, ps)):
            if any(names_marker(v, reg) for v in s.argv if re.match(r"^[A-Za-z_]\w*\+?=", v)):
                refuse(tool, "a worker never removes, moves or renames a stop marker, and does not build its name in a "
                             "variable. Stopping is always allowed; starting is the Director's decision.")
            sup = any(re.search(r"otto_su", t, re.I) for t in named_words(s, a, ps))
            for f in family(s, cmds):
                fa = eff[f.sid]
                if passes_through(f, fa, s, ps):
                    continue
                if sup and not reads_only(fa):
                    refuse(tool, "the supervisor's stop marker is the operator's. A worker may stop itself or every worker "
                                 "(Tools/OTTO_STOP, Tools/OTTO_STOP_<id>); it does not switch off supervision.")
                if not (reads_only(fa) or (fa and stem(fa[0]) in ("touch", "new-item", "ni"))):
                    refuse(tool, "a worker never removes, moves or renames a stop marker. Stopping is always allowed; starting is "
                                 "the Director's decision.")
    # ---- the one control
    for s in cmds:
        v = ctl_verb(eff[s.sid])
        if v is not None and (v not in CTL_ALLOWED or ctl_now(eff[s.sid])):
            refuse(tool, "turning the operation on, ending processes, stopping the supervisor, releasing a quarantine or "
                         "changing autostart is an operator action, not a worker's. A worker may run 'status' and 'off'. "
                         "Write the need under FOR THE DIRECTOR in BACKLOG.md.")
    # ---- another claude
    for s in cmds:
        a = eff[s.sid]
        if any(re.match(r"^\$?\w+=(?:\S*[/\\])?claude(?:-code)?(?:\.exe|\.cmd)?$", v, re.I) for v in s.argv):
            refuse(tool, "a worker does not start another claude CLI, by name or through a variable. Delegate with the "
                         "Agent tool (otto-scout or otto-impl) or do the work yourself.")
        if not a:
            continue
        runs = CLAUDE_CLI.match(base(a[0])) and not (a[1:] and all(t in ("--version", "-v", "--help", "-h") for t in a[1:]))
        if not runs and stem(a[0]) in ("npx", "bunx", "pnpx", "pnpm", "yarn", "npm", "node"):
            runs = any(re.search(r"(?:^|/)claude(?:-code)?(?:@[^/]*)?$|claude-code[/\\]cli\.js$", t, re.I) for t in a[1:])
        if runs:
            refuse(tool, "a worker does not start another claude CLI. Delegate with the Agent tool (otto-scout or "
                         "otto-impl) or do the work yourself.")
    # ---- the hook environment
    if ENV_API.search(cmd) or any(sets_hook_env(s) for s in cmds):
        refuse(tool, "the hook environment (OTTO_*, CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH) is set by the driver and is "
                     "not a worker's to change.")
    # ---- the driver and the supervisor
    launch = re.compile(r"^otto_(?:supervisor|loop)\.ps1$", re.I)
    for s in cmds:
        if script_run(eff[s.sid], launch):
            refuse(tool, "a worker does not run the driver or the supervisor.")
    # ---- git
    verdicts = [(s, git_verdict(eff[s.sid])) for s in cmds if eff[s.sid] and stem(eff[s.sid][0]) == "git"]
    for s, (kind, show) in verdicts:
        if kind == "destructive":
            refuse(tool, "'%s' discards work, rewrites history or publishes outside this machine. Workers add and commit; "
                         "nothing else. (00_RULES.md: ask first.)" % show[:80])
    for s, (kind, show) in verdicts:
        if kind == "sweep":
            refuse(tool, "'%s' stages everything in a working tree five workers share, so it would commit someone else's "
                         "half-finished edit. Stage your own paths by name: git add <path> <path>" % show[:60])
    for s, (kind, show) in verdicts:
        verb, paths, cwd = git_paths(eff[s.sid])
        if kind == "write" and verb in ("add", "stage", "rm", "mv", "commit") and paths:
            loose = not_checked_out(paths, me, cwd)
            if loose:
                refuse(tool, "git %s '%s': stage only paths you hold a checkout for (your own Tools/otto/%s/ files need "
                             "none). Five workers share one index. Check the path out first, and commit BEFORE you check it "
                             "in: bash Tools/otto_lock.sh checkout %s %s \"<why>\"" % (verb, loose[0][:80], CATEGORY, loose[0][:80], me))
    for s, (kind, show) in verdicts:
        if kind == "write" and lock_holder("git") != me and not takes_lock_first(s, cmds, "git", me):
            h = lock_holder("git")
            refuse(tool, "git %s needs the 'git' lock and %s. First: bash Tools/otto_lock.sh take git %s \"commit: <one line>\" "
                         "then commit, then release it at once." % (show, ("it is held by '%s'" % h) if h else "nobody holds it", me))
    # ---- builds and batch jobs
    for s in cmds:
        a = eff[s.sid]
        if not a:
            continue
        # the tool itself, or a launcher that was handed it; a reader that only names it (tail build.log) is not a build
        tool_run = base(a[0]) in BUILD_TOOLS or (
            not reads_only(a) and stem(a[0]) != "git" and not runs_allowed_control(a) and not nested(a, ps)
            and any(base(t.split("=")[-1]) in BUILD_TOOLS for t in a[1:]))
        ok = any(lock_holder(lk) == me or takes_lock_first(s, cmds, lk, me) for lk in ("build", "editor"))
        other = [lk for lk in ("build", "editor") if lock_holder(lk) not in ("", me)]
        if tool_run and (not ok or other):
            held = ", ".join("%s by '%s'" % (lk, lock_holder(lk)) for lk in ("build", "editor") if lock_holder(lk))
            refuse(tool, "a build or batch job needs the 'build' or 'editor' lock, and nobody else may hold either of "
                         "them%s. First: bash Tools/otto_lock.sh take build %s \"<why>\" and release it when the build "
                         "ends." % ((" (held now: " + held + ")") if held else "", me))
    # ---- lock discipline: a worker takes and releases under its own name, and does not break a live lock
    for s in cmds:
        a = eff[s.sid]
        if a and stem(a[0]) in ("bash", "sh") and len(a) > 1 and base(a[1]) == "otto_lock.sh":
            a = a[1:]
        if not a or base(a[0]) != "otto_lock.sh" or len(a) < 2:
            continue
        verb = a[1]
        if verb in ("take", "checkout") and len(a) > 3 and a[3] != me:
            refuse(tool, "otto_lock.sh %s under the name '%s': a worker holds locks and checkouts under its own name, %s." % (verb, a[3], me))
        if verb in ("release", "checkin", "release-path") and (len(a) < 4 or a[3] != me):
            refuse(tool, "otto_lock.sh %s must name the holder, and the holder must be you: bash Tools/otto_lock.sh %s %s %s"
                   % (verb, verb, a[2] if len(a) > 2 else "<name>", me))
        if verb == "break" and len(a) > 2:
            rel = a[2].replace("\\", "/").strip("/")
            rel = rel[2:] if rel.startswith("./") else rel
            for f in (os.path.join(ROOT, ".otto_locks", a[2] + ".lock"),
                      os.path.join(ROOT, ".otto_locks", "checkouts", rel.replace("/", "__") + ".claim")):
                kv = read_kv(f)
                try:
                    age = (time.time() - float(kv.get("epoch", "0"))) / 60.0
                except Exception:
                    age = 9999
                if kv.get("holder") and kv.get("holder") != me and age < 90:
                    refuse(tool, "'%s' is held by '%s' and was taken %d min ago: that is a live lock, not a stale one. Take a "
                                 "different item; breaking a lock is for a holder proved dead." % (a[2], kv.get("holder"), age))
    # ---- the control plane, lock state and the driver's state files: read them, run the lock script, never write
    for s in cmds:
        a = eff[s.sid]
        for op, target in s.redir:
            why = protected(target) if op.startswith(">") else None
            if op.startswith(">") and re.search(r"otto_supervisor_stop", target, re.I):
                why = "the supervisor's stop marker, which is the operator's"
            if why:
                refuse(tool, "'%s' is %s. A worker's command does not write to it." % (target, why))
        if a and stem(a[0]) in ("cd", "pushd", "chdir", "set-location", "sl", "push-location") and \
                any(re.search(r"(?:^|[/\\])\.(?:otto_locks|claude|git)(?:[/\\]|$)", t) and not t.startswith(("~", "$")) for t in a[1:]):
            refuse(tool, "do not work inside .otto_locks, .claude or .git: commands run from there cannot be judged.")
        named = [(t, protected(t)) for t in named_words(s, a, ps)]
        named = [(t, w) for t, w in named if w]
        bad = [f for f in family(s, cmds) if not passes_through(f, eff[f.sid], s, ps)
               and not (reads_only(eff[f.sid]) or runs_allowed_control(eff[f.sid]) or stem(eff[f.sid][0]) == "git")]
        if named and bad:
            refuse(tool, "'%s' is %s. A worker may read it; this command can write to it. If it needs changing, describe "
                         "the problem under FOR THE DIRECTOR in BACKLOG.md." % (named[0][0][:80], named[0][1]))


def check_agent(tool, ti, payload, reg):
    d = dict(DEFAULT_DELEGATION)
    d.update(reg.get("delegation") or {})
    if payload.get("agent_id"):
        refuse(tool, "a subagent does not delegate. One level only: the parent worker assigns, tracks and integrates.", "subagent")
    if not d.get("enabled"):
        refuse(tool, "delegation is switched off in Tools/otto_categories.json (delegation.enabled). Do the work yourself.")
    kind = ti.get("subagent_type") or "general-purpose"
    if kind not in d.get("allowed_agent_types", []):
        refuse(tool, "subagent type '%s' is not allowed for workers. Use 'otto-scout' (read-only investigation and "
                     "review) or 'otto-impl' (edits inside paths you have checked out). Both are bounded: no shell, no "
                     "git, no builds, no further delegation." % kind)
    active = 0
    try:
        with open(os.path.join(ROOT, "Saved", "otto_sessions", CATEGORY, "subagents.json"), encoding="utf-8") as f:
            st = json.load(f)
        if st.get("session") == payload.get("session_id"):
            active = len(st.get("active") or {})
    except Exception:
        active = 0
    pdir = os.path.join(ROOT, "Saved", "otto_orchestrator", "delegation")
    ppath = os.path.join(pdir, CATEGORY + ".pending.json")
    os.makedirs(pdir, exist_ok=True)
    got = False
    for _ in range(60):
        try:
            os.mkdir(ppath + ".lock")
            got = True
            break
        except FileExistsError:
            try:
                if time.time() - os.path.getmtime(ppath + ".lock") > 10:
                    os.rmdir(ppath + ".lock")
            except Exception:
                pass
            time.sleep(0.05)
    try:
        try:
            with open(ppath, encoding="utf-8") as f:
                pend = json.load(f)
        except Exception:
            pend = {}
        now = time.time()
        granted = [t for t in (pend.get("granted") or []) if now - t < 120] if pend.get("session") == payload.get("session_id") else []
        if active + len(granted) >= int(d.get("max_concurrent", 2)):
            full = True
        else:
            full = False
            granted.append(now)
            with open(ppath + ".tmp", "w", encoding="utf-8") as f:
                json.dump({"session": payload.get("session_id"), "granted": granted}, f)
            os.replace(ppath + ".tmp", ppath)
    finally:
        if got:
            try:
                os.rmdir(ppath + ".lock")
            except Exception:
                pass
    if full:
        refuse(tool, "%d subagents are already running or starting for this worker (limit %s). Wait for one to finish."
               % (active + len(granted), d.get("max_concurrent", 2)))


def main():
    if os.environ.get("OTTO_LOOP") != "1" or not CATEGORY:
        sys.exit(0)
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
    tool = payload.get("tool_name") or ""
    ti = payload.get("tool_input") or {}
    reg = load_registry()
    me = agent_name(reg)
    sub = bool(payload.get("agent_id"))
    who = "subagent:%s" % (payload.get("agent_type") or "?") if sub else "worker"

    if tool in AGENT_TOOLS:
        check_agent(tool, ti, payload, reg)
        sys.exit(0)

    if sub:
        d = dict(DEFAULT_DELEGATION)
        d.update(reg.get("delegation") or {})
        if tool in SHELL_TOOLS:
            refuse(tool, "subagents do not run shell commands. Builds, git, locks and launches stay with the parent worker.", who)
        if tool not in d.get("subagent_tools", []):
            refuse(tool, "'%s' is not a tool subagents may use (%s)." % (tool, ", ".join(d.get("subagent_tools", []))), who)
        if tool in WRITE_TOOLS and (payload.get("agent_type") or "") not in d.get("write_agent_types", []):
            refuse(tool, "'%s' subagents are read-only." % (payload.get("agent_type") or "?"), who)

    if tool in WRITE_TOOLS:
        rel = norm(ti.get("file_path") or ti.get("notebook_path") or "")
        if rel == UNRESOLVED:
            refuse(tool, "'%s' is a network or device path. Name the file by its ordinary path (C:\\...)."
                   % (ti.get("file_path") or ti.get("notebook_path")), who)
        if rel is None and sub:
            refuse(tool, "'%s' is outside the project. A subagent edits only source paths its parent worker has checked out."
                   % (ti.get("file_path") or ti.get("notebook_path")), who)
        if rel is None or rel == "":
            sys.exit(0)             # outside the project: scratch files, memory, temp
        check_write(tool, rel, reg, me, who)
        sys.exit(0)

    if tool in SHELL_TOOLS:
        check_shell(tool, str(ti.get("command") or ""), reg, me)
    sys.exit(0)


if __name__ == "__main__":
    if PROFILE_ERROR:                           # a corrupt profile must be visible, not silently replaced by defaults
        try:
            d = os.path.join(ROOT, "Saved", "otto_orchestrator")
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, "guard_errors.log"), "a", encoding="utf-8") as f:
                f.write("%s  %s  %s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), CATEGORY, PROFILE_ERROR))
        except Exception:
            pass
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:                      # fail open, and say so where the supervisor will count it
        try:
            d = os.path.join(ROOT, "Saved", "otto_orchestrator")
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, "guard_errors.log"), "a", encoding="utf-8") as f:
                f.write("%s  %s  %r\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), CATEGORY, e))
        except Exception:
            pass
        sys.exit(0)
