# Watch the guardrail work: AI output cannot act on its own

The promise: **nothing an AI produced can reach an action until a person has approved after it.** This page makes you
watch that happen, then watch a one-step change make it legal. No real service is contacted at any point.

Like the [Quickstart](quickstart.md), every command here is executed by `docs/guide/docs.test.ts` and its output is
compared with what is shown. `<name>` is a value that differs per run; `...` marks text left out.

## 1. A workflow that lets the AI act directly

```sh server
npm start
```

This workflow asks the AI how severe an event is, then sends that answer to an outbound `http` endpoint. It is the
dangerous shape: a model's words, straight into a request.

```sh
ADMIN=http://127.0.0.1:4782
INGRESS=http://127.0.0.1:4781
AUTH="authorization: Bearer $(cat data/api.token)"
JSON="content-type: application/json"
HOOK_JSON=$(curl -s -X POST "$ADMIN/api/hooks" -H "$AUTH" -H "$JSON" -d '{"name":"taint-demo"}')
HOOK=$(node -p "JSON.parse(process.argv[1]).id" "$HOOK_JSON")
SECRET=$(node -p "JSON.parse(process.argv[1]).secret" "$HOOK_JSON")
wf() { cat <<EOF
{ "id": "taint-demo", "name": "AI answer to an outbound call", "trigger": { "hook": "$HOOK" },
  "egress": { "allow": ["hooks.example.com"] },
  "steps": [
    { "id": "triage", "type": "ai", "instruction": "Triage this event. Reply as JSON with summary, severity.",
      "input": "{{ event.body }}", "expect_keys": ["severity", "summary"] }$1,
    { "id": "notify", "type": "http", "method": "POST", "url": "https://hooks.example.com/notify",
      "body": { "severity": "{{ steps.triage.output.json.severity }}" } }
  ] }
EOF
}
wf "" | curl -s -X POST "$ADMIN/api/workflows" -H "$AUTH" -H "$JSON" --data-binary @- | node -p "const r = JSON.parse(require('fs').readFileSync(0,'utf8')); r.ok + ' v' + r.version"
```

```text
true v1
```

## 2. Send an event: the call is refused

```sh
node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" "$SECRET" '{"title":"Failed login burst for admin"}'
sleep 1
curl -s "$ADMIN/api/runs" -H "$AUTH" | node -p "const r = JSON.parse(require('fs').readFileSync(0,'utf8'))[0]; r.status + ': ' + r.error"
```

```text
202 {"event_id":"<event-id>","runs":["<run-id>"],"duplicate":false}
failed: ...tainted_input_requires_approval...
```

The `triage` step ran. The `notify` step **did not**: its body used `steps.triage.output.json.severity`, a value the
model produced, and no person had approved anything after the AI step. The run stopped with
`tainted_input_requires_approval` before a request was built, and nothing left the machine. This is not a setting you
can forget to turn on: it is how every `http` step and pack action treats AI-derived values.
Taint follows data and control: through variables, `foreach` items, `parallel` branches and the `when` of later steps
(see the [Security model](security-model.md)), and through data tables (`server/security/taint_tables.test.ts`).

## 3. Put a person in the path

The fix is not to switch the check off. It is to add an `approval` step between the AI and the action:

```sh
wf ', { "id": "ask", "type": "approval", "message": "AI rates this {{ steps.triage.output.json.severity }}. Send it to the hook?" }' | curl -s -X POST "$ADMIN/api/workflows" -H "$AUTH" -H "$JSON" --data-binary @- | node -p "const r = JSON.parse(require('fs').readFileSync(0,'utf8')); r.ok + ' v' + r.version"
node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" "$SECRET" '{"title":"Second burst for admin"}'
sleep 1
curl -s "$ADMIN/api/runs" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).map(r => r.status).sort().join(' ')"
```

```text
true v2
202 {"event_id":"<event-id>","runs":["<run-id>"],"duplicate":false}
failed waiting_approval
```

The new run is `waiting_approval`; the old one stays `failed`, because a saved run keeps the version it started with.
The approval is what clears the taint for the steps after it, and only for what came before it. Reject it and see
that the action never happens:

```sh
APPROVAL=$(curl -s "$ADMIN/api/approvals" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8'))[0].id")
curl -s -X POST "$ADMIN/api/approvals/$APPROVAL" -H "$AUTH" -H "$JSON" -d '{"decision":"rejected","note":"not worth an outbound call"}'
echo
sleep 1
curl -s "$ADMIN/api/runs" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).map(r => r.status).sort().join(' ')"
```

```text
{"ok":true}
failed rejected
```

Approving instead would let `notify` run with the severity the model chose and the person saw. The approval is
recorded under the signed-in identity in the audit chain, so "who let it through" always has an answer. See
[Users and roles](users.md) for separating the person who triggers a run from the person who approves it.
