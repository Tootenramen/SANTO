# Concepts

Six nouns: **hooks** receive **events**; **workflows** turn an event into a **run**; a run can stop at an
**approval**; values that came from AI carry **taint**. Everything that happens is appended to the **audit chain**.

This page describes what the code does today. Where a capability is still in the backlog, it says so.

## Hooks

A hook is one listener URL, `POST /hook/<hook-id>` on the ingress port, with its own authentication scheme
(`santo`, `github`, `slack`, `bearer`, or `none`), secret, rate limit and body size limit. One server can have any
number of hooks; give each sending tool its own, so one leaked secret only opens one door.

A hook **learns the shape** of what it receives: for every event it records each JSON path and the types seen there
(`$.alert.severity: ["string"]`, `$.hosts[]: ["object"]`). You can read the shape with `GET /api/hooks`; it is what
the workflow builder will offer as fields to pick from. The shape is capped: 300 paths per hook, 256 characters per path,
6 levels deep, and the first 3 items of each array, so a field beyond those limits can be missing from the list even though the event holds it.

A hook can also **redact before storage**: `"redact_paths": ["user.password", "cards.*.number"]` replaces those
values with `"[redacted]"` before the event is written, so a tool that sends more than it should never puts a
password or card number on disk. What is stored, hashed and kept immutable is the redacted body.

## Events

An event is one accepted request. SANTO stores it **raw and immutable**: the exact body bytes with their SHA-256,
the method, content type, query string and headers (credential headers removed). Nothing ever rewrites a stored event.

Workflows see the parsed event as `event`:

| Field | Value |
|---|---|
| `event.id` | `evt_<16 hex>` |
| `event.hook` | the hook id |
| `event.method`, `event.content_type`, `event.received_at` | request metadata (`received_at` in ms since epoch) |
| `event.headers`, `event.query` | lower-cased headers (credentials dropped), query parameters |
| `event.body` | parsed body: JSON value, form fields, `{"text": ...}` or `{"binary": true, "bytes": n}` |
| `event.raw_sha256` | hash of the stored bytes |

**Amazon EventBridge.** By default EventBridge sends the whole event, with the record under `detail`. Two kinds of
delivery are also read with fields of that record at the top of `event.body`. Both must be a JSON body whose `version`
is `"0"`, whose `source` starts `aws.` and whose `detail` is an object. Any other body is read as sent.

**A CloudTrail record** (4a9fc8c): the `detail-type` ends ` via CloudTrail` and `detail` has a text `eventName`. The fields of `detail` are **added** to
`event.body`, so `event.body.eventName` and `event.body.detail.eventName` both work. No envelope field is moved or
changed: where both have a field of the same name, `event.body` has the envelope's, and the record's stays under
`detail`.

**A GuardDuty finding** (468ded6): the `source` is `aws.guardduty`, the `detail-type` is `GuardDuty Finding`, and
`detail` has a text `id` and a text `service.detectorId`. A finding names its fields differently from the finding
template, so five are added under the template's names, each only if the finding has it:

| In `event.body` | Copied from |
|---|---|
| `finding_id` | `detail.id` |
| `detector_id` | `detail.service.detectorId` |
| `type` | `detail.type` |
| `severity` | `detail.severity` |
| `account` | `detail.accountId` |

`detail` stays as it was. **One envelope field gives way: `account`.** `event.body.account` is the finding's own
account, which under a delegated administrator is not the account whose event bus sent it. The sender's value is then
only in the stored text, so a condition that meant the sending account no longer reads it. For the other four names, an
envelope that already had such a field would keep its own.

For both kinds, the stored bytes and `raw_sha256` are the delivery as it arrived. A `redact_paths` entry applies to the
path as written and again under `detail`, so `userIdentity.arn` redacts the record's. On a finding, a rule written as
one of the five names also redacts the field it is copied from. The stored event is read this way whenever it is opened
or replayed (by reading). The console shows both views: **Payload as SANTO reads it**, with a line naming the fields
SANTO added and any it reads differently from what the sender wrote, and the fold **The text as stored** (59afd2f,
ba29537; read from the code; the line is left out when the view has only the start of a very large event). The AWS
layouts come from a web search of AWS's documentation; no AWS account was used. Proof: `server/hooks/envelope.test.ts`,
`server/hooks/envelope_guardduty.test.ts`.

**Idempotency.** If an event carries an idempotency key (`idempotency-key`, `x-idempotency-key` or `x-github-delivery`
header, or the hook's `idempotency_path` in the body) that this hook has seen before, it is not stored again and starts
nothing: the listener answers `200` with `"duplicate": true` and the original event id.

**Deeply nested events.** The parsed body keeps 100 levels. Anything below that becomes one line of text holding its
keys and values (cut at 200,000 characters), so conditions on the fields above still match and the offline rules still
read the words, while a condition on a field below level 100 does not find it. The stored raw bytes are not changed. A
deeply nested item from a poll source is handled the same way. Proof: `server/hooks/deep_body.test.ts`,
`server/security/deep_event.test.ts`.

**Replay.** `POST /api/events/<id>/replay` starts the matching workflows again for a stored event: useful after you
fix a workflow.

## Workflows

A workflow is a JSON document: an id, a name, a trigger, and a flat list of steps.

```json
{
  "id": "phish-triage",
  "name": "Triage reported phishing",
  "trigger": { "hook": "hk_0123456789abcdef", "when": "event.body.kind == 'phish'" },
  "steps": [
    { "id": "triage", "type": "ai", "instruction": "Triage this report. Reply as JSON with summary, severity.", "input": "{{ event.body }}", "expect_keys": ["severity"] },
    { "id": "ask", "type": "approval", "message": "Open a {{ steps.triage.output.json.severity }} case?" },
    { "id": "open", "type": "case", "title": "Phish: {{ event.body.subject }}", "severity": "{{ steps.triage.output.json.severity }}" }
  ]
}
```

- **Trigger.** Exactly one of `hook` (a hook id, or `*` for every hook) or `schedule` (cron, five fields, UTC, e.g.
  `"0 */6 * * *"`). `when` is an optional expression; the workflow runs only when it is true. A trigger expression
  that errors is audited as `trigger_error` and the workflow does not run. A schedule fire is stored as an event like
  any other, under the pseudo hook `schedule`; after downtime a missed window fires once, never as a burst.
- **Dry run.** `POST /api/workflows/dry-run` runs a draft or saved workflow against a stored event with every outside
  effect built and checked but not sent, so you can see what it would do before you enable it. It never gets the real
  service's reply. A pack input that reads a step or variable and comes out empty shows as `NOT-KNOWN-IN-A-DRY-RUN`,
  and the pack's length and format checks skip that one field. That also happens where a variable would be empty in a
  live run for another reason, so a dry run can pass a step that a live run refuses. Live runs and approval previews
  still refuse it. Proof: `server/engine/dry_unknown.test.ts`.
- **Steps** run top to bottom, at most 50. Each has a unique `id` (`[a-z0-9][a-z0-9_-]{0,39}`), a `type`, an optional
  `when` guard (false means the step is recorded as `skipped`), and `continue_on_error` (a failure is recorded and
  the run goes on). A top-level step with `continue_on_error` may add `"fail_at_end": true`: the later steps still run,
  and the run then ends **failed**, so one response action failing neither stops the next nor passes for success.
- **Flat on purpose.** The top level has no jumps, so every run can be resumed from a step number and always ends.
  Repetition and fan-out exist only as bounded steps (`foreach`, `parallel`) whose inner steps cannot nest, gate or wait.
- **Egress allowlist.** An optional `"egress": {"allow": ["api.example.com", "*.example.org"]}` limits which hosts the
  workflow's `http` steps may reach, on every redirect hop. A literal URL outside the list is refused when the workflow
  is saved. Without it, any public host is allowed; private and metadata addresses are always refused.
- **Blast-radius limit.** `"limits": {"max_runs_per_minute": 30, "on_limit": "skip"}` caps how many runs the workflow
  starts in any 60 seconds. Over the cap an event starts nothing (it stays stored and can be replayed), audited as
  `workflow.throttled`; with `"on_limit": "pause"` the workflow also disables itself (`workflow.auto_paused`) until a
  person re-enables it.
- **Time saved.** An optional `"minutes_saved": 15` is your estimate of the manual work one successful run replaces;
  `GET /api/metrics` multiplies it out and labels the result an estimate.
- Saving validates the whole document; any error refuses it (`422`) and nothing is stored. Each change to a saved
  workflow increments its `version`, every version is kept (`GET /api/workflows/<id>/versions`), a rollback saves an
  old one as a new version, and every run records the version it ran.
- **Enabled implies ready.** A workflow whose packs or secrets are not set cannot be enabled (`409 not_ready`), and
  saving a new version that is not ready disables it. `GET /api/workflows/<id>/readiness` lists what is missing.

### Step types

| `type` | Fields | Output (`steps.<id>.output`) |
|---|---|---|
| `set` | `vars`: object of values (required) | the resolved `vars`, also merged into `vars.*` |
| `log` | `message` | `{"message"}` |
| `ai` | `instruction`, `input`?, `expect_keys`?, `output_schema`? (closed schema; one repair attempt), `redact`? (default true) | `{"text","json","model","provider","untrusted":true,"redactions","attempts"}` |
| `approval` | `message`, `form`? (an object schema the approver fills in), `timeout_s`? (rejects at the deadline) | `{"approved_by"}` once approved, plus `"input"` (the answers) with a form |
| `lookup` | `table`, `key` | `{"found","value","tainted","updated_at","expires_at"}`, or `{"found":false,"value":null}` |
| `table_upsert` | `table`, `key`, `value`, `ttl_s`? | `{"key","created","tainted"}`; the row expires after `ttl_s` |
| `table_delete` | `table`, `key` | `{"deleted"}` |
| `run_workflow` | `workflow` (another workflow's id), `input`? | `{"run_id","workflow"}`; the child runs on its own |
| `case` | `title` (if it resolves to a missing or blank value or an object, the case takes the event's own title, or `Event <id>`), `severity` (`low`/`medium`/`high`/`critical` in any letter case; anything else becomes `medium`, audited as `case.severity_replaced`), `tags`? (up to 10), `correlate`? (`{key, window_s?}`, see [grouping repeats](#cases)) | `{"case_id","title","severity"}`; a repeat that joined a case adds `"correlated": true` and `raised`; a [re-run](#re-runs-and-cases) that joined one adds `"rejoined": true` |
| `http` | `url`, `method`? (GET), `headers`?, `body`?, `timeout_ms`? (10000; no wait is longer than 60000), `allow_failure`?, `retry`? | `{"status","body","truncated"}` |
| `action` | `action`: `"<pack>.<action>"`, `input`, `retry`? | what the pack's action declares |
| `foreach` | `items` (a template yielding an array), `do` (one inner step, no `id`), `max_items`? (100, at most 1000), `concurrency`? (1 to 10) | `{"count","items":[...]}`; inside, `item` and `index` |
| `parallel` | `branches`: 1 to 10 inner steps, each with its own `id` | `{"<branch id>": "succeeded" \| "skipped" \| "failed"}`; each branch's output is `steps.<branch id>.output` |
| `wait` | `seconds` (number or template, at most 7 days), or `task` (an `ask` step's `task_id`), not both | the run sleeps as `waiting_timer` and resumes; with `task`: `{"answered": true, "answer": {...}}`, or `{"answered": false, "expired": true}` / `{"answered": false, "cancelled": true}` |
| `ask` | `title`, `message`?, `form` (an object schema), `ttl_s`?, `remind`? (`{after_s, step}`), `taint`? | `{"task_id","url"}`; the person answers at `url`, see [end-user tasks](end-user-tasks.md) |
| `agent` | `goal`, `tools`: up to 20 `{"action": "<pack>.<action>", "kind"?: "read" \| "act"}`, `input`? (the event body), `max_steps`?, `max_tokens`?, `budget_usd`?, `min_confidence`?, `autonomy`? (`ask` or `suggest`) | `{"status","final","proposed_actions","escalate","escalate_reasons","trace","usage","untrusted":true,...}` |

Inner steps of `foreach` and `parallel` may be `http`, `action`, `log`, `ai`, `case`, `lookup`, `table_upsert` or
`table_delete`. An `http` step fails the run on a non-2xx status unless `allow_failure` is true. An `ai` step with `expect_keys` fails if the model's JSON lacks any of
them. A `foreach` over more items than `max_items` fails rather than silently truncating.

When an inner step without `continue_on_error` fails, a `foreach` starts no more items and is recorded failed once the
calls already under way have answered; a `parallel` step's branches all run to their end before it is recorded. Calls
already sent are not taken back. The failed step's record keeps the calls marked unconfirmed or cut
([step records](api.md#get-apirunsid)).

When a step with `continue_on_error` fails, later steps can read `steps.<id>.output.failed` (`true`) and, when the
failure was an HTTP status, `steps.<id>.output.status`, so a 404 can be told from a rejected key or a rate limit. The
error message and the response body are not passed on.

**The severity floor.** After an `ai` step that rates or dismisses an event, the offline rules read it again, locally
(which replies is listed below). Whenever a named attack rule fired and rates the event higher than the model did, one
band included, `output.json.severity`, the value later steps see, is **raised** to the rules' severity. With no attack
rule the model's severity stands. It is never lowered. A **dismissal** is a `verdict` of
`benign`, or `false_positive`, `false positive`, `false-positive`, `not_malicious`, `not malicious`, `clean`, `safe`,
`harmless` or `legitimate` (case, outer spaces, invisible characters and a closing `.` or `!` are ignored). If the model
sent one and the rules disagree, **or cannot confirm the event as routine**, the verdict is rewritten to
`suspicious` or `malicious`. With a `verdict` list, the word written is one from your own list: the rules' word if it is
there, else the first of `suspicious`, `malicious`, `true positive`, `escalate`, `needs review`, `needs investigation`,
`investigate`, `review` or `unknown` (case, `_` and `-` are ignored when matching, and it is written as your list spells
it). A list with none of these keeps the model's word: `output.floor.verdict_kept` says so, and the audit gets
`ai.dismissal_kept`. For a dismissal the rules merely cannot confirm, no severity is raised, and the new
word is `unknown` instead only when all of these hold: the schema's `verdict` list names it, a **later top-level `case`
or `approval` step** has `steps.<id>.output.json.verdict == 'unknown'` (either way round) as its whole `when` or as one
side of a top-level `||`, nothing in the event tries to instruct the analyst, and the severity was not raised.
Otherwise the word is `suspicious`, chosen from your list as above. Listing `unknown` is not enough, and neither is a `log`,
a nested step, or a test joined to another condition with `&&`: a person must be sure to see the event. Where an
`unknown` verdict is written, a gate on `== 'suspicious'` does not match it: gate on `verdict != 'benign'` to catch every
rewrite. No other verdict is changed and none is added where the model sent none.

**A gate sees only your words.** The word written may not be the one a gate tests: with
`["true_positive","false_positive","needs_review"]`, a gate on `== 'needs_review'` does not match a rewrite to
`true_positive`, and a list with no word from the line above keeps the dismissal, so a case gated on the verdict does
not open. Gate on "not the dismissal" (`verdict != 'false_positive'`) and keep an escalation word in the list.

**The last word: a case the engine opens itself.** Rewriting words cannot cover every vocabulary, so there is one more
check that does not depend on your gates. It looks at each **triage** in the run: an `ai` step whose reply holds a
`verdict` or a `severity`; an `ai` step whose answer **decides** something, whatever shape the reply has (plain text, a
nested or renamed key); and an `agent` step. An answer decides something when any step reads
`steps.<id>.output.json.verdict` or `.severity`, or when anything under `steps.<id>.output`, such as `escalate`,
`priority` or the raw text, is read by a `when` condition or copied by a `set` step, or, in a `foreach`, is what it loops
over. The path counts however it is spelled (`steps.triage.output` or `steps['triage'].output`), and so does a read of
the whole step or of all `steps`. An answer that is only written into a message decides nothing. A triage **raised the alarm** only if
its verdict is one of the escalation words above (`unknown` does not count as one), or, with no `verdict` key, if its
own severity is `high` or `critical`; an agent, only if it concluded `malicious` or `suspicious`. When the rules read
the event as `suspicious` or `malicious`, the run ends having opened **no case and asked for no approval**, and either:

- a triage did not raise the alarm, or
- each one did, but **after the first step that raised it** the run made no change, sent no `ask` and started no other
  workflow (a `GET`, `HEAD` or an action its pack marks read-only is not a change),

the engine opens a case itself: titled `Rules read an attack, the workflow opened nothing: <event title>`, tagged
`floor`, at the rules' severity (never below `medium`), and audited as `ai.unseen_attack_shown`. A repeat with the same
title in the same workflow joins the open case for 24 hours. It only adds a case; it never acts, and an agent's own
words are not changed. So a workflow that only logs a recognised attack gets a case.

A triage that **fails** counts as one that raised no alarm: an agent, or an `ai` step that asks for a verdict or a
severity (`expect_keys` or its `output_schema` names one) or whose answer decides something, including one inside `foreach` or
`parallel`. The check runs however the run ends: succeeded; failed by a step or by the 5-minute deadline; failed by an
internal error; or failed at startup as `interrupted`. In those last two cases nothing was saved about the step the run
was cut short in, so a triage in that step, or inside it, counts as unanswered. A case opened for a failed run also gets
its [`run_failed`](cases.md) note. If the check itself fails while a failure is being recorded, the audit gets
`ai.last_check_failed`. Proof: `server/engine/ai_floor.test.ts`.

**Where it does not reach.** After an alarm, any **later** change turns the check off, related or not (a `POST` used only
to look something up counts). A step that asks for neither a verdict nor a severity, whose answer decides nothing, and
whose reply has neither key is not a triage. A reply with neither key to a step whose answer does decide counts as
raising no alarm, even if it says `escalate: true`. Nor does the check cover an event the rules do not read as an attack, whatever the
model says, or a dry run. Ask for a `verdict` in the step, gate on "not the dismissal", and list only the verdict words
your gates test (`server/security/trust_rule.test.ts`).

So expect more events to read `suspicious` or `unknown` than the model said. `output.floor.model_verdict` keeps what the model said. A raise stops at `high` unless the step's `output_schema` lists `critical`, so a condition written as
`== 'high'` is not walked past by a word it never mentions. `output.floor` keeps the model's severity (`model_severity`, when it sent one the rules know)
with the rules that fired, `output.text` still holds the model's reply, and each raise is audited as
`ai.floor_raised` (verdict rewrites too). The rules only catch what they know: an attack no rule matches is not raised, so do not make the
model's `low` the only thing between an alert and a case.

**Which replies the floor reads:**

- A `severity` of `low`, `medium`, `high` or `critical`: always compared.
- A word that only means quiet (`info`, `informational`, `informative`, `none`, `negligible`, `minimal`, `benign` or an
  empty string): compared as `low`, and the rules may raise it.
- No `severity` at all: compared as `low` only beside `"verdict": "benign"`, or a verdict that dismisses the event
  (`false_positive`, `false positive`, `false-positive`, `not_malicious`, `not malicious`, `clean`, `safe`, `harmless`,
  `legitimate`). A raise then **adds** `output.json.severity`.
- Any other value, such as `"P1"` or `1`: read only beside one of those verdicts, and **never overwritten**, because it
  may be your own top band. A dismissing verdict beside it can still be rewritten.

Only a dismissing verdict is ever rewritten, as described above. A reply with neither a rating nor one of these words is
not re-read. When the model sent no severity the rules know, `output.floor`
and the audit row carry `severity_known: false` and quote no model severity: there is no `model_severity` or `from`, and
the row has a `to` only when the rules raised it. The console's floor note uses that flag too. So ask for a
`severity` with those four values and a `verdict` with a fixed list, both required, in the step's `output_schema`.

**Sub-workflows.** `run_workflow` starts another (enabled) workflow as its own run, with its own record, approvals and
receipt: the child sees `input` as `event.body` and the caller in `event.caller` (`run`, `workflow`, `depth`), and is
recorded as triggered by `run:<parent>`. The parent does not wait for it. Input derived from AI output needs an
approval first, as for `http`, because the child starts untainted. A workflow cannot call itself, calls nest at most
5 deep, and the child's own run limit applies.

**Data tables** are small keyed lists that outlive a run: VIP users, known-bad IPs, "already handled" markers. A row
with `ttl_s` doubles as a suppression window (`lookup` it first, skip with `when` if found). Taint survives storage: a
row written from AI-derived data is stored tainted, and a run that reads it is tainted from that step on, so AI output
cannot be laundered through a table into an unapproved action. Tables are managed with
[`/api/tables`](api.md#get-apitables).

**The agent step** investigates within hard limits (steps, tokens, budget). A tool is `act` unless declared `read`,
and only a literal `GET`/`HEAD` action (or one its pack marks `read_only`) without `requires_approval` may be
`read`. A read tool whose required argument is declared as an IPv4 address, email address, URL or file hash is not
offered to the model until the event or a tool result holds something that could be one. Read tools run during the
investigation; act tools are only **proposed** in `proposed_actions`. In a proposal, an argument declared as an IPv4
address, email address, URL or file hash must appear somewhere in the event, a tool result or the step's `goal`, or the
proposal is refused; and an act tool with no such value to use is not offered to the model. The value must be there
**whole**, as a field or as a whole word inside text: `10.0.0.1` is not found in `110.0.0.12`. A domain after
an `@` counts as whole, so an agent can propose blocking a sender's domain, and the approver is told it is only part of
a field. A lookup's argument must
be copied from the event or an earlier result, and an email or IPv4 address there must be a whole one too. This does
not stop a value a sender typed into the event: see [where the values come from](#approvals). The whole
output is tainted, so carrying out a proposal takes a later `approval` step and an `action` step. With
`"autonomy": "suggest"` the agent may have read tools only, and saving is refused when any later step is `http`,
`action`, `run_workflow`, `table_upsert` or `table_delete`, including one inside a `foreach`, a `parallel` branch or
an `ask` step's reminder. `ask` is the other mode and the same as leaving `autonomy` out; `auto` is refused. The run escalates
(`escalate: true`, with reasons) when the agent stops early, its confidence is below `min_confidence`, its conclusion
cites no evidence, its final verdict is `unknown` (at any confidence), or a tool call was refused. It also escalates when the offline rules disagree with a reading that
would lower the alert, and whenever the model says `benign` and the rules cannot confirm it as routine: a model's
`benign` alone does not close an agent run. The model's own words stay in the record. A plain `ai` step has its own
[floor](#step-types).

**Automatic hunt.** When an agent concludes `malicious` or `suspicious`, or the offline rules disagree with it and read
the alert that way, its output also gets a `hunt` field: where else
the alert's indicators appeared in stored events (`summary`, `scope`, `truncated`; never other events' bodies). The sweep
runs on the same process as ingress, so it is skipped (`"skipped": true`, with the reason in `summary`) when another ran
in the last 5 seconds or the alert is over 256 KB. It reads at most 20 MB of recent event bodies, newest first; when the
window holds more, `truncated` is true and `summary` says the search was partial. An analyst can still
[run it by hand](api.md#get-apieventsidhunt), with larger limits.

**Retries.** `http` and `action` steps may declare `"retry": {"max_attempts": 3, "backoff_ms": ..., "max_backoff_ms": ...,
"on": ["network", "5xx", "429"]}` (those are the defaults for `on`). Delays use capped exponential backoff with full
jitter, and each retry is audited. Policy refusals (egress, taint, schema) and other 4xx answers are never retried.

A scheduled workflow that checks a list of hosts, with a bounded loop, retries and an egress allowlist:

```json
{
  "id": "nightly-health",
  "name": "Check status pages every night",
  "trigger": { "schedule": "0 2 * * *" },
  "egress": { "allow": ["status.example.com"] },
  "steps": [
    { "id": "targets", "type": "set", "vars": { "pages": ["api", "auth", "billing"] } },
    { "id": "check", "type": "foreach", "items": "{{ vars.pages }}", "max_items": 10, "concurrency": 3,
      "do": { "type": "http", "url": "https://status.example.com/{{ item }}", "allow_failure": true,
              "retry": { "max_attempts": 3, "on": ["network", "5xx"] } } },
    { "id": "report", "type": "log", "message": "checked {{ steps.check.output.count }} pages" }
  ]
}
```

## Drafts SANTO builds for you

You do not have to write a workflow to get one. For a hook, SANTO proposes automations from the shipped
[templates](templates-catalog.md), chosen by the packs you connected and by the event fields the hook has sent. No model
chooses them, and a proposal is not saved: it cannot run.

1. **Connect.** Create a hook, and set the keys for the tools you use (or just name the packs you mean to connect).
2. **Read.** Each draft shows its exact steps, where each pack may send, which actions require approval, what is still
   missing and which trigger fields your source has never sent.
3. **Try.** A dry run on one of the template's sample events shows each request that would be built. Nothing is sent. A
   key you have not set appears as `UNSET-SECRET-<name>`. The dry run has no reply from the real service, so it cannot
   show what a step that depends on that reply would do.
4. **Approve.** A signed-in admin turns the chosen drafts on, all together or not at all. The approval is tied to a hash
   of what was shown: if the workflow, a pack file, its settings or its allowed hosts changed since, it is refused. A
   draft that is not ready (a pack or secret missing) cannot be turned on.

Turning a draft on is not approval for what it later does: its `approval` steps wait for a person on every run. Routes:
[drafts](api.md#get-apihooksiddrafts). In the console they are on the hook's page, and Home lists them. The hook's page also says
[what can be read from this source](api.md#get-apihooksiddrafts), from its field names. A proposal matched by field names
does not mean its trigger will fire on your events. Once the drafts have been worked out from real events, newer events
that change the answer do not redraw the page: it offers **Show the update**, looking at most every 30 seconds.

**How often would it have started?** On the hook's page each draft also says how many of the hook's recent stored events
match its start condition (9067e83, ba29537): the newest 50 at most, and fewer when they are large. The count updates by
itself, and the question that turns a draft on repeats it. Only the start condition is checked, so it does not say a run
would have done anything: rate limits, dropped repeats and skipped steps are not counted. No match is not a fault by
itself, since a playbook for something rare should seldom start. Many matches mean that many runs, and each run that
reaches an `approval` step waits for a person. The console part is read from the code; the documentation lane ran no
browser. Proof: `server/drafted_recent.test.ts`, `web/draft_recent.test.ts`.

## What the console alerts on

While the console is open it pops up an alert when the audit chain records one of these: an approval requested, a case
opened, a failed or dead-lettered run, a rejected request, blocked egress, a refused secret, a
[decoy](api.md#get-apisecretscanaries) secret or webhook address being used, emergency (break-glass) access, a workflow
that switched itself off or hit its action limit, a failed rollback step, events being refused because the run queue is
full, an unconfirmed change and a poll source that could not be read. In quiet hours the red alerts still show; the
approval, case, unconfirmed-change and poll-source ones do not. Repeats of one alert share a box that counts them. These
are pop-ups in an open page: they send nothing to a phone, mail or chat. Read from `web/src/10_shell.js`; the
documentation lane has not run them in a browser, and the experience lane says most were not raised one by one in one.

## ANA, the guide in the console

**Ask ANA** explains the screen you are on, and **Explain this** (on a draft, an event, a case and a waiting approval)
walks through that one thing: what it is, why it matters, what happens either way, what to check and what is not known.
No model writes these explanations; the sentences are fixed or come from the server's records, and text that arrived
from outside is shown as quoted text. For an event, that includes any [confirmed facts](#confirmed-facts) about it. ANA has no button that acts or approves.

- **Chat** appears only with a [local model](#a-model-on-your-own-network-labase) connected, and needs `cases.write`. It
  is the one part a model writes, says so on each answer, and can be wrong. What it sends is listed under
  [`POST /api/ana/chat`](api.md#post-apianachat). The conversation is held by the open page and is gone on reload.
- **Screen memory.** ANA notes which screens you opened, how often and when, in that browser only, per signed-in name. It is not
  sent to the server or to a model. (This is not the same as [confirmed facts](#confirmed-facts).) The panel shows it and has **Stop remembering** and **Erase it all**.
- **First launch.** An install with no hooks and no workflows opens on a setup checklist for a user with
  `users.manage`, with a walkthrough that only moves between screens.

This is the console as read from its source (`web/src/90_ana.js`); the documentation lane has not run it in a browser.

### Confirmed facts

An admin can tell SANTO what some things in your environment are: "this host is a backup server", "this account is an
executive's". A fact is a host, account, IP address or domain, plus a role from a fixed list. There is no free text, and
**only a signed-in person writes one**: no model, workflow or API token can. Each expires, after a year at most. In the
console, admins add and remove them in Settings under **What your team confirmed** (with more than eight, it shows the
newest eight and a search box); the routes are in the
[API](api.md#get-apimemory). The console parts here are read from the commit (b5aa8aa); the documentation lane has not
run them in a browser.

A fact does two things. An event that names the value in a field SANTO knows shows a note beside its reading, and in the
[briefing](api.md#get-apibriefing) a row naming something with an important role can rank higher in "do first". **It
never makes a reading calmer** and is not put into any prompt, so a model is not told about your network this way. The
match is exact and by field name, so no note does not mean nothing is known. The audit chain records each fact added or
removed, **including its value**, so an audit export holds it too. SANTO learns none of this by itself.
Proof: `server/ai/memory.test.ts`, `server/memory_store.test.ts`.

## Packs

A pack is a JSON file

A pack is a JSON file in `packs/` that declares integration actions: for each action, an input schema and an HTTP
template, plus the secrets the pack may use and the hosts it may talk to. Packs are data, never code. A workflow calls
one with `{"type": "action", "action": "discord.send_message", "input": {"content": "..."}}`.

- The input is validated against the action's schema before anything is sent.
- The pack's template sees only its validated input, its configuration and the secrets it declares; never the event,
  other steps or other secrets. Values placed into the URL are
  percent-encoded (except `config.*`), so a value with a `/` or `?` in it stays one piece. Encoding leaves dots alone,
  so such values are [refused instead](#url-values).
- The request may only reach the pack's declared hosts, on every redirect hop.
- A pack can mark an input field as a chat message with `"escape": {"content": "slack"}` (formats: `slack`, `any`, and
  the ticket formats below), so
  that quoted event text cannot ping a channel or hide where a link goes. In a workflow, what each `{{ }}` puts into
  that field is escaped and the text you typed is sent as written. If one template supplies the whole input, the marked
  field is escaped whole, and so is a value an agent proposes. `slack` escapes `&`, `<` and `>`; `any` swaps `<` and
  `>` for look-alike characters, breaks markdown links (and every `]:` not before a digit, so a reference definition
  cannot supply a link) and adds an invisible space after an `@` that starts a name: any `@` without a letter, number or
  `_` before it (and in `@all`, `@channel`, `@here` and `@everyone` even when glued to the text before).
  Bare URLs stay as they are, and so do ordinary email addresses; one whose part before the `@` ends in punctuation gets
  the invisible space too. The shipped Slack, Teams, Mattermost, Google Chat and Discord
  packs mark their message fields, and so do some ticket texts: GitHub's `create_issue` and `comment` `body`; the
  `description` of GitLab's `create_issue` (format `gitlab`) and Linear's; TheHive's alert `description` and case
  comment `message`; Zendesk's `create_ticket` `body`; the `body` of Statuspage's `create_incident` (`any`; the
  incident's `name` is not marked, and whether Statuspage renders Markdown is not confirmed); Jira's
  `create_issue` `description` and `add_comment` `body`
  (`jira`); and ServiceNow's `create_incident` `description` and `add_work_note` `note` (`servicenow`). A field that is
  not marked is not escaped: the PagerDuty and Opsgenie packs mark none, and the ticket packs do not mark titles or
  summaries. `any` does nothing against Jira wiki markup, ServiceNow `[code]` blocks or a GitLab quick action, so
  `jira` breaks links, user mentions, macros and images only; `servicenow` breaks `[code]` tags only; and `gitlab` does
  everything `any` does and also breaks a `/command` at the start of a line or of a quoted value. Markup split across two
  quoted values is not caught, the ticket syntax comes from web search summaries of vendor documents, and no format has
  been tried against a live service. In an `http` step, wrap the quoted value yourself: `{{ chat_safe(event.body.app) }}`.
- An action marked `requires_approval` refuses to run unless an approval step precedes it (checked when the workflow
  is saved and again at run time).
- An invalid pack is not loaded at all; calling a missing pack or action fails the run (fail closed). Each loaded pack
  is identified by the SHA-256 of its file, recorded in the audit log and in every step that used it.
- A pack may declare `auth` and let the engine do the cryptography: `oauth2_client_credentials` (token fetched and
  cached until it expires), `aws_sigv4` (AWS request signing) or `duo_hmac`, from the pack's declared secrets only;
  derived tokens and signatures are masked like secrets. `"body_encoding": "form"` sends form-urlencoded bodies.
- Packs are labelled `"verified": false` until tested against the real service with a real credential.

### URL values

**An `http` step does not encode what you quote into its `url`; a pack does** (all but `config.*`). In an `http` step a
`/` inside a value adds parts to the path, so **wrap every value after the base address in `urlencode()`.**

A value you quote into the **path** of a URL, in an `http` step or a pack's `url`, must name something. If it leaves its
part of the path empty, makes it `.` or `..` (`%2e` too), or brings an unencoded `?` or `#` (which would cut off the
rest of your path), the step fails before anything is sent, with an error that
starts `url:` and names the expression. So does a `..` anywhere inside a value that holds slashes. This stops a missing
ID from turning `DELETE .../rules/{id}` into a call on the list of rules. **Not checked:** the query, text you or the
operator wrote (including `config.*` and `secrets.*`), and a value at the very **start** of the URL. A URL built whole
in a `set` step is therefore held only to the allowed hosts. In a dry run no reply arrives, so a missing part taken
from a step or variable shows as `NOT-KNOWN-IN-A-DRY-RUN` and does not fail the step. Proof: `server/engine/url_path.test.ts`.

### Expressions and templates

Any string field may contain `{{ expression }}`. A field that is exactly one template keeps the value's type (an
object stays an object); otherwise results are inserted as text. `when` fields are bare expressions.

The language is small and has no way to run code: paths (`event.body.user.email`, `steps.triage.output.json.severity`,
`event.body.items[0]`, `vars.x`), literals (`'text'`, `42`, `true`, `null`), comparisons (`==`, `!=`, `<`, `<=`, `>`,
`>=`), `&&`, `||`, `!`, parentheses, `x in list`, `text contains 'word'`, and the functions `len`, `lower`, `upper`,
`str`, `num`, `bool`, `exists`, `startswith`, `endswith`, `default`, `trim`, `urlencode`, `chat_safe`, `fit_key`. Paths read only an object's own properties;
`__proto__`, `constructor` and `prototype` are refused. A reference to a missing field is not an error, and `==` and `!=`
treat it as `null`: for an event with no `alert`, `event.body.alert == null` is true and `event.body.alert != null` is
false.

**Capitals count.** `==`, `!=`, `in`, `contains`, `startswith` and `endswith` treat `'SUCCESS'` and `'success'` as
different. A start condition that misses for this reason starts nothing and raises no error. When a source may spell a
value either way, compare folded text: `lower(event.body.outcome) == 'success'`.

**Yes or no, however the source wrote it.** Many tools send `"false"` as text, and then `!x` is false and `x == true`
may not match what the source meant. `bool(x)` is `true` for `true`, `1`, `"true"`, `"yes"` and `"1"`, `false` for
`false`, `0`, `"false"`, `"no"` and `"0"` (case and outer spaces ignored), and `null` for anything else. Write
`bool(x) == false` for "said no" and `bool(x) != true` for "not known to be yes"; `!bool(x)` is also true for an unclear
value. A number that cannot be read, such as `"n/a"`, makes the comparisons `<`, `<=`, `>` and `>=` false, so a
threshold written that way is silently not met. `num()` does not read blank text or `true` and `false` as 0 or 1: they
are not numbers.

**Was something sent?** `default(x, '') != ''` is true for a value made only of spaces. `trim(x)` takes spaces off
both ends, and text with nothing to see in it (only spaces, control and zero-width characters, or nothing) becomes
`''`, so `trim(x) != ''` is false for it and for a missing field (cd927fe). It turns other values into text first, a
list or an object into its JSON, so `trim(x) != ''` is also true for `0`, `[]` and `{}`: it does not say that `x` is one
piece of text. For that, add `str(x) == x`. Proof: `server/engine/expr_trim.test.ts`.

**A long value in a key.** A de-duplication key or an alias has a length limit, and cutting it would merge two alerts
that differ only at the end. `fit_key(value, length)` leaves a value that fits as it is. A longer one becomes its start,
`~` and the first 128 bits of the SHA-256 of the whole value, `length` characters at most. `length` is a whole number
from 48 to 4096. It refuses a secret, because records mask only a whole secret and part of one would show.
Proof: `server/engine/fit_key.test.ts`.

**Very large numbers arrive as text.** A JSON whole number outside the range that can be held exactly (beyond
9007199254740991 either way, also one written with only zeros after the point, such as `12345678901234567891.0`: the
`.0` is dropped, 7ed8074), in an event, a polled item or an HTTP reply, is kept as its digits in a string, so an id
is not rounded. As text it is never `==` to a number; compare it with quoted digits, and a pack field typed as a whole
number refuses it. A model's reply is read the same way by the agent and by `ai` steps, with or without an
`output_schema` (93e2aeb, 6b8f782), so a schema that asks for an `integer` fails on such a value. Admin API request
bodies and answers to an [end-user task](end-user-tasks.md#the-link-is-a-capability) are read this way too (bc5b181).
Any other number written with a decimal point, and any written with an exponent, is not, and can be rounded: send a
long id as a whole number or as a string. The console's own inputs refuse such a number, keep it as text or warn (169676e; read from the commit). Proof:
`server/hooks/exact_json.test.ts`, `server/hooks/typed_numbers.test.ts`, `server/hooks/long_decimal.test.ts`.

`secrets.NAME` is available **only** inside `http` steps.

## Runs

A run is one workflow executing for one event. Statuses:

```
queued -> running -> succeeded
                  -> failed            (a step failed, or the 5-minute run deadline passed)
                  -> waiting_approval -> queued (approved) ...
                                      -> rejected
                  -> waiting_timer    -> queued (the wait is over) ...
```

Every step writes a record (`GET /api/runs/<id>`): its resolved input and output, status, error and timings. Secret
values in those records are replaced with `***`.

Runs are **durable**: the position is saved after every step, and at startup queued and running runs resume where they
stopped. The one exception is a run that stopped *inside* a step with an outside effect (`http`, `action`, `case`,
`foreach`, `parallel`, `run_workflow`): the request may or may not have landed, so the run is failed as `interrupted`
rather than repeated (at most once is the safe default for security actions). The console says so on the run page and
in the activity feed, and lists such runs on Home for 7 days, until a person
[records that they checked](api.md#post-apirunsidchecked) the other system. It looks only at
the 500 newest failed runs and says so when that list is full, so there a run can leave sooner (6668018, f57858d; read
from the commits). Every failed run also lands in a
**dead-letter** list ([`GET /api/dead-letters`](api.md#get-apidead-letters)) from which it can be
[requeued](api.md#post-apidead-lettersidrequeue) as a fresh run of the same event and workflow version. A requeue
starts at the first step. For a `fail_at_end` run that means the actions that had succeeded are attempted again, once
the new run gets any approval they need (read from the code), so check what already happened first. A dry run with
such a failure also reads as failed. If a later approval is rejected, the run is `rejected`, not failed, and its cases
still get the failure note. A run that
lands there is also written on the cases it opened or joined (up to 20), as a `run_failed` entry in each case's timeline
with the start of the error. It says not to assume that anything the run was going to do has happened; it does not say
which steps did happen, so read the run for that.

## Approvals

An `approval` step creates a pending approval with a message and pauses the run. A person decides with
`POST /api/approvals/<id>` (`approved` or `rejected`, with a note). Approved: the run resumes at the next step.
Rejected: the run ends as `rejected` and no later step runs. A decision is final: deciding twice returns `409`.

**What you read on the card.** The console shows many characters that would be invisible or would reorder text as
`[U+XXXX]`, for example a zero-width space inside a role name (5b680b7). Only the display changes. The server's own
approval rationale and case brief write them out the same way, and show a long run as a count (43367f3); the rationale
also cautions when one word of a proposed argument mixes Latin letters with Cyrillic or Greek ones, or holds full-width
letters or digits. Neither catches a word spelled wholly in another alphabet's look-alikes, or every character that can
mislead (read from the code and the commits; the documentation lane ran no browser). Proof: `server/ai/shown.test.ts`.

**Nothing gets past an approval nobody gave.** `continue_on_error` is not allowed on an `approval` step: saving is
refused, and in a workflow stored before that rule the engine ignores it, so an approval that fails to be prepared ends
the run as failed. Remove the flag before saving such a workflow again.
Proof: `server/engine/approval_failed.test.ts`.

**What you approve is what is sent.** When an approval opens, the engine works out the `http` and `action` requests
that follow it, without sending anything, and stores them with the approval as its preview, secrets masked. Before one
of those requests goes out, it is compared with the previewed one. If it differs (say a table row it reads changed
while the approval waited), it is **not sent**: the run pauses on a new approval of kind `rebind` that shows the new
request, audited as `approval.rebind_requested`. For a `foreach` or `parallel` step that the preview covered, all its
requests are compared before the first one is sent, including items added since, and any difference sends none of them
and asks again for the whole step.

A request can also change **while** such a step runs, for example when a secret it uses is rotated. While no inner step
that can act has run, it asks again as above. Once one has, whether it succeeded or failed, approval is not asked again:
the step fails with `changed_midway`, because approving would run it from the start and send those calls twice
(a23c36a for `foreach`, 888e21d for `parallel`). A `foreach` starts no more items. In both, calls already under way are
not taken back, so check in the other system what was sent. Proof: `server/engine/midway_rebind.test.ts`.

Only requests the preview could compute are compared. The preview stops at the next `approval`, `ask`, `wait`, `ai`,
`agent` or `run_workflow` step, at a step that reads the reply of a previewed step or the approval's own output (such
as form answers), and at a step it cannot evaluate. A stored preview says so with `"complete": false` and `stopped_at`.
Requests from that point on are not covered by this comparison.

A `rebind` approval gets the same time to be answered as the approval it replaces, counted again from when it opens: if
the first one was timed, so is the new one, and if it was not, neither is this.

For an agent's proposals the approver also sees why: the proposed action, the conclusion and confidence, the evidence it
cites and reasons for doubt, built from the agent's record with no further model call. `as_proposed` is true only when a
previewed request is that tool with those arguments. Otherwise the text says so: the previewed requests are what
approving covers. This text includes AI output, so treat it as untrusted.

**Where the values come from.** Text that anyone can put into an alert, such as "the attacking host is 10.9.9.9", can
steer a model into proposing that target. So for each argument that is an identifier (3 to 256 characters, no spaces)
the explanation says where the value was found: the whole value of a named event field, a lookup's answer, only inside
the text of a field, or neither. The last two are also listed under **Check before approving**. A lookup vouches for a
value only when the event never mentions it, the lookup was not asked about it, and its answer holds it as a whole
field. Text is never parsed into fields, so JSON typed into a text input stays text. **No warning does not mean the
target is right:** whoever can set a real field of the event, or of a record a lookup returns, gets none. This covers
agent proposals only; an approval that follows a plain `ai` step says nothing about where its target came from. In the
console the warnings are drawn above the explanation's scrolling box (read from the commit; the documentation lane has
not run it in a browser). Proof: `server/ai/sources.test.ts`, `server/security/value_sources.test.ts`.

An approval can also ask questions. With `"form": {"type": "object", "required": ["ticket"], "properties": {"ticket":
{"type": "string", "maxLength": 20}}}` the approver must answer typed fields, validated (closed: no extra fields)
before the run resumes; later steps read them as `steps.<id>.output.input.ticket`. Those answers are untainted: a
person typed them.

An approval with `"timeout_s": 3600` (60 seconds to 30 days) that nobody decides in time is **rejected** at the
deadline by `system-timeout` and audited as `approval.expired`. A timeout never approves.

Only users whose role holds `approvals.decide` (`approver`, `admin`) can decide, and the decision is recorded under
the identity that signed in, never a name typed into the request. A workflow with `"separation_of_duties": true`
also refuses approval from the person who triggered the run (for example by replaying an event) or who last edited
the workflow. Roles are listed in the [API reference](api.md#who-you-are).

## Users and roles

Four roles: `viewer` reads, `analyst` also edits workflows, replays events and works cases (and, like an approver, can
[record that they checked a run](api.md#post-apirunsidchecked)), `approver` also decides
approvals and works cases, `admin` can do everything. A fresh install has no users; the bootstrap token in
`data/api.token` acts as admin until the first user is created, and stops working from then on. People sign in with a
password (12 characters or more, stored as scrypt) and get a 12-hour session; repeated failures are throttled.

## Taint

Model output is untrusted, so the engine tracks where it flows. An `ai` step's output is **tainted**, even when it
failed validation. Taint follows data and control: any step whose inputs **or `when` condition** read a tainted value
is tainted too, whatever its outcome, and a variable set from tainted data stays tainted until it is reassigned from
clean data. Items of a `foreach` over tainted data are tainted. An `http`, `action` or `run_workflow` step, or an
`agent` step that has read tools, that reads any tainted
value runs only if an approval step **after** the tainted step has been approved in this run; otherwise it fails with
`tainted_input_requires_approval`. Details in the [Security model](security-model.md).

## Cases

A `case` step opens a case: title, severity, `open` status, tags, and links to the event and run that created it.
Each case gets an SLA deadline from its severity (critical 4 hours, high 24 hours, medium 3 days, low 7 days); a case
still unresolved at its deadline is marked breached. Through the API a case can be assigned, moved through
`open`, `triage`, `in_progress`, `resolved` and `closed`, commented on, linked to other cases, merged into another
case, and given **evidence**: a stored event pinned by its SHA-256, so the case proves which raw bytes it refers to.
Every change is an append-only timeline row and an audit entry.

**Grouping repeats.** A `case` step with `"correlate": {"key": "{{ event.body.user }}", "window_s": 3600}` first looks
for a case with the same key that the same workflow opened within the window (60 seconds to 30 days, 1 day when not
set, counted from when that case was opened) and that is still `open`, `triage` or `in_progress`. If there is one, no
new case opens: the new event is pinned to it as evidence, the run is linked, and its severity can be raised (which
can bring its deadline closer) but is never lowered. The case keeps its title and tags. A key that is blank or comes
from a missing field groups nothing, and one workflow's keys never match another's.

### Re-runs and cases

When a failed run is [requeued](api.md#post-apidead-lettersidrequeue), a `case` step in the new run first looks for a
case that an earlier try of that same run opened, on the same event, with the same title, that is still `open`, `triage`
or `in_progress`. If there is one, the run joins it instead of opening a second one: the case's severity can be raised,
never lowered, and its timeline gets `rerun_joined`. The step's output says `"rejoined": true` and not `correlated`, on
purpose: a later step that notifies only for a new case still runs, because the failed try may have told nobody. A case
that a person resolved is not reopened (the new run opens another). A replay or a second delivery of an event is not a
requeue and is treated as before. Joining does not show that anything was done. Proof: `server/engine/requeue_case.test.ts`.

## Secrets

Named values (`POST /api/secrets`) sealed with AES-256-GCM under the master key (`SANTO_KEY`, or `data/master.key`
created on first run). Workflows reference them as `{{ secrets.NAME }}` inside `http` steps only; packs inject their
own declared secrets. The API lists names, never values. Each use is audited (`secret.used`, never the value). The
vault underneath also supports versioned rotation with a grace window and re-sealing under a new master key; those are
not in the admin API.

**Limit who may use a secret.** A new secret can be used by every workflow, poll source and pack, and the
[posture check](api.md#get-apiposture) reports that as `secrets.unscoped`. An admin can name the ones that may use it,
with [`POST /api/secrets/:id/scopes`](api.md#post-apisecretsidscopes) while the service runs, or with
`server/security/scopesecret.ts` while it is stopped (`docs/security/OPERATIONS.md`, 4c; setting or clearing a limit
that way is refused while the server runs on that data). List everything that uses the
secret: a use the list does not cover fails with `out_of_scope`, audited as `secret.denied`. A pack action in a workflow
is let through when either the pack or that workflow is listed, so a listed workflow may use the secret through a pack
you left out. A workflow added later is not on the list until you add it. In the console, each secret in Settings has a **Limit…** button for admins, which
names what a choice would break. The Settings list says what each saved limit is, and the dialog opens with it ticked.
Saving replaces the limit with what is ticked; a workflow or poll source in it that no longer exists is named, and saving
drops it. **Remove the limit** lets anything use the secret again. A run that a limit stopped says so, on its run page
and in its [explanation](api.md#get-apirunsidexplain). This console behaviour is taken from the source
(`web/src/81_secret_limits.js`) and from the experience lane's browser walk (`web/e2e/limits_memory.mjs`), which the
documentation lane has not run.

## The audit chain

Every security-relevant action appends an audit entry: who (`ingress`, `engine`, `operator`, `human:<name>`), what
(`event.received`, `hook.rejected`, `run.queued`, `step`, `approval.approved`, ...), when, and data. Each entry's hash
is SHA-256 over the previous entry's hash and its own content, so changing, reordering or removing an entry from
inside the chain breaks it. `GET /api/audit/verify` recomputes the chain and returns the first broken sequence number.
A chain that was cut off at the end, or rewritten whole, is still consistent with itself:
[`GET /api/audit/export`](api.md#get-apiauditexport) gives a signed export with an offline verifier, so keep exports or
the chain head somewhere else ([Proving what ran](receipts.md)). The console's **Audit chain** screen can download
the export too.

## AI providers

With `ANTHROPIC_API_KEY` set, `ai` steps call the Anthropic Messages API (`SANTO_MODEL` picks the model).
Without it (and with no local model), the offline analyst (`offline-heuristic`) answers with a deterministic JSON
triage from named text and field rules: `summary`, `severity` (low, medium or high), `verdict`, the `rules` that fired,
indicators extracted with regular expressions, `suggested_actions` and a `confidence` that depends on what fired (0.3
when nothing did). It is not a language model and needs no key and no network.

**Daily budgets.** Two optional caps in US dollars, each counted over the current UTC day from the recorded AI calls, so
restarting does not reset them:

- `SANTO_AI_DAILY_BUDGET_USD` caps the Anthropic route. Once reached, the route is skipped until midnight UTC and the
  offline analyst answers. With `ANTHROPIC_API_KEY` set, a value that is not a number of 0 or more stops SANTO
  from starting.
- `budget_usd_per_day` on an `ai` or `agent` step caps that workflow: the spend counted is all of the workflow's AI calls
  today. Once it reaches the step's value, that step uses the offline analyst, other workflows are not affected, and the
  audit records `ai.workflow_budget_reached`. Saving a workflow with any other kind of value is refused.

A cap is checked before each call, so the call that crosses it can overshoot by its own cost.

### A model on your own network (LABASE)

SANTO can try an OpenAI-compatible server on your own network, such as LM Studio on a second machine, before any
other provider. A second route, **VERDE**, does the same for a server on this machine (loopback only). The order is
LABASE, then VERDE, then the rest, with one exception: when both are on, the `ai` and `agent` steps of workflows (triage)
try VERDE first, then LABASE. [Bulk jobs](#a-model-on-your-own-network-labase) and the other model calls keep LABASE
first. Both are off by default. To turn LABASE on, set `SANTO_LABASE_CONFIG`
(`SANTO_VERDE_CONFIG` for VERDE) to the path of a JSON file:

```json
{ "enabled": true, "host": "192.168.0.10", "port": 1234, "model": "your-model-name" }
```

`timeout_ms` (default 120000), `max_tokens` (default 4096) and `base_url` (default `http://<host>:<port>/v1`) are
optional. `host`, and the host in `base_url`, must be `localhost` or a loopback, private IPv4 or unique-local IPv6
address, and both must name the same machine. Other names (including `*.local`) and link-local addresses are refused,
and redirects are not followed. VERDE is held to a stricter rule: `localhost` or a loopback address only. No route is added unless `enabled` is literally `true`. If both configs name the same
server, LABASE is not used.

**API tokens** come only from the environment: `SANTO_LABASE_TOKEN` and `SANTO_VERDE_TOKEN`. A config file that holds a
credential is refused, each token goes only to its own server, and it is masked in whatever the server sends back.
Under `npm start`, a set token variable also stands in for an unset config variable: the matching file in `Tools/`
(`santo_labase.json` or `santo_verde.json`) is then used, and events go to the server it names if it is enabled.
Without the token variable those files are ignored. Setting a `SANTO_*_CONFIG` variable to an empty string turns
that server off. Tenants do not use the `Tools/` files; only an explicit config variable reaches them. At start the
`AI` line lists the order your event text can travel.

**A failed local call does not stay local if you have also set `ANTHROPIC_API_KEY`.** Providers are tried in order:
LABASE, VERDE (each only if enabled; VERDE first for workflow AI steps), then Anthropic (only with a key), then the offline analyst. So when they are down, slow or returns an unusable
reply, the same request goes to the hosted provider. To keep AI calls off hosted services, leave the key unset: the
only fallback is then the offline analyst.

**Plain HTTP is not private on a shared network.** The default address is `http://`, so for a server on another
machine the API token and the event text sent to it can be read by anyone who can watch that network. Put TLS or an
encrypted tunnel in front of it and use that address, or accept this on a network you trust. The
[posture check](guardrails.md#the-posture-check) reports this as `models.cleartext_network`, and reports
`models.hosted_fallback` when a hosted key sits behind a local model.

If the file is missing or refused, SANTO still starts. It prints a warning that says whether AI now goes to the
hosted provider or stays offline, and audits `ai.labase_refused`.

To check the setup, run the doctor. It reports each step (config, reach, model, one tiny completion) and exits 0 only if
all pass. Its test prompt contains no event data.

```sh
node --disable-warning=ExperimentalWarning scripts/labase.ts doctor labase path/to/labase.json
```

**Bulk jobs.** For batch work outside the app, `evals/bulk.ts` runs a file of jobs on the local models only, LABASE
first and VERDE for what it does not answer. It never uses a hosted or offline stand-in: a job no local model answers
is reported as not done, and after 3 such jobs in a row it stops.

```
node --disable-warning=ExperimentalWarning evals/bulk.ts jobs.jsonl [--out <directory>]
```

Each line of `jobs.jsonl` is `{"id","system","prompt","event"?,"redact"?}`. The prompt is pseudonymized before it is sent
(the `system` text is not), and placeholders stay in the replies. `"redact": false` sends a prompt as written: use it only
for jobs that hold no event data. `results.jsonl`
holds every reply, marked untrusted; for a job with an `event`, it also says whether a person must look (a `benign`
stands only when the offline rules read that event as routine). `ran.jsonl` records what ran where, with no prompt,
reply or token. The default directory is under `Saved/bulk/`. Exit status is 0 when every job was done, 1 when some
were not, 2 for bad input.
