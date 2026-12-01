# Quickstart: your first automation in 5 minutes

You will start SANTO, create a webhook listener, get a first answer with nothing built, then save a workflow that triages an event with AI, asks a human, and
opens a case, send it a signed event, approve the request, and verify the audit chain.

Every command on this page is executed by `docs/guide/docs.test.ts`, and every output shown is compared with what the
command really printed. Placeholders like `<hook-id>` stand for values that differ on every run, and `...` marks
fields left out to keep lines short. If this page lies, the test goes red.

You need Node 24 or newer, `curl`, and a POSIX shell (Git Bash on Windows works). No API key: with no
`ANTHROPIC_API_KEY` set (and no [local model](concepts.md#a-model-on-your-own-network-labase) token), an offline
heuristic provider does the triage.

## 1. Start the server

In the repository root, in its own terminal:

```sh server
npm start
```

It prints two addresses and an admin token. The **ingress** port (4781) is the universal webhook listener, the only
port you would ever expose. The **admin** port (4782) serves the API and the console, and only listens on loopback.

## 2. Talk to the admin API

In a second terminal, also in the repository root:

```sh
ADMIN=http://127.0.0.1:4782
INGRESS=http://127.0.0.1:4781
AUTH="authorization: Bearer $(cat data/api.token)"
curl -s "$ADMIN/api/health" -H "$AUTH"
```

```text
{"ok":true,"audit":true}
```

`audit: true` means the hash-chained audit log verified from its first entry to its last.

The token in `data/api.token` is a **bootstrap** admin: it works only until the first user account exists. For a
shared install, create an admin user with it, then sign in with `POST /api/login` (see the
[API reference](api.md#who-you-are)). For this walkthrough the bootstrap token is enough.

## 3. Create a hook

A hook is one listener URL with its own authentication. The default scheme signs each request with a shared secret.

```sh
HOOK_JSON=$(curl -s -X POST "$ADMIN/api/hooks" -H "$AUTH" -H "content-type: application/json" -d '{"name":"quickstart"}')
echo "$HOOK_JSON"
HOOK=$(node -p "JSON.parse(process.argv[1]).id" "$HOOK_JSON")
SECRET=$(node -p "JSON.parse(process.argv[1]).secret" "$HOOK_JSON")
```

```text
{"id":"<hook-id>","secret":"<secret>","url":"/hook/<hook-id>"}
```

The secret is shown **once**. SANTO stores it sealed (AES-256-GCM) and never returns it again; if you lose it,
rotate it with `POST /api/hooks/<hook-id>/rotate`.

## 4. The first answer, before you build anything

No workflow exists yet. Send an alert to the hook anyway, then read it back:

```sh
FIRST=$(node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" "$SECRET" '{"title":"winword.exe started encoded PowerShell","severity":"high","host":"FIN-LT-042","command_line":"powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand SQBFAFgA"}' | sed 's/^202 //')
echo "$FIRST"
EVENT=$(node -p "JSON.parse(process.argv[1]).event_id" "$FIRST")
curl -s "$ADMIN/api/events/$EVENT" -H "$AUTH" | node -p "const a = JSON.parse(require('fs').readFileSync(0,'utf8')).answer; JSON.stringify({title:a.title, verdict:a.verdict, severity:a.severity, complete:a.complete, source:a.source})"
```

```text
{"event_id":"<event-id>","runs":[],"duplicate":false}
{"title":"winword.exe started encoded PowerShell","verdict":"suspicious","severity":"high","complete":true,"source":"offline-rules"}
```

`"runs":[]` means nothing acted on it. The `answer` comes from fixed offline rules: no model, nothing leaves the
machine, and reading it changes nothing. It also lists `why`, what to check next and a plain-text `briefing`. It is a
first reading, not a finding: the rules only know what they know, and "routine" is not proof. In the console, open the
event to see the same answer.

The [watch briefing](api.md#get-apibriefing) says what came in over the last day and what to read first:

```sh
curl -s "$ADMIN/api/briefing" -H "$AUTH" | node -p "const b = JSON.parse(require('fs').readFileSync(0,'utf8')); JSON.stringify({received:b.received, read:b.read, without_a_workflow:b.without_a_workflow, needs_you:b.needs_you.map(i=>i.title)})"
```

```text
{"received":1,"read":1,"without_a_workflow":1,"needs_you":["winword.exe started encoded PowerShell"]}
```

To keep it as work, `POST /api/cases` with `{"event_id"}` opens a [case](api.md#post-apicases) from it. To have
something happen when events like it arrive, build a workflow.

## 5. Save a workflow

This workflow runs for every event on your hook. The `ai` step triages the event, the `approval` step pauses the run
until a person decides, and the `case` step opens a case using what the AI found.

```sh
curl -s -X POST "$ADMIN/api/workflows" -H "$AUTH" -H "content-type: application/json" --data-binary @- <<EOF
{
  "id": "quickstart-triage",
  "name": "Triage, ask, open a case",
  "trigger": { "hook": "$HOOK" },
  "steps": [
    { "id": "triage", "type": "ai",
      "instruction": "Triage this security event. Reply as JSON with summary, severity, indicators.",
      "input": "{{ event.body }}", "expect_keys": ["severity", "summary"] },
    { "id": "ask", "type": "approval",
      "message": "AI rates this {{ steps.triage.output.json.severity }}. Open a case for: {{ event.body.title }}?" },
    { "id": "open_case", "type": "case",
      "title": "{{ event.body.title }}", "severity": "{{ steps.triage.output.json.severity }}", "tags": ["quickstart"] }
  ]
}
EOF
```

```text
{"ok":true,"errors":[],"version":1...}
```

A workflow that does not validate is refused with `422` and a list of errors; nothing is saved.

## 6. Send an event

`scripts/send.ts` signs the body (`x-santo-signature: t=<unix>,v1=<hmac>`) and posts it, the way a real tool would.

```sh
node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" "$SECRET" '{"title":"Failed login burst for admin","source_ip":"203.0.113.7"}'
```

```text
202 {"event_id":"<event-id>","runs":["<run-id>"],"duplicate":false}
```

The listener stored the body raw and immutable, learned its shape, and started one run. Now try the same request
without a signature (`-` means "do not sign"):

```sh
node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" - '{"title":"forged"}'
```

```text
401 {"error":"unauthorized"}
```

A rejected request stores nothing and starts nothing. This one, a failed signature, is also written to the audit log
([not every refusal is](security-model.md#1-deny-by-default-at-the-door)).

## 7. Approve

The run is waiting for a person. List pending approvals:

```sh
sleep 1
APPROVALS=$(curl -s "$ADMIN/api/approvals" -H "$AUTH")
echo "$APPROVALS"
APPROVAL=$(node -p "JSON.parse(process.argv[1])[0].id" "$APPROVALS")
```

```text
[{"id":"<approval-id>","run_id":"<run-id>","step_idx":1,"message":"AI rates this medium. Open a case for: Failed login burst for admin?","status":"pending",...}]
```

The offline provider rated it `medium` because the event mentions a failed login. Approve it:

```sh
curl -s -X POST "$ADMIN/api/approvals/$APPROVAL" -H "$AUTH" -H "content-type: application/json" -d '{"decision":"approved","note":"looks right"}'
```

```text
{"ok":true}
```

The decision is recorded under the identity of the token that made it (here `bootstrap`), never a name you type.

## 8. See the result

```sh
sleep 1
curl -s "$ADMIN/api/runs" -H "$AUTH"
echo
curl -s "$ADMIN/api/cases" -H "$AUTH"
```

```text
[{"id":"<run-id>","workflow_id":"quickstart-triage","event_id":"<event-id>","status":"succeeded","error":null,...}]
[{"id":"<case-id>","title":"Failed login burst for admin","severity":"medium","status":"open","tags_json":"[\"quickstart\"]",...}]
```

## 9. Verify the audit chain

```sh
curl -s "$ADMIN/api/audit/verify" -H "$AUTH"
```

```text
{"ok":true,"count":<count>,"head":"<hash>"}
```

Every action above (hook created, workflow saved, event received, request rejected, run queued, each step, the
approval and your decision, the case) is an entry whose hash covers the one before it. Editing, deleting or
reordering any entry makes this return `"ok":false` with the sequence number where the chain breaks.

## What you just saw

- **One listener, any sender.** Hooks also accept GitHub, Slack, Stripe-style and bearer authentication, and any
  content type. See [Concepts](concepts.md).
- **AI is bounded.** The model saw the event with the IP address pseudonymized, inside an `<untrusted_data>` fence,
  and its answer is tainted: it could not have reached an outbound HTTP call without the approval you gave. See the
  [Security model](security-model.md).
- **Everything is auditable.** Every endpoint you called is listed in the [API reference](api.md).
- **Next:** replace the bootstrap token with real accounts and roles in [Users and roles](users.md), work the case
  you opened in [Working a case](cases.md), or connect a service with [Writing a pack](packs.md). When something is
  refused, [Troubleshooting](troubleshooting.md) says why and what to change.

Open `http://127.0.0.1:4782/` and paste the token from `data/api.token` to see the same data in the console.
