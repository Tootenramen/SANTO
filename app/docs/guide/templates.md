# Start from a playbook template

You do not have to write a workflow from a blank page. The gallery holds ready-made playbooks (each mapped to ATT&CK
techniques) that you can **try against a synthetic event first**, **install disabled**, and enable only after you have
read what it needs. This page takes one, "Password spraying and brute force", through all of that.

Like the [Quickstart](quickstart.md), every command here is executed by `docs/guide/docs.test.ts` and its output is
compared with what is shown. `<name>` is a value that differs per run; `...` marks text left out.

## 1. Start the server and find the template

```sh server
npm start
```

```sh
ADMIN=http://127.0.0.1:4782
AUTH="authorization: Bearer $(cat data/api.token)"
JSON="content-type: application/json"
curl -s "$ADMIN/api/templates" -H "$AUTH" | node -p "const t = JSON.parse(require('fs').readFileSync(0,'utf8')).templates.find(t => t.id === 'brute-force-login'); [t.title, t.attack.join(','), t.fixtures.join(' | '), 'installed=' + (t.installed.length > 0)].join('\n')"
```

```text
Password spraying and brute force
T1110.001,T1110.003
spray then success | spray, nothing got in | a few typos | cloudflare answers success false | cloudflare reply has no result
installed=false
```

`GET /api/templates` lists every template with the ATT&CK techniques it covers, the packs and secrets it needs, and
the names of its fixtures: synthetic events that exercise each branch of the playbook.

**Your events will not look exactly like the fixtures.** The shipped templates are tested two more ways. A boolean or
number sent as text (`"false"`) must give the same outcome as the real value, for the fields a fixture decides on
(`templates/string_booleans.test.ts`). When a deciding field is missing or renamed, or a number cannot be read
(`"n/a"`), the run must not end green having
shown nobody: it opens a case saying the event was **NOT judged**, or does something else a person can see; the test
lists the few fields whose absence is allowed to end quietly, with the reason (`templates/missing_fields.test.ts`).
Both use fake services and cover only changes to the fixtures. A workflow you installed earlier is your own copy and
does not change.

## 2. Try it: nothing is stored, nothing is sent

`try` dry-runs the template's workflow against a fixture. Steps that would act on the outside world are simulated,
not executed, and an approval is assumed granted so you can see what comes after it.

```sh
try() { curl -s -X POST "$ADMIN/api/templates/brute-force-login/try" -H "$AUTH" -H "$JSON" -d "{\"fixture\":\"$1\"}" | node -p "const r = JSON.parse(require('fs').readFileSync(0,'utf8')); r.outcome + ': ' + r.steps.map(s => s.id + '=' + s.status).join(' ') + r.steps.filter(s => s.error).map(s => '\n   ' + s.id + ': ' + s.error).join('')"; }
try "spray then success"
try "a few typos"
```

```text
failed: unjudged=skipped noisy=skipped breached=succeeded unnamed_block=skipped approve=would_wait block=failed unaccepted=skipped reset=failed
   block: expression: unknown secret CF_API_TOKEN (set it for pack cloudflare)
   reset: expression: unknown secret IDP_ADMIN_URL
succeeded: unjudged=skipped noisy=skipped breached=skipped unnamed_block=skipped approve=skipped block=skipped unaccepted=skipped reset=skipped
```

Read it step by step. For the first fixture (140 failures, then a successful sign-in) the playbook opened a high
severity case (`breached`), reached the approval that guards the block and the password reset (`approve`, which a
real run would pause at), and then **failed at `block`**: the Cloudflare pack has no API token yet. `block` has
[`fail_at_end`](concepts.md#workflows), so the password reset (`reset`) is still tried. It fails for want of its own
setting, and the run ends failed. A dry run finds what is missing before an incident does. The second fixture (3 typos) is under the threshold, so every step is
skipped. (`unjudged` opens a case when the failure count is missing or is not a number, so it is skipped for both.)

Neither run wrote an event, a run or a case:

```sh
curl -s "$ADMIN/api/runs" -H "$AUTH"
echo
curl -s "$ADMIN/api/cases" -H "$AUTH"
```

```text
[]
[]
```

## 3. Install it, disabled

```sh
curl -s -X POST "$ADMIN/api/templates/brute-force-login/install" -H "$AUTH" -H "$JSON" -d '{}' | node -p "const r = JSON.parse(require('fs').readFileSync(0,'utf8')); [r.ok, r.workflow_id, 'enabled=' + r.enabled, 'ready=' + r.readiness.ready, 'hook secret returned=' + (typeof r.hook.secret === 'string')].join(' ')"
```

```text
true brute-force-login enabled=false ready=false hook secret returned=true
```

The workflow is saved **disabled**, bound to a new signed hook (its secret is in the reply, shown once), or to a hook
you name with `{"hook_id": "..."}`. Installing again fails with `409 workflow_exists`; pass `{"workflow_id": "..."}`
for a second copy.

## 4. Read what it still needs, then enable

`readiness` is the checklist: the secrets the playbook reads and the packs it calls, marked set or missing.
Trying to enable before it is ready is refused:

```sh
enable() { curl -s -o /dev/null -w "%{http_code}\n" -X PATCH "$ADMIN/api/workflows/brute-force-login" -H "$AUTH" -H "$JSON" -d '{"enabled":true}'; }
enable
```

```text
409
```

Set what is missing. The values below are placeholders; use your real credentials. A secret is sealed at rest and is
available only inside `http` steps and pack actions.

```sh
curl -s -X POST "$ADMIN/api/secrets" -H "$AUTH" -H "$JSON" -d '{"name":"CF_API_TOKEN","value":"placeholder-token"}'
echo
curl -s -X POST "$ADMIN/api/secrets" -H "$AUTH" -H "$JSON" -d '{"name":"IDP_ADMIN_URL","value":"https://idp.example.com"}'
echo
try "spray then success"
enable
```

```text
{"ok":true}
{"ok":true}
succeeded: unjudged=skipped noisy=skipped breached=succeeded unnamed_block=skipped approve=would_wait block=succeeded unaccepted=skipped reset=succeeded
200
```

The same dry run now goes all the way through, and the workflow is enabled. (`unaccepted` opens a "NOT confirmed" case
when a real reply from Cloudflare does not say the rule was created; a dry run gets no reply, so it is skipped.) From here an event on the hook starts a
real run; the `approve` step still pauses it for a person, and nothing is sent to Cloudflare or your identity
provider until someone approves. Return to [Troubleshooting](troubleshooting.md) if enabling is refused (`not_ready`
lists every missing item), or write your own connector with [Writing a pack](packs.md).
