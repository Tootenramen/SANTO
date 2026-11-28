import re, sys, os
p = os.path.join(sys.argv[1], 'web', 'src', 'views', 'Overview.tsx')
t = open(p, encoding='utf-8', newline='').read()

# 1. the cycling-photograph hero becomes the board
m = re.search(r"      \{/\* -+ hero: .*?\*/\}\n      <Hero\n.*?\n      />\n", t, flags=re.S)
if not m:
    print("HERO BLOCK NOT FOUND")
    sys.exit(1)
t = t[:m.start()] + "      {/* ------------------------------------------------ the board: machine, lanes, gates, what is waiting, the feed */}\n      <HomeBoard overview={{ milestones: d.milestones, nightly: d.nightly ? { passed: d.nightly.passed, failed: d.nightly.failed } : null }} />\n\n      <div className=\"px-verdict\">\n        <p>Last night&rsquo;s build is <b style={{ color: red ? 'var(--color-err, #b91c1c)' : n?.verdict === 'GREEN' ? 'var(--color-ok, #15803d)' : undefined }}>{word}</b>{n ? <> &mdash; {n.passed ?? 0} of {total} checks on nightly <b>{n.stamp}</b>, <Time iso={n.occurred_at} rel />, tree at <a href={`#/git?commit=${n.commit_ref}`} className=\"mono\">{short(n.commit_ref)}</a>.</> : <>. No nightly RESULTS.md is indexed yet.</>} <Time iso={d.since} rel /> since your last visit &middot; {fmtNum(newCount)} new records. <button type=\"button\" className=\"underline\" onClick={() => navigate('#/assistant?brief=1')}>Brief me</button> &middot; <button type=\"button\" className=\"underline\" onClick={() => window.open('#/report', '_blank', 'noopener')}>Morning report</button></p>\n      </div>\n" + t[m.end():]

# 2. imports: the board in, the photograph machinery out
t = t.replace("import { HomeBand } from './operation/HomeBand';", "import { HomeBoard } from './operation/HomeBoard';")
t = re.sub(r"import \{ useCaptureSlides, useHeroFrames \} from '\.\./lib/captures';\n", "", t)
t = re.sub(r"import \{ Component as Lumina \} from '@/components/shadcn/lumina-interactive-list';\n", "", t)
t = re.sub(r"import \{ Hero, HeroArrow \} from '\.\./components/hero';\n", "", t)
t = re.sub(r"  const slides = useCaptureSlides\(6\);\n  const heroFrames = useHeroFrames\(12\);\n", "", t)
open(p, 'w', encoding='utf-8', newline='').write(t)
print("overview patched; slides still referenced:", len(re.findall(r"slides|Lumina|heroFrames|HeroArrow|<Hero", t)))
for mm in re.finditer(r".*(slides|Lumina|heroFrames|HeroArrow|<Hero).*", t):
    print("   ", mm.group(0)[:150])
