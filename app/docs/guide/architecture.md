# Architecture: components, trust boundaries and what is proven

One process, one SQLite file, no dependencies. This page is the map: which part does what, where trust changes, how the
CELIA gate fits, and which claims are **verified** (a test proves them), which are **simulated** (the code runs against
a stand-in) and which are **not built**. For the threat analysis behind it see
[the threat model](../security/THREAT_MODEL.md); for the gate's contract see [CELIA](../security/CELIA.md).

## The pieces

```
 any tool  --HTTP-->  INGRESS :4781 --raw event--> events (sqlite, immutable)
                         |                                   |
                         |                            ENGINE (flat workflows, runs)
                         |                    /------------+-----------------\
                         |            AI step (offline|local|hosted)    http / pack action
                         |            untrusted + taint-tracked          (EGRESS guard)
                         |                    \------------+-----------------/
                         |                         approvals, cases, tables, audit chain
 operator  --loopback--> ADMIN :4782 (API + console) ----+
 disk: data/  santo.db  master.key  api.token  celia_policy.json  celia_audit.jsonl
```

| Part | What it does | Code |
|---|---|---|
| Ingress | One universal listener: verifies the sender (five schemes), enforces size and rate limits, stores the raw body, learns its shape, starts runs. Also serves the public end-user pages (`/task/...`, `/form/...`). | `server/hooks/ingress.ts` |
| Engine | Runs flat, resumable workflows step by step; parks on approvals, timers and end-user tasks; tracks taint; enforces the action cap. | `server/engine/engine.ts`, `expr.ts` |
| AI | A provider interface with the offline rules, an Anthropic adapter and a local-model (OpenAI-compatible) adapter; [pseudonymizes much of what a model sees](models-and-data.md#what-is-sent), not all; its output is untrusted. | `server/ai/` |
| Security | Sealed secrets, signature schemes, the connect-time egress guard, authorization, the posture check, the CELIA gate. | `server/security/` |
| Store | The SQLite schema, the hash-chained audit, cases, tables, tasks. | `server/store/` |
| Packs | Declarative connectors: JSON, never code. | `server/packs/`, `packs/*.json` |
| Admin | The API and the operator console. Never shares a port with ingress. | `server/http/admin.ts`, `web/` |
| Drafts | Proposes automations for a hook from the templates, and turns them on only on a signed-in admin's approval of what was shown. No model chooses them. | `server/ai/drafts.ts`, `server/drafted.ts` |
| ANA chat | Sends a question and a short list of facts to a local model and returns its text. No tools, no hosted fallback. | `server/ana/chat.ts` |
| Optional Claude Code screen | A **separate process** outside the app that runs the operator's own Claude Code, off unless configured ([why separate](selfhost.md#optional-local-tools)). | `otto/claude/`, in the folder above |

## Trust boundaries

| Boundary | Who crosses it | Trust | Proven by |
|---|---|---|---|
| Ingress port | anyone who can reach it | untrusted until a signature verifies; the content stays untrusted data even then | `server/security/hostile_body.test.ts`, `server/security/fuzz.test.ts` |
| Admin port | the operator | loopback only, bearer token or session, host check, no cross-site writes | `server/security/admin_csrf.test.ts`, `server/security/admin_routes.test.ts` |
| Model | provider answers | untrusted forever; a value derived from it cannot reach an outbound call without a later human approval | `server/engine/taint.test.ts`, `server/security/injection_e2e.test.ts` |
| Egress | the engine calling out | private and metadata addresses refused at connect time; allowlists per workflow and pack | `server/security/egress.test.ts`, `server/engine/egress.test.ts` |
| Packs | pack authors | declarative only; declared hosts and secrets; optionally signed | `packs/library.test.ts`, `server/security/packsign.test.ts` |
| Disk | people with file access | out of scope beyond sealing secrets under `master.key` | stated as a non-goal in the threat model |

## Where the gate (CELIA) fits

CELIA is a small deterministic policy gate: `decide(request, policy)` returns `allow`, `deny` or `confirm` with the rule
that fired. No model is in the decision path. Default is deny; any error, missing policy or unwritable audit sink is a
deny; the proposer, the approver and the executor must be three different parties, and only a human may approve.
Every decision is written to its own hash-chained file (`celia_audit.jsonl`) before the answer is returned.

What exists in the tree today, each with a test:

- The gate and its policy, grants (scoped, expiring, revocable) and roles: `server/security/celia/*.test.ts`.
- Routes on the admin port: `POST /api/celia/decide`, `GET /api/celia/audit/verify`, `POST /api/celia/grants` and
  `.../revoke` (a signed-in person only: the bootstrap token and API tokens get `403 human_session_required`), and
  `POST /api/ana/request`, which turns an ANA-proposed action into a `decide` call and always answers
  `executed: false`: the caller acts only on `allow`, through its own audited path.
- The engine's own approval step is a separate, older mechanism with the same intent; the engine does not call CELIA from
  its `http` and `action` steps yet, so the gate guards the agents that ask it, not every workflow step.

## What is verified, simulated and not built

**Verified**: a test in this tree proves it. The full suite is run by `npm test`; the numbers below are from one run.

**Measured 2026-11-30**, `npm test` on a clean clone of `39b9914` (committed work only), Windows:
**1647 tests: 1645 pass, 1 fail, 1 skipped, 0 `todo`**, 488 s (evidence `Saved/otto_sessions/docs/c18_full_b.txt`,
local; other work may have been running on the machine). Not passing:

- Failed, `typecheck`: TypeScript is not installed on this machine, so the types were **not checked** in this run.
- Skipped: one test, the browser check of every console screen, whose browser tools are not part of a clone.

A test marked `todo` describes an open gap and does not turn the suite red. This run had none, which does not mean there
are no known gaps; see the changelog's [known gaps](../CHANGELOG.md).

The counts are a snapshot, not a promise: rerun `npm test` for today's.

| Claim | Status | Evidence |
|---|---|---|
| Ingress authentication, replay window, idempotency, limits | verified | `server/security/fuzz.test.ts`, `server/hooks/dedup.test.ts`, `server/hooks/flood.test.ts` |
| AI output cannot act without a later human approval | verified | `server/engine/taint.test.ts`, `server/security/taint_controlflow.test.ts` |
| Secrets sealed at rest and masked in records | verified | `server/security/secret_masking.test.ts`, `server/engine/secrets.test.ts` |
| The audit chain detects edits, deletion and reordering | verified | `server/security/auditexport.test.ts`, `server/security/celia/audit.test.ts` |
| A run's signed receipt verifies offline and a forgery does not | verified | `server/security/receipt_verify.test.ts`, [Proving what ran](receipts.md) |
| Walkthroughs in this guide print what the pages say | verified | `docs/guide/docs.test.ts` |
| Throughput and latency | measured, one machine | `bench/RESULTS.md` (reference numbers; not portable) |
| The offline AI provider | **simulated**: a deterministic rule set, not a language model | `server/ai/provider.ts` |
| Pack connectors | **simulated**: validated against local fake servers; none is marked `verified` until run against the real service | every `packs/*.json` has `"verified": false` |
| The Anthropic adapter | **not run against the real API in this tree**: it is tested against a fake | `server/ai/anthropic.test.ts` |
| Local model routes (LABASE, VERDE): address rules, token handling, wiring into the app | verified against local fake servers; docs has **not run them against a real model server** | `server/ai/labase.test.ts`, `server/local_wiring.test.ts` |
| A draft is turned on only by a signed-in person, only as it was shown, and its dry run sends nothing | verified | `server/drafted.test.ts`, `server/ai/drafts.test.ts` |
| ANA's chat uses local models only and sends no event contents | verified against fake model servers | `server/ana/chat.test.ts` |
| Every stored event has an offline answer, and there is a watch briefing, with no workflow | verified; offline rules only, which miss what they do not know | `server/answer.test.ts`, `server/briefing.test.ts` |
| The running app: a signed webhook gets an offline verdict, nothing acts until a person approves, and a local-model config whose dialled address is not private is refused | verified by one end-to-end test of `server/main.ts` | `tests/app_e2e.test.ts` |
| One command starts the app on a copy without `Tools/` | verified | `server/main.test.ts` |
| Behaviour outside Windows | **not tested** | threat model, "Open gaps" |
| Multi-tenancy | **partly built**: `main.ts` serves each tenant under `/t/<id>/`, each limited to 2 runs at once unless `SANTO_TENANT_MAX_CONCURRENT` says otherwise. `SANTO_MAX_CONCURRENT_TOTAL`, unset by default, also caps runs across the default install and every tenant together: a run over it waits and is not refused, and a value that is not a whole number of 1 or more stops the start (`server/engine/run_gate.test.ts`). It limits run concurrency only; the residual gaps are listed in the tenancy page | `server/tenant_runtime.test.ts`, `server/security/tenant_isolation.test.ts`, [Tenancy](../security/TENANCY.md) |

A claim that is not in the Verified rows above has no proof in this tree, whatever else you have read.
