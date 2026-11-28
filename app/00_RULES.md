# 00_RULES.md — how a project gets built under OTTO

> **This is the only process document.** Three other files matter: `00_BIBLE.md` owns **intent** (what the
> product is and what done looks like), `KNOWLEDGE.md` owns **fact** (what exists and is verified), and
> `BACKLOG.md` owns **what's next**. Everything else is history.
> Origin: distilled from a 26-day, ~109k-line agent-built project, then made engine- and language-neutral.

---

## THE TEN RULES

**1. Proof or it didn't happen.** A feature is done when a log line, a test verdict or a screenshot proves it
ran. Never write "should work". This rule outranks every other rule here.

**2. A test that cannot fail is not a test.** Assert the exact expected value. `delta > 0` passed for a year while
the real number was off by a factor of four. If you cannot state the number the test would catch, you have not
written a test.

**3. Prove the seam before building on it.** Before building a system on top of a callback, an event or a
third-party hook, prove with one log line that the thing actually fires. Whole features have been lost to a
probe bound to something that was never called.

**4. Check out what you touch.** `bash Tools/otto_lock.sh checkout <path> <you> "<why>"` before your first write.
Never touch a path someone else holds. One build and one writer of any unmergeable artifact, ever.

**5. Commit every verified change; never sleep on a dirty tree.** The message says what changed and the line that
proves it. A night that ends mid-edit with a broken build costs more than a night that achieved nothing.

**6. The system tests itself, and photographs itself.** Self-tests, the verification command, and captured
output exist so a human never has to verify by hand. If something can only be checked by a person staring at it,
build the check instead.

**7. Decide, don't ask.** Anything reversible, in-scope and undoable by version control is yours to decide. Only
six things need asking, and they are listed below. Never stall a whole night waiting on an answer — skip the
item, take the next one, and put the question in the morning report.

**8. Evidence goes to files, never into the conversation.** Read logs yourself. Never ask for a paste. Never read
a large reference document whole — grep the section you need.

**9. Touch the vendor only to make it compile.** Third-party and upstream code is patched only to make it build,
with a marked comment, never refactored, never "improved". Replace it with the newer upstream version instead.

**10. Delete what lies.** A stale document is worse than no document. When something stops being true, fix it or
archive it the same day. A pile of documents that contradict each other is how an agent gets told "never use
version X" while migrating to version X.

---

## ASK FIRST — the whole list

1. **Changing how the product behaves or feels** when it isn't already written in `00_BIBLE.md`: user-visible
   behaviour, controls, pacing, pricing, difficulty. *Migrating and bug-fixing is not changing.*
2. **Deleting anything version control cannot restore** — data, backups, archives.
3. **Spending money**, or anything needing an account, credential or admin prompt.
4. **Publishing outside this machine** — pushing to a remote, deploying, uploading, posting.
5. **Direction** the bible doesn't already settle: brand, tone, visual or product strategy.
6. **Anything on the P0 line that turns out to need a human's eyes or hands** — taste, judgement, a real device.

Everything else: decide it, do it, prove it, commit it, and say so in the report.

---

## THE LOOP — when nobody is telling you what to do

```
read BACKLOG.md -> take the top unblocked item you can finish AND PROVE
   check out the paths · take the build lock to build or run
   smallest change that achieves it
   prove it · commit it · tick it off · add what you discovered
repeat until a stop condition
   then: bash Tools/otto_verify.sh   (the project's full verification pass)
   write the morning report · back up · update notes · release every lock
```

**Stop when:** three failed attempts at the same problem · the verification pass goes red and one more attempt
cycle doesn't fix it · you're about to hit the ask-first list · the work needs human hands · disk space drops
below the project's floor. On any stop: commit what's proven, revert what isn't, report, release locks.

**The morning report** is short enough to read with coffee: is the build green, what got done with its proof,
what didn't and why, **numbered decisions needed from the DIRECTOR each with a recommendation**, anything they
might disagree with, what's next. Pictures beat prose.

**Declaring the queue idle is a finding, not a rest.** An idle declaration states, per item, who or what it waits
on. If nothing waits on anyone, the queue is not idle.

---

## CONCURRENCY — four lanes

| Lane | At once | May write |
|---|---|---|
| **READ** — audits, log forensics, planning, docs | unlimited | nothing in the project |
| **CODE** — source, config, scripts | many, one worktree each | only its checked-out paths |
| **ASSET** — anything that cannot be merged (binaries, designer-authored files) | **exactly 1** | its checked-out paths |
| **BUILD** — builds, the verification command, long test runs | **exactly 1** | build output |

```bash
bash Tools/otto_lock.sh checkout src/billing/ me "refactor invoices"
bash Tools/otto_lock.sh check    <path> me      # exits non-zero and names the holder
bash Tools/otto_lock.sh checkin  <path> me
bash Tools/otto_lock.sh take build me "why"     # before ANY build / verification run
bash Tools/otto_lock.sh status                  # everything held, by whom, how old
```
Claims cover subtrees both ways: holding `src/billing` blocks `src/billing/invoice.py`, and vice versa. Claim the
narrowest thing that covers your work. A claim goes stale after 90 minutes; `break` is logged.

**Worktrees:** `git worktree add ../wt_<topic> -b code/<topic>`. They share one `.git`, so history is not duplicated.

**Git:** branch `code/` `asset/` `fix/` `doc/`. Never rebase or force-push a branch someone else has pulled.
Decide `core.autocrlf` once per project and never flip it: a mixed-line-ending tree breaks every anchored patch.

---

## EFFICIENCY — spend the window on the product

- **Long unattended stretches are the most efficient thing we do.** A written goal plus these rules beats an
  interactive session every time.
- **Don't spawn an agent for something you can do inline.** A spawn starts cold and re-derives context. Fan out
  cheap agents for **searching, auditing and log forensics only** — that's where they win.
- Parallel agents buy wall-clock, not quota. Five agents cost more than one.
- When the session gets heavy, write the handoff and let the next one start cheap.

---

## TRAPS THAT HAVE ALREADY COST REAL TIME (engine-independent)

- **Build tools cache.** When a change won't take, clear the build cache for that target before concluding the
  code is wrong. A cached toolchain produced a confidently wrong diagnosis that stood overnight.
- **A newly ADDED source file can be silently skipped** by an incremental build. Check the build log for a
  compile line naming the new file before believing a probe that depends on it.
- **Cold first runs lie.** A test that fails on the first run after a fresh build may be warming a cache. Warm up
  before believing a failure, and say you did.
- **Shell heredocs and nested quoting mangle backslashes and backticks.** Write patch scripts to a file with the
  editor tool and run the file; anchor the edit, abort on a miss, write to a temp file and rename, length-guard it.
- **A headless or no-render run proves nothing about what a user sees.** Say which kind of run you did.
- **Piping a long-running command through `head` / `Select-Object -First` kills it early** and reports a
  misleading exit code. Redirect to a file; read the file.
- **A policy constant changed without its tests is a silent regression.** The test suite pins defaults on
  purpose: changing one means editing the test, deliberately.

---

## THE PROFILE — telling OTTO what your project launches and builds

OTTO's hooks are engine-neutral. One file, `Tools/otto_profile.json`, tells them what *your* project does:

| Key | Meaning |
|---|---|
| `launch_pct` | context % below which gated launches are refused (default 3) |
| `gated_scripts` | script names whose execution is a gated launch (default: `otto_verify`, `otto_soak`, `otto_stills`, `otto_selftest`) |
| `gated_patterns` | regexes for gated launches that are not scripts (e.g. `npm run dev`, `uvicorn`) |
| `glob_prefixes` | a glob that could expand into a gated script is refused |
| `build_tools` | tools that build; they need the build lock |
| `watch_processes`, `watch_build_regex`, `watch_label` | what the dashboards show as running |

`profiles/` has worked examples. After editing it, run `python Tools/otto_selfcheck.py`.

---

## BUILD, IN ONE LINE

Define the project's build and verification commands once, in `CLAUDE.md`, and let `Tools/otto_verify.sh` be the
single command that builds, tests, captures evidence and prints one GREEN/RED verdict.
