"""Pass 2: strip engine- and game-specific vocabulary from OTTO so it is a universal project automation suite.
Order matters (specific before generic). Preserves BOM / line endings. Idempotent.
Run: python3.13 -I otto_universalize.py <OTTO dir> [--dry]
"""
import json
import os
import re
import sys

ROOT = sys.argv[1]
DRY = "--dry" in sys.argv
TEXT_EXT = {".md", ".json", ".py", ".ps1", ".sh", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".css", ".html", ".toml",
            ".cmd", ".txt", ".yml", ".yaml", ".ini", ""}
SKIP_DIRS = {"node_modules", ".git", "dist", "provenance"}

RULES = [
    # product / project names
    (r"Project 19 Mission Control", "OTTO Mission Control"),
    (r"Project 19", "the project"),
    (r"Project19", "the project"),
    # engine toolchain
    (r"Run-NightlyGauntlet", "Run-Nightly"),
    (r"UnrealBuildTool", "AppBuildTool"), (r"unrealbuildtool", "appbuildtool"),
    (r"UnrealEditor-Cmd", "AppRunner-Cmd"), (r"unrealeditor-cmd", "apprunner-cmd"),
    (r"UnrealEditor", "AppRunner"), (r"unrealeditor", "apprunner"),
    (r"LyraEditor", "AppEditor"), (r"Lyra", "BaseTemplate"),
    (r"Unreal Engine", "the engine"), (r"UE ?5\.\d+(?:\.\d+)?", "the engine"), (r"UE_5\.8", "Engine"),
    (r"Unreal", "App"), (r"unreal", "app"),
    (r"\.uproject", ".cfg"), (r"\.umap", ".map"), (r"\.uasset", ".asset"), (r"\.uplugin", ".plugin"),
    (r"-nullrhi", "-headless"), (r"Live Coding", "hot reload"), (r"commandlet", "batch job"),
    (r"Nanite|Megascans|Cesium|PCG|Blueprint", "asset"),
    (r"Gauntlet", "Nightly"), (r"gauntlet", "nightly"),
    # game / world vocabulary that leaked into prose
    (r"GBWPowerfulHit|GBWThrow|GBW", "vendor"),
    (r"FlowMove", "traversal"), (r"Pyroxis|PYROXIS", "hero"),
    (r"City Sample|CitySample", "sample"),
    (r"\bRio Real\b|\bRio\b|\bRIO\b", "world"), (r"\bTokyo\b", "world"),
    (r"Anthem|NFSU2|NFS Heat|Spider-Man", "reference"),
    # identifier prefixes left by pass 1
    (r"\bProj(?=[A-Z])", ""), (r"\bproj_", "app_"), (r"\bproj\.", "app."),
    (r"Plugins/(?:Race|Combat)[A-Za-z]*/Source/", "src/"),
    (r"\bPROJECT\b", "PROJECT"),
]
COMPILED = [(re.compile(p), r) for p, r in RULES]


def sub(s):
    n = 0
    for rx, rep in COMPILED:
        s, k = rx.subn(rep, s)
        n += k
    return s, n


changed = 0
total = 0
renamed = []
for dp, dn, fn in os.walk(ROOT):
    dn[:] = [d for d in dn if d not in SKIP_DIRS]
    for name in fn:
        p = os.path.join(dp, name)
        if os.path.splitext(name)[1].lower() not in TEXT_EXT:
            continue
        raw = open(p, "rb").read()
        if b"\x00" in raw[:4096]:
            continue
        bom = raw.startswith(b"\xef\xbb\xbf")
        body = raw[3:] if bom else raw
        try:
            text, enc = body.decode("utf-8"), "utf-8"
        except UnicodeDecodeError:
            text, enc = body.decode("cp1252"), "cp1252"
        new, n = sub(text)
        if n and not DRY:
            out = new.encode(enc)
            if bom:
                out = b"\xef\xbb\xbf" + out
            with open(p + ".tmp", "wb") as f:
                f.write(out)
            os.replace(p + ".tmp", p)
        if n:
            changed += 1
            total += n
print(json.dumps({"files_changed": changed, "replacements": total, "dry": DRY}))
