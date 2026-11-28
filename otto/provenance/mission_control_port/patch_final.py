import os, re, sys
os.chdir(sys.argv[1])


def rd(p):
    return open(p, encoding='utf-8', newline='').read()


def wr(p, t):
    open(p, 'w', encoding='utf-8', newline='').write(t)


def must(t, a, b, p):
    if a not in t:
        print("  MISS", p, repr(a)[:100])
        return t
    return t.replace(a, b)


# ---- real logic that still keyed on the old project ------------------------------------------------------------
p = 'server/sources/claude.ts'
t = rd(p)
t = must(t, "    if (/project19/i.test(slug)) return { relevant: true, why: `transcript folder ${slug}` };",
         "    // Claude names a project's transcript folder after its path: C:\\a\\b_c -> C--a-b-c\n"
         "    const rootSlug = this.ctx.config.project.root.replace(/[:\\\\/ ]/g, '-').replace(/_/g, '-').toLowerCase();\n"
         "    if (rootSlug && slug.toLowerCase().startsWith(rootSlug)) return { relevant: true, why: `transcript folder ${slug}` };", p)
wr(p, t)

p = 'server/sources/git.ts'
t = rd(p)
OLD_RE = r"""for (const m of (body || '').matchAll(/(?:Z:[\\/]UE58_BETA[\\/]APP_BACKUPS[\\/]|APP_BACKUPS[\\/])([\w.\-]+)/g)) addLink("""
if OLD_RE in t:
    t = t.replace(OLD_RE, "for (const m of (body || '').matchAll(evidenceLinkRe(this.ctx.config.evidence.root))) addLink(")
    t += r"""

/** Commit messages cite evidence folders by path: the evidence root in full, or just its folder name, then the run folder. */
function evidenceLinkRe(evidenceRoot: string): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const root = evidenceRoot.replace(/[\\/]+$/, '');
  const base = root.split(/[\\/]/).pop() || 'evidence';
  const full = esc(root).replace(/\\\\|\//g, '[\\\\/]');
  return new RegExp('(?:' + full + '[\\\\/]|' + esc(base) + '[\\\\/])([\\w.\\-]+)', 'g');
}
"""
else:
    print("  MISS git.ts evidence regex")
wr(p, t)

p = 'server/assistant/assistant.ts'
t = rd(p)
t = must(t, "(cici|otto|agent)", "(otto|agent)", p)
wr(p, t)

p = 'server/sources/evidence.ts'
t = rd(p)
t = must(t, "(e.g. lookdev_tokyo_2026-09-13)", "(e.g. release_checks_2026-09-13)", p)
wr(p, t)

for p in ('scripts/screenshots.ts', 'scripts/axe-detail.mjs'):
    t = rd(p)
    t = t.replace("'unreal'", "'verification'")
    wr(p, t)

p = 'scripts/perf.ts'
t = rd(p)
t = t.replace("'unreal-log'", "'app-processes'").replace("'unreal.proj'", "'app.started'")
t = re.sub(r"const words = \[[^\]]*\];", "const words = ['router', 'retry', 'billing', 'invoice', 'webhook', 'queue', 'cache', 'index', 'boost', 'challenge', 'nightly', 'release'];", t)
t = t.replace("pyroxis wallrun", "router retry")
wr(p, t)

p = 'docs/perf-1m.json'
t = rd(p)
t = t.replace("pyroxis wallrun", "router retry")
wr(p, t)

# ---- tests: neutral names (assertions follow the same replacement) ---------------------------------------------
def test_sub(path, pairs):
    t = rd(path)
    for a, b in pairs:
        t = t.replace(a, b)
    wr(path, t)


test_sub('test/adapters.test.ts', [("Megascans", "vendor_pack"), ("lookdev_tokyo_2026-09-13", "lookdev_checks_2026-09-13"), ("cici", "otto-agent"),
                                   ("rock.uasset", "rock.asset"), ("C--Users-gusta-OneDrive-Documents", "C--work-project"), ("C:\\\\Users\\\\gusta\\\\OneDrive\\\\Documents", "C:\\\\work\\\\project")])
test_sub('test/core.test.ts', [("project .gitignore excludes Fab/Megascans and build folders", "project .gitignore excludes vendor packs and build folders"),
                               ("Content/Megascans/Surfaces/x.uasset", "vendor_pack/surfaces/x.asset"), ("Content/Megascans/", "vendor_pack/"),
                               ("Content/Maps/Assembly_Zoo*", "generated/preview_*"), ("Content/Maps/Assembly_Zoo.umap", "generated/preview_a.map"),
                               ("Content/Maps/L_Hub.umap", "src/main.map"), ("PYROXIS lands late", "The router retries late"), ("Binaries/", "bin/"), ("**/Intermediate/", "**/obj/")])
test_sub('test/operation.test.ts', [("Rio Real, cycle 4", "Phase two, cycle 4"), ("UnrealEditor pid 1664 held files.", "The app (pid 1664) held files."),
                                    ("Melee and throw combat feel.", "Feature work.")])
test_sub('test/parsers.test.ts', [("P1:pyroxis-stands-in-bind-pose-in-the-garage", "P1:the-hero-stands-in-bind-pose-in-the-garage"), ("const pyroxis = ", "const hero = "), ("pyroxis.cdAnswers", "hero.cdAnswers")])
p = 'web/src/views/Board.tsx'
t = rd(p)
t = t.replace("placeholder=\"DIRECTOR, cici, another agent", "placeholder=\"DIRECTOR, otto, another agent")
wr(p, t)

# ---- fixtures: the old project's documents, with its vocabulary neutralised (structure and counts untouched) -----
RULES = [
    (r"UnrealEditor-Cmd", "AppRunner-Cmd"), (r"UnrealEditor", "AppRunner"), (r"UnrealBuildTool", "AppBuildTool"),
    (r"Unreal Engine", "the engine"), (r"Unreal", "App"), (r"unreal", "app"),
    (r"Pyroxis|PYROXIS|pyroxis", "the hero"), (r"Lyra", "the base template"), (r"GBW\w*", "vendor"), (r"FlowMove", "traversal"),
    (r"Rio Real|\bRio\b", "the world map"), (r"\bTokyo\b", "the second map"), (r"Megascans", "vendor packs"), (r"City ?Sample", "the sample city"),
    (r"Anthem|NFSU2|NFS Heat|Spider-Man", "the reference game"), (r"UE ?5\.\d+(?:\.\d+)?", "the engine"),
    (r"\.umap", ".map"), (r"\.uasset", ".asset"), (r"\bmelee\b", "strike"), (r"\bMelee\b", "Strike"), (r"gauntlet", "suite run"), (r"GAUNTLET", "SUITES"),
    (r"\bcici\b", "otto"), (r"\bCici\b", "OTTO"), (r"Cecelia", "Otto"), (r"cecelia", "otto"),
]
C = [(re.compile(a), b) for a, b in RULES]
for fx in os.listdir('test/fixtures'):
    p = os.path.join('test/fixtures', fx)
    if not fx.endswith(('.md', '.txt', '.json')):
        continue
    t = rd(p)
    u = t
    for rx, rep in C:
        u = rx.sub(rep, u)
    if u != t:
        wr(p, u)
print("final patch applied")
