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
[pack notes](../../packs/README.md#rollback-which-actions-can-be-reversed). In short: Cloudflare `block_ip`, CrowdStrike
`contain_host`, Defender `isolate`, Okta `suspend_user` and SentinelOne `disconnect_agent`. Two things to check before
you roll back:

- **Other actions are skipped without a message.** Disabled directory accounts, disabled cloud keys, revoked sessions,
  list changes and sent messages stay as they are. AWS access keys are left out on purpose, so that undoing a repeat
  alert cannot switch a leaked key back on.
- **A rollback reverses the request, not the change.** The target's state is not read first: a host that was already
  contained before the run can be released by rolling the run back. Cloudflare differs, because it deletes the rule
  that this call created.
- **`done` means the service accepted the reverse call.** An undo is marked `done` when the call does not fail; the
  rollback does not read the reply body. CrowdStrike, for one, can answer `202` and list errors in the body, according
  to its public documentation. Check the target itself before you treat a rollback as complete.

These pairs are tested against a local mock, not against the vendors' services.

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
