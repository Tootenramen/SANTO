# The SANTO page and the app, compared

The [SANTO preview page](https://tootenramen.github.io/SANTO-Preview/) states the concept, and labels itself
"Concept preview, not a released product". This page says what the app in this folder (the console is named
**SANTO** and follows the page's look since `895e023`; headers, routes and the folder keep `santo`) does about each of its claims. Last compared in full on 2026-11-27 against the local copy of the page, version 26,
and the code at `19bfbf8`; the rows on choosing the output, a new tool, ANA and CELIA were re-checked at `4deec20`. Work is in progress, so check the [changelog](../CHANGELOG.md) for what landed since.

**Built** means the code does it and tests cover it. **Partly** means some of it, with the limit stated.
**Not built** means the app does not do it today.

## The largest gap: no assembly

The page says: "No playbooks. No assembly. No second job." and "The first alert is the first answer."

**Partly.** An alert that matches no enabled workflow is checked, stored raw and its shape learned, and reading it
([`GET /api/events/:id`](api.md#get-apieventsid)) gives an answer from the offline rules: a verdict, severity, the
rules that fired, what to check next and a plain-text briefing. The rules are a fixed list: an event they do not
recognise reads as unknown or routine, which is not proof it is safe. No case is opened until a person asks
([`POST /api/cases`](api.md#post-apicases), one request), and no action is proposed. `docs.test.ts` checks that
reading the answer writes nothing. In the console, opening an event shows the answer, with one press to open a case, and the **Briefing** screen lists
what came in and what needs you first. **Home** shows the first three of those rows.

The console also has **First light**: it sends one of four sample alerts, each marked SIMULATED, and shows a verdict, a
case and a written briefing with nothing for you to build. Behind it the console saves a two-step reader (a
suggest-only agent, then a case), switches it on only while the sample goes in, and binds it to a hook of its own. It
reads those samples, not your tools' alerts.

First light can also send all eight [first-run samples](first-watch.md) at once, with no workflow built or switched on
and no case opened, and then shows the briefing. If you already have a workflow that would run on them, it names it and
asks before sending.

For more than that, you install one of the [templates](templates-catalog.md) (installed switched off), set the secrets
it asks for and enable it, or write or draft a workflow.

## How it works

| The page says | Today |
|---|---|
| "Choose the output. SANTO handles everything between." (verdict, case, report, action, briefing; "1 interface") | **Partly.** In the console an opened event lists all five in one place, each marked ready or saying what it needs. The verdict and a briefing are there with no workflow; a case takes one press and the report is written from that case. For actions it shows what the event's runs did or are waiting on; with no run it says an action needs a workflow that you switch on. It is not one choice after which the rest happens. A [watch briefing](api.md#get-apibriefing) of the last 1 to 168 hours is separate, also with no workflow. |
| "0 playbooks to write before it is useful" | **Partly.** You can start from a template instead of writing one, but you still install, configure and enable it. |
| "A new tool arrives: SANTO learns it" | **Partly.** The listener takes any content type and records the payload's field paths and types. It does not work out what the alert means or what to do about it. Code that says which offline field rules and templates those fields could serve exists (`server/ai/readable.ts`, 68d04e4), but no route or screen uses it. Having the fields is not detecting anything. |
| "A vendor you rely on: supported on demand" | **Partly.** A connector pack can be generated from `curl` examples or an OpenAPI document ([API](api.md)). It is a draft that a person has to check against the real service. |
| "Hands back answers, decisions and finished work before the alert is even read" | **Partly.** The offline answer is worked out when the event is read through the API. Finished work needs an enabled workflow: its run starts when the event arrives; anything that acts on AI output waits for a person. |

## The system

| The page says | Today |
|---|---|
| OTTO "builds continuously"; ready for every new technique "before it reaches your desk" | **Not built** as a product feature. OTTO (`Tools/`) is the factory that develops this code. The running app does not update its own detections or learn new techniques. |
| ANA, an agent that "learns your environment and never forgets it" | **Not built** as that. The app has bounded [agent steps](concepts.md) and an offline analyst. Rules for facts a person confirms ("this host is a backup server", each expiring within 365 days) exist (`server/ai/memory.ts`, cc822d9), with nothing that stores them and no screen. The name `ana` also appears on one gate route (`POST /api/ana/request`), which asks for a policy decision and executes nothing. |
| CELIA, the strategist that scores threats and tasks and puts the top 20% first | **Partly,** for alerts only, not tasks or opportunities. The [watch briefing](api.md#get-apibriefing) names the top fifth (at most 5) under `do_first`, with each score shown as named parts; fixed weights, not measured against analysts' decisions, and it hides and lowers nothing. The console's Briefing screen does not list it separately; it is in the Markdown you can copy from there. The code calls it CECELIA. CELIA in the console and API is something else, a deterministic [policy gate](../security/CELIA.md): allow, deny or confirm. |
| POWER: "describe what you want. It is built, dry-run and explained" | **Partly.** The POWER screen drafts a workflow from a sentence and a hook's learned fields, saves it switched off, dry-runs it on a stored event and unlocks Enable only after a test and your review. It needs a hook first. |
| FAST (the mentor beside POWER) | **Partly.** Templates carry guided lab steps and the app explains runs and triggers. There is no separate mentor. |

## Trust

| The page says | Today |
|---|---|
| "Runs on your network. Your data never leaves." / "100% of your data stays on your network" | **Partly.** With no API key, no local-model config and no local-model token, AI is the built-in offline analyst. Data does leave when an enabled workflow calls an outside service (some pack actions need no approval: `urlscan.submit` sends a link once its key is set), and when a hosted model is configured. With `ANTHROPIC_API_KEY` set, a failed [local model](concepts.md#a-model-on-your-own-network-labase) call falls back to the hosted provider; the [posture check](guardrails.md#the-posture-check) reports that, and a local model reached without TLS. [Which models can see your data](models-and-data.md) lists what each call sends. |
| "Event data is pseudonymized before any model ever sees it" | **Partly.** `ai` and `agent` steps replace recognised patterns (addresses, emails, credentials, tokens, card, social security and phone numbers). Person, user and host names are **not** replaced. An `ai` step can switch this off with `"redact": false`. The text you type to draft a workflow is sent as typed. |
| "Nothing acts without you. SANTO proposes. A human approves." | **Built for AI output:** it is [tainted](taint-in-action.md) and cannot reach an outbound call without a later approval. A workflow you enabled can still act on data that did not come from a model without asking each time, unless it has an approval step or the pack action requires one. Enabling it is the decision. |
| "AI output is treated as untrusted by design" | **Built.** See the [security model](security-model.md). |
| "A tamper-evident, hash-chained audit trail of every run, step and decision" | **Built.** See [Proving what ran](receipts.md). A hash chain shows edits inside the record; to catch a rewritten or cut-off record, keep a signed export or the chain head elsewhere. |
| "Open source end to end. Read every line." | **Not yet.** The repository is private and this folder has no license file. You can read the code you are given. Self-hosting [works from a clean copy](selfhost.md). |
| NIST SP 800-53, ISO 27001, SOC 2, PCI DSS, HIPAA, GDPR: "roadmap, not a certification claim" | **Not built.** There is no control mapping in the app, and no certification. |

The page's sample feed is labelled "Illustrative output". It is not output from this app.
