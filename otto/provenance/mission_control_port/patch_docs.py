import os, re, shutil, sys

root, staging = sys.argv[1], sys.argv[2]


def rd(p):
    return open(p, encoding='utf-8', newline='').read()


def wr(p, t):
    open(p, 'w', encoding='utf-8', newline='').write(t)


# wholesale replacements
shutil.copyfile(os.path.join(staging, 'README.md'), os.path.join(root, 'README.md'))
shutil.copyfile(os.path.join(staging, 'INTEGRATIONS.md'), os.path.join(root, 'docs', 'INTEGRATIONS.md'))
shutil.copyfile(os.path.join(staging, 'VERIFICATION.md'), os.path.join(root, 'docs', 'VERIFICATION.md'))


def sub(path, pairs, regex=False):
    t = rd(path)
    for a, b in pairs:
        if regex:
            t2 = re.sub(a, lambda m: b, t, flags=re.S)
        else:
            t2 = t.replace(a, b)
        if t2 == t:
            print("  UNCHANGED", os.path.basename(path), repr(a)[:80])
        t = t2
    wr(path, t)


# OPERATIONS.md
sub(os.path.join(root, 'docs', 'OPERATIONS.md'), [
    ("`%LOCALAPPDATA%\\ProjMissionControl\\mission-control.sqlite`", "`%LOCALAPPDATA%\\OttoMissionControl\\<project>\\mission-control.sqlite`"),
    ("| Evidence shows *unmounted* | mount Z:, or turn off Settings → Sources → \"Simulate Z: unmounted\" |", "| Evidence shows *unmounted* | mount the evidence drive, create the folder, or turn off Settings → Evidence drive → \"Simulate unmounted\" |"),
    ("| Unreal MCP *disconnected* | expected when no editor runs; with an editor, check port 8000 and `bAutoStartServer` |\n", "| Watched app *disconnected* | expected until `Tools/otto_profile.json` names `watch_processes`; restart after editing it |\n"),
])

# DATA_MODEL.md
sub(os.path.join(root, 'docs', 'DATA_MODEL.md'), [
    ("`nightly.red`, `unreal.proj`, `claude.file_edit`", "`nightly.red`, `app.started`, `claude.file_edit`"),
    ("(Unreal bracket stamps are UTC; the log header is local and converted)", "(sources that stamp local time are converted)"),
    ("nightly / hub soak / traversal / parity results with exact check counts", "nightly and harness results with exact check counts"),
])
t = rd(os.path.join(root, 'docs', 'DATA_MODEL.md'))
t = re.sub(r"\| `log_files`, `log_groups` \|[^\n]*\n", "", t)
wr(os.path.join(root, 'docs', 'DATA_MODEL.md'), t)

# ARCHITECTURE.md
p = os.path.join(root, 'docs', 'ARCHITECTURE.md')
t = rd(p)
t = t.replace("Unreal editor          │", "watched app            │")
t = t.replace("Saved/Logs · Crashes · │", "process presence ·     │")
t = t.replace("MCP :8000 (read-only)   │", "build activity         │")
t = t.replace("evidence · unreal(log,crash,process,UBT,MCP)   │ │", "evidence · app(processes, build)               │ │")
t = t.replace("system(disk, GPU)         │ │", "system(disk)              │ │")
t = t.replace("polling intervals widen when Unreal is idle.", "polling intervals widen when nothing is running.")
t = re.sub(r"\| unreal-log \|[^\n]*\n\| unreal-crashes \|[^\n]*\n\| unreal-editor / MCP \|[^\n]*\n",
           lambda m: "| app-processes | shared `tasklist` poll (5 s while a Claude session runs, 15 s idle); names from `Tools/otto_profile.json` | pid transitions |\n", t)
t = t.replace("`statfs` every 60 s; GPU dedicated memory via `typeperf` while the editor runs", "`statfs` every 60 s")
t = t.replace("every rotated Unreal log still on disk, ", "")
t = t.replace("binaries and Fab/Megascans are never read", "binaries are never read")
wr(p, t)
print("docs patched")
