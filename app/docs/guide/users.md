# Users, roles and separation of duties

A fresh install has one credential: the bootstrap token in `data/api.token`, which is a full admin **only until the
first user exists**. This page replaces it with real accounts, shows what a role cannot do, and makes a workflow
refuse to be approved by the person who wrote it.

Like the [Quickstart](quickstart.md), every command here is executed by `docs/guide/docs.test.ts` and its output is
compared with what is shown. `<name>` is a value that differs per run; `...` marks text left out.

## 1. Start the server

```sh server
npm start
```

## 2. Create the first admin with the bootstrap token

```sh
ADMIN=http://127.0.0.1:4782
JSON="content-type: application/json"
BOOT="authorization: Bearer $(cat data/api.token)"
curl -s "$ADMIN/api/me" -H "$BOOT"
echo
curl -s -X POST "$ADMIN/api/users" -H "$BOOT" -H "$JSON" -d '{"name":"ana","role":"admin","password":"correct-horse-battery"}'
```

```text
{"name":"bootstrap","role":"admin","permissions":[...],"bootstrap":true}
{"id":"<user-id>"}
```

Passwords need at least 12 characters; they are stored as scrypt hashes.

## 3. The bootstrap token is now dead

```sh
curl -s -o /dev/null -w "%{http_code}\n" "$ADMIN/api/me" -H "$BOOT"
```

```text
401
```

From now on everyone signs in. A session lasts 12 hours; five failed logins for a name, or from one address, lock
logins out for a while (`429`).

## 4. Sign in, and add an approver and an analyst

`login` below is a small shell helper that signs in and prints the session token.

```sh
login() { curl -s -X POST "$ADMIN/api/login" -H "$JSON" -d "{\"name\":\"$1\",\"password\":\"$2\"}" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).token"; }
ANA="authorization: Bearer $(login ana correct-horse-battery)"
curl -s "$ADMIN/api/me" -H "$ANA"
echo
curl -s -X POST "$ADMIN/api/users" -H "$ANA" -H "$JSON" -d '{"name":"bo","role":"approver","password":"approver-passphrase"}'
echo
curl -s -X POST "$ADMIN/api/users" -H "$ANA" -H "$JSON" -d '{"name":"cy","role":"analyst","password":"analyst-passphrase"}'
BO="authorization: Bearer $(login bo approver-passphrase)"
CY="authorization: Bearer $(login cy analyst-passphrase)"
```

```text
{"name":"ana","role":"admin","permissions":[...],"bootstrap":false}
{"id":"<user-id>"}
{"id":"<user-id>"}
```

## 5. A role is a hard limit

An analyst can build workflows but cannot touch secrets; an approver can decide approvals but cannot edit
workflows. The answer names the permission that was missing.

```sh
curl -s -X POST "$ADMIN/api/secrets" -H "$CY" -H "$JSON" -d '{"name":"X","value":"y"}'
echo
curl -s -X POST "$ADMIN/api/workflows" -H "$BO" -H "$JSON" -d '{}'
```

```text
{"error":"forbidden","need":"secrets.write"}
{"error":"forbidden","need":"workflows.write"}
```

## 6. Separation of duties

Ana writes a workflow that asks for approval, and marks it `separation_of_duties`. Then Ana sends it a test event.

```sh
HOOK=$(curl -s -X POST "$ADMIN/api/hooks" -H "$ANA" -H "$JSON" -d '{"name":"sod-demo","auth":"none"}' | node -p "JSON.parse(require('fs').readFileSync(0,'utf8')).id")
curl -s -X POST "$ADMIN/api/workflows" -H "$ANA" -H "$JSON" --data-binary @- <<EOF
{ "id": "sod-demo", "name": "Needs a second person", "separation_of_duties": true,
  "trigger": { "hook": "$HOOK" },
  "steps": [
    { "id": "ask", "type": "approval", "message": "Disable account {{ event.body.user }}?" },
    { "id": "done", "type": "log", "message": "approved" }
  ] }
EOF
echo
curl -s -X POST "$ADMIN/api/hooks/$HOOK/test" -H "$ANA" -H "$JSON" -d '{"body":{"user":"mallory"}}' > /dev/null
sleep 1
APPROVAL=$(curl -s "$ADMIN/api/approvals" -H "$ANA" | node -p "JSON.parse(require('fs').readFileSync(0,'utf8'))[0].id")
```

```text
{"ok":true,"errors":[],"version":1...}
```

Ana is an admin, but last edited this workflow, so cannot approve its runs:

```sh
curl -s -X POST "$ADMIN/api/approvals/$APPROVAL" -H "$ANA" -H "$JSON" -d '{"decision":"approved"}'
```

```text
{"ok":false,"error":"separation_of_duties: you last edited this workflow"}
```

Bo can. The decision is recorded under their signed-in name, whatever the request body says:

```sh
curl -s -X POST "$ADMIN/api/approvals/$APPROVAL" -H "$BO" -H "$JSON" -d '{"decision":"approved","by":"someone-else"}'
echo
curl -s "$ADMIN/api/approvals?status=approved" -H "$BO"
```

```text
{"ok":true}
[{"id":"<approval-id>",...,"status":"approved",...,"decided_by":"bo",...}]
```

The refused attempt is in the audit log as `approval.refused`, and the decision as `approval.approved` by `human:bo`.

## 7. Signing out

```sh
curl -s -X POST "$ADMIN/api/logout" -H "$CY"
echo
curl -s -o /dev/null -w "%{http_code}\n" "$ADMIN/api/me" -H "$CY"
```

```text
{"ok":true}
401
```

See the [API reference](api.md#who-you-are) for the full permission table.
