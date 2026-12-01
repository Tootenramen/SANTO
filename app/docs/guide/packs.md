# Writing a pack

A pack teaches SANTO to talk to one service. It is a JSON file in `packs/`: data, never code. This page builds a
pack for a made-up ticketing service, calls it from a workflow, and shows the exact request it sends.

`docs/guide/docs.test.ts` loads the pack below from this page, points it at a local mock service, runs the workflow
below, and checks that the mock received exactly the request shown at the end. If the page and the code disagree,
the test fails.

## The pack

Save as `packs/acme_tickets.json`:

```json
{
  "id": "acme_tickets",
  "name": "Acme Tickets",
  "version": "1.0.0",
  "vendor": "Acme (example)",
  "category": "ticketing",
  "verified": false,
  "description": "Open a ticket in the Acme service.",
  "secrets": ["ACME_TOKEN"],
  "egress_hosts": ["api.acme.example"],
  "config": { "base_url": "https://api.acme.example" },
  "actions": {
    "create_ticket": {
      "title": "Create a ticket",
      "input_schema": {
        "type": "object",
        "additionalProperties": false,
        "required": ["title", "severity"],
        "properties": {
          "title": { "type": "string", "minLength": 1, "maxLength": 200 },
          "severity": { "type": "string", "enum": ["low", "medium", "high", "critical"] }
        }
      },
      "http": {
        "method": "POST",
        "url": "{{ config.base_url }}/v1/tickets",
        "headers": { "authorization": "Bearer {{ secrets.ACME_TOKEN }}" },
        "body": { "title": "{{ input.title }}", "priority": "{{ input.severity }}" }
      },
      "output": { "ticket_id": "{{ response.body.id }}" }
    }
  }
}
```

What each part does:

- **`id`** (`[a-z0-9_]`, up to 40) names the pack; workflows call `acme_tickets.create_ticket`.
- **`secrets`** lists the only secret names the pack's templates may read. Set the value once with
  `POST /api/secrets {"name":"ACME_TOKEN","value":"..."}`; a template that reads an undeclared secret is refused when
  the pack loads.
- **`egress_hosts`** lists the only hosts the pack may reach, on every redirect hop. Private and metadata addresses
  stay blocked whatever this says.
- **`config`** holds defaults an operator may override per install (`PUT /api/packs/acme_tickets/config`), for example
  a different `base_url`, or a narrower or different host list in `egress_hosts`.
- **`input_schema`** is a closed subset of JSON Schema (`type`, `enum`, `const`, `minLength`/`maxLength`,
  `minimum`/`maximum`, `properties`, `required`, `additionalProperties`, `items`, `minItems`/`maxItems`, and `format`
  `email`/`uri`/`ipv4`/`hostname`). Unknown keywords are refused, so a typo cannot silently disable a check. Input that
  does not match fails the step before anything is sent. A string field with `minLength` 1 or more also refuses blank
  text, only spaces, control or zero-width characters, in actions, agent tool calls and rollbacks (cd927fe); give every
  field that names a target a `minLength`, since a field without one may be blank. This is checked when the action runs,
  so an approval before it can still be asked. An `integer` field refuses a whole number too large to hold exactly
  (c89bb5f). Proof: `server/engine/blank_input.test.ts`.
- **`http`** is the request template. It sees only `input` (already validated), `config` and its declared
  `secrets`: never the event or other steps. Values placed into the URL are percent-encoded (except `config.*`), so
  input like `../admin` stays one piece of the path. A value that would leave a path segment empty, `.` or `..` is
  refused and nothing is sent ([URL values](concepts.md#url-values)).
- **`escape`** marks input fields that are a chat message, for example `{"content": "slack"}` or `{"text": "any"}`, so
  quoted event text cannot ping a channel or hide a link ([what is escaped](concepts.md#packs)). A name that is not an
  `input_schema` property, or an unknown format, makes the pack invalid.
- **`clip`** lists display-text input fields, for example `["summary"]`, that the engine cuts to their `maxLength`
  (ending them with `…`) instead of refusing the step, so a long file path in a title does not stop a page or a ticket.
  The cut comes after escaping and before an approval is asked for, so the card shows what will be sent; the step's
  record lists what was cut in `clipped`. A cut that would leave `@channel`, `@all`, `@here` or `@everyone` at the end
  drops it. The pack does not load if a listed field is not a string with a `maxLength` of 2 or more, has a `format`,
  `enum` or `const`, or is used in the web address. The engine cannot tell that a free-text field holds an id: list only
  text a person reads. Shipped packs list their titles, notes and message bodies, including the text of an email or an
  SMS, so the end of a long one is not sent. Fields not listed are still refused when too long, and `http` steps have no cut.
  The approval's preview item lists them too. The console's run page and its dry-run results say which fields were cut.
  A `foreach` or `parallel` step's record lists the first 20 of its calls that were cut.
  (The console part is read from the commit, 732e378; the documentation lane has not run it in a browser.)
  Proof: `server/packs/clip.test.ts`.
- **`output`** shapes what the workflow gets back as `steps.<id>.output`; it sees `response`, `input` and `config`.
- **`requires_approval: true`** on an action makes every workflow that calls it put an approval step before it.
- **`verified`** stays `false` until the pack has been tested against the real service with a real credential.

### Undo and acceptance

An action may name `undo`, the action of the same pack that reverses it; see
[guardrails](guardrails.md#a-pack-whose-action-can-be-undone).

Any action may also name **`accepted_when`**: an expression over `output` (that action's shaped `output`) and `input`
(what it was asked to do) that must be exactly `true` for the service to count as having accepted the change. Use it
where the service can answer with a success status and still say no, for example
`"accepted_when": "len(output.errors) == 0 && len(output.resources) > 0"`. A rule that cannot be evaluated accepts
nothing. What a refusal does depends on the call:

- **As an undo, during a rollback:** the undo is recorded `failed` with `undo_not_accepted` and can be tried again.
- **Any other call:** the step does **not** fail, because the change may have happened. It keeps its output and its undo,
  the step's record says `confirmed: false`, and the audit gets `action.unconfirmed`. A `foreach` or `parallel` step lists
  its unconfirmed calls in its record's `requests` (the first 20; the audit has every one). A step that fails partway
  keeps that list too, with `partway: true` (a63bea3). The run itself is marked
  [`unconfirmed`](api.md#get-apiruns). A person who has looked in the other system can
  [record that](api.md#post-apirunsidchecked); the mark stays. On the run page, a failed loop or parallel step says that calls may have gone out
  that are not all listed (134f5b5, a63bea3; read from the commits).
  The console's run page marks a step with an unconfirmed call, or an agent step's call, "not confirmed" (the console
  part was read from its source for loops).
  A workflow that must react still has to test the reply in a later step. A dry run checks nothing.

A pack whose `accepted_when` is not a valid expression, or reads a secret, is refused when it loads.

After adding or changing a file, `POST /api/packs/reload` (admin) loads it; `GET /api/packs` shows what loaded and,
under `errors`, every file that was refused and why. Each loaded pack is identified by the SHA-256 of its file in
the audit log and in every step that uses it.

## Signed and unsigned packs

A pack may carry a detached Ed25519 signature beside it, `<file>.json.sig`. What loads:

- **No signature:** the pack loads. Set `SANTO_ALLOW_UNSIGNED_PACKS=0` to refuse unsigned packs.
- **A signature:** it must verify against a publisher key you listed in `pack_trust.json` in the data directory
  (`{"publishers": {"<name>": ["<public key, base64url>"]}}`, read at start). The first trusted load pins that key to
  the pack id. An unknown publisher, a signature that does not match the file, or a different key from the pinned one
  refuses the pack, whatever the setting above says. After a real key rotation an admin
  [re-pins it](api.md#post-apipacksidrepin).

A signature says which key signed the file, not that the pack is safe or works: read its hosts, secrets and actions.
The code can create keys and signatures (`server/security/packsign.ts`), but no signing command ships.
Proof: `server/security/packsign.test.ts`, `server/packs/provenance.test.ts`.

## Calling it from a workflow

The workflow triages the event with AI, asks a person, then opens the ticket with the AI's severity:

```json
{
  "id": "travel-to-ticket",
  "name": "Impossible travel opens a ticket",
  "trigger": { "hook": "*" },
  "steps": [
    { "id": "triage", "type": "ai", "instruction": "Triage this sign-in alert. Reply as JSON with summary, severity.",
      "input": "{{ event.body }}", "expect_keys": ["severity"] },
    { "id": "ask", "type": "approval", "message": "Open a {{ steps.triage.output.json.severity }} ticket for {{ event.body.user }}?" },
    { "id": "ticket", "type": "action", "action": "acme_tickets.create_ticket",
      "input": { "title": "{{ event.body.title }}", "severity": "{{ steps.triage.output.json.severity }}" } },
    { "id": "note", "type": "log", "message": "opened {{ steps.ticket.output.ticket_id }}" }
  ]
}
```

The `severity` comes from the model, so it is tainted: without the `ask` step before it, the `ticket` step would
fail with `tainted_input_requires_approval` and send nothing.

## What gets sent

For the event `{"title":"Impossible travel for bob","user":"bob"}`, the offline provider rates it `high` (it
mentions impossible travel). After the approval, the pack sends:

```http
POST /v1/tickets
authorization: Bearer <ACME_TOKEN>
content-type: application/json

{"title":"Impossible travel for bob","priority":"high"}
```

and, when the service answers `{"id":"T-42"}`, the `note` step logs `opened T-42`. In the run record the
`authorization` header appears as `Bearer ***`.
