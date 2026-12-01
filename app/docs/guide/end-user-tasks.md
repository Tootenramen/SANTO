# Ask the person who did it: end-user tasks and hook forms

Some alerts are answered fastest by the one person who knows: "was this sign-in you?". SANTO can send that
person a link, wait for their answer, and carry on. This page shows the two pieces:

1. **`ask` + `wait {task}`**: a workflow asks an end user a typed question and resumes with the answer.
2. **Hook forms**: a hook publishes a page (`/form/<hook>`) whose fields are also the hook's input contract.

`docs/guide/docs.test.ts` runs the workflow below against a mock notifier, opens the link the way a browser would,
answers it, and checks every status code and field this page quotes.

## The workflow

```json
{
  "id": "was-this-you",
  "name": "Ask the user about a sign-in",
  "trigger": { "hook": "*" },
  "steps": [
    { "id": "ask", "type": "ask", "title": "Did you sign in from {{ event.body.city }}?",
      "message": "We saw a sign-in for {{ event.body.user }}.", "ttl_s": 3600,
      "remind": { "after_s": 600, "step": { "type": "http", "method": "POST", "url": "{{TARGET}}/remind",
                                           "body": { "text": "Still waiting for your answer: {{ steps.ask.output.url }}" } } },
      "form": { "type": "object", "required": ["was_me"],
                "properties": { "was_me": { "type": "boolean", "title": "Was this you?" },
                                "where": { "type": "string", "maxLength": 80 } } } },
    { "id": "notify", "type": "http", "method": "POST", "url": "{{TARGET}}/notify",
      "body": { "text": "Please answer: {{ steps.ask.output.url }}" } },
    { "id": "answer", "type": "wait", "task": "{{ steps.ask.output.task_id }}" },
    { "id": "act", "type": "log", "when": "steps.answer.output.answered",
      "message": "user said was_me={{ steps.answer.output.answer.was_me }}" }
  ]
}
```

- **`ask`** creates a task and outputs `task_id` and `url`. It sends nothing itself: delivering the link is an
  ordinary step (`notify` here: an `http` step to a chat or SMS service, or a pack action).
- **`wait`** with `task` (instead of `seconds`) parks the run as `waiting_timer` until the task is answered,
  cancelled, or reaches its `ttl_s`. Its output is `{"answered": true, "answer": {...}}`, or
  `{"answered": false, "expired": true}` when nobody answered in time, so a workflow can always decide what silence
  means.
- **`remind`** sends one reminder if the task is still open `after_s` seconds (at least 60) after it was asked, through
  the `http` or `action` step you declare in it. That step runs in the run's own context, so it can use
  `steps.ask.output.url`; the run is not touched, and a task answered or cancelled before then sends nothing.
- **`form`** is a closed object schema (the same subset a pack's `input_schema` uses). `wait` and `seconds` are
  mutually exclusive: a step has one or the other.

## The link is a capability

The notifier receives text like `Please answer: http://<ingress>/task/tsk_<16 hex>#t=<token>`. The token sits in the
URL fragment, so browsers never send it to a server in a request line, a proxy log or a `Referer`.

- The records SANTO keeps (step input and output, audit, the task row) hold the link with the token masked
  (`#t=***`) and the SHA-256 of the token, never the token. The mask also catches the token when a step percent- or
  form-encodes it (an SMS body, say).
- `GET /task/<id>` returns a fixed shell with no data in it, under a strict Content-Security-Policy and
  `Referrer-Policy: no-referrer`. The page then POSTs the token to `/task/<id>/view` and draws the question with
  `textContent`, so a title like `<img onerror=...>` is shown as text. A wrong token gets `404` and reveals nothing;
  a body that is not JSON gets `415`, so a cross-site form cannot post.
- An answer is checked against the form's schema: a wrong type or an unknown field is `422` with the list of
  errors and the task stays open. A valid answer is `200`, **once**: answering again is `404`.
- Repeated wrong tokens from one address are cut off with `429` (`too_many_failures`, retry after 60 s).
- **A very large whole number is not rounded** (bc5b181). Past 9007199254740991 either way, the task page sends the
  digits as typed. An `integer` or `number` field refuses them with `422`, and a `string` field keeps them exactly, so
  make an id field a `string`. A hook form's public page uses the same script. A number typed with only zeros after the
  point is treated as the whole number, without the `.0` (7ed8074). Any other number typed with a decimal point, and one
  typed with an exponent, is still read as an ordinary number and can lose digits. Proof:
  `server/hooks/typed_numbers.test.ts`, `server/hooks/long_decimal.test.ts` (they run the page's number function on its
  own; the page was not run in a browser).
- An answer is not an approval. It resumes the run, and the audit records `task.answered` by `external`, never
  `approval.*`. If the answer feeds an action, either `ask` it with `"taint": true` (the answer is then untrusted
  like AI output and the next side effect needs a console approval: `tainted_input_requires_approval` otherwise)
  or put an `approval` step in front of the action yourself.
- An operator can list a run's tasks (`GET /api/runs/:id/tasks`, no tokens) and cancel an open one
  (`POST /api/tasks/:id/cancel`): the link dies and the waiting run continues with `{"answered": false, "cancelled": true}`.
- In the console, **Approvals** also lists who else is being waited on. Each of those tasks can be opened there, or its
  link withdrawn after a confirmation. The list shows no link or token.
- The console's workflow builder offers the `ask` step and `wait` for a task, and a hook's page has a form editor, so
  neither needs JSON typed by hand. (The console's browser check covers both; the documentation lane has not run it.)

### Ready-made templates that use `ask`

- `impossible-travel-ask`: asks the user "was this you?" before paging anyone. A yes closes the case quietly; a no or
  silence opens a case and, after a human approves, revokes every session.
- `offboarding-manager-handover`: the departing person's manager names who gets the files. The answer is asked with
  `"taint": true`, so nothing is sent until IT approves with the answer in front of them; no answer means the manager
  receives the files, if the event names one. If the event has no `user_id`, or no manager where the files would go to
  the manager, no files are transferred (8f0603d).
- `access-request-requester-check`: when someone requests a role whose text holds `admin`, or a character that is not
  plain unaccented text (see below), the named requester is asked whether the
  request is theirs before any reviewer is involved (`"taint": true`). A no, or silence, opens a high-severity case and
  nothing is granted. A yes still has to pass a human approval. Other roles skip the question and go straight to that
  approval. A request whose requester, resource or role is missing or is not one piece of text (a list, an object or a
  number) is not put to anyone and grants nothing; a case says so (8f0603d, 8e92076). A role with an accented or
  foreign letter, an invisible character or a control character is checked like an admin one, because it can look like
  another, so a real role spelled that way is checked too (e9e8f96). **A powerful role with another name, such as
  `owner` or `root`, still skips the question:** name your own in the workflow's first step, `role_check`.

All three are listed with their ATT&CK technique and required secrets in [the template catalog](templates-catalog.md).

### Links behind a tunnel or proxy

Task links are built from the public ingress address. By default that is the address SANTO listens on; when
ingress sits behind a tunnel or reverse proxy, set the public base before starting:

```sh
SANTO_PUBLIC_URL=https://hooks.example.com npm start
```

and links become `https://hooks.example.com/task/tsk_...#t=...`. The variable wins over the listening address.
(The test starts the app with this base and checks the exact prefix.)

## Hook forms

A form turns a hook into a small public page. Only a hook with `auth: "none"` or `"bearer"` can have one; a
signed (HMAC) hook is for machines and `setHookForm` refuses it.

The schema is the hook's **input contract** as well as the page: a delivery that does not match is refused with
`422 {"error":"invalid","errors":[...]}` (a body that is not JSON gets `body must be JSON`) and **stores nothing**, and unknown fields are
refused even if the author's schema says `additionalProperties: true`. Removing the form lifts the contract: the hook stays on and accepts any body again, from anyone if it has no
authentication. To stop it accepting anything, disable the hook.

| Request | Public hook (`auth: none`) | Bearer hook |
|---|---|---|
| `GET /form/<hook>` | the page shell, no data | the page shell, no data |
| `POST /form/<hook>/view` | the title and form | `404` without `Authorization: Bearer <key>`, the form with it |
| `POST /hook/<hook>` with a valid body | `202` | `202` with the bearer header |
| `POST /hook/<hook>` with a body the schema refuses | `422`, nothing stored | `422`, nothing stored |

For a bearer hook, hand out a link whose fragment holds the key, `/form/<hook>#k=<key>`: the page reads the key
from the fragment and sends it as `Authorization`, and the key never reaches a server log.

Attach a form with `PATCH /api/hooks/<hook>` and `{"form": {"title": "...", "description": "...", "schema": {...}}}`
(`"form": null` removes it), as in [the API reference](api.md#patch-apihooksid). The title and description are shown
as text, never as HTML.
