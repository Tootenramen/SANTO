# SANTO guide

SANTO takes in what your security tools send, reads it, proposes automations, and acts only as a person has allowed. This
guide describes the app in this folder, which is pre-release.

Every page here is checked by `docs/guide/docs.test.ts`, which runs in `npm test`: walkthroughs are executed command by
command against a real server, references are compared with the code. A page that stops being true turns the build red.

**Start here**

- [Your first watch, with nothing built](first-watch.md): eight SIMULATED alerts arrive and the briefing says which need a person. No workflow, no model. Executed.
- [Quickstart](quickstart.md): a signed webhook, AI triage, a human approval and a case, in five minutes. Executed.
- [Drafts SANTO builds for you](concepts.md#drafts-santo-builds-for-you) and [ANA, the guide in the
  console](concepts.md#ana-the-guide-in-the-console): automations proposed without writing one, and help on each screen.
- [Concepts](concepts.md): hooks, events, workflows and their step types, packs, expressions, runs, approvals, taint,
  cases, secrets, the audit chain.

**Do a task**

- [Self-host, offline](selfhost.md): from a clean copy of the folder to a first answer and a first case with no
  install, no key and no network. Executed on a `git archive` export.
- [Start from a playbook template](templates.md): try a ready-made playbook on a synthetic event, install it disabled,
  read its readiness checklist. Executed.
- [Template catalog](templates-catalog.md): every playbook template with its ATT&CK techniques, packs and secrets.
- [CrowdStrike, end to end](crowdstrike.md): the stand-in demo and connecting a real account. Not tested against CrowdStrike.
  Generated from `templates/*.json` and checked.
- [Watch the guardrail work](taint-in-action.md): an AI answer is refused at an outbound call until a person approves.
  Executed.
- [Users, roles and separation of duties](users.md): replace the bootstrap token with accounts. Executed.
- [Working a case](cases.md): triage, assign, evidence by hash, merge, resolve, read the timeline. Executed.
- [Suppress repeats, and test a change first](change-safely.md): a watchlist table that stops duplicate cases, and a
  draft simulated against stored events before it is saved. Executed.
- [Proving what ran](receipts.md): a signed run receipt verified offline, a forgery caught, version history and
  rollback. Executed.
- [Ask the person who did it](end-user-tasks.md): a workflow asks an end user a question by link and waits; hook
  forms as a public input contract. Executed.
- [Guardrails](guardrails.md): an action cap that dead-letters a runaway, pack undo and run rollback, the posture
  check. Executed.
- [Writing a pack](packs.md): connect a service declaratively; the test loads the page's pack and checks the exact
  request it sends.
- [Troubleshooting](troubleshooting.md): every refusal and failure code, what it means and what to change.

**Reference**

- [Admin and ingress API](api.md): every route, with the permission it needs.
- [Architecture](architecture.md): the pieces, the trust boundaries, where the CELIA gate fits, and what is verified,
  simulated or not built, with the test that proves each.
- [Security model](security-model.md): what SANTO guarantees and the tests that prove it.
- [The SANTO page and the app](page-vs-app.md): each claim on the public page, and what the app does about it today.
- [Which models can see your data](models-and-data.md): the routes and their order, what each kind of call sends, and
  what is replaced first.
- [Comparison](comparison.md): how it stands against seven vendors, with cited sources.
- [Benchmarks](../../bench/RESULTS.md): measured throughput and latency on real HTTP and SQLite, with the command
  that produced each number.
- [Changelog](../CHANGELOG.md): what changed, by commit.
