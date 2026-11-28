# Multi-tenancy (PAR-10) - design

Owner: security lane (the boundary), core lane (the wiring). Status: the isolation primitive and its tests are built
(`server/security/tenancy.ts`, `server/security/tenancy.test.ts`); `main.ts` dispatches through it (`server/tenant_runtime.ts`, `scripts/tenant.ts provision|list|shred`; tenants load at boot, restart after provisioning). The console under `/t/<id>/` is wired since d095a62: its requests, sign-in and saved ingress override stay under the tenant's prefix (experience lane's proof: e2e GREEN 82/82; not rerun by security).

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

Offboarding (`shred`) deletes every key file first (crypto-shred), then the dir: a crash in between leaves only
ciphertext that no key opens. `KEY_FILES` is pinned by a test against the files a real app writes.

## Wiring (core) and what is still open

- `main.ts`: a `TenantHost` whose factory is `createApp({ dataDir })`; ingress and admin listeners call `route()` and
  answer `NOT_FOUND` on null. Admin tokens authenticate only against the routed tenant's own users (a token is never tried
  against several tenants, so there is no cross-tenant timing or lockout oracle).
- Operator (MSSP) access: no cross-tenant super token. An operator gets a user in each tenant they serve, created and
  audited inside that tenant's chain. A provider-level console that lists tenants is a separate, admin-only listener.
- Process-wide limits (open SQLite handles, a global run concurrency cap, per-tenant disk quota) so one tenant cannot
  exhaust the host.
- Ingress hostnames per tenant (`acme.hooks.example`) instead of `/t/` are a deployment choice for the Director, and
  compatible with this design: the dispatcher maps host -> id with the same rules.
- Tests to add with the wiring: the admin permission matrix run per tenant; a token from tenant A on `/t/B/api/*` is 401;
  the posture check per tenant.
