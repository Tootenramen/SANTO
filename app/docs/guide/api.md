# API reference

Two HTTP servers, on two ports. Every `/api` route below is checked against `server/http/admin.ts` by
`docs/guide/docs.test.ts`: documenting a route the code does not serve turns the test red, and a route the code serves
but this page does not list is reported by the test.

## Ingress (the universal listener), default port 4781

### `POST /hook/:id` (also `PUT`, `PATCH`)

Receives anything a tool sends. The checks run in this order, and the first failure answers:

| Check | Answer |
|---|---|
| path and method | `404` (not a hook path), `405` (not POST/PUT/PATCH) |
| hook exists and is enabled | `404` |
| this client has failed authentication on this hook 30 times in the last minute | `429 {"error":"too_many_failures"}`, `retry-after: 60` |
| the run queue is saturated (backpressure) | `429 {"error":"busy","retry_after_s":10}` |
| body size (declared, then while reading) | `413` |
| authentication for the hook's scheme | `401 {"error":"unauthorized"}`; nothing stored |
| the hook's rate limit (spent only by authenticated requests) | `429 {"error":"rate_limited"}`, `retry-after: 5` |

Then the event is stored raw, its shape learned, and matching workflows started:

| Response | Meaning |
|---|---|
| `202 {"event_id","runs":[...],"duplicate":false}` | stored; `runs` are the run ids started |
| `200 {"event_id","runs":[],"duplicate":true}` | same idempotency key seen before on this hook; nothing new stored |

Rejections are audited; past a few rows per hook per minute they are counted into one `<action>.rollup` entry, so a
flood of bad requests cannot flood the audit log.

Authentication schemes (`auth` on the hook):

| `auth` | Header(s) checked | Replay window |
|---|---|---|
| `santo` (default) | `x-santo-signature: t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, or the same format in `stripe-signature` | 300 s |
| `github` | `x-hub-signature-256: sha256=<hex HMAC-SHA256 of body>`; if that header is absent, the same value in `x-hub-signature` (b6f4f4d). SHA-1 is refused | none (GitHub does not sign a timestamp) |
| `slack` | `x-slack-request-timestamp` + `x-slack-signature: v0=<hex HMAC-SHA256 of "v0:<ts>:<body>">` | 300 s |
| `bearer` | `authorization: Bearer <secret>` | none |
| `none` | nothing; the event is recorded with `auth_reason: "unauthenticated-by-config"` | none |

Idempotency key, first found wins: header `idempotency-key`, `x-idempotency-key`, `x-github-delivery`, else the
hook's `idempotency_path` (a dotted path into the parsed body, e.g. `alert.id`).

Bodies: JSON (by content type or by a leading `{`/`[`), `application/x-www-form-urlencoded` (an object of fields),
other text (`{"text": ...}`), or binary (`{"binary": true, "bytes": n}`; the raw bytes are still stored).
Credential headers (`authorization`, `cookie`, signature headers) are dropped before headers are stored.
JSON nested more than 100 levels is accepted: see [deeply nested events](concepts.md#events). An Amazon EventBridge
delivery of a CloudTrail record is read with the [record's fields added at the top](concepts.md#events).

**TLS.** Set `SANTO_TLS_CERT` and `SANTO_TLS_KEY` (PEM file paths) and ingress serves HTTPS (TLS 1.2 or newer);
add `SANTO_TLS_CLIENT_CA` to require client certificates (mutual TLS). Setting only one of cert and key refuses to
start.

## Admin, default port 4782, loopback only

Every request needs a `Host` header of `127.0.0.1:<port>` or `localhost:<port>` (anything else gets `421`, a
DNS-rebinding defence). Request bodies must be `application/json` (anything else gets `415`) and at most 256 KiB,
and a write whose `Origin` header names another site gets `403 {"error":"cross_origin"}`, so a web page the operator
visits cannot drive this API. List routes take `?limit=` (1 to 500, default 100)
and return newest first. An unexpected error inside a route returns `400 {"error": "<message>"}` and is audited.

**Very large whole numbers in a request body.** One written without a decimal point or exponent, beyond
9007199254740991 either way, is read as its digits in a string, so it is not rounded (bc5b181). An approval's `input`, a
table value or a workflow literal keeps the digits as text. A field that must be a number refuses it. A fraction or a
number with an exponent is read as ordinary JSON and can be rounded. Proof: `server/hooks/typed_numbers.test.ts`.

### Who you are

Every `/api` route except `POST /api/login` needs `authorization: Bearer <token>`, checked afresh on every request (a
demotion or revocation takes effect immediately). Tokens come from:

- **The bootstrap token** in `data/api.token`: a full admin, but **only while no user exists**. Create the first
  admin with it, then sign in as that user; from then on the bootstrap token answers `401`.
- **Sessions** from `POST /api/login`, valid 12 hours.
- **Personal API tokens** from `POST /api/tokens`, for automation: limited to your role, optionally narrowed by scopes.

Each route needs one permission; a principal without it gets `403 {"error":"forbidden","need":"<permission>"}`.
A write to a route the permission table does not know needs `users.manage` (admin only). A `GET` it does not know
needs only `read`, so a sensitive `GET` has its own row in the table.

| Role | Permissions |
|---|---|
| `viewer` | `read`, `tokens.self` |
| `analyst` | viewer + `cases.write`, `runs.replay`, `workflows.write` |
| `approver` | viewer + `cases.write`, `approvals.decide` |
| `admin` | everything, including `hooks.write`, `secrets.write`, `audit.export`, `users.manage` |

Every `GET` needs `read`. Writes need the permission named in each route below.

### `POST /api/login`

Body `{"name","password"}`. `200 {"token","expires_at"}`. Wrong name or password: `401`. After 5 failures for a name
or from one client address: `429 {"error":"throttled"}` with `retry-after: 900`. Failures are audited.

### `POST /api/logout`

Ends the session whose token made the request. `{"ok":true}`.

### `GET /api/me`

`{"name","role","permissions":[...],"bootstrap":<bool>}`.

### `POST /api/users`

Needs `users.manage`. Body `{"name","role","password"?}`; name `[a-z0-9][a-z0-9._-]{1,39}`, password at least 12
characters (stored as scrypt). `201 {"id"}`; `409` if the name exists; `422` for invalid input.

### `GET /api/users`

Needs `users.manage`. `id, name, role, disabled, created_at`, by name. Never a password hash.

### `PATCH /api/users/:id`

Needs `users.manage`. Body `{"role"?, "disabled"?: true|false}`. Returns the user. Demoting or disabling the last
active admin answers `409 {"error":"last_admin"}`, so an install cannot lock itself out. A disabled user's sessions
and tokens stop working at once.

### `GET /api/tokens`

Your own tokens: `id, kind, name, scopes, created_at, expires_at, revoked_at, last_used_at`. Never the token itself.

### `POST /api/tokens`

Needs `tokens.self`. Body `{"name"?, "scopes"?: [permissions], "ttl_ms"?}`. `201 {"id","token","expires_at"}`; the token
(`hf_<id>_<secret>`) is shown only here and stored as a SHA-256 hash. Its power is your **current** role intersected
with its scopes, so a demotion applies to existing tokens at once. The bootstrap token cannot mint tokens (`409`).

### `DELETE /api/tokens/:id`

Needs `tokens.self`. Revokes one of your tokens. `{"ok":true}`.

### `GET /api/stream`

Server-sent events (`text/event-stream`), one `audit` event per new audit entry:
`{"seq","ts","actor","action","data"}`, with the audit sequence number as the event id. Authenticate with the header,
as everywhere (no cookies, no tokens in the URL); the token is re-checked every 15 seconds and a revoked or demoted
principal loses the stream. At most 20 streams at once (`503` beyond that).

### `GET /api/info`

`{"ingress_base","ai_provider","packs":<count>,"users":<bool>,"ana_chat":[...]}`: what the console needs to draw itself.
Asked through a tenant's admin (`/t/<id>/...`), `ingress_base` is that tenant's own and ends in `/t/<id>`. `ana_chat` lists
the labels of the local model servers [ANA can answer from](#post-apianachat); empty means there is none.
`claude_url` and `mission_control: true` appear only when the operator set up those two optional local tools
([self-hosting](selfhost.md#optional-local-tools)).

### `GET /api/health`

`{"ok":true,"audit":<bool>}`; `audit` is the result of verifying the whole audit chain.

### `GET /api/hooks`

All hooks with `id, name, auth, enabled, rate_per_min, max_body, idempotency_path, created_at, events` (count) and
`shape` (the learned payload shape: JSON path to the types seen, e.g. `{"$.user.email":["string"]}`). Never the secret.
A caller with `users.manage` also gets `canary` (`true` for a decoy hook). For every other role the field is absent,
which does not mean the hook is not a decoy.

A hook that has turned something away since the server started also carries `refused`: `{"count", "first_at",
"last_at", "status", "reason"}`, where `status` and `reason` are the latest refusal's. `reason` is `hook-disabled`,
`missing-header`, `bad-bearer`, `bad-signature`, `missing-signature`, `stale-timestamp`, `too-large`, `busy`,
`rate-limited`, `too-many-failures` or `not-the-form`. It is held in memory only and holds nothing the sender wrote. A
decoy never has it. Anyone who can reach the hook's address can raise the count. It does not count requests to a hook
that does not exist, wrong methods or a body that could not be read. The console shows the count and the latest reason,
with what to fix, in the hook list, on the hook's page and in the setup wizard while it waits (0127c42; read from the
commit). Proof of the field: `server/hooks/refused.test.ts`.

### `POST /api/hooks`

Needs `hooks.write`. Body `{"name", "auth"?, "rate_per_min"?, "max_body"?, "idempotency_path"?, "redact_paths"?}`. Defaults: `auth`
`santo`, 600 requests per minute (1 to 100000), 1 MiB max body (1 KiB to 10 MiB). Returns `201 {"id","secret","url"}`;
the secret is shown only here (absent for `auth: none`).

`redact_paths` (up to 32 dot paths such as `user.password` or `cards.*.number`, `*` for any key or array item) replaces
those values with `"[redacted]"` **before the raw event is stored**, so a tool that over-shares never puts secrets on
disk. The stored (redacted) bytes are what is immutable and hashed. A body that cannot be parsed as JSON or a form
cannot be redacted field by field, so on such a hook it is dropped.

### `PATCH /api/hooks/:id`

Needs `hooks.write`. Body `{"enabled"?: true|false, "redact_paths"?: [...], "form"?: {"title","description"?,"schema"}|null}`; a field left out is left unchanged. `form` publishes `/form/<hook>` and makes its schema the hook's input contract (`null` removes it; only hooks with `auth` `none` or `bearer`; see [end-user tasks](end-user-tasks.md)). A
disabled hook answers `404` on ingress. Both changes are audited (`hook.enabled`, `hook.redaction_set`).

### `POST /api/hooks/:id/rotate`

Needs `hooks.write`. Body `{"grace_s"?}`. Returns `{"secret","previous_valid_until"}`. The previous secret keeps
authenticating for `grace_s` seconds (default 86400, at most 604800) so senders can be updated without dropping
events; such requests are recorded with `auth_reason: "previous_secret"`. `"grace_s": 0` revokes the old secret at once,
which is what to do when it leaked. Audited as `hook.secret_rotated` with the grace.

### `POST /api/hooks/:id/test`

Needs `hooks.write`. Body `{"body": <JSON or string>, "contentType"?}`. Ingests a test event as if it had arrived,
without hook authentication (the operator is already authenticated); recorded with `source: "operator-test"`.
Returns `202` like ingress.

### `GET /api/hooks/:id/drafts`

What SANTO proposes to automate for this hook, with no workflow written by hand. No model is called, and nothing is
stored or sent. Templates are chosen by two kinds of evidence, kept apart in each draft's `because`: `connected` (it
calls a pack you connected) and `fields` (the template's trigger names at least one event field, the hook has sent
every field the trigger names, and at least half of all the event fields the template reads; `fields` lists those seen).
These are field names only, so a match does not predict that the trigger will fire. A pack is connected when someone has
configured it or set every secret it declares. `?pack=a,b` (up to 20) also counts packs you say you are connecting,
before any key is set. `?limit=` is 1 to 20 (default 5).

`?recent=1` adds `recent: {"checked","matched"}` to each draft (9067e83): of the hook's newest stored events that were
read, how many its start condition matches. At most the newest 50 are looked at and 2 MiB of bodies read. An event too
large for what is left is passed over, so `checked` can be under 50 (or 0). Only the trigger is evaluated, as the engine
does when an event arrives: no step runs, no model is called and nothing is stored. A condition that cannot be evaluated
counts as no match, and a draft with no condition matches every event checked. Rate limits, dropped repeats and skipped
steps are not counted. Without `recent=1` the answer has no `recent`. Proof: `server/drafted_recent.test.ts`.

`200 {"hook","connected","drafts","not_shown","summary","coverage"}`; `404 no_such_hook`. Each draft has `template_id`,
`template_sha256`, `title`, `because`, `trigger_never_seen` (trigger fields this hook has not sent), `also_needs` (packs
it uses that are not connected), `settings` (secrets of its own), `calls` (`{action, known, requires_approval}`),
`web_requests`, `runs_workflows`, `has_approval_step` (it holds one; this does not say which calls come after it),
`samples`, and what approving would turn on: `workflow_id`, `trigger`, `steps`, `egress` (per pack: `pack, name,
verified, description, hosts`), `readiness`, and `hash`. `not_shown` counts matches left out by the limit. A template
that already has a workflow on this hook is not drafted again.

`coverage` says what can be read from this source, worked out from the field names and types it has sent. No event is
opened, and nothing is installed or turned on.

- `events_seen`: stored events for this hook, counted up to 1000.
- `readable`: what the offline rules have to work with. `ready` lists the field rules that have every field they need,
  `partial` those that have some (`missing` lists, for each unmet need, names that would meet it), out of
  `field_rules_total`. Also `fields` (a count), `severity_fields`, `event_name_fields`, `headline_fields`,
  `can_read_routine`, `text_rules_total`, `vendor_names_known`, `nothing` and plain sentences in `summary`. A ready rule
  may never fire: that depends on values, which are not looked at. `nothing` means no field name helps, not that no rule
  can fire: the word-search rules still apply. A flat key containing a dot, such as `event.action`, looks like nesting
  here, so the lists can name more than the rules read. Field paths come from the sender: show them as text. The lists of
  paths are cut to 8, each to 120 characters.
- `loose_templates`: how many templates have every trigger field seen but under half of all the event fields they read.

There is no separate list of every template whose fields fit. A draft with a non-empty `because.fields` is one, but
`drafts` stops at `limit` and leaves out templates that already have a workflow on this hook.

### `POST /api/hooks/:id/drafts/:id/try`

The second `:id` is a template id. Needs `workflows.write`. Body `{"fixture"?}`: one of the template's sample events (the
first by default). A [dry run](#post-apiworkflowsdry-run) of exactly the workflow that approving would turn on: no `http`
or pack request is sent, no case is opened and no run is stored. As in any dry run, AI steps do call the configured
model, with the sample event.

`200 {"ok":true,"hash","fixture","triggered","outcome","error"?,"steps":[...],"missing_secrets":[...]}`. If the sample
would not start the workflow, `triggered` is `false`, `outcome` is `not_triggered` and no steps are shown. A secret that
is not set yet shows as `UNSET-SECRET-<name>`, so you can read the requests before you have the key; the names are in
`missing_secrets`, and a real run would fail there until they are set. A step whose `when` reads the reply of an `http`
or `action` step carries a `note`: a dry run never gets that reply, so whether a real run does the step depends on it.
`404` for an unknown hook or template; `422` with `errors` for an unknown fixture or an invalid workflow.

### `POST /api/hooks/:id/drafts/approve`

Turns drafts on. Needs `users.manage` (admin only), and a **signed-in person**: the bootstrap token and API tokens get
`403 human_session_required`. Body `{"drafts":[{"template_id","hash"}]}`, 1 to 20, each template once, with the `hash`
from the list or the dry run. The hash covers the workflow and, for every pack it uses, the pack file, its settings and
its allowed hosts, so a change to any of those after you looked refuses the approval.

All or nothing. `200 {"ok":true,"enabled":[{"template_id","workflow_id","version"}]}`: the workflows are saved and
enabled, and each is audited as `draft.approved`. If any named draft is refused, nothing is saved: `409
{"error":"refused","refused":[{"template_id","reason","problems"?}]}`, where `reason` is `changed` (the hash no longer
matches), `not_ready` (a pack or secret is missing), `already_installed`, `invalid` or `unknown_template`; audited as
`drafts.refused`. `404 no_such_hook`; `422 invalid` for a malformed body. Approving turns a workflow on; its `approval`
steps still wait for their own decision on each run.

### `GET /api/events`

Event summaries: `seq, id, hook_id, received_at, method, content_type, body_sha256, auth_reason, source, bytes`.
`?hook=<id>` filters by hook. `?q=<text>` (2 to 200 characters) finds events whose stored body contains that text,
an indicator, a user or an alert id, searching the newest 20000 events; wildcards are matched literally.

### `GET /api/briefing`

The watch briefing: what came in and what a person should read first, with no workflow and no model. `?hours=` is the
window (1 to 168, default 24). It stores and changes nothing.
`{"since","until","received","read","not_read","by_verdict","without_a_workflow","needs_you","needs_you_total",
"do_first","approvals_waiting","open_cases","memory_not_checked","quiet_ticks","markdown","source":"offline-rules"}`. `markdown` is the
report as text.

Each row has `unconfirmed` (2ef4344): `true` when a run on its event, or on any event the row stands for (also those
past `alike_ids`), is [marked `unconfirmed`](#get-apiruns) and no person has
[recorded a check](#post-apirunsidchecked) on it. In the text such a row ends `(a change not confirmed)`. Only marked
runs count, so `false` is not a confirmed change. Proof: `server/briefing_unconfirmed.test.ts`.

A row that names something [confirmed](concepts.md#confirmed-facts) as important has `important` (the role labels). In
`do_first` that adds 12 points, unless the row reads as routine; it changes no reading, count or place in `needs_you`.
`memory_not_checked` counts open events not yet compared with the facts, because a call reads a bounded amount: ask
again to compare more.

- `do_first` is the top fifth, by score, of the real rows that are not routine: at least one when there is any, at most
  5, highest first. Each is a row as in `needs_you` plus `score` and `parts` (`[{"reason","points"}]`), and `score` is
  the sum of the points. The points are fixed: the offline rules' verdict and severity, the furthest-along attack stage
  among the row's reasons in `why` (a row keeps at most three; more for several stages), how many alerts look alike, whether part of the event was not
  read, and whether it has no case and for how long. No model is used and nothing is learned; the weights are not
  measured against analysts' decisions. Rows are scored before the list is cut, so `do_first` can name a row that
  `needs_you` left out. SIMULATED rows are never in it. It reorders, hides and lowers nothing in `needs_you`.

- `needs_you` lists events read as `malicious`, `suspicious` or `unknown` that have no resolved or closed case, worst
  first and then newest, at most 20 rows. Events that look the same (hook, title, reading, case state) share one row:
  `alike` counts the others and `alike_ids` names up to 10 of them. `needs_you_total` counts all rows and
  `needs_you_events` the events behind them. `routine` is not proof.
- A [schedule](concepts.md#workflows)'s own tick is not listed, in `needs_you` or in `do_first`, unless it has a case, a
  run waiting for approval, a run rejected because its approval timed out unanswered, a run marked
  [`unconfirmed`](#get-apiruns) that nobody has [recorded a check](#post-apirunsidchecked) on (202342f, 2ef4344), or a failed run that nobody has
  [requeued](#post-apidead-lettersidrequeue). With a case, the rule above applies. An `ask` task that nobody answered
  does not keep a tick listed. `quiet_ticks` counts the ones left out and the text says how many. They still count in `read`,
  `by_verdict` and `without_a_workflow`, so those can be larger than the list suggests. Proof: `server/briefing.test.ts`.
- The work is bounded because it runs beside the webhook listener. A call reads about 2 MiB of bodies it has not read
  before (always at least one event) and only ever looks at the newest 1000 events in the window. The rest are counted
  in `not_read`, and `by_verdict` covers only what was read. Calling again reads more; events older than the newest
  1000 stay unread.
- `approvals_waiting` and `open_cases` count the whole install, not only the window.

### `GET /api/events/:id`

One event as workflows see it (`id, hook, method, content_type, received_at, headers, query, body, raw_sha256`) plus
`raw_text` (the stored bytes as UTF-8, first 200000 characters) and `runs` it started (`id, workflow_id, status,
unconfirmed, checked_by, checked_at`; see [`GET /api/runs`](#get-apiruns)). `memory` lists what the
[confirmed facts](concepts.md#confirmed-facts) say about things the event names, at most 12, important roles first:
`[{"subject","value","role","important","text"}]`. It stands beside `answer` and changes nothing in it.

Every event also carries an `answer`, with no workflow needed: the offline analyst's named rules read over the event.
No model is used, nothing leaves the machine, and nothing is written, started or closed; it is computed on each read.
It has `title`, `verdict` (`malicious`, `suspicious`, `benign` or `unknown`), `severity`, `confidence`, `headline`,
`why` (the rules that fired; empty means nothing matched, which is not the same as safe), `next_checks`, `briefing`
(plain text, ending with what was and was not read), `source` (`offline-rules`) and `complete`. The rules read the event
body, not the request headers. `complete` is `false` whenever they cannot show they saw all of it, for example a binary
body, a query string, mail, invisible characters, a repeated JSON key or a body larger or deeper than the rules read; `why` says which. An
incomplete read is never reported as `benign`.

| `verdict` | What the rules found | What it does not mean |
|---|---|---|
| `malicious` | a rule that reads as an attack on its own fired, for example ransomware or credential dumping | that someone confirmed it. It is a pattern match |
| `suspicious` | a weaker attack rule fired, which includes the sending tool rating the event medium or higher; or the event text tries to instruct the analyst | that it is an attack |
| `unknown` | no rule matched; or only a rule for an exposure, such as a vulnerability, which is not a compromise; or the event would read as routine but was not all read | that it is safe. The [briefing](#get-apibriefing) keeps it listed until it has a resolved or closed case |
| `benign` | no attack rule fired, nothing in the event tries to instruct the analyst, a routine rule matched what the event says about itself (title, type, status and similar fields, or the whole of a plain-text event), and the whole event was read | proof. The rules know a fixed list of patterns |

### `POST /api/events/:id/replay`

Needs `runs.replay`. Starts every enabled matching workflow again for a stored event, recording you as the person who
triggered the runs. Returns `202 {"runs":[...]}`. The event itself is never modified.

### `GET /api/events/:id/explain`

`?workflow=<id>`. Whether that workflow's trigger starts for this event, and why: `{"headline","lines","fixes"}`, for
example `Not started: trigger.when was false (...)` with the fix to make. `404` if the event or workflow does not exist.

### `GET /api/events/:id/hunt`

Needs `cases.write`. Where else this event's indicators (up to 20 URLs, email and IP addresses, hashes and hostnames)
appear in stored events, with no model. `?days=` is the window (1 to 90, default 30). `{"event_id","window_days","indicators","hits",
"scope":{"events","hooks","earliest","dwell_days"},"common","scanned","truncated","summary"}`; each hit names the
indicator, its sighting count and up to 50 event ids, never their bodies. One sweep reads at most the newest 5000 events
in the window, within a 40 MB budget of body text; if the window held more, `truncated` is true and `summary` says the
search was partial. Indicators found in most events are listed in `common` and left out of
`scope`. `404 not_found` for an unknown event; `422 alert_too_large_to_sweep` (with `max_bytes`) when the event's body is
too large to sweep without stalling ingress (over 1 MB, 1048576 bytes).

### `GET /api/workflows`

All workflows with `id, name, enabled, version, updated_at, workflow` (the definition).

### `POST /api/workflows`

Needs `workflows.write`. Body: a workflow definition (see [Concepts](concepts.md#workflows)).
`201 {"ok":true,"errors":[],"version":n,"enabled","readiness"}`, or `422 {"ok":false,"errors":[...]}` with nothing saved. Saving an
identical definition does not bump the version. You are recorded as the workflow's last editor. Enabled implies
ready: a new workflow whose packs or secrets are not set is saved disabled, and an enabled workflow whose new version
is not ready is disabled (audited as `workflow.disabled_not_ready`); `readiness` says what is missing.

### `GET /api/workflows/:id/versions`

Every saved version, newest first (up to 200): `version, saved_at, saved_by, workflow` (the definition).

### `POST /api/workflows/:id/rollback`

Needs `workflows.write`. Body `{"version"}`. Saves that version's definition as a **new** version (history is never
rewritten), through the same validation and readiness gate as any save: `200 {"ok":true,"version","rolled_back_to",...}`.
`404` for an unknown version; audited as `workflow.rolled_back`. Walkthrough: [Proving what ran](receipts.md).

### `POST /api/workflows/dry-run`

Needs `workflows.write`. Body `{"workflow_id"` or `"workflow": <definition>, "event_id"}`. Runs the workflow against a
stored event with every outside effect (http, pack actions, cases) built and policy-checked but **not sent**; approval steps count as approved (`approved_by: "dry-run"`), and AI steps
really run. `200 {"ok":true,"outcome","error"?,"steps":[...]}` with each step's would-be input and output, or
`422 {"ok":false,"errors":[...]}`.

### `PATCH /api/workflows/:id`

Needs `workflows.write`. Body `{"enabled": true|false}`; only the boolean `true` enables, anything else disables.
`200 {"ok":true}`; `404` for an unknown workflow; `409 {"ok":false,"error":"not_ready","readiness"}` when enabling a
workflow whose packs or secrets are not set yet (the refusal is audited as `workflow.enable_refused`).

### `GET /api/workflows/:id/readiness`

What the workflow still needs before it may be enabled: `{"ready","packs":[{"id","loaded","secrets_missing"}],
"secrets":[{"name","set"}],"problems":[...]}`, for example `pack "slack" needs secret SLACK_TOKEN`. Never a secret value.

It may also carry `warnings` (up to 20): references that would read as nothing, so an approver would be shown a blank,
such as `steps.<id>.json` where the result is under `steps.<id>.output`, a step read before it runs, or an
`event.body` field this hook has not sent (checked only once the hook has learned some fields). **Warnings never block**
enabling, because a source may send a field only sometimes, and none does not prove the references are right. The
console shows them, on drafts and after a save too.

A separate list, `condition_warnings` (up to 20), names conditions that would misread a yes or no, judged by the types
this hook has sent: `== true` or `== false` on a field that has arrived as text or a number, a comparison with quoted
`'true'` or `'false'` on a field that has arrived as a boolean, and a field tested on its own that has arrived both as
a boolean and as text or a number. Each says to use [`bool()`](concepts.md#expressions-and-templates). It reads only the `when` of
the trigger and of the steps, and only `event.body` fields named there, so an empty list does not prove the conditions
are right. It never blocks enabling. The console shows this list under its own heading, apart from the blanks (read
from the commit, 6d1a96a).

### `POST /api/workflows/simulate`

Needs `workflows.write`. Body `{"workflow": <draft definition>, "limit"?}`. Replays the draft **and** the saved version
with the same id against the last `limit` stored events of its hook (default 20, at most 50) as dry runs, and diffs
them: `{"ok":true,"workflow","live_version","live_enabled","events","summary":{"draft_triggered","live_triggered",
"draft_failed","live_failed","changed"},"rows":[{"event_id","received_at","draft","live","changed"}]}`, where each side
is `{"triggered","outcome","error"?,"path":["<step>:<status>"],"requests":["POST https://..."]}`. Nothing is sent and
nothing is stored but one audit entry per dry run; AI steps do call the model. `422` with `errors` for an invalid draft.

### `POST /api/ai/draft-workflow`

Needs `workflows.write`. Body `{"text": "<what it should do, 1 to 2000 chars>", "hook_id"}`. The AI drafts a workflow
from the text and the hook's learned event shape, validates it and repairs it. A model's draft is also sent back for
repair when it would act (including from inside a loop or branch, or by starting another workflow) after AI output with
no approval between (an approval with a `when` counts only for a later step with the very same `when`, one that reads
only the event and steps run before the approval, 349dfd1), when it reads a step that has not run, a model reply from the wrong place or an event field the hook
has never sent, when it lacks a step the request asked for or adds one it gave no reason for, or when it uses a secret.
It is also sent back when a condition would misread a yes or no: a comparison with `true` or `false` on a field the hook
has sent as text or a number; a comparison with quoted `'true'` or `'false'` on a field that has arrived as a boolean;
or a field that has arrived as both, tested on its own with no `bool()` of it in the same condition (use
[`bool()`](concepts.md#expressions-and-templates)). Only the types the hook has sent are checked. When the request seems to name a condition ("only", "if", "unless",
"when", "where", "except") and the draft, from a model or offline, has none, `notes` says it **runs on every event** from
the source. That is a note, not a refusal.
A model's draft that passes may still keep an approval with a `when` followed by acting steps that are not skipped with
it, for example when it has no AI step; `notes` then names the steps that can run with nobody asked. Proof: `server/ai/author_approval.test.ts`.
In a model's draft, an `http` step keeps its web address only if you typed exactly that address in the text; any other
is replaced with a placeholder, and `notes` says to fill it in. When the text has none of the request words the check for
unasked steps knows (another language, say), it calls no step unasked.
These checks are rules about wording and references; they do not prove the draft does what you meant. If the model
cannot be reached or its draft still fails, the offline drafter writes a simpler one; `source` says which (`model` or
`offline`) and `notes` says why. The offline drafter works from keywords and
writes AI triage, case, approval, send and log steps, and one kind of connector step (8457e7a). When the text names a
tool and what to do with it, the drafter writes that action after an approval that names what it will act on, even if you
did not ask to be asked. Six are known: SentinelOne disconnect, CrowdStrike contain, Zscaler block, Active Directory
disable, Okta sign-out and Entra ID sign-out. **It never guesses a target:** the step is written only when exactly one
field this source has sent fits (the first of a short list of names), otherwise `notes` says `not written` and why. A
phrase that says not to do it ("do not disable") writes nothing. The step needs that connector's secrets before you
enable it, and `notes` says so. Its `notes` always say the rest is
keyword-based, and also quote an order such as "disable" or "sign that account out" that it cannot write. A
connected model may write the same six (5fc66b9): the draft is sent back when the request names a tool and an action and
the draft lacks it, an action must come after an approval, and its inputs are to be fields of the event. It is also
sent back for an action the request did not name and for a target written as an id instead of a field of the event
(8c4eecd). **Not checked, and kept in a test by the security lane:** a target list that holds the event field and also a
literal id, text glued onto the field, an extra input key, and an approval message that does not name the target. Read
the steps of a drafted workflow before you enable it. Proof: `server/ai/author_actions.test.ts`,
`server/ai/author_model_actions.test.ts`. That check is a short list of words ("disable" counts,
"disabling" does not), so read the draft against your request. The draft is saved **disabled** under a fresh id (never overwriting one): `201 {"ok":true,"workflow",
"enabled":false,"notes","source","attempts","readiness"}`. `422` for an unknown hook or bad text. Enabling it is a
separate, human, readiness-checked step.

### `GET /api/runs`

`id, workflow_id, event_id, status, error, created_at, finished_at, unconfirmed, checked_by, checked_at`. `?status=` filters
(`queued`, `running`, `waiting_approval`, `waiting_timer`, `succeeded`, `failed`, `rejected`).

`unconfirmed` is `true` when a reply in the run [left a call unconfirmed](packs.md#undo-and-acceptance), so check this
as well as `status`: such a run can be `succeeded`. `?unconfirmed=1` returns only those runs, searching every stored run
and not just the newest page; it works with `status` and `limit` (88d1889, 1c2b98b). `false` is not proof that a change
happened: a run stored before this field existed is `false`, only a pack action with an `accepted_when` rule can set it,
and a run cut off before a reply came is not marked. For older runs, search the audit for `action.unconfirmed`.

`checked_by` and `checked_at` are null until a person [records that they checked the run](#post-apirunsidchecked). A
check does not clear `unconfirmed`, and `?unconfirmed=1` still returns checked runs.

In the console, the Runs list marks an unconfirmed run "not confirmed", adds "checked" once someone has recorded a
check, and has a **Not confirmed** filter. Home names the marked runs that nobody has recorded a check on and that have
not finished or finished in the last 7 days, from the 500 newest marked runs (beb496d, 59afd2f). The briefing's rows,
on Home and on its own page, say "change not confirmed" from the briefing's own [`unconfirmed`](#get-apibriefing) field
(59afd2f). The console behaviour here is read from the code.
Proof: `server/engine/runs_unconfirmed.test.ts`, `server/run_checked.test.ts`.

### `GET /api/runs/:id`

The run (also `workflow_version, cursor, started_at, triggered_by, wake_at, unconfirmed, checked_by, checked_at`) and its `steps`: `idx, step_id, type,
status, input_json, output_json, error, started_at, finished_at`. Secrets used by a step appear as `***`.
`not_undone` lists changes the run made that SANTO has [no undo for](guardrails.md#which-shipped-pack-actions-can-be-undone).
A step's input or output record over 200,000 characters is not kept: it reads `{"truncated": true, "bytes"}`, plus
`requests` naming the calls marked unconfirmed or cut, when the record had such marks (fdc5402).

An `agent` step's output record over that size is first made to fit, so that the person who has to approve what it
proposed still sees its conclusion (cc839f2). The model's raw replies are left out, so the step cannot be
[replayed](#post-apirunsidstepsidreplay). If that is not enough, each lookup answer is cut to 1000 characters. The
record's `record_cut` field says what was done. One that still does not fit is not kept, as above. It takes raised agent
limits and long replies to get there. Proof: `server/engine/agent_record.test.ts`.

A `foreach` or `parallel` step that failed has a null `input_json`, unless a call it had made was marked unconfirmed or
cut. Then the record holds the loop's size or the branch ids, `"partway": true`, and the marked calls in `requests`
(a63bea3). `partway` means the list is not the whole account: calls that passed are not in it. Up to 20 unconfirmed
calls and 20 with cut text are listed. Proof: `server/engine/failed_group.test.ts`.

### `GET /api/runs/:id/explain`

Why the run ended the way it did, worked out from its stored records with no AI: `{"headline","lines":[{"text","cites"}],"fixes":[...]}`.
Each line cites the run, step or event ids it is based on. `404` if there is no such run.

- A step that a restart cut off has a line saying it may or may not have taken effect and was not tried again, with a
  fix: check in the other system first.
- A step, succeeded or failed, whose call the reply [did not confirm](packs.md#undo-and-acceptance) says so in its line
  and gets a fix. A line also says which text was cut to fit a service's length limit. When the run succeeded or went on
  past that step, the headline ends `Not confirmed by the reply: "<step>".`
- A step that failed while the run went on (`continue_on_error`) is named in the headline: `Failed, and the run went on:
  "<step>".` So such a run does not read as a plain success.
- A failed `foreach` or `parallel` step says that calls it made before it failed may have reached the other system and
  are not (or not all) listed, with a fix: check there before you run any of it again. It leaves this out when the item
  list itself was refused or nothing inside the step can send or change anything.
- An error from inside a loop or a branch (`item 3: ...`, or the branch's id) gets the same words and fix as the same
  error outside one (1c552ab).
- After a 5xx from an `action` step, or from an `http` step other than `GET` or `HEAD`, the fix does not say to retry:
  the call may have taken effect, so check first. An `action` step is treated this way even when its action only reads
  (read from the code).
- Once a person has [recorded that they checked the run](#post-apirunsidchecked), the fixes no longer ask for a check
  of what it sent. What the records showed is still said, a last line says who recorded the check and when and that SANTO
  did not verify what they found, and the headline says who (d4de758). Proof: `server/ai/records.test.ts`.

### `GET /api/runs/:id/receipt`

A signed, offline-verifiable receipt (`format: "santo.run-receipt/1"`): the run (workflow version and the SHA-256
of the exact definition it used, the event id and the SHA-256 of its stored bytes, status, who triggered it), each
step's status with the SHA-256 of its recorded input and output, each approval's decision and decider, the hashes of
the audit entries tagged with the run, and the chain head; signed Ed25519 with the audit key. Check it with
`scripts/verify-receipt.ts <receipt.json> <public-key>`. `404` if there is no such run. Walkthrough:
[Proving what ran](receipts.md).

### `GET /api/metrics`

Operational metrics over a window: `?days=` (1 to 365, default 30) or `?since=&until=` (ms). `{"window","events",
"runs","mttd_ms","mttr_ms","mtta_ms","cases":{"opened","resolved","sla_breached"},"approvals":{"requested",
"approved","rejected","pending"},"automation":{"minutes_saved","hours_saved","estimate":true},"ai":{"calls",
"input_tokens","output_tokens","cost_usd","failures"},"workflows":[...]}`. Times are medians: MTTD is event received to
case opened, MTTR case opened to resolved, MTTA approval requested to decided. Each workflow row has `runs, succeeded,
failed, rejected, in_flight, success_rate, p50_ms, p90_ms, minutes_saved_per_run, minutes_saved`; time saved is
succeeded runs times the workflow's declared `minutes_saved`, an operator's estimate and labelled as one.
`?format=csv` downloads the per-workflow rows. `422` if `since` is not before `until`.

### `GET /api/runs/:id/costs`

The AI calls the run made: `{"calls":[{"provider","model","ok","ms","input_tokens","output_tokens","cost_usd","estimated","at"}],"input_tokens","output_tokens","cost_usd"}`
(totals across calls; `estimated` marks a cost computed from a price table rather than reported by the provider).

### `GET /api/runs/:id/steps/:id/report`

The investigation report for an `agent` step, worked out from its stored output with no further model call: a headline, the
decision (`escalated`, `act-with-approval`, `close-candidate` or `monitor`, with its reason: nothing is closed or run
automatically), the findings with their citations, a timeline and a Markdown rendering. `404 not_found` for an unknown run or step;
`422` when the step is not an `agent` step or has no output yet. A step that kept no result (it failed, or its record
was too large to keep) gets a report headed `NO REPORT`, with the decision `escalated`; a record that was cut to fit says
so in the Markdown (d4de758). Proof: `server/ai/records.test.ts`.

### `POST /api/runs/:id/checked`

A person records that they looked in the other system after this run (2ef4344). Body `{"note": "..."}`; the note is
optional. SANTO looks nowhere, sends nothing and runs nothing. It stores your name and the time as the run's
`checked_by` and `checked_at`, and writes one audit entry, `run.checked`, with the note. Needs `cases.write`
(`analyst`, `approver` or `admin`, 07b206c) **and a person's own session**: an API token or the bootstrap token gets
`403 human_session_required`. Returns `200 {"ok": true, "checked_by", "checked_at"}`. `404 not_found` for an unknown
run; `409 not_finished` for a run that is not `succeeded`, `failed` or `rejected`; `409 already_checked` after the first
check; `422 invalid` for a note that is not text. No route changes or removes a check.

- It does not clear `unconfirmed` or change how the run ended. The [briefing](#get-apibriefing) stops counting the run
  as unconfirmed but can still list the event, for example because the run failed. Home's notes about unconfirmed
  changes and about runs a restart cut off leave the run out. The [case brief](#get-apicasesidbrief) and
  [why](#get-apirunsidexplain) say who checked.
- Any finished run can be checked through this route. The console offers **I checked the other system** only on a run
  that has an unconfirmed call or that a restart cut off (59afd2f; read from the code).
- **Do not put a password or a key in the note.** It is cut to 500 characters and links to end-user tasks are masked,
  but secret values are not, and every role, `viewer` included, can read the audit.
- `separation_of_duties` does not apply: someone who could not approve the run's action can still record the check
  ([threat model](../security/THREAT_MODEL.md)).

Proof: `server/run_checked.test.ts`, `server/security/admin_routes.test.ts`.

### `POST /api/runs/:id/steps/:id/replay`

Needs `runs.replay`. Replays a recorded top-level `agent` step from its stored transcript, calling no model and no tool,
and reports whether the engine's decisions follow from the record: `200 {"identical","diffs":[...]}`. `404 not_found` for
an unknown run or step; `422 not_replayable` (with `detail`) for any other kind of step, or when no transcript was kept or
the step's tools or inputs no longer resolve. The replay is audited as `agent.replayed`.

### `GET /api/runs/:id/tasks`

The end-user tasks a run created (`ask` steps): `id, run_id, step_id, status` (`pending`, `answered`, `cancelled`, `expired`), `expires_at, answered_at, answer`. Never the token. See [end-user tasks](end-user-tasks.md).

### `POST /api/tasks/:id/cancel`

Needs `approvals.decide`. Withdraws an open task: its link stops working and the run waiting on it continues with `{"answered": false, "cancelled": true}`. `409` if the task is not open.

### `GET /api/runs/:id/compensations`

The undos a run recorded: `seq, step_id, action, undo_action, input_json, status` (`pending`, `running`, `done`, `failed`), `created_at, done_at, done_by, error`, and `shared_with`: up to 20 other runs that hold the same undo open (same undo action and a target in common). See [Guardrails](guardrails.md#when-two-runs-did-the-same-thing).

### `POST /api/runs/:id/rollback`

Needs `approvals.decide`. Body `{"note": "why", "shared_ok"?: true}` (`note` required). Runs the run's recorded undos newest-first and stops at the first failure; a retry resumes from it. `200 {"ok":true,"results":[{"seq","action","undo","status"}]}`; `409` with `error` when the run is still active, has nothing to roll back, the note is missing, separation of duties forbids it, or another run holds one of the same undos open (`error` starts `shared_with_other_run:`, with a `shared` list; send `shared_ok` as `true` to go ahead, see [guardrails](guardrails.md#when-two-runs-did-the-same-thing)); `404` for an unknown run. An undo whose pack says the reply [did not accept it](packs.md#undo-and-acceptance) is `failed` with `undo_not_accepted`. The `200` reply, and the `409` replies for nothing to roll back and for a shared undo, also carry `not_undone`: what this rollback [does not reverse](guardrails.md#which-shipped-pack-actions-can-be-undone).

### `GET /api/posture`

Needs `users.manage` (admin). A ranked report of this install's weak points: `{"ok","findings":[{"id","severity","title","detail","fix","threat"}],"checked":[...],"skipped":[...]}`. Read-only, no network, no model. `ok` is false when any finding is `critical` or `high`.

One `high` finding is `egress.secret_cleartext`: a stored secret would cross the network unencrypted. It names an enabled
poll source or a workflow whose `http` request is written with `http://` to another machine and uses a secret, or a pack
that declares a credential and has such an address in its settings (`pack:<id>`). Only the written address is judged: no
secret is opened, so an address that comes whole from a secret is not seen.

### `GET /api/queue`

`{"backlog","active","queued","oldest_queued_ms","saturated","waiting_timer"}`: runs executing, waiting for a slot, and
sleeping. `oldest_queued_ms` is how long the run next in line has waited for a slot, in milliseconds, or `null` when none
waits. It counts from when that run joined this queue: time spent waiting for an approval before that, or before a
restart, is not in it.

### `GET /api/dead-letters`

Failed runs: `run_id, workflow_id, event_id, error, created_at, requeued_run`.

### `POST /api/dead-letters/:id/requeue`

Needs `runs.replay`. Starts a fresh run of the same event with the same workflow version. `202 {"ok":true,"run"}`;
`409` if it was already requeued. A `case` step in the new run can [join the case](concepts.md#re-runs-and-cases) the
failed try opened.

### `GET /api/approvals`

Approvals with `?status=` (default `pending`; also `approved`, `rejected`): `id, run_id, step_idx, message, status,
requested_at, decided_by, decided_at, note, expires_at, kind, preview_json`. `kind` is `step` for an `approval` step,
or `rebind` when a covered request changed after it was approved (no `expires_at`; see
[Concepts](concepts.md#approvals)). `preview_json` is the masked preview of the
requests the approval covers; an `http` item with a body shows it as `body_preview`, with that step's secrets and task
links masked and then cut at 4000 characters (the cut is marked). A pack action's item lists in `clipped` the fields
cut to fit the service's length limit ([pack format](packs.md)). When an `agent` step ran since the previous approval and proposed actions, its `rationale`
list has one entry per proposal (`step`, `tool`, `as_proposed`, `text`); see [Concepts](concepts.md#approvals).
`cases`, when present, lists the `case` steps that follow, as they resolve now: `step`, `title` (masked), `severity` and
`ai_derived`. A case step that is not listed is decided later in the run.

### `POST /api/approvals/:id`

Needs `approvals.decide`. Body `{"decision": "approved"|"rejected", "note"?, "input"?}`. The approver is **you**, the
authenticated principal; a name in the body is ignored. `200 {"ok":true}`; `409` if already decided, if the run is
not waiting, or (when approving) if the workflow sets `separation_of_duties` and you triggered the run or last edited the
workflow, which is audited as `approval.refused`;
`422` for any other decision. Approving resumes the run at the next step; rejecting ends it.

If the approval step has a `form` (see [Concepts](concepts.md#approvals)), `GET /api/approvals` includes it, and
approving needs `input` that matches it (closed: unknown fields are refused, at most 16 KB); otherwise
`422 {"ok":false,"error":"form_invalid","errors":[...]}` and the run does not resume. The answers become
`steps.<id>.output.input`, untainted because a person typed them.

### `GET /api/ai/noise`

Needs `cases.write`. Alert patterns (one workflow, hook and set of matched rules) that recent agent runs kept judging
`benign` with confidence of at least 0.8, at least 10 times, with no other verdict, escalation or rejected approval.
`?days=` is the window (1 to 90, default 14). An array, at most 20, of `{"workflow_id","hook_id","rules","runs",
"first_at","last_at","mean_confidence","sample_runs","proposal"}`. These are suggestions for a person to review:
nothing is suppressed.

### `POST /api/cases`

Needs `cases.write`. `{"event_id"}` opens a case from a stored event with no workflow: the title and severity come from
the event's `answer`, the case is tagged `from-answer`, and the briefing is its first comment, signed `offline-rules`.
`201 {"case_id","created":true}`. If the event already has a case that was not merged away, `200` with that `case_id` and
`"created": false`. `404 no_such_event`.

### `GET /api/cases`

`id, title, severity, status, tags_json, event_id, run_id, created_at, assignee, sla_due_at, sla_breached_at,
resolved_at, merged_into, updated_at`.

### `GET /api/cases/:id`

One case with its links (events, runs, other cases) and its append-only timeline. `404` if there is no such case.

### `GET /api/cases/:id/brief`

A handover brief built from the case record with no model: `{"case_id","headline","state","sla","ai",
"waiting_on_humans","human_activity","evidence","open_questions","markdown"}`. `ai` repeats what agent steps on linked
runs concluded, which is still untrusted AI output. An agent step that failed or was cut off says it has no
conclusion; one whose record was too large to keep says the conclusion is not available; a skipped one is left out
(d4de758). When a run on the case did not finish
([`run_failed`](cases.md)), `open_questions` starts with it: the latest five such runs, and a count of any others.
Next come the calls the reply [did not confirm](packs.md#undo-and-acceptance), from succeeded and failed steps on the
case's runs: up to five lines, then one line counting the rest. A loop's record lists no more than 20 of them; the
audit's `action.unconfirmed` entries have every one.

When a person has [recorded a check](#post-apirunsidchecked) on a run, the brief stops asking about its unconfirmed
calls. `human_activity` says who checked, and that SANTO did not verify what they found. A run that did not finish is
still listed, since what it did not do may still be left to do (d4de758).

What people answered on the approvals of the case's runs is in `human_activity` too (261e3eb): who, approved or
rejected, the question and any note, the latest five and a count of earlier ones. An approval that the time limit refused
is in `open_questions`, so it does not read as a person's refusal or as done.

A [rollback](#post-apirunsidrollback) shows too (feaacd4). An undo that ran is listed in `human_activity` with who ran
it (the latest five, and a count of earlier ones), so that change is not counted as still in place. An undo that failed,
or is running or was cut off, is in `open_questions` (up to five lines, then a count), after the unfinished runs and the
unconfirmed calls; where one failed, its line says how many undos on that run have not run. An undo that was only
recorded is not mentioned. Proof: `server/ai/records.test.ts` (a real engine and a local stand-in).

`404 not_found` for an unknown case.

### `PATCH /api/cases/:id`

Needs `cases.write`. Body `{"status"?, "assignee"?, "note"?}`. Statuses: `open`, `triage`, `in_progress`, `resolved`,
`closed` (a case becomes `merged` only by merging); a transition the lifecycle does not allow answers `409`.
`assignee: null` unassigns. Returns the case.

### `POST /api/cases/:id/comments`

Needs `cases.write`. Body `{"text"}`. `201` with the case.

### `POST /api/cases/:id/evidence`

Needs `cases.write`. Body `{"event_id","note"?}`. Pins a stored event as evidence by its SHA-256, so the case proves
which raw bytes it refers to. `201` with the case.

### `POST /api/cases/:id/links`

Needs `cases.write`. Body `{"case": "<other case id>"}`. `201` with the case.

### `POST /api/cases/:id/merge`

Needs `cases.write`. Body `{"into": "<case id>"}`. This case becomes `merged`; returns the case it was merged into.
That case gets this one's evidence and run links and the higher of the two severities. Comments and the timeline are
not copied.

### `GET /api/tables`

Data tables (watchlists, lookups, suppression lists) that `lookup`, `table_upsert` and `table_delete` steps use:
`name, description, created_at, created_by, rows` (live rows), by name.

### `POST /api/tables`

Needs `workflows.write` (rows steer automation, so writing them is as strong as editing workflows). Body
`{"name": "[a-z][a-z0-9_]{0,39}", "description"?}`. `201 {"name"}`; `409` if it exists; `413` beyond 200 tables.

### `GET /api/tables/:id`

`{"name","rows":[...]}`, by key, expired rows left out; `?limit=` and `?offset=` page through it. `404` if there is no
such table.

### `POST /api/tables/:id/rows`

Needs `workflows.write`. Body `{"rows"?: [{"key","value","ttl_s"?}], "delete"?: [keys]}`, at most 1000 entries, applied
in one transaction. `200 {"upserted","deleted"}`. Keys are up to 256 characters, a row's value at most 16 KB of JSON,
a table at most 100000 rows (`413` beyond), `ttl_s` 1 second to 365 days. Rows written here are untainted (a person
wrote them); one `table.rows_written` audit entry names the keys, never the values.

### `GET /api/templates`

`{"templates":[...],"errors":[...]}`. Each: `id, title, summary, category, tags, attack, packs, secrets, egress_hosts,
fixtures` (names), `installed`, and `readiness` (as for workflows).

### `GET /api/templates/:id`

The whole template (workflow, fixtures, lab) plus `readiness`. `404` if there is no such template.

### `POST /api/templates/:id/try`

Needs `workflows.write`. Body `{"fixture"?: "<name>"}` (default: the first). Dry-runs the template against that
synthetic event: `200 {"ok":true,"fixture","outcome","steps":[...]}`. Nothing is stored or sent. `422` for an unknown
template or fixture.

### `POST /api/templates/:id/install`

Needs `hooks.write`. Body `{"hook_id"?, "workflow_id"?}`. Saves the template's workflow **disabled**, bound to that
hook or to a new signed hook: `201 {"ok":true,"workflow_id","enabled":false,"hook","readiness","fixtures","lab"}`
(a new hook's secret is in `hook`, shown once). `409 {"error":"workflow_exists"}` if the id is taken (pass
`workflow_id` for a second copy); `422` for an unknown hook. Try it, fill the readiness checklist, then enable it.

### `GET /api/packs`

`{"packs":[...],"errors":[...]}`. Each pack: `id, name, version, description, vendor, category, verified, docs_url,
sha256, file, secrets` (names), `egress_hosts, configured`, and `actions` (title, description, input schema,
`requires_approval`). A caller with `users.manage` also gets `config`, the operator's saved non-secret values, when there
are any. `errors` lists pack files that were refused, and why.

### `PUT /api/packs/:id/config`

Needs `users.manage` (admin). Body `{"config"?, "egress_hosts"?}`: operator settings for a pack (for example its base
URL, or a narrower host list). `200`, or `422` with the validation errors.

### `POST /api/packs/reload`

Needs `users.manage` (admin). Re-reads `packs/`. `{"packs":<count>,"errors":[...]}`; audited.

### `GET /api/sources`

Poll sources (for tools that cannot send webhooks): `id, hook_id, def, enabled, next_at, fails, last_status, created_at`.

### `POST /api/sources`

Needs `users.manage` (admin). Body `{"name","url","interval_s","egress_allow":[hosts],"headers"?,"items_path"?,"id_path"?,"max_items"?}`.
The source GETs `url` every `interval_s` seconds (30 to 86400) and feeds each returned item (found at `items_path`,
at most 500) into the normal pipeline through a hook of its own, so workflows trigger on that `hook_id`. Nobody can
POST into a source's hook. `id_path` is each item's idempotency key, so a re-poll never duplicates; requests may only
reach `egress_allow`; a failing source backs off, doubling up to an hour. `201 {"ok":true,"id","hook_id"}` or
`422` with errors.

### `GET /api/audit`

Audit entries: `seq, ts, actor, action, data_json, entry_hash`.

### `GET /api/audit/export`

Needs `audit.export`. Downloads a signed export of the whole audit chain (`santo-audit-<seq>.json`): every entry,
the public key and an Ed25519-signed checkpoint of the head. Verify it anywhere with
`node verifier/verify-audit.ts <export.json> --public-key <key>`, using a public key obtained out of band, not the one
inside the export (see `docs/security/OPERATIONS.md`). The export itself is audited (`audit.exported`).

### `GET /api/audit/verify`

`{"ok":true,"count":n,"head":"<hash>"}`, or `{"ok":false,"count":n,"brokenAt":<seq>,"head":"<last good hash>","reason"?}`.

### `GET /api/secrets`

Secret names only, e.g. `["CHAT_TOKEN"]`. Values are never returned.

### `POST /api/secrets`

Needs `secrets.write`. Body `{"name": "[A-Za-z0-9_]{1,64}", "value"}`. Creates or replaces; sealed with AES-256-GCM
before it is stored.

### `POST /api/secrets/:id/scopes`

Needs `users.manage` (admin). `:id` is the secret's name. Limits which workflows, poll sources and packs may use it.
Body `{"workflows"?: [ids], "packs"?: [ids]}` **replaces** the limit (a poll source is listed under `workflows` as
`source:<id>`), or `{"clear": true}` removes it. `200 {"ok":true,"name","scopes"}` (`scopes` is `null` after a clear).
`422 {"error":"invalid","detail"}` for any other shape, an empty limit, or a workflow or source id that does not exist.
**Pack ids are not checked**, so spell them with care. `404 not_found` for an unknown or deleted secret. A use the list does
not cover fails with `out_of_scope`; a pack action in a workflow is let through when either the pack or the workflow is
listed. The change is audited. Proof: `server/secret_scopes.test.ts`.

### `GET /api/secrets/limits`

Needs `users.manage` (admin: the list says what uses what). `[{"name","scopes"}]` for each secret, where `scopes` is
`null` when it has no limit. No value or version is returned. Proof: `server/secret_scopes.test.ts`.

### `GET /api/secrets/canaries`

Needs `users.manage` (admin only: knowing which secrets are decoys is the point of a decoy). `[{"name","ref","created_at","trips","last_trip_at"}]`:
each canary secret, how many times something tried to use it, and when last. A trip is audited as `secret.canary_tripped`.

### `POST /api/secrets/:id/canary`

Needs `users.manage`. `:id` is the secret's name. Marks an existing secret as a decoy: nothing legitimate should read it, so any use is a trip
(see `GET /api/secrets/canaries`). Replies `{"ok":true}`; the marking is audited under an HMAC of the name, not the name.

### `GET /api/packs/:id`

Review a pack before enabling it: `{"pack": <the pack file>, "summary": {...}}`, where the summary states where the pack can send data
(`egress_hosts`), which secrets it reads, which of its actions act without a gate, and its provenance (`unsigned` or the signing
publisher and key id). `404 not_found` for an unknown id.

### `POST /api/packs/:id/repin`

Needs `users.manage`. Body `{"kid": "<16 hex>"}`. Pins the pack to a signing key id, then reloads the packs; the change is
audited as `pack.repinned`. `{"ok":true,"loaded":true|false,"errors":[...]}`: `errors` lists this pack's files that were refused.
Anything malformed throws and is reported as an error rather than being half applied.

### `POST /api/packs/generate`

Needs `workflows.write`. Body `{"examples":[...], "id"?, "name"?}` (curl-style examples), or `{"openapi": <an OpenAPI 3
document>, "id"?, "name"?}`. Builds a pack and proves it against a local mock server; it **writes nothing**, like a dry run. `200
{"ok":true,"pack","notes","skipped","secrets_needed","mock","file"}`, or `422 {"ok":false,"errors":[...],"skipped":[...]}`. `notes` warns, for
example, when a pack with that id is already installed. Review `pack` and `mock`, then install it.

### `POST /api/packs/install`

Needs `users.manage` (it adds an egress host and secrets). Body `{"pack": <a pack>}`. Validates it, writes
`installed_packs/<id>.json` **in the data directory** (never the repository's `packs/`), marks it `verified: false`, and reloads:
`201 {"ok":true,"loaded":true}`, or `422 {"ok":false,"errors":[...]}`. It refuses an id that already exists and never overwrites a file.

### `GET /api/agents`

The agent definitions in the `agents/` folder: `{"agents":[{"id","name","purpose","goal","autonomy","tools",...}],"errors":[{"file","errors":[...]}]}`.
`autonomy` is `suggest` or `ask` (an automatic mode does not exist yet): an agent proposes, and a person decides. A file that does not validate
is listed under `errors` with the reasons, not loaded.

### `GET /api/cases/queue`

The working queue: unresolved cases (`open`, `triage`, `in_progress`) with SLA clocks worked out when you ask, never stored, so
they cannot go stale. Each row has `id, title, severity, status, assignee, sla_due_at, sla_breached_at, created_at, escalations,
sla_remaining_ms` and `sla_state`: `breached`, `at_risk` (under a quarter of the window left) or `ok`. Breached first, then
soonest due. `?assignee=<name>` filters; `none` means unassigned, `any` (the default) everyone. `?limit=` defaults to 100, at most 500.

### `POST /api/cases/:id/escalate`

Needs `cases.write`. Body `{"reason", "to"?}`. A person raises an unresolved case one severity step, tightens its SLA to the new
severity's window if that is sooner, and may hand it to `to`. `reason` is required (`409 invalid`), a resolved or merged case
cannot be escalated (`409 transition`), and the signed-in user is recorded as the actor in the case timeline. Nothing escalates by
itself: an SLA breach only marks the case. Replies with the updated case.

### `GET /api/waiting`

Everything a person or the clock is holding up: `[{"run_id","workflow_id","step","since","waiting_on"}]` where `waiting_on` is
`approval` (with `approval: {id, message, kind, requested_at, expires_at, covers}`), `task` (an end-user task, with `task: {id, status,
expires_at}`) or `timer` (with `wake_at`). `?limit=` defaults to 100, at most 500 (the engine caps it at 1000).

### `GET /api/schedules`

Every armed schedule: `[{"workflow_id","expr","next_at","last_fired_at","name"}]`. The state lives in the database, so a restart keeps it.

### `POST /api/break-glass`

Needs `tokens.self`. Body `{"reason", "ttl_ms"?}`. A signed-in **analyst or approver** takes a time-boxed elevated session: `reason`
is 10 to 500 characters (`422` otherwise), `ttl_ms` is clamped to between 1 minute and 1 hour. Reply `201 {"token","expires_at"}`, the
token shown once. The elevation carries every permission except `users.manage`, so an emergency cannot create users, roles or tokens
for others. It needs a normal signed-in session (not an API token, not another elevation: `403 forbidden`), is audited when taken
(`auth.break_glass`) and ended, and shows in the [posture check](guardrails.md#the-posture-check) while active.

### `DELETE /api/break-glass/:id`

Needs `tokens.self`. Ends an elevation early (`:id` is its token id). Its holder may; anyone else needs `users.manage`. `404` if there
is no such elevation.

### `POST /api/celia/decide`

Needs `cases.write`. Body `{"id","proposer":{"id","kind"},"executor":{"id","kind"},"action","resource","grantId"?}`. Asks the
[CELIA](../security/CELIA.md) policy gate whether an action may happen: `{"decision":"allow|deny|confirm","rule","reason","caller"}`.
Default is deny, any error is a deny, and the decision is written to CELIA's own audit chain before the answer returns.

### `GET /api/celia/audit/verify`

Needs `audit.export`. Verifies CELIA's decision chain: `{"ok","count","head"}`, or `ok:false` with `brokenAtLine` and `reason`.

### `POST /api/celia/grants`

Needs `approvals.decide`, and a **signed-in person**: the bootstrap token and API tokens get `403 human_session_required`. Body
`{"proposer","executor","action","resource","ttl_ms","max_uses"?}`; `ttl_ms` is an integer from 1000 to 3600000 and a grant is
single-use unless `max_uses` says otherwise (`422 invalid` otherwise). The approver is you; a grant is scoped to one proposer, one executor,
one action and one resource pattern, expires, and can be revoked.

### `POST /api/celia/grants/:id/revoke`

Needs `approvals.decide`, and a signed-in person (`403 human_session_required` otherwise). Ends the grant `:id` (`gr_` and 16 hex).
It ends that grant only. The gate looks at the one grant a request names, so a later request relying on a revoked grant
is refused, but another live grant still works, and a policy rule that allows the action needs no grant at all. What the
gate already allowed is not undone.

### `GET /api/celia/decisions`

Needs `cases.write` (it shows what agents asked for, so it is not viewer data). The most recent CELIA decisions, read from its audit file (never from caller input); `?limit=` (default 50).

### `GET /api/celia/grants`

Needs `cases.write`. Every grant CELIA has issued, with its state, derived from the audit file.

### `GET /api/celia/lint`

Needs `cases.write`. Lints the policy in `celia_policy.json`. With no readable policy it answers one finding, `policy.missing`: the gate denies everything.

### `GET /api/handoff`

Needs `cases.write`, and a **signed-in person** (`403 human_session_required` for the bootstrap token and API tokens). The one shared on-call
handoff note: `{"text","by","at"}`, empty with `by:null` until someone writes one. Plain text; the console renders it as text.

**Writing it** is `PUT` on the same path: needs `cases.write` and a signed-in person. Body `{"text"}`, a string of at most 4000
characters (`422 invalid` otherwise). Replaces the note and writes `handoff.updated` to the audit chain (who and how many characters, not the text).

### `GET /api/memory`

Needs `users.manage` (admin). The [confirmed facts](concepts.md#confirmed-facts) and the roles a fact may give:
`{"facts":[{"id","subject","value","role","confirmed_by","confirmed_at","expires_at"}], "roles":{"<role>":{"label","subjects","important"}}}`.
It is admin-only because the list is a map of your network.

### `POST /api/memory`

Needs `users.manage` and a **signed-in person** (`403 human_session_required` for the bootstrap token and API tokens).
Body `{"subject": "host"|"account"|"ip"|"domain", "value", "role", "days"?}`; no other field is accepted, so the name on
the fact is the signed-in one. The role must be one of `roles` and fit the subject; `days` is 1 to 365 (365 when left
out). `201 {"fact"}`; `422 {"error":"invalid","detail"}`, also when 2000 facts exist. Confirming the same subject, value
and role again replaces the earlier fact's person and dates. Audited (`memory.added` or `memory.reconfirmed`).

### `DELETE /api/memory/:id`

Needs `users.manage` and a signed-in person. Removes a fact: `200 {"ok":true}`, `404 not_found`. Audited
(`memory.removed`).

### `POST /api/ana/request`

Needs `cases.write`. Body `{"action","resource","id"?,"grantId"?}`.
The ANA gate: the proposer is fixed to `ana` and the executor to the santo service, so the body cannot claim another identity. Answers like
[`/api/celia/decide`](#post-apiceliadecide) plus `request_id` and `"executed":false`, always; nothing runs here, the caller acts only on an allow and only through its own audited path.

### `POST /api/ana/chat`

Needs `cases.write`. Ask ANA, the guide, about what SANTO is doing. Body `{"question": "<1 to 2000 chars>",
"history"?: [{"who":"you"|"ana","text"}], "page"?}`; the last 6 turns are sent, each cut to 1500 characters.

- **Local models only**: LABASE then VERDE, if [configured](concepts.md#a-model-on-your-own-network-labase). There is no
  hosted fallback on this route, whatever keys are set.
- The model gets text and returns text. It has no tools, and nothing acts on its answer. Treat the answer as untrusted:
  it can be wrong.
- What is sent: your question, the turns above, the screen name, and facts from SANTO's records limited to counts, names
  of hooks and workflows, workflow ids, run statuses, case counts by severity and status, recent audit action names, and
  the [drafts](concepts.md#drafts-santo-builds-for-you) of up to the 10 newest hooks that are on: for each, how many there
  are and how many are ready, with up to 5 shipped template titles. Which titles a hook gets follows from your connected
  packs and its field names.
  No event bodies, step output, error text or approval messages. **This is not pseudonymized**, so whatever you type,
  and the names you gave things, reach the model as written.
- A question that opens with an order such as "approve" or "isolate" gets a fixed reply saying ANA cannot do it, without
  calling a model. This is a convenience, not the safeguard; the safeguard is that the model has no tools.

`200 {"ok":true,"answer","server","model"}`; `422 invalid`; `503 no_local_model`; `429 busy` (one question at a time);
`502 model_failed` with `detail`. Audited as `ana.asked` with who asked, whether it worked, and the server or error code,
never the words.

## Static console

`GET /`, its assets, `/fonts/<name>.woff2`, and two brand files (`/brand/jewel.mp4`, with `Range` support, and
`/brand/poster.jpg`), with a strict Content-Security-Policy (`default-src 'none'`, scripts, styles, fonts and media from
self only, `frame-ancestors 'none'`). No token is needed to load the page; every data call needs
one.
