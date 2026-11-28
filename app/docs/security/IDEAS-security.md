# IDEAS - security lane (2026-10-27)

Critique against the bible's promise "human approval for anything that acts, verifiable audit" and the vendors in
`docs/market/CAPABILITIES.md`. Five ideas, each with the value it buys and what it costs. Pick at the bottom.

1. **What you approve is what is sent (approval binding).** Today an approver sees the author's `message` template and the
   console's consequence line, not the exact request that will go out. At approval time, resolve the outbound steps that the
   approval covers (method, host, path, a digest of the body; secrets shown as names) and store that preview's hash on the
   approval row; on resume, the engine recomputes it and refuses (re-requests the approval) if anything differs. Value: closes the
   gap between the human's decision and the action, and the receipt can prove the approved request is the sent one. No vendor in
   the matrix documents this. Cost: core (engine, approvals), experience (show the preview), security (spec + tests).
2. **Canary secrets and canary hooks.** A decoy secret that no workflow should use, and a decoy hook URL that nothing should call:
   any use or hit opens a high-severity case and audits the caller. It catches a leaked backup, data dir or config export the day
   it is used. Cost: small (vault flag + ingress flag + a case). Value: detection of our own compromise, which SOAR tools rarely offer.
3. **Break-glass elevation.** A time-boxed admin role (≤ 1 h) with a mandatory reason, auto-expiry, a high-severity audit row and a
   posture finding while active; the normal admin set can then stay at one person. Value: least privilege without blocking incident
   work at 3 a.m. Cost: authz + admin route + posture check.
4. **Sealed capabilities at rest.** Task tokens (PAR-9) and other capabilities in `runs.ctx_json` sealed with the master key and
   opened only when a step templates them. Value: a copied database no longer contains working links. Cost: small, core's engine.
5. **Per-tenant security posture and isolation suite** once `main.ts` dispatches through `TenantHost`: the permission matrix and the
   posture check run per tenant, plus cross-tenant token, hook and secret probes over HTTP. Value: the MSSP promise is tested, not
   claimed. Cost: tests only, after core's wiring.

**Pick: 1 (approval binding).** It is the only one that strengthens the product's central promise directly, it is beyond parity,
and it composes with what exists (dry resolution in `engine.dryRun`, signed run receipts). Next step: a spec in THREAT_MODEL A8 and
a regression test that changes a value between approval and execution (a table row read after the approval) and expects a re-request.
Second: 2 (canaries), small and self-contained in the security lane.

## Round 2 (2026-10-27, end of cycle 12)

Round 1 shipped: #1 approval binding (core 0b9ba97, keyed digests 7ae1131), #2 canary secrets + hooks, #3 break-glass, #4 sealed
capabilities (core 4de0a00); #5 waits on core wiring tenancy into main.ts. Critique this round: the stance is strong at the request
boundary but recovery after a compromise was missing; every review this cycle found sender-controlled text read as trusted structure.

1. **Master-key rotation** (DONE 69ff50e): `Vault.rekey` had no caller, so a leaked key could not be rotated. Offline, one transaction,
   crash-safe (`server/security/rotatekey.ts`, runbook OPERATIONS 4b).
2. **Sender-data-as-structure audit**: correlation keys, Authentication-Results and the approval message all read sender text as
   structure. A checklist test that every parser of sender data (mime, form bodies, pack replies) has a hostile-structure fixture.
3. **Per-hook mail trust**: a hook option naming the receiver's authserv-id, so only that Authentication-Results counts (CORE-16 fix).
4. **Key-age posture**: a posture finding when the master key, a hook secret or the audit key has not been rotated in a year.
5. **Rotation drill in CI**: `rotatekey.test.ts` already round-trips an install; extend it with every new sealed store as core adds one
   (a meta-test: any new `seal(` call site outside the known list fails until rotatekey handles it).

**Pick next: 5** (it keeps #1 true as the product grows), then 4.

## Round 3 (2026-11-27, cycle 89)

State of round 2: #1 master-key rotation, #4 key-age posture and #5 the rotation meta-test are built (`rotatekey.test.ts`,
`posture.ts`). Critique this round: since the local models arrived, "your data stays yours" depends on configuration that nothing
showed the operator, and the trust rule was broken by routes each of which looked fine alone.

1. **Posture says where alert text can go** (BUILT): a local model over plain HTTP on the network, and a hosted fallback behind a
   local model, are findings with the exact fix. Value: the product's first promise becomes something the operator can check.
2. **Trust-rule conformance suite:** every route where a model verdict can lower priority (plain step, agent, bulk, templates), run
   with a worst-case model against one shared set of events the rules do not know; a new route without a row fails the suite.
3. **A per-event work budget** shared by the readers (parse, shape, redaction, rules), so a large authenticated body cannot stall
   the listener (the 10 MB GAP in THREAT_MODEL A3c). Core's seam.
4. **CELIA in front of real actions:** nothing calls the gate yet, so today it protects nothing by itself. One engine hook for
   `http` and pack action steps, deny-closed once a policy exists. Core's seam.
5. **Egress receipt per event:** the run receipt lists every host the event's text was sent to, models included.

**Pick: 1** (built this cycle: security lane only, small). Then 2, built the same cycle in its smallest form: the behaviour was
already tested per route by ai and packs, so what was added is the tripwire (`model_routes.test.ts`). Next: 5 (needs core).
Cycle 90: the full form of 2 is built (`trust_rule.test.ts`: one table of worst-case replies, gates and unknown events, open
gaps as `todo` tests). On its first day it showed two routes the per-route tests had not tried (THREAT_MODEL A3c).
