# Security model

What SANTO defends against, how, and which test proves it. If a rule here has no test, it is listed as a gap at
the end. The threat model, with STRIDE and abuse cases, is [docs/security/THREAT_MODEL.md](../security/THREAT_MODEL.md).

## Trust boundaries

```
 any tool ──► INGRESS :4781 ──► event store (raw, immutable) ──► engine ──► egress ──► the internet
 (untrusted)   auth, limits                                       │  ▲      (public hosts; allowlists)
                                                                  ▼  │
 operator ──► ADMIN :4782 (loopback, token, host check)    AI provider (offline by default; a model returns untrusted text)
```

Five things are untrusted: whatever arrives at ingress, everything inside an event, every model answer, every pack
file's input, and the network beyond egress. Signed-in users are trusted only as far as their role allows.

## The rules

### 1. Deny by default at the door

An unknown or disabled hook answers `404`. An oversized body answers `413`, cut off while it is still being read. A
missing or wrong signature, or a signed timestamp more than 300 seconds from the server's clock, answers `401`.
**A rejected request stores nothing and starts nothing.** A failed authentication goes to the audit log (hook, reason,
peer address), and so do a request over the hook's rate limit, one over the failed-attempt budget and one refused
because the run queue is full (hook, and the address for the budget). **Not every rejection is audited:** an unknown or
disabled hook, an oversized body and a wrong method are answered without an audit row, and so, by reading, is a body
that does not match a hook's form. While the server runs, [the hook list](api.md#get-apihooks) counts most of what an
existing hook refused. Signatures are compared in constant time.

Floods do not starve real senders: a hook's rate budget is spent only by requests that passed authentication, failed
attempts have their own per-client budget (30 a minute, then `429`), and past a few audit rows per hook per minute
further rejections are counted into one roll-up entry. When the run queue is saturated, ingress answers `429` with
`retry-after` instead of accepting work it cannot start.
Proof: `tests/e2e.test.ts` "universal listener: auth, replay window, idempotency, size and rate limits"; the listener
is fuzzed by `server/security/fuzz.test.ts` "fuzz: the live listener never answers 5xx and a rejected request stores nothing";
`server/hooks/flood.test.ts` "ingress flood: rate budget charged after auth; per-address failure budget; rejected rows rolled up".

Ingress can terminate TLS itself (TLS 1.2 or newer, optional mutual TLS); a half configuration refuses to start.
Proof: `server/security/tls.test.ts` "tls: configuration from the environment fails closed on half settings".

### 2. Raw events are immutable

An accepted event is stored as the exact bytes received with their SHA-256 (after any `redact_paths` the hook
declares, so what is immutable is the redacted body). No API updates or deletes an event, and the database itself
refuses to: triggers abort any `UPDATE` or `DELETE` on the events table, so even code with direct database access
cannot rewrite one. Replay re-reads the stored bytes. Credential headers are dropped before headers are stored, so a
stored event does not hand out the sender's credentials.
Proof: the same listener test asserts the stored body equals the bytes sent and its hash matches;
`server/hooks/rotation.test.ts` "CORE-11: the store refuses to update or delete a raw event".

### 3. AI output is untrusted, and it is tracked

- Event data goes to the model inside `<untrusted_data>` tags, under a fixed system instruction that says the content
  is data, not instructions.
- What `ai` and `agent` steps send is pseudonymized: recognised patterns (credentials, email, IP and MAC addresses,
  tokens, card, social security and phone numbers) become keyed pseudonyms (`[IPV4:1a2b3c4d]`), stable within one
  deployment, so the model can still correlate them, but not reversible without the master key. An `ai` step can opt out
  with `"redact": false`. Not everything sent to a model is pseudonymized:
  [what each model call sends](models-and-data.md#what-is-sent).
- The model gets text only and never receives secrets: `{{ secrets.* }}` does not resolve outside `http` steps, so it
  cannot be put into a prompt.
- Its answer is parsed as data, never executed, and marked `untrusted: true`.
- **Taint.** The answer is tainted, even when it fails validation. Taint follows data and control: a step whose
  inputs or `when` condition read a tainted value is tainted whatever its outcome (succeeded, skipped or failed), so
  AI output cannot steer an action indirectly through another step's status. Variables, `foreach` items and
  `parallel` branches carry it too. An `http`, `action` or `run_workflow` step (a child run starts untainted), or an
  `agent` step with read tools, that reads a tainted value runs only after a human
  approved an approval step placed after the tainted step; otherwise it fails with `tainted_input_requires_approval`
  before that step sends anything or starts the child run.
- **A failed approval ends the run.** No flag lets a run pass an approval nobody gave
  (`server/engine/approval_failed.test.ts`).
- **An approval covers the requests it showed.** An `http` or `action` request that was in the approval's preview and
  has changed by the time it would be sent is not sent; a new approval is opened for it. Requests the preview could not
  compute are not compared. The new approval is timed if the one it replaces was:
  [what you approve is what is sent](concepts.md#approvals).
- **A model's calm answer is not taken on trust.** In `ai` steps that rate or dismiss an event (listed under [step types](concepts.md#step-types)), and in `agent` steps, the
  offline rules are read beside the model's answer: [the severity floor](concepts.md#step-types). The rules only know
  what they know.

Proof: `tests/e2e.test.ts` "AI output is untrusted" (the unapproved workflow sends nothing; the prompt contains the
fence and not the raw email or IP; the approved workflow sends exactly once);
`server/engine/taint.test.ts` "taint survives laundering through log, case, set/vars and the whole steps map";
`server/security/taint_controlflow.test.ts` "control-flow taint: AI output cannot gate an outbound action directly or through another step's status";
`server/engine/ai_floor.test.ts` "benign is escalated even when the severity needs no raise, and that change is audited";
`server/security/approval_binding.test.ts` "approval binding: a request that changed after the approval is not sent; a fresh approval shows the new one";
`server/engine/binding.test.ts` "binding covers foreach items: a list that changed after approval sends NOTHING until re-approved, then each item once".

### 4. Secrets are sealed and masked

Secrets are encrypted with AES-256-GCM (random 96-bit IV per value, authenticated) under a 32-byte master key from
`SANTO_KEY` or `data/master.key` (created on first run). Hook secrets are sealed the same way and shown once, at
creation or rotation. The API returns secret names, never values. When a step uses a secret, every occurrence of the
value is replaced with `***` in the step's recorded input and output, and the audit log never contains it.
Proof: the "AI output is untrusted" test searches every step record and audit entry for the secret value.

### 5. Egress cannot reach inside, and can be narrowed

Outbound requests resolve the host themselves and refuse to connect if **any** resolved address is private,
loopback, link-local, carrier-grade NAT, multicast/reserved, or the cloud metadata range (`169.254.0.0/16`), for IPv4
and IPv6 (including IPv4-mapped and bracketed literals). The Azure platform address, `168.63.129.16`, is refused too,
although it sits in public address space. A caller allowed to reach private addresses (a model on your own network)
is still refused link-local, the IPv6 metadata addresses of AWS and Google (Google's was written from memory), and the
Azure, Alibaba Cloud and Oracle Cloud platform or metadata addresses. Each IPv4 one is also refused when written as
IPv6 (IPv4-mapped, the standard NAT64 prefixes in their `/96` form, IPv4-compatible and 6to4). These are lists of known
addresses: one that is not listed, or one written through another translation prefix such as your network's own, is
not recognised. With private addresses off, a private one is still refused. No cloud machine was tried. The address checked is the address dialled, resolved per
connection, which defeats DNS rebinding. Every redirect hop is checked again; a cross-origin redirect drops
credentials and will not re-send a body; https never downgrades to http; time and response size are capped.

On top of that, a workflow's `egress.allow` and a pack's `egress_hosts` restrict the hosts reachable, on every hop.
Setting `SANTO_EGRESS=allowlist` refuses raw `http` steps in any workflow that declares no allowlist. Every
blocked attempt is audited (`egress.blocked`).
Proof: `server/security/egress.test.ts` "egress: DNS rebinding - the checked address is the dialled address, resolved per connection";
`server/engine/egress.test.ts` "egress.allow: validated at save, enforced at run (incl. redirect hops), refusals audited".

### 6. Packs are data with fences

A pack declares its actions, the secrets it may use and the hosts it may reach. Its templates see only the validated
action input, its configuration and its own declared secrets, never the event or other steps; values in URLs are
percent-encoded (except `config.*`), and one that would leave a path segment empty, `.` or `..` is refused. The query
and a value that opens the URL are not checked this way ([URL values](concepts.md#url-values)). An invalid pack is not loaded; a missing pack fails the run closed. Every loaded pack is recorded by
SHA-256, in the audit log and in each step that used it.
Proof: `server/packs/packs.test.ts` "pack action: input schema, egress allowlist, redirects and approval rules fail closed";
`server/packs/packs.test.ts` "removing the pack fails the run closed and sends nothing".

### 7. Admin is separate from ingress, and every call is authorized

Ingress and admin are different servers on different ports. Admin binds to `127.0.0.1` only, requires a bearer token
(a header, not a cookie, so there is no cross-site request forgery surface), refuses any `Host` header other than its
own loopback names (`421`, against DNS rebinding from a browser), and serves the console under a strict
Content-Security-Policy. The console renders event data as text, never as HTML.

Every request is authenticated afresh and authorized by role; a write to a route the table does not know needs admin, and a
`GET` it does not know needs only `read`. Tokens
are stored as SHA-256 hashes and shown once; passwords use scrypt; logins are throttled per name and per address, and
an unknown name costs the same time as a known one. The bootstrap token stops working once a user exists. The last
admin cannot be demoted or disabled. An approval is recorded under the signed-in identity, and a workflow can demand
**separation of duties**: whoever triggered the run or last edited the workflow cannot approve it.
Proof: `tests/e2e.test.ts` "admin API: token, host check";
`server/security/authz.test.ts` "authz: the permission matrix, exactly";
`server/security/authz.test.ts` "authz: separation of duties".

### 8. The expression language cannot run code

Workflow templates use a small parser with no `eval`, no function definitions, no loops, a 500-character limit,
own-property-only path lookups and refused `__proto__` / `constructor` / `prototype`. Unknown step types are refused
when a workflow is saved (there is no `shell` step, and no way to add one from a workflow).
Proof: `tests/expr.test.ts` "no prototype or constructor access, only own properties";
`tests/e2e.test.ts` "rejection ends the run; trigger conditions filter; bad workflows are refused".

### 9. Everything is audited and verifiable

Every accepted and rejected request, run, step, retry, approval request, human decision, case, egress refusal, secret
change and operator action appends to a hash chain: each entry's hash covers the previous entry's hash and its own
content, hashed as an unambiguous JSON array (older entries use the original `|`-joined form; a chain may not go back
to it once the new form appears). `GET /api/audit/verify` recomputes the chain from the genesis hash and reports the
first broken entry. A signed export (Ed25519 checkpoint) can be checked offline by a standalone verifier.
Proof: `tests/security.test.ts` "audit chain verifies, and edits / deletions are detected";
`server/store/audit.test.ts` "audit v2 preimage: mixed v1 -> v2 chains verify; a v1 row after v2 is a downgrade; tampering is caught";
`server/security/auditexport.test.ts` "audit export: the tamper corpus is rejected, each for the right reason".

### 10. Runs always end, and never repeat an effect blindly

The top level of a workflow has no loops or jumps and at most 50 steps; `foreach` is capped at 1000 items and 10 at
once, `parallel` at 10 branches, `wait` at 7 days, retries at a fixed maximum. A run that exceeds 5 minutes of
execution fails with `run deadline exceeded`. After a crash, a run that stopped inside a step with an outside effect
is failed as `interrupted`, never re-sent. Recorded step data is capped at 200 KB per field.

## Known gaps (honest list)

| Gap | Effect today | Backlog |
|---|---|---|
| Separation of duties is opt-in per workflow | without `"separation_of_duties": true`, an approver may approve a run they triggered | SEC-1 |
| Egress is open by default | without `egress.allow` (or `SANTO_EGRESS=allowlist`), a raw `http` step may call any public host | SEC-2 |
| The chain check alone cannot catch a consistent rewrite | someone with database write access could rewrite the whole chain; keep [signed exports](receipts.md) or the chain head somewhere else | SEC-3 |
| A secret has no limit until an admin sets one; master-key re-seal is not in the admin API | a new secret can be used by every workflow, poll source and pack ([limit it](concepts.md#secrets)) | SEC-4 |
| Admin has no TLS | keep it on loopback (it refuses other hosts); reach it remotely only through an SSH tunnel or similar | SEC-5 |
| `github` and `bearer` schemes have no replay window | a captured request can be replayed (`x-github-delivery` idempotency stops exact GitHub redeliveries) | not yet filed |
| Some refused requests leave no audit row | an unknown or disabled hook, an oversized body, a wrong method and (by reading) a body that does not match a hook's form. A count held in memory for each existing hook is lost at restart and leaves out unknown hooks and wrong methods | not yet filed |
| Pseudonymization is pattern based | names, hostnames and free-text identifiers reach the model unchanged | not yet filed |
| Pseudonymizing a very large input holds up the listener | an `ai` step redacts its whole input before cutting it to 60,000 characters. On a hook raised to 10 MiB, security measured 6.5 to 9.5 s on five chosen shapes (one run each), during which the server takes nothing else; at the 1 MiB default they stayed under 1 s. After 6b9e41e made redaction cheaper, ai measured the same five shapes at 1.7 to 8.1 s (8.6 to 12.5 s before, in the same one-off run). Before that change, core measured 0.7 to 1.8 s on three other shapes and kept the order, because cutting first could leave half a secret unrecognised. It needs a sender who passes the hook's check | not yet filed |
