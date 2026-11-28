# Your first watch, with nothing built

Eight alerts arrive and SANTO tells you which ones need a person. You write no workflow, call no model and send nothing
off your machine: the reading comes from the offline rules.

**Every alert on this page is SIMULATED.** They are the first-run samples in
[`templates/samples/first-run.json`](../../templates/samples/first-run.json): an attack and a routine alert from each of
four tools, with made-up names and reserved addresses. This page shows the API. Like the [Quickstart](quickstart.md),
every command here is executed by `docs/guide/docs.test.ts` and its output is compared with what is shown. `<name>` is a
value that differs per run.

## 1. Start the server

```sh server
npm start
```

## 2. One hook, eight alerts

The [test route](api.md#post-apihooksidtest) stores each sample as if your tool had sent it, and records it as an
operator test. A real tool posts to the hook's address with its signature, as in the [Quickstart](quickstart.md).

```sh
ADMIN=http://127.0.0.1:4782
AUTH="authorization: Bearer $(cat data/api.token)"
JSON="content-type: application/json"
HOOK=$(curl -s -X POST "$ADMIN/api/hooks" -H "$AUTH" -H "$JSON" -d '{"name":"first watch"}' | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).id")
node -p "require('./templates/samples/first-run.json').samples.map((s) => JSON.stringify({ body: s.event })).join('\n')" |
while IFS= read -r SAMPLE; do
  printf '%s' "$SAMPLE" | curl -s -o /dev/null -w '%{http_code}\n' -X POST "$ADMIN/api/hooks/$HOOK/test" -H "$AUTH" -H "$JSON" --data-binary @-
done | sort | uniq -c | tr -s ' '
```

```text
 8 202
```

## 3. The briefing

```sh
B=$(curl -s "$ADMIN/api/briefing" -H "$AUTH")
node -p "const b = JSON.parse(require('fs').readFileSync(0,'utf8')); JSON.stringify({ received: b.received, read: b.read, without_a_workflow: b.without_a_workflow, by_verdict: b.by_verdict })" <<<"$B"
node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).needs_you.map((i) => i.verdict + ' / ' + i.severity + (i.simulated ? ' (SIMULATED) ' : ' ') + i.title).join('\n')" <<<"$B"
```

```text
{"received":8,"read":8,"without_a_workflow":8,"by_verdict":{"malicious":0,"suspicious":4,"unknown":1,"benign":3}}
suspicious / high (SIMULATED) Impossible travel on a privileged account
suspicious / high (SIMULATED) winword.exe started encoded PowerShell
suspicious / medium (SIMULATED) Internal port scan, 412 attempts
suspicious / medium (SIMULATED) Invoice lure reported by three users
unknown / low (SIMULATED) User changed their own password
```

How to read it:

- The four attack samples are listed, worst first, then newest.
- Three routine samples read as routine and are left off. `by_verdict` calls them `benign`. That means no rule fired
  and the rules read the whole event; it is not proof that an event is safe.
- The password change is routine in the sample's story, but the rules cannot call it, so it stays listed as `unknown`
  under the attacks. What the rules cannot call is shown to you, not hidden.
- [What each verdict means](api.md#get-apieventsid), and what it does not.
- Nothing reads `malicious` here. These are readings from a fixed set of rules, not a model, and eight samples written
  for this project are no measure of how they do on your alerts.

## 4. Take the first one

One request turns a row into a case, with the briefing for that event as its first comment. Nothing else happens.

```sh
EVENT=$(node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).needs_you[0].event_id" <<<"$B")
curl -s -X POST "$ADMIN/api/cases" -H "$AUTH" -H "$JSON" -d "{\"event_id\":\"$EVENT\"}"
echo
curl -s "$ADMIN/api/briefing" -H "$AUTH" | node -p "const b = JSON.parse(require('fs').readFileSync(0,'utf8')); JSON.stringify({ open_cases: b.open_cases, first_row_has_case: !!b.needs_you[0].case_id, rows: b.needs_you_total, approvals_waiting: b.approvals_waiting })"
```

```text
{"case_id":"<case-id>","created":true}
{"open_cases":1,"first_row_has_case":true,"rows":5,"approvals_waiting":0}
```

The row stays listed, now with its case, until the case is resolved. [Working a case](cases.md) takes it from there.

## What next

- The same walk in the console: under **First light**, **Send all 8, then read the briefing**. It uses its own sample
  hook, and it names any switched-on workflow that would see the samples and asks before sending. **Home** then shows
  the first three rows, and opening an event shows its answer. This page's test does not drive the console.
- Connect a real tool: [Quickstart](quickstart.md) creates a signed hook. The answer and the briefing need no
  workflow there either. Acting on an alert does.
- [Which models can see your data](models-and-data.md): none, on this page.
