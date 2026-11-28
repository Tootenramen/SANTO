# Benchmarks (QA-2)

No claims without a number. Every figure below comes from `bench/ingest.ts`, which drives the real ingress over real HTTP
(signed `santo` auth, keep-alive, 16 concurrent clients) into a real SQLite file in a temp dir, then verifies the audit chain.
Each scenario runs 3 times; the run with the median throughput is reported, all three throughputs are listed.

```
node --disable-warning=ExperimentalWarning bench/ingest.ts --n 500 --c 16 --repeat 3 --out Saved/bench/<name>.json
node --disable-warning=ExperimentalWarning bench/ingest.ts ... --sync normal     # diagnostic only, never the product default
```

Raw JSON: `Saved/bench/` (gitignored evidence). Machine: AMD Ryzen 5 4500 (6C/12T), 32 GB, Windows 11 (10.0.26300), Node v24.19.0.

## Scenarios

| id | what one event does |
|---|---|
| `none` | ingest only: auth, limits, raw store, shape learning, audit. No workflow. |
| `set_log` | ingest + a 2-step workflow (`set` a var from the body, `log` it). |
| `ai_case` | ingest + offline-AI triage (`ai` step, pseudonymized, schema-checked) + open a `case`. |

"ack" = client-measured time to the HTTP 202. "first step" = event sent -> first step started (from `run_steps.started_at`).

## Product default: WAL + `synchronous=FULL` (every commit fsyncs)

commit `10c1aa5`, 2026-10-27T15:13:21.581Z, n=500 per run, c=16, repeat=3

| scenario | events/s (median) | all runs | ack p50 / p99 ms | first step p50 / p99 ms | non-202 | runs | audit verify |
|---|---|---|---|---|---|---|---|
| `none` | **233.31** | 225.27 / 233.31 / 242.73 | 67.7 / 78.92 | - | 0 | - | 552 ok=true in 4.96 ms |
| `set_log` | **47.01** | 49.82 / 47.01 / 47 | 343.33 / 395.37 | 320 / 459 | 0 | 500 (0 not ok) | 2753 ok=true in 23.61 ms |
| `ai_case` | **38.17** | 36.95 / 39.32 / 38.17 | 414.22 / 490.81 | 390 / 564 | 0 | 500 (0 not ok) | 3853 ok=true in 25.46 ms |

expression engine: 94,707 evals/s (10.56 us each) for `event.body.n >= 5 && lower(event.body.user.email) contains '@' && 'a' in event.body.user.tags`

## Diagnostic: `synchronous=NORMAL` (what fsync-per-commit costs; NOT the product default)

commit `10c1aa5`, 2026-10-27T15:14:50.117Z, n=500 per run, c=16, repeat=3

| scenario | events/s (median) | all runs | ack p50 / p99 ms | first step p50 / p99 ms | non-202 | runs | audit verify |
|---|---|---|---|---|---|---|---|
| `none` | **598.42** | 482.43 / 740.99 / 598.42 | 26.12 / 53.12 | - | 0 | - | 552 ok=true in 4.82 ms |
| `set_log` | **225.87** | 210.21 / 260.39 / 225.87 | 69.1 / 100.36 | 65 / 109 | 0 | 500 (0 not ok) | 2753 ok=true in 32.7 ms |
| `ai_case` | **252.19** | 241.67 / 265.94 / 252.19 | 63.3 / 105.46 | 60 / 109 | 0 | 500 (0 not ok) | 3853 ok=true in 21.2 ms |

expression engine: 99,979 evals/s (10 us each) for `event.body.n >= 5 && lower(event.body.user.email) contains '@' && 'a' in event.body.user.tags`

## What the numbers say

- The listener is fsync-bound, not CPU-bound: NORMAL is 2.6x (ingest only), 4.8x (2-step) and 6.6x (AI + case) faster on the same code.
  Each commit under FULL waits for the disk; the remaining commits are one per ingest and one per step (PERF-1 batched the rest).
- Ack latency includes queued workflow steps: the engine shares the event loop and SQLite calls are synchronous, so under load a
  202 waits behind running steps. The durability-vs-speed call is with the Director (BACKLOG.md, FOR THE DIRECTOR).
- The table columns non-202, runs (not ok) and audit verify are per reported run; read them, do not assume them.

## History

| date | commit | change | none ev/s | set_log ev/s | ai_case ev/s |
|---|---|---|---|---|---|
| 2026-10-27 | (pre PERF-1) | baseline: one commit per write, n=1000 single run | 165.9 | 34.6 | - |
| 2026-10-27 | f5bdb6b | PERF-1: one transaction per ingest and per step | 237.5 | 51.1 | 40.3 |
| 2026-10-27 | 10c1aa5 | after CORE-6/7, SEC-1 wiring (no perf change intended) | 233.31 | 47.01 | 38.17 |

## Test suite wall time vs `--test-concurrency` (QA-9, 2026-10-27)

HEAD 890745c export + quality tests, 379 tests incl. the browser gate (~47 s on its own), this machine, nothing else running
under the build lock. Evidence: Saved/verify/20261027-164916-quality/ (npm-test.txt, conc8.txt, conc4*.txt).

| concurrency | runs | wall time | verdicts |
|---|---|---|---|
| 1 (today's `npm test`) | 1 | 220 s | 379 pass / 0 fail |
| 4 | 3 | 96 s, 95 s, 95 s | 379/0 every run |
| 8 | 1 | 89 s | 379/0 |

Recommendation (package.json is core's): `--test-concurrency=4`. 2.3x faster than 1 with stable verdicts over 3 runs; 8 adds
only 7%. The mutation tool already runs the suite at 4.
