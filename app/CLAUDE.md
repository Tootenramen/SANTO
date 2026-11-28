# SANTO - start here

**An AI-native security-automation platform (SOAR / AI-SOC category) built around one universal webhook listener, bounded AI, human approval and a verifiable audit chain. Original implementation; no vendor code or branding.**

```
Root      C:\Users\gusta\Desktop\SANTO\app
Stack     Node 24, TypeScript run by type stripping (no build step, no dependencies), node:sqlite, node:test
Run       npm start            (ingress :4781, admin+UI :4782 loopback; token printed and in data\api.token)
Log       data\ (db + master.key + api.token; gitignored), Saved\verify\<stamp>\ (evidence)
VCS       git, branch main
Build     none (type stripping). Restrictions: no enums, namespaces or constructor parameter properties; import with .ts extensions.
Verify    bash Tools/otto_verify.sh      <- npm test, evidence in Saved/verify, one GREEN/RED verdict
Send      node --disable-warning=ExperimentalWarning scripts/send.ts <hook-url> <secret|-> '<body>' [content-type]
```

## The documents

| File | Owns | Read it when |
|---|---|---|
| **CLAUDE.md** (this) | orientation | first, always |
| **00_RULES.md** | how we work: the ten rules, what you may decide, concurrency, the loop | before doing anything |
| **BACKLOG.md** | what's next, per lane, with proof criteria | to pick work |
| **00_BIBLE.md** | intent: pillars, security stance, what it must never do | before changing behaviour |
| **MISSION.md** | the standing mission for the factory | first run of a worker |

## Layout

```
server/hooks/ingress.ts   universal listener (auth, limits, idempotency, raw store, shape learning)
server/engine/            expr.ts (safe language), engine.ts (flat resumable workflows, approvals, taint)
server/security/          secrets (AES-GCM), signature (HMAC schemes), ssrf (connect-time egress guard)
server/ai/                provider (offline + Anthropic), redact (pseudonymize)
server/store/db.ts        sqlite schema + hash-chained audit
server/http/admin.ts      admin API + static UI    server/app.ts wiring    server/main.ts entry
web/                      operator console. The v0 here is a throwaway ("garbage", per the Director): EXP-0 replaces it with a modern build
                          (React/Vite/Tailwind allowed; server stays dependency-free). Render untrusted data as text, never as HTML.
packs/ templates/         declarative integration packs and playbook templates (data, not code); docs/market/ = cited capability matrix
tests/                    node:test, hermetic (temp dirs, port 0, injected AI/fetch/clock)
```

## The four rules you cannot skip

1. **Proof or it didn't happen.** A test verdict, a log line or a screenshot. Never "should work".
2. **Check out what you touch** - `bash Tools/otto_lock.sh checkout <path> <you> "<why>"`.
3. **Commit every verified change.** Never leave the tree dirty.
4. **Decide, don't ask** - anything reversible is yours. `00_RULES.md` lists what isn't.

## Security invariants (tests enforce them; never weaken one to make a test pass)

AI output is untrusted + taint-tracked; tainted values reach http only after a later human approval. Secrets only in http steps,
sealed at rest, masked in records. Egress blocks private/metadata addresses at connect time. Raw events are immutable. Rejected
requests store nothing. Admin never shares a port with ingress. Audit chain must verify.

## Turning OTTO on

```
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 status
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 on
```
Nothing runs while `Tools\OTTO_STOP` exists. Only `otto_ctl.ps1 on` removes it, and only the Director says when.

## THE JEWEL (identity, 2026-11-23)
SANTO is the prized jewel: raw, uncut, gorgeous. Light (data) goes in and it refracts into color (output) with NO assembly by the user: where other SOAR/AI-SOC tools make you build something to make them work, SANTO does it as a natural result of existing. Patron saint of lost causes. Design test: does it work out of the box, or ask the user to build first? Full text: `docs/DIRECTIVES.md` section "THE JEWEL".
