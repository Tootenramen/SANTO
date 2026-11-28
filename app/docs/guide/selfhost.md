# Self-host, offline: run it on a machine of your own

SANTO is one folder and Node. There is nothing to install, no service to sign up for and no account: your events,
secrets and audit log live in a `data` directory next to it, and nothing leaves the machine unless a workflow you wrote
sends it. This page takes a **clean copy of the folder** (no `node_modules`, no `data`, no history) to a first answer and a first case
with no install and no API key, so nothing on it needs a network connection. (The test proves the no-install, no-key
part; it cannot unplug the network, so that last step is yours to check: disconnect and run it again.)

Like the [Quickstart](quickstart.md), every command here is executed by `docs/guide/docs.test.ts`, which for this page
first exports the committed tree with `git archive` into an empty directory and runs the commands from there, and every
output shown is compared with what the command printed. `<name>` stands for a value that differs on every run.

You need Node 24 or newer, `curl`, and a POSIX shell (Git Bash on Windows works). Copy the `santo` folder to the
machine however you like (a USB stick is fine) and open a terminal in it.

## 1. Check what is there

```sh
node -p "Number(process.versions.node.split('.')[0]) >= 24 ? 'node 24 or newer' : 'node too old: ' + process.version"
test ! -d node_modules && echo "no node_modules: nothing to install"
test ! -d data && echo "no data yet"
```

```text
node 24 or newer
no node_modules: nothing to install
no data yet
```

The server has no dependencies: it runs the TypeScript files directly with Node's type stripping.

## 2. Start it

```sh server
npm start
```

`npm` here only runs the script in `package.json` (`node server/main.ts`); it downloads nothing. On first start the
server creates `data/`: the database, a master key that seals your secrets, and the admin token.

```sh
ADMIN=http://127.0.0.1:4782
INGRESS=http://127.0.0.1:4781
AUTH="authorization: Bearer $(cat data/api.token)"
curl -s "$ADMIN/api/health" -H "$AUTH"
echo
test -s data/api.token && echo "admin token present"
```

```text
{"ok":true,"audit":true}
admin token present
```

The admin port listens on loopback only. Only the ingress port (4781) is meant to be reachable by other machines, and
only if you choose to expose it (see [Security model](security-model.md)).

## 3. An answer before you build anything

Create a hook and send it an alert. There is no workflow yet:

```sh
HOOK_JSON=$(curl -s -X POST "$ADMIN/api/hooks" -H "$AUTH" -H "content-type: application/json" -d '{"name":"offline"}')
HOOK=$(node -p "JSON.parse(process.argv[1]).id" "$HOOK_JSON")
SECRET=$(node -p "JSON.parse(process.argv[1]).secret" "$HOOK_JSON")
FIRST=$(node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" "$SECRET" '{"title":"winword.exe started encoded PowerShell","severity":"high","command_line":"powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand SQBFAFgA"}' | sed 's/^202 //')
echo "$FIRST"
EVENT=$(node -p "JSON.parse(process.argv[1]).event_id" "$FIRST")
curl -s "$ADMIN/api/events/$EVENT" -H "$AUTH" | node -p "const a = JSON.parse(require('fs').readFileSync(0,'utf8')).answer; JSON.stringify({verdict:a.verdict, severity:a.severity, source:a.source})"
curl -s "$ADMIN/api/cases" -H "$AUTH"
```

```text
{"event_id":"<event-id>","runs":[],"duplicate":false}
{"verdict":"suspicious","severity":"high","source":"offline-rules"}
[]
```

Nothing ran and no case was opened: the answer is a reading from the offline rules, worked out on your machine when you
ask for it. The rules only know what they know.

## 4. Triage with a workflow, still offline

With no `ANTHROPIC_API_KEY` set, the AI step uses the **offline heuristic provider**: a small deterministic rule set
that runs inside the process. It is not a language model. Setting a key later switches the step to a real model without
changing the workflow. A real model costs money per call: `SANTO_AI_DAILY_BUDGET_USD` caps the daily spend, after
which the offline provider answers (see [AI providers](concepts.md#ai-providers)).

```sh
curl -s -X POST "$ADMIN/api/workflows" -H "$AUTH" -H "content-type: application/json" --data-binary @- <<EOF
{
  "id": "offline-triage",
  "name": "Triage and open a case",
  "trigger": { "hook": "$HOOK" },
  "steps": [
    { "id": "triage", "type": "ai",
      "instruction": "Triage this security event. Reply as JSON with summary, severity.",
      "input": "{{ event.body }}", "expect_keys": ["severity", "summary"] },
    { "id": "open_case", "type": "case",
      "title": "{{ event.body.title }}", "severity": "{{ steps.triage.output.json.severity }}", "tags": ["selfhost"] }
  ]
}
EOF
```

```text
{"ok":true,"errors":[],"version":1...}
```

This workflow opens a case without asking anyone, which is safe here because nothing in it acts on the outside world.
A step that does (an `http` call or a pack action) takes the AI's output only after a person approves; see
[Concepts](concepts.md#taint).

```sh
node --disable-warning=ExperimentalWarning scripts/send.ts "$INGRESS/hook/$HOOK" "$SECRET" '{"title":"Failed login burst for admin","source_ip":"203.0.113.7"}'
sleep 1
curl -s "$ADMIN/api/cases" -H "$AUTH"
```

```text
202 {"event_id":"<event-id>","runs":["<run-id>"],"duplicate":false}
[{"id":"<case-id>","title":"Failed login burst for admin","severity":"medium","status":"open","tags_json":"[\"selfhost\"]",...}]
```

## 5. Check that it kept its word

```sh
curl -s "$ADMIN/api/audit/verify" -H "$AUTH"
```

```text
{"ok":true,"count":<count>,"head":"<hash>"}
```

Every step above is an entry in a hash chain; verification recomputes it end to end. If a file in `data/` is edited
by hand, this says where the chain breaks.

## 6. Keep it

Everything that is yours is in `data/` (and `packs/` if you added packs). To back up, stop the server and copy that
directory. Keep `data/master.key` with the database: the secrets in it are sealed under that key and cannot be
opened without it. Treat the directory like any credential store. To move to another machine, copy the folder and `data/` and start it there.

## Optional local tools

Two developer tools can be linked from the console. Both are **off** unless their variable is set, each accepts only an
address of the form `http://127.0.0.1:<port>`, and tenants never get them. The test of this page does not run them.

| Variable | What it does |
|---|---|
| `SANTO_CLAUDE_URL` | the console's `#/claude` screen frames a separate local program, `otto/claude/` (in the folder above this one), which runs your own installed and signed-in Claude Code on the project folder |
| `SANTO_MISSION_CONTROL_URL` | `/mission-control` on the admin port redirects to that address, for a link in developer mode |

The Claude Code program **can change files and run commands**, so it is not part of the app, which reads text an
attacker can write. It is a separate process on its own loopback port with its own key, and SANTO does not read your
Claude sign-in. It runs Claude Code in `manual`, `plan` or `acceptEdits` mode (never bypassing permissions), and shows
Claude Code's permission questions as Allow / Deny cards; in `acceptEdits` mode Claude Code edits files without
asking. The screen draws many characters that can hide or reorder text (the text-direction and zero-width ones among
them) as `[U+XXXX]`; only the display changes. This was read from its source, not run, and the list is not every
character that can mislead, so read commands carefully and scroll to the end of long ones. It keeps the conversation on disk in its own data
folder. Claude Code is a hosted model: what you send it, and
the files it reads, leave your machine under your own account. This page does not say whether Anthropic's terms allow
shipping such a frame in a product; treat it as a tool for your own machine.

Next: [users and roles](users.md) to replace the bootstrap token, [a pack](packs.md) to connect a service, and
[Guardrails](guardrails.md) to cap what a workflow may do.
