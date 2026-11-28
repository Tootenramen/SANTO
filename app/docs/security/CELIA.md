# CELIA v0 - the policy gate

Rule Zero: nothing acts without you. CELIA is the small, boring, deterministic gate ANA and OTTO must ask before they touch anything.
No model is in the decision path. Code: `server/security/celia/`. Tests: `node --test server/security/celia/*.test.ts`.

## Decision

`decide(request, policy, ctx) -> { decision: "allow" | "deny" | "confirm", rule, reason }`

- **Default deny.** No matching rule = `deny` (`default.deny`). A matching `deny` rule always beats `allow`/`confirm`.
- **The most restrictive match decides, in any file order.** A matching `confirm` beats a matching `allow`, and the approver must
  satisfy the `approvers` limit of EVERY matching `confirm` rule. To let something through without a person, narrow the
  `confirm` rule; an `allow` beside it does not carve an exception (the linter reports a fully covered one as shadowed).
- **Fail closed.** A missing/invalid policy (`policy.invalid`), a malformed request (`request.invalid`), any thrown error or an
  unavailable/failing audit sink (`fail.closed`) is a `deny`.
- **Patterns compare exact strings, case included.** CELIA does not normalise a resource; whoever calls it must send the one
  spelling the system it protects uses (a rule on `db/prod/*` says nothing about `db/Prod/x`).
- **Hard rules no policy can lift:** `hard.traversal` (`..`, `.` and empty path segments, a leading slash, encoded dots/slashes, NUL, backslash), `hard.ssrf` (localhost, `.internal`/`.local`,
  private/metadata IPs, numeric host aliases, trailing-dot tricks), strict action/resource/id character sets (blocks injected prose).
- **Separation of duties:** proposer != approver != executor. An agent may not execute its own proposal. Only a `human` may approve.
- **Grants** (what turns `confirm` into `allow`): scoped to one proposer, one executor, one action and one resource pattern (no `*`),
  expiring (`expiresAt`, lifetime capped by `policy.maxGrantTtlMs`), revocable, single-use unless `maxUses` says otherwise.

## Policy (versioned JSON data)

```json
{ "version": 1, "id": "default-2026-11", "maxGrantTtlMs": 3600000,
  "rules": [
    { "id": "r.read",    "effect": "allow",   "actions": ["case.read"],    "resources": ["cases/*"] },
    { "id": "r.isolate", "effect": "confirm", "actions": ["host.isolate"], "resources": ["hosts/*"] },
    { "id": "r.no_prod", "effect": "deny",    "actions": ["*"],            "resources": ["db/prod/*"] } ] }
```
**Who may approve what (F22).** Policy may carry `"roles": { "maria": ["ir_lead"] }` and a `confirm` rule may carry `"approvers": ["ir_lead"]`: only a human
holding one of those roles may approve it (`role.approver` otherwise). No `approvers` on a rule = any human but never the proposer or executor. Roles are policy
data, not a model's opinion; an unknown approver holds no role.
Patterns: exact, `*`, `a.b.*` / `a/b/*` (strict prefix; `hosts/*` does not match `hosts/`). Optional `proposers: [ids]` narrows a rule.
Installed at `<data_dir>/celia_policy.json`; absent or unreadable = everything denied.

## Audit

Every decision, grant issue and grant revoke is appended to `<data_dir>/celia_audit.jsonl` BEFORE the answer is returned. One JSON
line per entry, each carrying `prev` and `hash = sha256(JSON[prev, ts, actor, action, data])`.
Offline check (needs only the file): `node server/security/celia/audit.ts verify <file>` -> `OK <n> entries head <hash>` (exit 0) or
`BROKEN at line <n>: <reason>` (exit 1). Edits, deletions, reordering and truncation are caught; the writer refuses to extend a broken file.
Limit: a hash chain proves internal consistency, not completeness; an attacker who can rewrite the whole file can rebuild it.
Anchor the head: `makeAnchor(auditPath, key)` (`celia/anchor.ts`) signs `{line, head, time, kid}` with the install's audit key (the one that signs the
SANTO audit export); `verifyAnchor(auditPath, anchor, pub)` detects a consistent full rewrite, truncation below the anchor, a forged anchor or a wrong key
(anchor.test.ts). Keep the anchor somewhere the box cannot reach. No CLI or route calls `makeAnchor` yet.

## HTTP (loopback admin port only, Bearer token like every admin route)

- `POST /api/celia/decide` body = request `{ id, proposer:{id,kind}, executor:{id,kind}, action, resource, grantId? }` ->
  `{ decision, rule, reason, caller }`. Permission `cases.write` (asking is not acting). `caller` is the authenticated principal;
  the proposer/executor named in the body are the caller's assertion and are recorded as given.
- `GET /api/celia/audit/verify` -> `{ ok, count, head, brokenAtLine?, reason? }`. Permission `audit.export`.
- `POST /api/ana/request` body `{ id?, action, resource, grantId? }` -> `{ ...decision, request_id, caller, executed:false }`. The proposer is fixed to `ana`
  (agent) and the executor to `santo` (service), so the body cannot claim another identity or "human". Nothing is executed here.
- `POST /api/celia/grants` body `{ proposer, executor, action, resource, ttl_ms (1000..3600000), max_uses? }` -> 201 grant. Permission `approvals.decide`.
  Human session only: the bootstrap token and any API token get 403 `human_session_required`; the approver is the signed-in user. Single-use unless `max_uses`.
  A failed audit append returns 503 and no grant exists.
- `POST /api/celia/grants/:id/revoke` -> `{ ok }` or 404. Same permission and same human-session rule.

ANA and OTTO hold no write/exec capability themselves; they call `decide` and act only on `allow`.

## Not built yet (honest)

- A human-approval UI for grants: the endpoints exist (above), the console does not use them yet.
- Grants and use counts survive a restart: the admin boot calls `Gate.restore(auditPath)` (tested in persist.test.ts and grants_http.test.ts).
- The gate is not yet called by the engine's http steps; ANA/OTTO integration is pending.
