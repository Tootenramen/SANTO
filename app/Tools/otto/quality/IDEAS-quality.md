# IDEAS - quality lane (2026-10-27)

Critique: the factory's only verdict is `npm test`. Every lane relies on it, so the quality lane's leverage is (a) making that
verdict catch more (gates, mutants) and (b) making it cheaper and more trustworthy (speed, flakes). Five ideas, by expected value:

1. **Mutants for every rule added since the last mutation run** (BUILT 2026-10-27). Pack provenance (A7), rotation grace
   (SEC-15), run_workflow taint/depth/disabled, action approvals, admin CSRF origin + JSON-only, admin authz, receipt verify.
   Value: high. A security rule without a killing test is a rule a refactor can silently delete.
2. **Suite speed + flake hunt** (BUILDING). `npm test` runs at `--test-concurrency=1` (~3 min); every worker runs it several
   times per cycle while the single build lock queues the others. Measure concurrency 1/4/8 and verdict stability over
   repeated runs; if stable, recommend core raise it (package.json is core's). Value: high (wall-clock for 9 lanes).
3. **Stance coverage map test.** A test that fails when a 00_BIBLE.md stance rule (1-6) has no mutant naming it, so new
   stance text cannot land without a guard. Value: medium, cheap.
4. **Admin API fuzz for 500s.** Random JSON bodies against every route in the permission matrix; any 5xx or a stack trace
   in a body is a defect. Security fuzzes ingress; the admin surface has only targeted tests. Value: medium.
5. **Browser gate known-list ratchet.** When EXP-8 lands, the stale entries should be removed by the experience lane's commit;
   today they are only reported. A later step: fail on stale entries older than one cycle. Value: low until EXP-8 lands.

## Outcome (2026-10-27, end of cycle 12)
- 1 built: 60 mutants; survivors found and fixed with tests (action-approval) or documented equivalent (user-disabled, decide-atomic).
- 2 built: QA-9, concurrency 4 adopted by core (220 s -> ~100 s per run for every lane).
- 3 built: tests/mutants.test.ts.
- 4 built and paid off most: admin fuzz found CORE-12 (pre-auth process kill, 3 ways); ingress fuzz found QA-10 (hook lockout by
  forged traffic); task-page fuzz found nothing. Both fixed by core the same day.
- 5 still open: waits on EXP-8.
Next ideas: (6) fuzz the poll sources / scheduler inputs (outbound, admin-only); (7) a "two processes, one data dir" test for the
races that in-process tests cannot reach (decide-atomic, task-once UPDATE guards); (8) property test: every audit action written
anywhere is in the docs' event list.
