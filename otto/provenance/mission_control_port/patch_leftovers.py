import os, re, sys
os.chdir(sys.argv[1])


def rd(p):
    return open(p, encoding='utf-8', newline='').read()


def wr(p, t):
    open(p, 'w', encoding='utf-8', newline='').write(t)


def must(t, a, b, p):
    if a not in t:
        print("  MISS", p, repr(a)[:110])
        return t
    return t.replace(a, b)


p = 'server/briefing/briefing.ts'
t = rd(p)
t = must(t, "link: `#/unreal?tab=verification&nightly=${encodeURIComponent(n.id)}`", "link: `#/verification?nightly=${encodeURIComponent(n.id)}`", p)
wr(p, t)

p = 'server/core/proc.ts'
t = rd(p)
t = must(t, "competes with the editor, UBT or the nightly. Output is capped.", "competes with a build, the app or a verification run. Output is capped.", p)
wr(p, t)

p = 'server/core/processes.ts'
t = rd(p)
t = re.sub(r" \* A shared installed engine means .*?whole process list, so the cost stays tiny even though Win32_Process itself is expensive machine-wide\.\n",
           lambda m: " * A shared installed tool means the same executable name can belong to several projects on one machine; matching by name\n"
                     " * alone would attribute another project's process to this one. Call it only for the small set of already-matched pids,\n"
                     " * never for the whole process list, so the cost stays tiny even though Win32_Process itself is expensive machine-wide.\n",
           t, flags=re.S)
wr(p, t)

p = 'server/parsers/reports.ts'
t = rd(p)
t = must(t, r"/\b(?:SUITES|GAUNTLET)\s+(GREEN|RED)\s*-\s*(\d+)\s*\/\s*(\d+)\s+(?:suites|maps)/", r"/\bSUITES\s+(GREEN|RED)\s*-\s*(\d+)\s*\/\s*(\d+)\s+suites/", p)
wr(p, t)

p = 'server/http/api-core.ts'
t = rd(p)
t = must(t, "'Content of .uasset/.umap or other binaries', 'Fab/Megascans folders or anything in the project .gitignore',", "'The content of binary files', 'Anything in the project .gitignore',", p)
t = must(t, "'memory_revisions', 'log_groups', 'harness_runs'", "'memory_revisions', 'harness_runs'", p)
wr(p, t)

p = 'server/sources/files.ts'
t = rd(p)
t = must(t, "Content (.uasset/.umap, images) is METADATA ONLY (size, mtime, LFS) - never hashed or diffed. Fab/Megascans and everything in the project .gitignore are excluded.",
         "Binary content (images, media, archives) is METADATA ONLY (size, mtime, LFS) - never hashed or diffed. Everything in the project .gitignore is excluded.", p)
t = must(t, "const metadataOnly = secret || this.metaExt.has(ext) || rel.startsWith('Content/') || !TEXT_EXT.has(ext);", "const metadataOnly = secret || this.metaExt.has(ext) || !TEXT_EXT.has(ext);", p)
t = must(t, "    if (rel.startsWith('Content/') || ext === '.uasset' || ext === '.umap') kind = 'content';\n    else if (['.cpp', '.h', '.hpp', '.inl', '.cs', '.usf', '.ush'].includes(ext)) kind = 'source';\n    else if (ext === '.ini' || rel.startsWith('Config/')) kind = 'config';",
         "    if (this.metaExt.has(ext)) kind = 'content';\n    else if (['.c', '.cc', '.cpp', '.h', '.hpp', '.cs', '.go', '.java', '.js', '.jsx', '.mjs', '.ts', '.tsx', '.kt', '.py', '.rb', '.rs', '.swift', '.sql'].includes(ext)) kind = 'source';\n    else if (['.ini', '.toml', '.yaml', '.yml'].includes(ext) || /^config\\//i.test(rel)) kind = 'config';", p)
wr(p, t)

p = 'server/sources/system.ts'
t = rd(p)
t = re.sub(r"`Free space via statfs \(C: stop line.*?hardware ray tracing must stay OFF\.`\);",
           lambda m: "`Free space via statfs against the configured stop line (${ctx.config.system.diskStopGb} GB; 00_RULES stop condition) and drive mount state.`);", t, flags=re.S)
wr(p, t)

p = 'web/src/views/Git.tsx'
t = rd(p)
t = must(t, ".uasset/.umap cannot be diffed or merged as text. See file history for size and commits; stills are in Artifacts.", "Binary assets cannot be diffed or merged as text. See file history for size and commits; stills are in Artifacts.", p)
t = must(t, 'placeholder="BACKLOG.md or Content/Maps/L_Hub.umap"', 'placeholder="BACKLOG.md or src/app/main.ts"', p)
wr(p, t)

p = 'web/src/views/SearchView.tsx'
t = rd(p)
t = must(t, 'placeholder="e.g. RootMotion, Live Coding, CompleteGate…"', 'placeholder="e.g. a function name, a decision, a commit message…"', p)
wr(p, t)

p = 'server/db/migrations.ts'
t = rd(p)
t = re.sub(r"    // Unreal health is a permanent historical ledger.*?turns the badge red again - that's the whole point\.\n",
           lambda m: "    // Engine-health tables (log groups, crash resolutions) from the original build. Kept so the version history is\n"
                     "    // unbroken; version 4 drops them: the universal edition has no engine integration.\n", t, flags=re.S)
t = must(t, "name: 'unreal-health-resolved',", "name: 'engine-health-resolved',", p)
# append the drop migration after version 3
i = t.rindex("];")
t = t[:i] + """  {
    version: 4,
    name: 'drop-engine-health',
    sql: `
DROP TABLE IF EXISTS resolved_crashes;
DROP TABLE IF EXISTS log_groups;
DROP TABLE IF EXISTS log_files;
`,
  },
""" + t[i:]
wr(p, t)
print("leftovers patched")
