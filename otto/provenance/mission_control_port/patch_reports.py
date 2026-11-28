import re, sys, os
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


# ---- reports.ts
p = 'server/parsers/reports.ts'
t = rd(p)
t = must(t, "  gauntlet: { verdict: string; passed: number; total: number } | null; commit: string | null; treeClean: boolean | null;\n  melee: string[];\n",
         "  suites: { verdict: string; passed: number; total: number } | null; commit: string | null; treeClean: boolean | null;\n", p)
t = must(t, "  let mode: 'pass' | 'fail' | 'melee' | null = null;\n  const melee: string[] = [];\n", "  let mode: 'pass' | 'fail' | null = null;\n", p)
t = must(t, "/^fail/i.test(hdr[1]) ? 'fail' : /melee/i.test(hdr[1]) ? 'melee' : null; continue; }", "/^fail/i.test(hdr[1]) ? 'fail' : null; continue; }", p)
t = must(t, "    if (mode === 'melee') melee.push(stripBold(li[1]));\n    else checks.push(", "    checks.push(", p)

NEW_SELFTESTS = r"""    // the suite verdict line convention: "<suite> SELFTEST PASS | <n> checks | ..." and "<suite> SELFTEST did not pass"
    const s = /^([\w.-]+)\s+SELFTEST\s+(PASS|FAIL)\s*\|\s*(\d+)\s+checks/.exec(c.text);
    if (s) selftests.push({ test: s[1], verdict: s[2], checks: +s[3], line: c.text });
    else { const f = /^([\w.-]+)\s+SELFTEST did not pass/.exec(c.text); if (f) selftests.push({ test: f[1], verdict: 'FAIL', checks: null, line: c.text }); }
"""
t, n = re.subn(r"    const s = /\^\(\\w\+\)\\s\+SELFTEST.*?\n    const m = .*?\n    if \(m\) selftests\.push.*?\n    const t = .*?\n    if \(t\) selftests\.push.*?\n    else if .*?\n",
               lambda m: NEW_SELFTESTS, t, flags=re.S)
print("selftest block replaced:", n)
t = must(t, r"  const g = /GAUNTLET\s+(GREEN|RED)\s*-\s*(\d+)\s*\/\s*(\d+)\s+maps/.exec(text);",
         r"  const g = /\b(?:SUITES|GAUNTLET)\s+(GREEN|RED)\s*-\s*(\d+)\s*\/\s*(\d+)\s+(?:suites|maps)/.exec(text);", p)
t = must(t, "    gauntlet: g ? { verdict: g[1], passed: +g[2], total: +g[3] } : null,\n    commit: clean?.[1] ?? dirty?.[1] ?? null, treeClean: clean ? true : dirty ? false : null, melee,",
         "    suites: g ? { verdict: g[1], passed: +g[2], total: +g[3] } : null,\n    commit: clean?.[1] ?? dirty?.[1] ?? null, treeClean: clean ? true : dirty ? false : null,", p)
wr(p, t)

# ---- evidence.ts
p = 'server/sources/evidence.ts'
t = rd(p)
t = must(t, "const HARNESS_DIRS: Record<string, string> = { hub_soak: 'hub_soak', traversal_combat: 'traversal_combat', parity_stills: 'parity_stills' };\n",
         "// <kind>/<stamp>/RESULT.md is a harness run of any kind (soak, verify, e2e, ...); 'nightly' has its own RESULTS.md format.\nconst HARNESS_RESULT = /^(?!nightly\\/)([a-z][a-z0-9_-]*)\\/([^/]+)\\/RESULT\\.md$/;\n", p)
t = must(t, "      m = /^(hub_soak|traversal_combat|parity_stills)\\/([^/]+)\\/RESULT\\.md$/.exec(rel);\n      if (m) { this.ingestHarness(f, HARNESS_DIRS[m[1]], m[2], initial); continue; }",
         "      m = HARNESS_RESULT.exec(rel);\n      if (m) { this.ingestHarness(f, m[1], m[2], initial); continue; }", p)
t = must(t, "gauntlet: r.gauntlet, label: 'harness-reported'", "suites: r.suites, label: 'harness-reported'", p)
t = must(t, "actor: `Tools/proj_${kind === 'parity_stills' ? 'parity_stills' : kind}.sh`,", "actor: `Tools/otto_${kind}.sh`,", p)
t = t.replace("actor: 'Cici'", "actor: 'OTTO'")
wr(p, t)

# ---- briefing.ts
p = 'server/briefing/briefing.ts'
t = rd(p)
t = must(t, "gauntlet?: { passed: number; total: number } | null }>(n.checks_json", "suites?: { passed: number; total: number } | null }>(n.checks_json", p)
t = must(t, "    if (checks.gauntlet) {\n      const g = checks.gauntlet;\n      const fact = `Gauntlet: ${say(g.passed)} of ${say(g.total)} maps.`;",
         "    if (checks.suites) {\n      const g = checks.suites;\n      const fact = `Suites: ${say(g.passed)} of ${say(g.total)} passed.`;", p)
t = must(t, "add('gauntlet', `The gauntlet cleared ${g.passed} of ${g.total} maps.`,", "add('suites', `The suites cleared ${g.passed} of ${g.total}.`,", p)
t = t.replace("['Every. Single. Map.', 1]", "['Every. Single. Suite.', 1]").replace("['Every! Single! Map!', 1]", "['Every! Single! Suite!', 1]")
t = t.replace("${Say(missed)} ${plural(missed, 'map', 'maps')} did NOT make it through!", "${Say(missed)} ${plural(missed, 'suite', 'suites')} did NOT make it through!")
t = t.replace("${Say(missed)} ${plural(missed, 'map', 'maps')} down! We are going BACK in!", "${Say(missed)} ${plural(missed, 'suite', 'suites')} down! We are going BACK in!")
wr(p, t)

# ---- fixtures
subs = [
    ("- melee 4/4 styles, 0 fail", "- api SELFTEST PASS | 4 checks | 0 fail"),
    ("- throw CYCLETEST PASS | 3 cycles completed | flew 3 of 3 | recalls landed 3 of 3 | live weapon actors: 1 ", "- worker SELFTEST PASS | 3 checks | retried 3 of 3 | dead letters 0"),
    ("- economy SELFTEST PASS | 52 checks | 12 upgrades | 100 power | 6 gates", "- billing SELFTEST PASS | 52 checks | 12 plans | 6 tiers"),
    ("- economy test wrote the profile 0 times", "- billing test wrote the database 0 times"),
    ("- challenges SELFTEST PASS | 21 checks | 10 challenges | 4 acts", "- auth SELFTEST PASS | 21 checks | 10 flows | 4 roles"),
    ("- challenge test wrote the profile 0 times", "- auth test wrote the database 0 times"),
    ("- challenge.log: ensures=0 BPerr=0 teleport=0 niagaraDI=0 fatal=0", "- auth.log: errors=0 warnings=0 fatal=0"),
    ("- economy.log: ensures=0 BPerr=0 teleport=0 niagaraDI=0 fatal=0", "- billing.log: errors=0 warnings=0 fatal=0"),
    ("- melee.log: ensures=0 BPerr=0 teleport=0 niagaraDI=0 fatal=0", "- api.log: errors=0 warnings=0 fatal=0"),
    ("- throw.log: ensures=0 BPerr=0 teleport=0 niagaraDI=0 fatal=0", "- worker.log: errors=0 warnings=0 fatal=0"),
    ("- GAUNTLET GREEN - 6 / 6 maps", "- SUITES GREEN - 6 / 6 suites"),
    ("- **throw CYCLETEST did not pass - see throw.log**", "- **worker SELFTEST did not pass - see worker.log**"),
    ("- **throw.log: ensures=0 BPerr=0 teleport=0 niagaraDI=0 fatal=2**", "- **worker.log: errors=0 warnings=0 fatal=2**"),
]
for fx in ('RESULTS.green.md', 'RESULTS.red.md'):
    p = 'test/fixtures/' + fx
    t = rd(p)
    crlf = '\r\n' in t
    t = t.replace('\r\n', '\n')
    for a, b in subs:
        t = t.replace(a, b)
    t = re.sub(r"working tree clean at ([0-9a-f]{7,40}) [^\n]*", lambda m: "working tree clean at " + m.group(1) + " ignore build output", t)
    t = re.sub(r"\n### Melee verdicts\n(?:- [^\n]*\n)+", "\n", t)
    if crlf:
        t = t.replace('\n', '\r\n')
    wr(p, t)

# ---- parsers.test.ts
p = 'test/parsers.test.ts'
t = rd(p)
t = must(t, "  assert.deepEqual(g.gauntlet, { verdict: 'GREEN', passed: 6, total: 6 });", "  assert.deepEqual(g.suites, { verdict: 'GREEN', passed: 6, total: 6 });", p)
t = must(t, "{ melee: 4, throw: 3, economy: 52, challenges: 21 });\n  assert.equal(g.melee.length, 4);", "{ api: 4, worker: 3, billing: 52, auth: 21 });", p)
t = must(t, "r.selftests.find((s) => s.test === 'throw')!.verdict", "r.selftests.find((s) => s.test === 'worker')!.verdict", p)
wr(p, t)
print("done")
