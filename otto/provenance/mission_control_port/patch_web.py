import re, sys, os
os.chdir(os.path.join(sys.argv[1], 'web', 'src'))


def rd(p):
    return open(p, encoding='utf-8', newline='').read()


def wr(p, t):
    open(p, 'w', encoding='utf-8', newline='').write(t)


def must(t, a, b, p):
    if a not in t:
        print("  MISS", p, repr(a)[:110])
        return t
    return t.replace(a, b)


# ---- App.tsx
p = 'App.tsx'
t = rd(p)
t = must(t, "const Unreal = lazy(() => import('./views/Unreal'));", "const Verification = lazy(() => import('./views/Verification'));", p)
t = must(t, "git: GitView, unreal: Unreal, agents:", "git: GitView, verification: Verification, agents:", p)
t = must(t, "if (id === 'unreal' && data?.nightly?.verdict === 'RED')", "if (id === 'verification' && data?.nightly?.verdict === 'RED')", p)
t = must(t, "['overview', 'decisions', 'board', 'unreal', 'agents', 'artifacts']", "['overview', 'decisions', 'board', 'verification', 'agents', 'artifacts']", p)
wr(p, t)

# ---- nav.tsx
p = 'nav.tsx'
t = rd(p)
t = t.replace("Gamepad2, ", "ShieldCheck, ").replace(", Gamepad2", ", ShieldCheck")
t = must(t, "{ id: 'unreal', label: 'Unreal Health', icon: <Gamepad2 className={i} aria-hidden />, group: 'evidence', key: 'u' },",
         "{ id: 'verification', label: 'Verification', icon: <ShieldCheck className={i} aria-hidden />, group: 'evidence', key: 'v' },", p)
wr(p, t)

# ---- components/events.tsx
p = 'components/events.tsx'
t = rd(p)
t = must(t, "if (source.startsWith('unreal')) return <Gamepad2 className={c} aria-hidden />;", "if (source.startsWith('app')) return <AppWindow className={c} aria-hidden />;", p)
t = t.replace("Gamepad2, ", "AppWindow, ").replace(", Gamepad2", ", AppWindow")
t = t.replace("#/unreal?nightly=", "#/verification?nightly=")
wr(p, t)

# ---- components/firstrun.tsx
p = 'components/firstrun.tsx'
t = rd(p)
t = re.sub(r"Mission Control is a local lens on Project 19: it reads the project, git, Z: evidence, Unreal logs and Claude Code activity, and keeps a permanent journal\.",
           lambda m: "Mission Control is a local lens on this project: it reads the project, git, the evidence folder, the watched app and Claude Code activity, and keeps a permanent journal.", t)
wr(p, t)

# ---- lib/api.ts
p = 'lib/api.ts'
t = rd(p)
t = must(t, "'notification', 'unreal', 'git'", "'notification', 'app', 'git'", p)
wr(p, t)

# ---- views/Activity.tsx
p = 'views/Activity.tsx'
t = rd(p)
t = must(t, "excludeType: ['unreal.proj', 'claude.tool', 'claude.command', 'claude.file_edit', 'claude.prompt', 'unreal.warning_group', 'memory.indexed']",
         "excludeType: ['claude.tool', 'claude.command', 'claude.file_edit', 'claude.prompt', 'memory.indexed']", p)
t = must(t, "unreal: { label: 'Unreal', type: ['unreal', 'nightly', 'harness'] },", "verification: { label: 'Verification', type: ['nightly', 'harness'] },\n  app: { label: 'Watched app', type: ['app'] },", p)
wr(p, t)

# ---- views/Artifacts.tsx, Git.tsx
for p in ('views/Artifacts.tsx', 'views/Git.tsx'):
    t = rd(p)
    t = t.replace("#/unreal?tab=verification&nightly=", "#/verification?nightly=").replace("#/unreal?nightly=", "#/verification?nightly=")
    wr(p, t)

# ---- views/Journal.tsx
p = 'views/Journal.tsx'
t = rd(p)
t = must(t, "'memory.changed': 'memory', 'unreal.crash': 'crashes', journal: 'journal', 'harness.hub_soak': 'soaks', 'harness.traversal_combat': 'traversal runs' };",
         "'memory.changed': 'memory', journal: 'journal', 'harness.soak': 'soaks', 'harness.verify': 'verifications' };", p)
t = must(t, "k === 'nightly.red' || k === 'unreal.crash' ? 'err'", "k === 'nightly.red' ? 'err'", p)
wr(p, t)

# ---- operation Console / types / OttoLoop
p = 'views/operation/Console.tsx'
t = rd(p)
t = must(t, "interface Loop { at: string; unrealProcessCount: number; buildRunning: boolean;", "interface Loop { at: string; watchedProcessCount: number; watchLabel: string; buildRunning: boolean;", p)
t = must(t, "{loop.unrealProcessCount > 0 ? <b className=\"y\">Unreal x{loop.unrealProcessCount}</b> : <span className=\"d\">Unreal idle</span>}",
         "{loop.watchedProcessCount > 0 ? <b className=\"y\">{loop.watchLabel} x{loop.watchedProcessCount}</b> : <span className=\"d\">{loop.watchLabel} idle</span>}", p)
wr(p, t)
p = 'views/operation/types.ts'
t = rd(p)
t = must(t, "sentence: string; unrealProcesses: number; buildRunning: boolean;", "sentence: string; watchedProcesses: number; watchLabel: string; buildRunning: boolean;", p)
wr(p, t)
p = 'views/operation/Sections.tsx'
t = rd(p)
t = t.replace("none of them starts a worker, Unreal or a build.", "none of them starts a worker, the app or a build.")
wr(p, t)
p = 'views/OttoLoop.tsx'
t = rd(p)
t = must(t, "<li>Unreal: {m.unrealProcesses === 0 ? 'not running' : `${m.unrealProcesses} process${m.unrealProcesses === 1 ? '' : 'es'}`};",
         "<li>{m.watchLabel}: {m.watchedProcesses === 0 ? 'not running' : `${m.watchedProcesses} process${m.watchedProcesses === 1 ? '' : 'es'}`};", p)
wr(p, t)

# ---- views/Settings.tsx
p = 'views/Settings.tsx'
t = rd(p)
t = must(t, "hint=\"Unreal log stamps are UTC and the log header is local; everything is stored in UTC and shown here. Hover any time for UTC.\"",
         "hint=\"Everything is stored in UTC and shown in this timezone. Hover any time for UTC.\"", p)
t = re.sub(r"  'unreal-mcp': \[.*?\],\n", lambda m: "  'app-processes': ['Add watch_processes (and optionally watch_build_regex) to Tools/otto_profile.json', 'Then restart Mission Control: the profile is read at start'],\n", t)
t = must(t, "id.startsWith('unreal') ? 'unreal' :", "id.startsWith('app') ? 'app' :", p)
t = must(t, "['git', 'files', 'docs', 'evidence', 'locks', 'unreal', 'claude', 'system']", "['git', 'files', 'docs', 'evidence', 'locks', 'app', 'claude', 'system']", p)
t = must(t, "<Panel title=\"Unreal MCP (read-only)\">", "<Panel title=\"Evidence drive\">", p)
t = must(t, "['crash', 'Unreal crash report'], ", "", p)
t = t.replace("Mount Z: (the evidence drive)", "Mount the evidence drive, or create the folder")
t = t.replace("Check project.root in config.json points at PROJECT", "Check project.root in config.json points at the project")
wr(p, t)

# ---- views/Overview.tsx : interface, refresh channels, links, the "active now" cell
p = 'views/Overview.tsx'
t = rd(p)
t = re.sub(r"  active: \{ editor: \{.*?\}; mcp: \{.*?\}; sessions:",
           lambda m: "  active: { app: { running: boolean; pids: number[]; since: string | null; memKb: number; building: number; label: string; watching: string[]; configured: boolean }; sessions:", t, count=1)
t = must(t, "refreshOn: ['event', 'lock', 'unreal', 'decision', 'source', 'git']", "refreshOn: ['event', 'lock', 'app', 'decision', 'source', 'git']", p)
t = t.replace("#/unreal?tab=verification&nightly=", "#/verification?nightly=")
t = re.sub(r"            <p><b>Editor</b> \{d\.active\.editor\.running.*?\n            <a href=\"#/unreal\">Unreal health <ArrowDisc tone=\"lime\" className=\"px-case-disc\" /></a>\n",
           lambda m: """            <p><b>{d.active.app.label}</b> {d.active.app.configured ? (d.active.app.running ? <>running (pid {d.active.app.pids.join(', ')}).</> : <>not running.</>) : <>is not watched: name its processes in Tools/otto_profile.json.</>}{d.active.app.building > 0 ? ` ${d.active.app.building} build process${d.active.app.building === 1 ? '' : 'es'} active.` : ''}</p>
            <a href="#/verification">Verification <ArrowDisc tone="lime" className="px-case-disc" /></a>
""", t, flags=re.S)
t = t.replace("The editor, the agents, the locks and the tree, as the machine sees them this minute.", "The app, the agents, the locks and the tree, as the machine sees them this minute.")
wr(p, t)
print("web patched")
