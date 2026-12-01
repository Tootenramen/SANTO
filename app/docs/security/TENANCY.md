# Multi-tenancy (PAR-10) - design

Owner: security lane (the boundary), core lane (the wiring). Status: the isolation primitive and its tests are built
(`server/security/tenancy.ts`, `server/security/tenancy.test.ts`); `main.ts` dispatches through it (`server/tenant_runtime.ts`, `scripts/tenant.ts provision|list|shred`; tenants present at boot are loaded then, and one provisioned later is served from its first request). The console under `/t/<id>/` is wired since d095a62: its requests, sign-in and saved ingress override stay under the tenant's prefix (experience lane's proof: e2e GREEN 82/82; not rerun by security).

## Decision: a tenant is a whole app instance, not a column

Each tenant has its own data dir `<data>/tenants/<id>/` and so its own SQLite file, master key, audit chain and audit
signing key, users, tokens, hooks, workflows, secrets, tables and cases. One process hosts many such apps; nothing is shared
but code and the read-only `packs/` and `templates/` directories.

Rejected: a `tenant_id` column on the 23 tables. Every query (177 `prepare()` call sites in non-test server code on 2026-10-27, plus every future one) would need the filter,
and one forgotten `WHERE` leaks one tenant's events or secrets to another. Examples a column design must get right that the
instance design gets for free:

| Surface | Column design risk | Instance design |
|---|---|---|
| `related_events` (agent correlation) scans raw bodies | forgetting the filter shows tenant B's sightings to tenant A's model | other tenants' events are in another file |
| Secrets / vault | a shared master key; one tenant's compromise exposes all ciphertext | a key per tenant; offboarding destroys it |
| Audit chain | one chain interleaves tenants; an export reveals others' actions | one chain per tenant, independently verifiable and exportable |
| Tables, dedup, idempotency keys | collisions across tenants | separate namespaces by construction |
| Pseudonymization salt (derived from the master key) | the same salt links a person across tenants | per-tenant salt |
| Rate/flood budgets, queue | a noisy tenant starves others | per-app budgets and queue (a process-wide cap is still needed, see below) |

## The three boundary decisions (security-owned code)

1. **Ids**: `^[a-z][a-z0-9-]{1,30}[a-z0-9]$`, no `--`, reserved words (`api`, `hook`, `admin`, `default`, `tenants`, ...)
   refused. An id is a URL segment and a directory name, so it is never derived from anything a sender controls.
2. **Storage**: `tenantDir()` resolves `<root>/tenants/<id>` and refuses a path or a link (symlink/junction) that leaves it.
3. **Routing**: `/t/<id>/<rest>`; encoded separators, dot segments, backslashes and `//` are refused, not normalized. An
   unknown tenant, a malformed path and an unknown hook all answer the same 404 bytes (`NOT_FOUND`), so ids cannot be
   enumerated. A lookup never provisions: only `provision()` (an operator action) creates a tenant. Without the `/t/`
   prefix a request goes to the configured default tenant, so single-tenant installs are unchanged.

Offboarding (`shred`) removes the marker (the tenant is no longer listed or served), then every key file, then the dir.
`KEY_FILES` is pinned by a test against the files a real app writes. **Destroying the keys does not make a tenant's data
unreadable**: only what was sealed under them (secrets, sealed task tokens) is lost with them. Events, cases and the audit are
stored as written in the SQLite files, so they are gone only when the files are. (This page said until 2026-11-29 that a
removal stopped partway "leaves only ciphertext". That was wrong, and so was the code around it: with the database open, as a
running server holds it on Windows, `shred` failed after deleting the marker, running it again said "no tenant", the database
stayed with event text readable in it, and provisioning the id again would have given the new tenant that folder.) Now an
unfinished removal says `incomplete` and what is left, `shred` run again finishes it, and `provision` refuses a folder that
holds files but no marker. Not covered: backups, copies, and what the disk keeps after a file is deleted. Tests:
`server/security/tenancy.test.ts :: tenancy: a folder left by a removal that did not finish is never adopted by a new tenant, and shred can finish it`;
`:: tenancy: a shred stopped by an open database says so, stops serving the tenant, and a second run finishes it` (Windows only).

**Offboarding while the server runs.** `shred` from the CLI is another process, so the server may still hold the tenant's app,
with its key in memory. Until 80d32c7 (2026-11-29) provisioning the same id again served that OLD app: the old token opened the
old tenant's data and the new one was refused (core's finding). Now each request and each scheduler beat first checks that the
tenant's marker and token are still the ones the app was loaded with; if not, it is not served or ticked until a restart, and a
refused request gets the same 404 as an unknown tenant. Since 3699354 that app's engine is also halted: queued runs do not
start and a run under way does not go on to its next step; both stay stored
(`server/tenant_runtime.test.ts :: tenant runtime: once a tenant is seen to be removed, nothing more of it is sent: not its queued runs, not the next step of one under way`).
Since 671a1ac this also reaches inside the step under way: its next HTTP request or pack call is refused, so a loop sends no
further one and `retry` makes no further attempt; the step stays marked as under way, and a later start calls the run
interrupted (`server/engine/halt.test.ts`). A request already on its way is not called back. Since 6b8f782 an `ai` or
`agent` step makes no further model call either, and a router tries no further route
(`server/engine/halt.test.ts`, `server/security/model_routes.test.ts`). **A call already with a provider is not taken
back:** what it was sent has left, and a plain `ai` step (one call, no `output_schema`) whose reply then arrives is recorded
as done, with nothing after it started. By reading, this is about the engine's steps: ANA's chat is not behind this gate
(it starts only from an admin request, and a removed tenant's requests are refused). The removal is noticed at the next
request or scheduler beat (once a second), and the old app stays in memory (on Windows with its database open) until the
restart, so **restart after a shred**, or stop the server first.

## Wiring (core) and what is still open

- `main.ts`: a `TenantHost` whose factory is `createApp({ dataDir })`; ingress and admin listeners call `route()` and
  answer `NOT_FOUND` on null. Admin tokens authenticate only against the routed tenant's own users (a token is never tried
  against several tenants, so there is no cross-tenant timing or lockout oracle).
- Operator (MSSP) access: no cross-tenant super token. An operator gets a user in each tenant they serve, created and
  audited inside that tenant's chain. A provider-level console that lists tenants is a separate, admin-only listener.
- Process-wide limits so one tenant cannot exhaust the host. Built: one cap on runs executing at once, shared by every app
  (`SANTO_MAX_CONCURRENT_TOTAL`, off unless set; core 8b2a9ce, `server/engine/run_gate.test.ts`). Open: open SQLite handles
  and a per-tenant disk quota.
- Ingress hostnames per tenant (`acme.hooks.example`) instead of `/t/` are a deployment choice for the Director, and
  compatible with this design: the dispatcher maps host -> id with the same rules.
- Tests to add with the wiring: the admin permission matrix run per tenant; a token from tenant A on `/t/B/api/*` is 401;
  the posture check per tenant.
