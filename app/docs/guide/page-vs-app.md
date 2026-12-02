# The SANTO page and the app, compared

The [SANTO page](https://tootenramen.github.io/SANTO/) states the concept and calls itself pre-release. This page says
what the app in this folder does about each claim. It was compared with the **text** of the repository's `index.html`
and the code at `b5aa8aa` on 2026-11-29, after the page was largely rewritten (the drafter rows: `eb7620d`, same day). Claims made only inside the page's
videos, images, sound or animation were not read, and the published copy was not fetched. Work is in progress, so check
the [changelog](../CHANGELOG.md) for what landed since.

**Built** means the code does it and tests cover it. **Partly** means some of it, with the limit stated.
**Not built** means the app does not do it today. Console behaviour here is read from the source (`web/src`); the
documentation lane has not run the console in a browser.

## The largest claim: you do not build it

The page says: "Stop building automation. Start owning it.", "No playbooks to wire by hand", "Security automation that
does the work." and, further down, "Not software you assemble." and "No cutting. No polishing. No assembly." Its own
questions section is more careful: "The goal is no."

**Partly.** An alert that matches no enabled workflow is checked, stored raw and its shape learned, and reading it
([`GET /api/events/:id`](api.md#get-apieventsid)) gives an answer from the offline rules: a verdict, severity, the
rules that fired, what to check next and a plain-text briefing. The rules are a fixed list: an event they do not
recognise reads as unknown or routine, which is not proof it is safe. No case is opened until a person asks, and no
action is proposed. `docs.test.ts` checks that reading the answer writes nothing.

For work that acts, SANTO now [drafts automations for you](concepts.md#drafts-santo-builds-for-you) from its shipped
templates, so you need not write one; the console lists them on Home and on the hook's page. What is still yours: connect the tool, set its keys, read the draft, and have a
signed-in admin turn it on. A draft is chosen by your connected packs and your source's field names. It is not written
for your environment, and a match does not mean its trigger will fire. The packs are tested against local mocks, not the
vendors' services.

"The goal is no" describes the app. "No playbooks to wire by hand" and "No assembly" go further than it does: keys and
settings are needed, a draft may not fit your events, and what no template covers you write or describe yourself.

## What the upper page says

| The page says | Today |
|---|---|
| "SANTO takes in your security alerts, ranks them, explains them in plain words ... and records every move." | **Built,** by offline rules with a fixed list of patterns: every alert gets an answer, the [briefing](api.md#get-apibriefing) ranks what needs a person, and the [audit chain](receipts.md) records what happens. What the rules do not know reads as unknown or routine. |
| "An alert goes in. An answer comes out." A verdict, a case, a briefing | **Built,** except that the case is not automatic: you open one from the alert or the briefing, or an enabled workflow opens it. |
| "Open a case straight from the alert, with its notes." | **Built** ([`POST /api/cases`](api.md#post-apicases)): the briefing text is the first comment. |
| "Say it. SANTO drafts the automation." / "Say what you want in plain words" | **Partly,** and the largest gap today. See POWER below. |
| The window that plays one alert through, marked "SANTO simulation · made-up data" | It is labelled an illustration. It shows POWER turning "Open a case, ask me, then sign that account out." into three steps. **Without a model the app gets two of the three:** for that sentence the offline drafter returns the case and approval steps and no sign-out, with notes saying it cannot write that action and that you must add it after the approval (tried on `eb7620d`). The documentation lane has not tried it with a model. |
| "You approve before a draft runs" / "Drafts wait for a person before they run." | **Built.** A drafted automation does not run until a person turns it on. |
| "It teaches you while you use it." Guided setup, plain explanations | **Built** ([ANA](concepts.md#ana-the-guide-in-the-console)). |
| "Check the chain with one click." | **Built:** the console's Audit chain screen has a verify button. A chain alone cannot show it was cut off or rewritten whole ([security model](security-model.md)). |
| "Learn the builder before you get value" (listed as the other way) | An answer, the ranking and cases need [no workflow](first-watch.md). |
| "The record writes itself" / "Write the notes by hand" (the other way) | **Partly.** The audit chain, the case timeline, the first comment and the [handover brief](api.md#get-apicasesidbrief) are written for you. An analyst's own findings are still typed by hand. |

## Follow the light

| The page says | Today |
|---|---|
| "Your tool sends it in. SANTO keeps it exactly as it came." | **Built,** with one exception you choose: a hook with `redact_paths` stores the redacted body. What is stored cannot be updated or deleted through the app or by a database query ([security model](security-model.md)). |
| CELIA "ranks what needs you, and shows you why", with "fixed points you can read" | **Built for alerts.** The [briefing](api.md#get-apibriefing) picks a top fifth (at most 5) as "Do first", each score shown as named parts, on the console's Home and Briefing screens. The points are fixed, use no model and have not been measured against analysts' decisions. It does not rank tasks or anything but alerts. In the console and API, "CELIA" also names a separate [policy gate](../security/CELIA.md) for agents. |
| ANA "explains the screen, the draft and what's waiting on you" and walks you through it | **Built** as fixed explanations from the server's records, with a setup checklist and a walkthrough ([ANA](concepts.md#ana-the-guide-in-the-console)). |
| "Ask her in chat with a local model." | **Built,** with local models only ([`POST /api/ana/chat`](api.md#post-apianachat)). Tested with fake model servers; the documentation lane has not tried a real one. The chat's text can be wrong, and what you type is not pseudonymized. |
| "She advises. You decide." | **Built.** The chat model gets no tools and nothing reads its answer but you; ANA has no button that acts or approves. |
| POWER "is built to draft" automation from plain words; "Test it. Approve it. Then it can run." | **Partly.** The POWER screen drafts a workflow from a sentence and a hook's learned fields, saves it switched off, dry-runs it on a stored event and unlocks Enable after a test and your review. Without a model, the offline drafter writes only AI triage, case, approval, send and log steps, and says so in its notes. A draft that sends something may carry a placeholder address you must replace. "Enable after review" is the console's rule: the API enables a ready workflow for any user with `workflows.write`. |
| "Read it. Try it. Say yes or say no. That call is yours." | **Built** for drafts: read the exact steps, dry-run on a sample, and only a signed-in admin turns it on. A dry run has no reply from the real service, so it cannot show what depends on one. |
| "Every move into proof. It all goes on a trail you can check." | **Built.** A hash-chained audit log, with signed exports and run receipts ([Proving what ran](receipts.md)). A chain alone cannot show that it was cut off or rewritten whole: keep a signed export or the chain head elsewhere. |

## The banner and the team

| The page says | Today |
|---|---|
| "Self-hosted" | **Built.** It [runs from a clean copy](selfhost.md) with Node and nothing to install. Data leaves when an enabled workflow calls an outside service, or when you configure a hosted model ([which models can see your data](models-and-data.md)). |
| "Self-hosted and open source", "Apache 2.0." / "The code is public" | The folder above this one holds an Apache 2.0 `LICENSE`. Commit d9fc896 records that the repository is public; the documentation lane has not checked that on GitHub, or which commits are there. |
| "Where does it run? ... Today that means Windows with Node.js 24." | Matches. [Behaviour outside Windows](architecture.md#what-is-verified-simulated-and-not-built) is not tested. |
| "Does the AI act on its own? ANA only advises. Drafts are built to wait for a person" | True of ANA and of drafts. In a workflow you have **turned on**, AI steps run without asking: an AI answer can open a case, write a log line or a table row, and an `agent` step runs its read-only lookups itself. Anything outbound that uses AI output, and every action an agent proposes, needs a person's approval. |
| "Human approval" | **Built for AI output:** it is [tainted](taint-in-action.md) and cannot reach an outbound call without a later approval. A workflow you enabled can act on data that did not come from a model without asking each time, unless it has an approval step or the pack action requires one. |
| "Audit trail" | **Built.** See above. |
| OTTO, "Relentless. Never-ending.", shown with screens "from Mission Control, the factory's dashboard" | This describes how the code is developed (`Tools/`), not a feature of the running app. The app's Developer Mode screen can link to the factory's dashboard when the operator sets it up, and cannot start a lane. |
| "Request early access" | Not part of the app. |
| "Pre-release app. Made-up data." | Matches: the app has no tagged release. |

## Not on this version of the page

Earlier versions claimed that data never leaves, that event data is pseudonymized before any model sees it and a
compliance roadmap. The page text no longer says these. For the record: pseudonymizing replaces
recognised patterns and **not** names of people, users or hosts, some calls are not pseudonymized at all
([what is sent](models-and-data.md#what-is-sent)), and there is no compliance mapping or certification.
