import json, os, sys

root = sys.argv[1]
p = os.path.join(root, 'docs', 'REQUIREMENTS.json')
d = json.load(open(p, encoding='utf-8'))
by = {x['id']: x for x in d['items']}


def set_(i, text=None, status=None, evidence=None):
    x = by[i]
    if text is not None:
        x['text'] = text
    if status is not None:
        x['status'] = status
    if evidence is not None:
        x['evidence'] = evidence


set_('0.1', text="Verify the project root, git, authority docs, locks, evidence folder, logs, Claude Code files and runtimes",
     evidence="Inspection at start-up of a real project: git history, locks, evidence folder, Claude Code transcripts, Node 24, Python 3.13, git.")
set_('3.1', text="Data dir outside the project and outside OneDrive: %LOCALAPPDATA%\\OttoMissionControl\\<project>",
     evidence="server/config.ts DATA_DIR (override OTTO_MC_DATA_DIR); the database and config.json live there, never in the project.")
set_('5.6', text="Engine log tail, crash reports, build-log parsing and an MCP probe: removed in the universal edition (OTTO is engine-neutral)",
     status='deferred',
     evidence="Removed 2026-10-11 on purpose: nothing engine-specific ships. The watched-application source (5.10) keeps process awareness; a project that wants a log tail adds its own source.")
set_('5.7', text="MCP current level / PIE state with a live editor: removed with 5.6", status='deferred',
     evidence="Removed 2026-10-11 with the engine integration.")
set_('5.8', text="Optional engine telemetry plugin: not part of the universal edition", status='deferred',
     evidence="Designed in docs/INTEGRATIONS.md for the original project; not carried over.")
set_('5.9', text="System health: free space per drive against the stop line, evidence drive mounted",
     evidence="statfs per configured drive; disk-low events fire at the configured stop line. GPU sampling was engine-gated and was removed.")
set_('6.2', text="Timezone display with UTC on hover",
     evidence="dayRange and localDate tested against a named IANA zone; every time shows UTC on hover.")
x = by['7.1']
x['text'] = x['text'].replace('Unreal Health', 'Verification')
x['evidence'] = "All views render; the home board and every nav view were opened in a browser against a fixture project (2026-10-11). Earlier per-view screenshots predate the universal edition and are not shipped."
set_('10.1', evidence="Test: unknown kind 'shell.exec' refused; wrong confirmation refused; blocked plans cannot be approved. Harness actions (verify, verify_quick, soak) are planned and checked but not executed by the app's own tests; editor start/stop actions were removed.")
set_('14.5', text="No measurable slowdown of the project's build or verification command (off vs on)",
     evidence="Needs a real build lane. Mitigations in place: below-normal priority, --no-optional-locks, shared-read file access, no binaries read.")

add = [
    ("5.10", "§5 Ingestion", "Watched application: processes named by watch_processes / watch_build_regex in Tools/otto_profile.json, with lock and lane awareness", "implemented",
     "server/sources/app.ts; type-checked and wired into actions, lanes and the loop view. Exercised in tests only with nothing watched."),
    ("15.1", "§15 Universal edition", "Engine-neutral: no engine-specific source, route, view, fixture or test remains", "verified",
     "2026-10-11: type-check 0 errors, 43 server tests pass, search of server/ and web/ for engine and game terms finds none."),
    ("15.2", "§15 Universal edition", "Home page is the factory board: lanes from the registry, four tiles, feed grouped by lane, waiting, trouble, proof; lands light", "verified",
     "Rendered in a browser against a fixture project built from a real supervisor digest; no console errors; the previous overview sections remain below it."),
    ("15.3", "§15 Universal edition", "Verification view replaces Unreal Health: verdict trend, suite check counts per suite, runs and harness runs, disks", "implemented",
     "Type-checked and built; harness kinds are discovered from <kind>/<stamp>/RESULT.md. Not yet exercised with a large real history."),
    ("15.4", "§15 Universal edition", "Report parsing is suite-based: '<suite> SELFTEST PASS | N checks' lines and 'SUITES GREEN - p / t suites'", "verified",
     "test/parsers.test.ts asserts exact counts on the green and red fixtures."),
]
for i, sec, text, status, ev in add:
    d['items'].append({"id": i, "section": sec, "text": text, "status": status, "evidence": ev})
d['updated'] = '2026-10-11'
json.dump(d, open(p, 'w', encoding='utf-8'), indent=2, ensure_ascii=False)
print("items:", len(d['items']), {s: sum(1 for x in d['items'] if x['status'] == s) for s in ('verified', 'implemented', 'blocked', 'deferred')})
