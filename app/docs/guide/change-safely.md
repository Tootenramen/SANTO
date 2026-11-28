# Suppress repeats, and test a change before you make it

Two things every automation needs after its first week: stop opening the same case again and again, and change the
workflow without finding out in production what the change did. This page does both: a **watchlist table**
suppresses repeat alerts, then a draft change is **simulated** against the events already received and compared with
the live version, before anything is saved.

Like the [Quickstart](quickstart.md), every command here is executed by `docs/guide/docs.test.ts` and its output is
compared with what is shown. `<name>` is a value that differs per run; `...` marks text left out.

## 1. Start the server

```sh server
npm start
```

## 2. A table and a workflow that reads it

`seen_ips` remembers which source addresses already have a case. The workflow looks the address up, and only when it
is new opens a case and writes it to the table for an hour (`ttl_s`), so the table doubles as a suppression window.

```sh
ADMIN=http://127.0.0.1:4782
INGRESS=http://127.0.0.1:4781
AUTH="authorization: Bearer $(cat data/api.token)"
JSON="content-type: application/json"
HOOK_JSON=$(curl -s -X POST "$ADMIN/api/hooks" -H "$AUTH" -H "$JSON" -d '{"name":"ids"}')
HOOK=$(node -p "JSON.parse(process.argv[1]).id" "$HOOK_JSON")
SECRET=$(node -p "JSON.parse(process.argv[1]).secret" "$HOOK_JSON")
curl -s -X POST "$ADMIN/api/tables" -H "$AUTH" -H "$JSON" -d '{"name":"seen_ips","description":"addresses that already have a case"}'
echo
wf() { cat <<EOF
{ "id": "ip-alerts", "name": "One case per source address", "trigger": { "hook": "$HOOK"$1 },
  "steps": [
    { "id": "seen", "type": "lookup", "table": "seen_ips", "key": "{{ event.body.ip }}" },
    { "id": "open", "type": "case", "when": "!steps.seen.output.found",
      "title": "{{ event.body.title }} from {{ event.body.ip }}", "severity": "medium" },
    { "id": "remember", "type": "table_upsert", "when": "!steps.seen.output.found",
      "table": "seen_ips", "key": "{{ event.body.ip }}", "value": { "case": "{{ steps.open.output.case_id }}" }, "ttl_s": 3600 }
  ] }
EOF
}
wf "" | curl -s -X POST "$ADMIN/api/workflows" -H "$AUTH" -H "$JSON" --data-binary @- | node -p "const r=JSON.parse(require('fs').readFileSync(0,'utf8')); r.ok + ' v' + r.version + ' enabled=' + r.enabled"
```

```text
{"name":"seen_ips"}
true v1 enabled=true
```

## 3. The same address three times, and one new one

```sh
send() { node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" "$SECRET" "$1" > /dev/null; sleep 0.3; }
send '{"title":"SSH brute force","ip":"203.0.113.7"}'
send '{"title":"SSH brute force","ip":"203.0.113.7"}'
send '{"title":"SSH brute force","ip":"203.0.113.7"}'
send '{"title":"Port scan","ip":"198.51.100.9"}'
sleep 1
curl -s "$ADMIN/api/cases" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).map(c => c.title).sort().join('\n')"
curl -s "$ADMIN/api/tables/seen_ips" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).rows.map(r => r.key + ' expires=' + (r.expires_at !== null) + ' tainted=' + r.tainted).join('\n')"
```

```text
Port scan from 198.51.100.9
SSH brute force from 203.0.113.7
198.51.100.9 expires=true tainted=false
203.0.113.7 expires=true tainted=false
```

Four alerts, two cases. The repeats still ran, and their record says why nothing happened:

```sh
RUNS=$(curl -s "$ADMIN/api/runs" -H "$AUTH")
for i in 3 2; do
  R=$(node -p "JSON.parse(process.argv[1])[$i].id" "$RUNS")
  curl -s "$ADMIN/api/runs/$R" -H "$AUTH" | node -p "const r=JSON.parse(require('fs').readFileSync(0,'utf8')); r.status + ': ' + r.steps.map(s => s.step_id + ' ' + s.status).join(', ')"
done
```

```text
succeeded: seen succeeded, open succeeded, remember succeeded
succeeded: seen succeeded, open skipped, remember skipped
```

The table row is untainted because the run wrote no AI output into it. Had the value come from an `ai` step, the
row would be stored tainted, and any later run reading it would need a human approval before acting on it (see
[Concepts](concepts.md#step-types)).

## 4. Simulate a change before saving it

Suppose you want this workflow to ignore your own scanner, `198.51.100.9`. Instead of saving and hoping, simulate the
draft: SANTO replays it **and** the live version against the hook's stored events as dry runs (nothing is sent,
no case is opened, no row is written) and reports what would differ.

```sh
DRAFT=$(wf ', "when": "event.body.ip != '"'"'198.51.100.9'"'"'"')
SIM=$(mktemp)
node -e 'console.log(JSON.stringify({ workflow: JSON.parse(process.argv[1]) }))' "$DRAFT" \
  | curl -s -X POST "$ADMIN/api/workflows/simulate" -H "$AUTH" -H "$JSON" --data-binary @- > "$SIM"
node -p "const r=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); 'events ' + r.events + ', live v' + r.live_version + '\n' + JSON.stringify(r.summary)" "$SIM"
node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).rows.filter(x => x.changed).map(x => 'changed: draft triggered=' + x.draft.triggered + ', live ' + x.live.path.join(' ')).join('\n')" "$SIM"
rm "$SIM"
```

```text
events 4, live v1
{"draft_triggered":3,"live_triggered":4,"draft_failed":0,"live_failed":0,"changed":1}
changed: draft triggered=false, live seen:succeeded open:skipped remember:skipped
```

Exactly one stored event would be handled differently, and it is the scanner's. Nothing was saved: the workflow is
still v1.

```sh
curl -s "$ADMIN/api/workflows/ip-alerts/versions" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).length + ' version(s)'"
```

```text
1 version(s)
```

When the diff is what you meant, save the draft with `POST /api/workflows`; if it later turns out wrong, roll back
([Proving what ran](receipts.md#7-roll-back)). A simulation's AI steps do call the model, so it covers at most the
last 50 events.
