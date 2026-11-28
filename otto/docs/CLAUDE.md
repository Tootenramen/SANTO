# <PROJECT NAME> — start here

**<One sentence: what this product is and who it is for.>**

```
Root      <absolute path to the repo>
Stack     <language / framework / runtime and versions>
Log       <where the application and test logs land>
VCS       git, branch main
Build     <the one command that builds>
Verify    bash Tools/otto_verify.sh        <- builds, tests, captures evidence, one GREEN/RED verdict
```

## The documents

| File | Owns | Read it when |
|---|---|---|
| **CLAUDE.md** (this) | orientation | first, always |
| **00_RULES.md** | how we work — the ten rules, what you may decide, concurrency, the loop | before doing anything |
| **BACKLOG.md** | what's next, in priority order | to pick work |
| **00_BIBLE.md** | intent — what the product IS, the economy of it, what done looks like | before changing how it behaves |
| **KNOWLEDGE.md** | fact — what exists and is verified | **grep it, never read it whole** |

`docs/archive/` is history. Do not follow it.

## The four rules you cannot skip

1. **Proof or it didn't happen.** A log line, a test verdict or a screenshot. Never "should work".
2. **Check out what you touch** — `bash Tools/otto_lock.sh checkout <path> <you> "<why>"`. One build, one writer
   of anything unmergeable, ever.
3. **Commit every verified change.** Never leave the tree dirty.
4. **Decide, don't ask** — anything reversible is yours. `00_RULES.md` lists the six things that aren't.

## Where things live

- Product source: `<src/...>`.
- Third-party / vendored code: `<vendor/...>` — patch only to compile, marked, never refactor.
- Diagnostics and self-tests: `<the commands that print state and prove behaviour>`.
- Evidence and backups: `<a directory outside the repo>`.
- OTTO itself: `Tools/otto_*`, `Tools/otto_profile.json`, `Tools/otto_categories.json`. Never edit these from a
  worker; describe the problem under FOR THE DIRECTOR in `BACKLOG.md`.

## Turning OTTO on

```
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 status
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 on
```
Nothing runs while `Tools\OTTO_STOP` exists. Only `otto_ctl.ps1 on` removes it.
