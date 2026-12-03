# Guardrails: a cap on actions, undo, and a posture check

Approval decides whether an action may start. These three decide how far a mistake can go, how to take it back, and
whether the install itself is set up safely:

1. **An action cap** (`limits.max_actions_per_hour`): a runaway workflow stops itself.
2. **Undo and rollback**: a pack action can name the action that reverses it; one call rolls a run back.
3. **The posture check**: a ranked list of what is weak in this install, each with the fix.

`docs/guide/docs.test.ts` loads the pack and workflow below, runs them against a mock service, and checks the
requests the service received and every status code quoted here.

## A pack whose action can be undone

Save as `packs/edr_demo.json`. `isolate` declares `undo`: another action of the same pack, with an input templated
from what was sent (`input`) and what came back (`response`, `output`).

```json
{
  "id": "edr_demo",
  "name": "EDR (example)",
  "version": "1.0.0",
  "vendor": "Example",
  "category": "edr",
  "verified": false,
  "description": "Isolate a host, and release it.",
  "egress_hosts": ["edr.example.com"],
  "config": { "base_url": "https://edr.example.com" },
  "actions": {
    "isolate": {
      "title": "Isolate a host",
      "input_schema": { "type": "object", "additionalProperties": false, "required": ["host"],
                        "properties": { "host": { "type": "string", "minLength": 1, "maxLength": 100 } } },
      "http": { "method": "POST", "url": "{{ config.base_url }}/isolate/{{ input.host }}" },
      "output": { "containment_id": "{{ response.body.containment_id }}" },
      "undo": { "action": "release", "input": { "host": "{{ input.host }}", "ticket": "{{ response.body.containment_id }}" } }
    },
    "release": {
      "title": "Release a host",
      "input_schema": { "type": "object", "additionalProperties": false, "required": ["host", "ticket"],
                        "properties": { "host": { "type": "string", "maxLength": 100 }, "ticket": { "type": "string", "maxLength": 100 } } },
      "http": { "method": "POST", "url": "{{ config.base_url }}/release/{{ input.host }}", "body": { "ticket": "{{ input.ticket }}" } }
    }
  }
}
```

The pack is refused when it loads if `undo.action` is missing, is the action itself, or is an action that has an undo
of its own (no chains), or if the undo input reads a secret (secrets exist only inside `http`).

## A workflow with a cap

```json
{
  "id": "contain-hosts",
  "name": "Isolate every host in the alert",
  "trigger": { "hook": "*" },
  "limits": { "max_actions_per_hour": 3 },
  "steps": [
    { "id": "each", "type": "foreach", "items": "{{ event.body.hosts }}",
      "do": { "type": "action", "action": "edr_demo.isolate", "input": { "host": "{{ item }}" } } }
  ]
}
```

`max_actions_per_hour` (a whole number from 1 to 1,000,000) counts the real side effects this workflow performs in a
sliding hour: `http` steps and pack actions, including the ones inside `foreach` and an agent's tool calls. Dry runs
and simulations never count.

For an alert listing hosts `a` and `b`, the run succeeds and the service receives two isolate requests. A second
alert listing `c` and `d` is allowed one more action: `c` is isolated, then the next step **fails with
`breaker_tripped`** and the run waits in the dead-letter queue for a person (`GET /api/dead-letters`, then requeue it).
The service has received exactly 3 requests, never 4. SANTO audits `workflow.breaker_tripped` once per window,
not once per refusal. An hour after the oldest counted action the window has slid and the workflow can act again.
Raising the cap is an audited workflow edit.

## Rolling a run back

Every real call of an action that has an `undo` records a compensation: the undo action and its input, resolved at
that moment from the original request and reply. A dry run records nothing. List them:

```http
GET /api/runs/<run>/compensations
```

For the first run above the service replied `{"containment_id":"c-a"}` to `a`, so the recorded undo for `a` is
`edr_demo.release` with `{"host":"a","ticket":"c-a"}`. To undo:

```http
POST /api/runs/<run>/rollback
{"note": "false positive: VPN egress"}
```

- It needs `approvals.decide`, and a **note**: without one the answer is `409 note_required: say why this run is being
  rolled back`. Un-containing something is a decision somebody will ask about later.
- The run must have ended (`succeeded`, `failed` or `rejected`); an active run is `409`.
- Undos run **newest first**, through the same pack path as the original (schema, egress allowlist, masking). If
  one fails the rest stay `pending` and the answer is `409` with the per-undo `results`; call again to resume from the
  failure. Each undo runs once: a second rollback after success is `409 nothing to roll back`.
- Separation of duties applies as for approvals: a workflow with `separation_of_duties` cannot be rolled back by the
  person who triggered it.
- A rollback works even after the breaker has tripped, and an undo records nothing new to undo.
- Audit: `run.rollback_started`, then `compensation.done` or `compensation.failed` for each undo.

### Which shipped pack actions can be undone

The list, with the exact reverse call for each, is in the
[pack notes](../../packs/README.md#rollback-which-actions-can-be-reversed). In short: Active Directory `disable_account`, Cloudflare `block_ip`, Cortex XDR `isolate_endpoint`, CrowdStrike
`contain_host`, Defender `isolate`, FortiGate `create_address` and `add_group_member`, Okta `suspend_user`, SentinelOne `disconnect_agent` and `quarantine_threat`, and Zscaler `block_urls` and `add_category_urls`. Two things to check before
you roll back:

- **Other actions stay as they are, and are named.** Disabled directory accounts, disabled cloud keys, revoked sessions,
  list changes and sent messages are not reversed. The run (`GET /api/runs/<run>`) and the rollback reply list them in
  `not_undone`, as `{"step_id","action","times"}`: pack actions with no `undo` that are not read-only, and `http` steps
  with a method other than `GET` or `HEAD` (shown as the method and host), where the service answered with success. A
  success status is not proof: a call whose reply did not meet the pack's rule is listed too. The console then says
  "changed or may have changed" (1c39e23; read from the commit); the API entry does not say which these are. Up to
  50 entries. It is not a full list of effects: cases, table writes, child runs and a request that failed or timed out
  after it was sent are not in it, and runs from before this was recorded show nothing. AWS access keys are left out on purpose, so that undoing a repeat
  alert cannot switch a leaked key back on.
- **A rollback reverses the request, not the change.** The target's state is not read first: a host that was already
  contained before the run can be released by rolling the run back. Cloudflare differs, because it deletes the rule
  that this call created.
- **`done` does not prove the target changed.** A service can answer with a success status and refuse inside the reply.
  A pack can say how to read that answer with `accepted_when` on the reverse action
  ([writing a pack](packs.md#undo-and-acceptance)); when it is not true, the undo is recorded `failed` with
  `undo_not_accepted` and can be retried. Where the pack has no such rule, an undo is marked `done` when the call does
  not fail, and the reply body is not read. Shipped undo actions with the rule include: CrowdStrike `lift_containment` (no
  errors, and at least as many devices listed as were asked for), SentinelOne `connect_agent` (at least as many agents
  affected as were asked for), Cloudflare `delete_rule` (`success` is true) and Defender `unisolate` (the reply's status
  is `Pending`, `InProgress` or `Succeeded`, so it shows the request was taken, not that the machine is released). So an undo of two hosts whose reply
  confirms one is `failed` and can be retried (judged against replies written for our own tests only). The rules compare
  counts, not which hosts. How the real service counts a host already in the wanted state is not verified, so such an
  undo may read as `failed`. The Okta undo is judged by the status code only. The same kind of rule is
  read on the first, forward call too: see [undo and acceptance](packs.md#undo-and-acceptance). The
  [pack notes](../../packs/README.md#rollback-which-actions-can-be-reversed) have the details. Check the target itself
  before you treat a rollback as complete.

CrowdStrike pack: **built from public docs, not tested against CrowdStrike.** All of these pairs are tested against
local mocks, not against the vendors' services.

### When two runs did the same thing

Two alerts about one host can each contain it. Rolling back the first would release a host the second still counts on.
When a run's open undo shares a target with an open undo of another run, the rollback is refused with `409`, an `error`
that starts `shared_with_other_run:` and names the other runs, and a `shared` list of `{"seq","undo","run"}`. Nothing is
sent, and the refusal is audited as `rollback.refused`. To go ahead anyway, send `{"note": "...", "shared_ok": true}`.
`GET /api/runs/<run>/compensations` shows the same thing before you try, as `shared_with` on each row; the console's
rollback dialog names those runs and requires a ticked box.

Two undos share a target when they are the same undo action, every input field that is not a list is exactly equal,
and each list field has at least one member in common. So the same hosts in another order, or one host out of a longer
list, are refused. The comparison is of the inputs as written (read from the code): the same thing named two ways, such
as a name in one run and an id in the other, does not match, and neither do two undos that differ in any other field.
An undo keyed on a per-call id from the service never matches. So no warning does not prove that no other run depends on
the target: check the other runs yourself.

## The posture check

```http
GET /api/posture
```

Admin only (`users.manage`). It reads this install (database, environment, data directory) and answers
`{"ok", "findings", "checked", "skipped"}`. Each finding has a `severity` (`critical`, `high`, `medium`, `low`), a
`title`, the `detail`, the exact `fix`, and the `threat` it maps to. It is read-only and deterministic: no network
and no model. `ok` is false when any finding is `critical` or `high`.

A brand-new install, before any user exists, reports `users.none`: the bootstrap token is still the only credential.
[Users and roles](users.md) is the fix.

The same check runs from a shell, without the server:

```sh
node --disable-warning=ExperimentalWarning server/security/posture.ts data
```

Exit code `0` means no `critical` or `high` finding, `1` at least one, `2` that the install could not be read.
