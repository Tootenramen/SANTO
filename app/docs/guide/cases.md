# Working a case

A case is where a person picks up what automation found. This page has a workflow open two cases, then works them
the way an analyst would: triage, assign, comment, pin evidence, merge a duplicate, resolve, and read the timeline
that recorded all of it.

Like the [Quickstart](quickstart.md), every command here is executed by `docs/guide/docs.test.ts` and its output is
compared with what is shown. `<name>` is a value that differs per run; `...` marks text left out.

## 1. Start the server

```sh server
npm start
```

## 2. A hook and a workflow that opens a case

The `case` step needs no approval here: it only records, it sends nothing out. Its severity comes from the event, so
it is not tainted by AI output.

```sh
ADMIN=http://127.0.0.1:4782
INGRESS=http://127.0.0.1:4781
AUTH="authorization: Bearer $(cat data/api.token)"
JSON="content-type: application/json"
HOOK_JSON=$(curl -s -X POST "$ADMIN/api/hooks" -H "$AUTH" -H "$JSON" -d '{"name":"cases"}')
HOOK=$(node -p "JSON.parse(process.argv[1]).id" "$HOOK_JSON")
SECRET=$(node -p "JSON.parse(process.argv[1]).secret" "$HOOK_JSON")
curl -s -X POST "$ADMIN/api/workflows" -H "$AUTH" -H "$JSON" --data-binary @- <<EOF
{
  "id": "alert-to-case",
  "name": "Every alert opens a case",
  "trigger": { "hook": "$HOOK" },
  "steps": [
    { "id": "open", "type": "case", "title": "{{ event.body.title }}", "severity": "{{ event.body.severity }}", "tags": ["edr"] }
  ]
}
EOF
```

```text
{"ok":true,"errors":[],"version":1...}
```

## 3. Two alerts, two cases

`show` is a small helper that prints a few fields of a case, so the outputs below stay short.

```sh
send() { node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" "$SECRET" "$1" | sed 's/^202 //'; }
show() { node -e 'const c=JSON.parse(require("fs").readFileSync(0,"utf8")); console.log(JSON.stringify(Object.fromEntries(process.argv.slice(1).map(k=>[k,c[k]]))))' "$@"; }
EV1=$(send '{"title":"Mimikatz on host FIN-07","severity":"high"}' | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).event_id")
EV2=$(send '{"title":"Credential dumping on FIN-07","severity":"critical"}' | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).event_id")
sleep 1
CASES=$(curl -s "$ADMIN/api/cases" -H "$AUTH")
pick() { node -p "JSON.parse(process.argv[1]).find(c => c.title.startsWith(process.argv[2])).id" "$CASES" "$1"; }
C1=$(pick Mimikatz)
C2=$(pick Credential)
curl -s "$ADMIN/api/cases/$C1" -H "$AUTH" | show title severity status assignee
node -p "const c=JSON.parse(process.argv[1]).find(c => c.id === process.argv[2]); (c.sla_due_at - c.created_at) / 3600000 + ' hours to resolve'" "$CASES" "$C1"
```

```text
{"title":"Mimikatz on host FIN-07","severity":"high","status":"open","assignee":null}
24 hours to resolve
```

Severity sets the deadline: `critical` 4 hours, `high` 24, `medium` 3 days, `low` 7 days. An unresolved case past
its deadline gets an `sla_breached` entry in its timeline, once.

## 4. Triage, assign, comment

```sh
curl -s -X PATCH "$ADMIN/api/cases/$C1" -H "$AUTH" -H "$JSON" -d '{"status":"triage","assignee":"dana"}' | show status assignee
curl -s -X POST "$ADMIN/api/cases/$C1/comments" -H "$AUTH" -H "$JSON" -d '{"text":"Same host as last week; checking EDR."}' -o /dev/null -w "%{http_code}\n"
```

```text
{"status":"triage","assignee":"dana"}
201
```

The lifecycle is `open` -> `triage` -> `in_progress` -> `resolved` -> `closed`, with steps back where they make sense
(a closed case can be reopened to `in_progress`). A jump the lifecycle does not allow is refused:

```sh
curl -s -X PATCH "$ADMIN/api/cases/$C1" -H "$AUTH" -H "$JSON" -d '{"status":"open"}'
```

```text
{"error":"transition","message":"cannot go from triage to open"}
```

## 5. Evidence is pinned by hash

The triggering event is already evidence. Pinning another event records the SHA-256 of its raw body, so the case
proves exactly which immutable bytes it refers to.

```sh
curl -s -X POST "$ADMIN/api/cases/$C1/evidence" -H "$AUTH" -H "$JSON" -d "{\"event_id\":\"$EV2\",\"note\":\"related alert\"}" \
  | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).links.filter(l=>l.kind==='evidence').map(l=>l.note+' '+l.sha256.length).join('\n')"
```

```text
triggering event 64
related alert 64
```

## 6. Merge the duplicate

Both alerts are the same incident. Merging adds the second case's evidence and run links to the first, gives the first
the higher of the two severities, and makes the second case read-only. Comments and the timeline stay on the second
case.

```sh
curl -s -X POST "$ADMIN/api/cases/$C2/merge" -H "$AUTH" -H "$JSON" -d "{\"into\":\"$C1\"}" | show severity status
curl -s "$ADMIN/api/cases/$C2" -H "$AUTH" | show status
curl -s -X POST "$ADMIN/api/cases/$C2/comments" -H "$AUTH" -H "$JSON" -d '{"text":"too late"}'
```

```text
{"severity":"critical","status":"triage"}
{"status":"merged"}
{"error":"merged","message":"case <case-id> was merged into <case-id>"}
```

## 7. Resolve, and read the timeline

```sh
curl -s -X PATCH "$ADMIN/api/cases/$C1" -H "$AUTH" -H "$JSON" -d '{"status":"in_progress"}' -o /dev/null
curl -s -X PATCH "$ADMIN/api/cases/$C1" -H "$AUTH" -H "$JSON" -d '{"status":"resolved","note":"host reimaged"}' -o /dev/null
curl -s "$ADMIN/api/cases/$C1" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).timeline.map(t=>t.actor+' '+t.kind).join('\n')"
```

```text
engine created
engine evidence
bootstrap status
bootstrap assigned
bootstrap comment
bootstrap evidence
bootstrap absorbed
bootstrap status
bootstrap status
```

If a run that opened or joined a case later fails, the case's timeline gets a `run_failed` entry (actor `engine`) with
the run, the start of the error and a note not to assume that what the run was going to do has happened. With
[`fail_at_end`](concepts.md#workflows) the later steps did run despite that wording, so read the run's steps. If someone
requeues the run, its case steps can [join this case](concepts.md#re-runs-and-cases) (`rerun_joined` in the timeline).
The console keeps the warning and adds what became of the newest re-run; a re-run marked succeeded does not show that
what the case needed was done.

The timeline is append-only, and every row is also an audit entry (`case.created`, `case.status`, ...), so the hash
chain covers it:

```sh
curl -s "$ADMIN/api/audit/verify" -H "$AUTH"
```

```text
{"ok":true,"count":<count>,"head":"<hash>"}
```

Every change is recorded under the identity of the token that made it (here `bootstrap`; with
[real accounts](users.md), the signed-in user). The routes are in the [API reference](api.md#get-apicases).

## 8. Bring cases over from another tool

`templates/import.ts` sends a CSV or JSON export to a hook running the `case-import-row` template, one signed request
per row. Name your export's columns `title`, `severity`, `source` and `original_id` (only `title` is required;
`--source <name>` fills in a missing source). **Other columns are not sent**, and the report names them.

**The file's format.** CSV fields may be separated by commas, semicolons or tabs; the header line says which. The file
must be UTF-8, or UTF-16 with its byte order mark (Excel's "Unicode text"). Anything else is refused before anything is
sent. Excel's plain "CSV" on Windows is not UTF-8: if the file has accented letters, save it as "CSV UTF-8" (a182366).
Before this change such a file was imported with those letters replaced, and nothing said so, so check cases you
imported from one. Tested with files made by a script, not with Excel. Proof: `templates/import.test.ts`.

Install the template (it is saved disabled), keep the hook secret from the reply (it is shown once) and enable it:

```sh
INSTALL=$(curl -s -X POST "$ADMIN/api/templates/case-import-row/install" -H "$AUTH" -H "$JSON" -d '{}')
field() { node -p "JSON.parse(process.argv[1]).hook[process.argv[2]]" "$INSTALL" "$1"; }
IMPORT_URL="$INGRESS/hook/$(field id)"
export SANTO_HOOK_SECRET="$(field secret)"
curl -s -o /dev/null -w "%{http_code}
" -X PATCH "$ADMIN/api/workflows/case-import-row" -H "$AUTH" -H "$JSON" -d '{"enabled":true}'
```

```text
200
```

Rehearse first. `--dry-run` reads the file, reports what would happen and sends nothing:

```sh
EXPORT="$(mktemp -d)/export.csv"
printf '%s
' 'title,severity,source,original_id,reporter' 'Domain controller offline,P1,oldtool,OT-1001,sam' ',low,oldtool,OT-1002,kim' > "$EXPORT"
imp() { node --disable-warning=ExperimentalWarning templates/import.ts "$EXPORT" "$@" | node -p "const r = JSON.parse(require('fs').readFileSync(0,'utf8')); delete r.ms; delete r.first; JSON.stringify(r)"; }
imp "$IMPORT_URL" --dry-run
```

```text
{"dry_run":true,"would_send":1,"skipped":[{"at":3,"reason":"no title"}],"ignored_columns":["reporter"]}
```

Then send it, and send it again: each row carries an idempotency key made from `source` and `original_id`, so the
second run opens nothing new.

```sh
imp "$IMPORT_URL"
imp "$IMPORT_URL"
sleep 1
curl -s "$ADMIN/api/cases" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).filter(c => c.title === 'Domain controller offline').map(c => c.severity).join()"
```

```text
{"total":2,"imported":1,"duplicates":0,"skipped":[{"at":3,"reason":"no title"}],"ignored_columns":["reporter"]}
{"total":2,"imported":0,"duplicates":1,"skipped":[{"at":3,"reason":"no title"}],"ignored_columns":["reporter"]}
critical
```

`at` is the record number in your file, counting the CSV header as 1. A changed row with the same `source` and
`original_id` does not update the existing case. If the report has `stopped`, fix what it names and run the same
command again; when it says no workflow ran, replay the event it names first, because that row's key is already used.
Limits are 10,000 rows and 20 MB per file, and details are in
[the templates README](../../templates/README.md#importing-another-tools-export).
