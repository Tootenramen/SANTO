# SANTO

The console is named SANTO. The engine underneath is **SANTO**: the guide, the folder, headers and routes use that
name.

Self-hosted security automation. One **universal webhook listener** takes what your tools send, stores it raw, learns
its shape and starts the workflows that match. AI reads and drafts; its output cannot reach anything that acts until a
person approves; every step goes into a hash-chained audit log.

**Where it stands:** the [SANTO preview page](https://tootenramen.github.io/SANTO-Preview/) describes where this is
going. With no workflow built, every stored event already gets a read-only answer from fixed offline rules (verdict,
why, what to check, a briefing), shown when you open the event in the console, a person can open a case from it, and
`GET /api/briefing` says what came in and what to read first. Acting on any of it needs a workflow. [The page and the app, compared](docs/guide/page-vs-app.md) goes through every claim.

## Run it

You need Node 24 or newer. The server has no dependencies, so there is nothing to install or build.

```
npm start
```

| Address | What it is |
|---|---|
| `http://127.0.0.1:4781/hook/<id>` | the webhook listener, the only port you would ever expose (put TLS in front) |
| `http://127.0.0.1:4782/` | the console and admin API, loopback only |

On first run it prints a console link that carries the admin token (also saved in `data/api.token`). Open it and create
your admin user; the bootstrap token then stops working. Your data, the master key that seals secrets and the token
live in `data/`. Back up that folder and keep it private.

**First look:** [your first watch, with nothing built](docs/guide/first-watch.md) sends eight SIMULATED alerts and reads the
briefing.

**First case:** follow the [Quickstart](docs/guide/quickstart.md) (a signed alert, AI triage, your approval, a case).
Or in the console: connect a tool, pick a playbook from the library, try it on its sample events (nothing is sent),
install it, set what its readiness list asks for, and enable it.

## What is in it

- **Listener:** HMAC (including GitHub and Slack schemes), bearer or open hooks; replay window, idempotency, size and
  rate limits, redaction before storage; immutable raw events.
- **Workflows:** conditions, approvals, loops, parallel branches, waits, schedules, retries, sub-workflows, data
  tables, end-user questions and forms; versions, rollback, dry run and simulation on stored events.
- **Playbooks and connectors:** a [template catalog](docs/guide/templates-catalog.md) and
  [declarative packs](docs/guide/packs.md).
- **Cases:** triage, assignment, deadlines, evidence pinned by hash, merge, timeline.
- **AI:** triage and investigation agents within step, token and budget limits. By default it is a built-in offline
  analyst (rules, no model). A hosted model (`ANTHROPIC_API_KEY`) or a model on your own network
  ([LABASE or VERDE](docs/guide/concepts.md#a-model-on-your-own-network-labase)) is opt-in; read the page-and-app comparison for what then leaves the machine.
- **Guardrails:** AI output is taint-tracked, secrets are sealed and masked, workflow calls cannot reach private or
  metadata addresses, users have roles, runs have signed receipts.

The [guide](docs/guide/README.md) is the full index; its walkthroughs and API reference are checked by the tests.

## Test it

```
npm test
```

The last full run docs has on record (2026-11-28, a clean clone of commit `41c056c`, Windows): 1004 tests, 997 passed,
1 failed, 1 skipped, 5 marked `todo` (open gaps). The failure was the typecheck: TypeScript is not installed on that
machine, so the types were not checked. The skip was the browser check, whose tools are not part of a clone.
`npm run typecheck` needs the development dependencies (`npm install`).

## Not verified, not built

- The folder above holds an Apache 2.0 `LICENSE` file. Docs has not checked whether the repository is public, and no
  release has been tagged.
- No compliance mapping or certification.
- Local models: docs has not run anything against a real model server.
- Connector packs are tested against mocks. Check a pack against the real service before you rely on it.
- Performance: only what [bench/RESULTS.md](bench/RESULTS.md) measured.

## How it is built

`Tools/` is OTTO, the factory that develops this code in lanes with file locks and a kill switch. It is not part of the
running app. Start with `CLAUDE.md` if you are working on the code.
