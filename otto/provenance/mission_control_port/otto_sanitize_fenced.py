"""Mechanical sanitize of the OTTO tree: Cecelia/P19/Unreal-project names -> OTTO / neutral placeholders.

Order matters: specific rules run before generic ones. Preserves BOM and line endings (bytes in, bytes out).
Run:  python3.13 -I otto_sanitize.py <OTTO dir>   -> writes OTTO_SANITIZE_REPORT.json next to the dir's README
"""
import json
import os
import re
import sys

ROOT = sys.argv[1]
TEXT_EXT = {".md", ".json", ".py", ".ps1", ".sh", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css",
            ".html", ".toml", ".cmd", ".txt", ".yml", ".yaml", ".ini", ".cs", ""}

# (regex, replacement). Applied top to bottom to file CONTENT and to file/dir NAMES.
RULES = [
    # --- absolute paths and the project's own name ---------------------------------------------
    (r"C:[\\/]Users[\\/]gusta[\\/]Documents[\\/]01_Unreal[\\/]01_UNREAL_PROJECTS[\\/]Project19_UE58", "<PROJECT_ROOT>"),
    (r"C:[\\/]Users[\\/]gusta[\\/]Documents[\\/]01_Unreal[\\/]P19_MissionControl2?", "<DASHBOARD_ROOT>"),
    (r"Z:[\\/]UE58_BETA[\\/]P19_58_BACKUPS", "<EVIDENCE_DIR>"),
    (r"Z:[\\/]UE58_BETA", "<EVIDENCE_ROOT>"),
    (r"C:[\\/]Users[\\/]gusta", "<HOME>"),
    (r"Project19_UE58", "PROJECT"),
    (r"P19_58", "APP"),
    (r"P19DEV_MOVE", "APP"),
    # --- the assistant / control-plane name ----------------------------------------------------
    (r"P19 Cecelia", "OTTO"),
    (r"P19Cecelia-", "OTTO-"),
    (r"p19_cecelia_", "otto_"),
    (r"CECELIA", "OTTO"),
    (r"Cecelia", "Otto"),
    (r"cecelia", "otto"),
    # --- the project-supplied commands the control plane gates on ------------------------------
    (r"p19_lock", "otto_lock"),
    (r"p19_locks", "otto_locks"),
    (r"P19_NIGHTLY", "OTTO_VERIFY"),
    (r"p19_nightly", "otto_verify"),
    (r"p19_hub_soak", "otto_soak"),
    (r"p19_selftest", "otto_selftest"),
    (r"p19_editor", "otto_editor"),
    (r"p19_tokyo_stills", "otto_stills"),
    (r"p19_combat_report", "otto_report"),
    (r"p19_cd_session", "otto_session"),
    # --- project identifiers --------------------------------------------------------------------
    (r"L_P19_", "L_"),
    (r"\bP19_(?=[A-Z])", "OTTO_"),   # env vars: P19_AGENT -> OTTO_AGENT
    (r"P19(?=[A-Z])", "Proj"),       # P19RaceHUD -> ProjRaceHUD
    (r"\bp19\.", "proj."),           # console commands p19.ui.shot -> proj.ui.shot
    (r"\bp19_", "proj_"),
    (r"\.p19\b", ".proj"),
    (r"\bP19\b", "PROJECT"),
    (r"\bp19\b", "project"),
    # --- people ---------------------------------------------------------------------------------
    (r"FOR THE CD", "FOR THE DIRECTOR"),
    (r"Creative Director", "Director"),
    (r"\bCD\b", "DIRECTOR"),
]
COMPILED = [(re.compile(p), r) for p, r in RULES]


def sub_text(s):
    n = 0
    for rx, rep in COMPILED:
        s, k = rx.subn(rep, s)
        n += k
    return s, n


def is_text(path):
    ext = os.path.splitext(path)[1].lower()
    if ext not in TEXT_EXT:
        return False
    with open(path, "rb") as f:
        return b"\x00" not in f.read(4096)


report = {"files_changed": 0, "replacements": 0, "renamed": [], "skipped_binary": [], "errors": []}

# 1. contents
for dp, dn, fn in os.walk(ROOT):
    dn[:] = [d for d in dn if d not in ('node_modules', 'dist', '.git')]
    for name in fn:
        p = os.path.join(dp, name)
        if not is_text(p):
            report["skipped_binary"].append(os.path.relpath(p, ROOT))
            continue
        raw = open(p, "rb").read()
        bom = raw.startswith(b"\xef\xbb\xbf")
        body = raw[3:] if bom else raw
        try:
            text = body.decode("utf-8")
        except UnicodeDecodeError:
            try:
                text = body.decode("cp1252")
                enc = "cp1252"
            except Exception as e:  # pragma: no cover
                report["errors"].append(f"{p}: {e}")
                continue
        else:
            enc = "utf-8"
        new, n = sub_text(text)
        if n:
            out = new.encode(enc)
            if bom:
                out = b"\xef\xbb\xbf" + out
            tmp = p + ".tmp"
            with open(tmp, "wb") as f:
                f.write(out)
            os.replace(tmp, p)
            report["files_changed"] += 1
            report["replacements"] += n

# 2. names, deepest first
for dp, dn, fn in os.walk(ROOT, topdown=False):
    if any(p in ('node_modules', 'dist', '.git') for p in dp.split(os.sep)):
        continue
    for name in fn + dn:
        new, n = sub_text(name)
        if n and new != name:
            src, dst = os.path.join(dp, name), os.path.join(dp, new)
            if os.path.exists(dst):
                report["errors"].append(f"rename collision: {src} -> {dst}")
                continue
            os.rename(src, dst)
            report["renamed"].append(os.path.relpath(dst, ROOT))

json.dump(report, open(os.path.join(os.path.dirname(ROOT), "mc_sanitize_report.json"), "w"), indent=1)
print(json.dumps({k: (v if not isinstance(v, list) else len(v)) for k, v in report.items()}))
