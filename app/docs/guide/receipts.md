# Proving what ran: receipts and version history

An audit log says what happened inside SANTO. A **run receipt** lets you prove it to someone outside: a signed
statement of which workflow version ran, on which exact event bytes, what each step did, who approved what, and which
audit entries back it. Anyone can check it offline with Node and the public key. This page runs a workflow, verifies
its receipt, shows that changing one byte breaks it, and then edits and rolls back the workflow.

Like the [Quickstart](quickstart.md), every command here is executed by `docs/guide/docs.test.ts` and its output is
compared with what is shown. `<name>` is a value that differs per run; `...` marks text left out.

## 1. Start the server

```sh server
npm start
```

## 2. Run something

A two-step workflow with no AI, so the run is the same every time.

```sh
ADMIN=http://127.0.0.1:4782
INGRESS=http://127.0.0.1:4781
AUTH="authorization: Bearer $(cat data/api.token)"
JSON="content-type: application/json"
HOOK_JSON=$(curl -s -X POST "$ADMIN/api/hooks" -H "$AUTH" -H "$JSON" -d '{"name":"receipts"}')
HOOK=$(node -p "JSON.parse(process.argv[1]).id" "$HOOK_JSON")
SECRET=$(node -p "JSON.parse(process.argv[1]).secret" "$HOOK_JSON")
wf() { cat <<EOF
{ "id": "tag-login", "name": "Tag a login", "trigger": { "hook": "$HOOK" },
  "steps": [ { "id": "who", "type": "set", "vars": { "user": "{{ event.body.user }}" } },
             { "id": "note", "type": "log", "message": "$1 {{ vars.user }}" } ] }
EOF
}
wf "login by" | curl -s -X POST "$ADMIN/api/workflows" -H "$AUTH" -H "$JSON" --data-binary @- | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).version"
RUN=$(node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" "$SECRET" '{"user":"ana"}' | sed 's/^202 //' | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).runs[0]")
sleep 1
curl -s "$ADMIN/api/runs/$RUN" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).status"
```

```text
1
succeeded
```

## 3. Get the receipt

```sh
OUT=$(mktemp -d)
curl -s "$ADMIN/api/runs/$RUN/receipt" -H "$AUTH" > "$OUT/receipt.json"
node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(r.format, r.run.workflow_id, "v"+r.run.workflow_version, r.run.status); for (const s of r.steps) console.log(s.idx, s.id, s.status, s.output_sha256.length); console.log("event", r.run.event_sha256.length, "workflow", r.run.workflow_sha256.length, "audit entries", r.audit.length > 0, r.signature.alg)' "$OUT/receipt.json"
```

```text
santo.run-receipt/1 tag-login v1 succeeded
0 who succeeded 64
1 note succeeded 64
event 64 workflow 64 audit entries true Ed25519
```

The receipt holds SHA-256 hashes, not contents: of the stored raw event, of the exact workflow definition the run used,
and of each step's recorded input and output (already secret-masked). It is signed with the audit key
(`data/audit_ed25519.pem`), the same key that signs audit exports.

## 4. Verify it offline

The verifier needs the receipt and the **public** key, nothing else: no server, no database. Get the public key from
a channel you trust; here the signed audit export writes it next to the export (see the operations runbook in
`docs/security/OPERATIONS.md`).

```sh
DATA=$(dirname data/api.token)
node --disable-warning=ExperimentalWarning server/security/auditexport.ts "$DATA" "$OUT/export.json" > /dev/null
PUB=$(cat "$OUT/export.json.pub")
node --disable-warning=ExperimentalWarning scripts/verify-receipt.ts "$OUT/receipt.json" "$PUB"
```

```text
VALID run <run-id> (tag-login) succeeded, 2 steps
```

## 5. Change one thing, and it fails

Claim the second step failed instead of succeeding:

```sh
node -e 'const f=process.argv[1], fs=require("fs"), r=JSON.parse(fs.readFileSync(f,"utf8")); r.steps[1].status="failed"; fs.writeFileSync(f+".forged", JSON.stringify(r))' "$OUT/receipt.json"
node --disable-warning=ExperimentalWarning scripts/verify-receipt.ts "$OUT/receipt.json.forged" "$PUB" || echo "exit $?"
```

```text
INVALID: signature does not match: the receipt was altered or signed by another key
exit 1
```

The same happens for any other field: the run's status, an approver's name, an event hash. Re-signing the forgery
needs the private key, which never leaves the data directory.

## 6. Every saved version is kept

Change the workflow's message, and look at its history:

```sh
wf "sign-in by" | curl -s -X POST "$ADMIN/api/workflows" -H "$AUTH" -H "$JSON" --data-binary @- | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).version"
curl -s "$ADMIN/api/workflows/tag-login/versions" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).map(v => 'v' + v.version + ' ' + v.workflow.steps[1].message).join('\n')"
```

```text
2
v2 sign-in by {{ vars.user }}
v1 login by {{ vars.user }}
```

## 7. Roll back

A rollback never rewrites history: it saves the old definition as a **new** version, through the same validation and
readiness checks as any save.

```sh
curl -s -X POST "$ADMIN/api/workflows/tag-login/rollback" -H "$AUTH" -H "$JSON" -d '{"version":1}' | node -p "const r=JSON.parse(require('fs').readFileSync(0,'utf8')); r.ok + ' v' + r.version + ' (from v' + r.rolled_back_to + ')'"
curl -s "$ADMIN/api/workflows/tag-login/versions" -H "$AUTH" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).map(v => 'v' + v.version).join(' ')"
```

```text
true v3 (from v1)
v3 v2 v1
```

The receipt of the run from step 2 still names `v1` and the hash of that definition, so you can always show which
version a past run used, whatever the workflow looks like today. Both the save and the rollback are audit entries
(`workflow.saved`, `workflow.rolled_back`) under the identity that made them.
