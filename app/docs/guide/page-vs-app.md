# The SANTO page and the app, compared

The [SANTO page](https://tootenramen.github.io/SANTO/) states the concept and calls itself pre-release. This page says
what the app in this folder does about each claim. It was compared with the **text** of the repository's `index.html`
(page version 1337) and the code at `4c7cdf4` on 2026-11-28 (the page text was unchanged from the previous comparison). Claims made only inside the page's videos, images, sound or
animation were not read, and the published copy was not fetched. Work is in progress, so check the
[changelog](../CHANGELOG.md) for what landed since.

**Built** means the code does it and tests cover it. **Partly** means some of it, with the limit stated.
**Not built** means the app does not do it today. Console behaviour here is read from the source (`web/src`); the
documentation lane has not run the console in a browser.

## The largest claim: no assembly

The page says: "It does the work for you.", "Not software you assemble." and "No cutting. No polishing. No assembly."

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

The words "No assembly" go further than the app does while keys and settings are needed.

## Follow the light

| The page says | Today |
|---|---|
| "Your tool sends it in. SANTO keeps it exactly as it came." | **Built,** with one exception you choose: a hook with `redact_paths` stores the redacted body. What is stored cannot be updated or deleted through the app or by a database query ([security model](security-model.md)). |
| CELIA "ranks what needs you, and shows you why", with "fixed points you can read" | **Built for alerts.** The [briefing](api.md#get-apibriefing) picks a top fifth (at most 5) as "Do first", each score shown as named parts, on the console's Home and Briefing screens. The points are fixed, use no model and have not been measured against analysts' decisions. It does not rank tasks or anything but alerts. In the console and API, "CELIA" also names a separate [policy gate](../security/CELIA.md) for agents. |
| ANA "explains the screen, the draft and what's waiting on you" and walks you through it | **Built** as fixed explanations from the server's records, with a setup checklist and a walkthrough ([ANA](concepts.md#ana-the-guide-in-the-console)). |
| "Ask her in chat with a local model." | **Built,** with local models only ([`POST /api/ana/chat`](api.md#post-apianachat)). Tested with fake model servers; the documentation lane has not tried a real one. The chat's text can be wrong, and what you type is not pseudonymized. |
| "She advises. You decide." | **Built.** The chat model gets no tools and nothing reads its answer but you; ANA has no button that acts or approves. |
| POWER "is built to draft" automation from plain words; "Test it. Approve it. Then it can run." | **Partly.** The POWER screen drafts a workflow from a sentence and a hook's learned fields, saves it switched off, dry-runs it on a stored event and unlocks Enable after a test and your review. Without a model, the offline drafter knows only a few kinds of step. A draft that sends something may carry a placeholder address you must replace. "Enable after review" is the console's rule: the API enables a ready workflow for any user with `workflows.write`. |
| "Read it. Try it. Say yes or say no. That call is yours." | **Built** for drafts: read the exact steps, dry-run on a sample, and only a signed-in admin turns it on. A dry run has no reply from the real service, so it cannot show what depends on one. |
| "Every move into proof. It all goes on a trail you can check." | **Built.** A hash-chained audit log, with signed exports and run receipts ([Proving what ran](receipts.md)). A chain alone cannot show that it was cut off or rewritten whole: keep a signed export or the chain head elsewhere. |

## The banner and the team

| The page says | Today |
|---|---|
| "Self-hosted" | **Built.** It [runs from a clean copy](selfhost.md) with Node and nothing to install. Data leaves when an enabled workflow calls an outside service, or when you configure a hosted model ([which models can see your data](models-and-data.md)). |
| "Human approval" | **Built for AI output:** it is [tainted](taint-in-action.md) and cannot reach an outbound call without a later approval. A workflow you enabled can act on data that did not come from a model without asking each time, unless it has an approval step or the pack action requires one. |
| "Audit trail" | **Built.** See above. |
| OTTO "is the factory that builds SANTO": lanes of AI workers that write and test its code | This describes how the code is developed (`Tools/`), not a feature of the running app. The app's Developer Mode screen can link to the factory's dashboard when the operator sets it up, and cannot start a lane. |
| "SANTO is built to change that" (the queue, the night page) | A goal. No measurement of time saved or alert load for real users exists. The [metrics](api.md#get-apimetrics) report an operator's own estimate and label it as one. |
| "Request early access" | Not part of the app. |
| "Pre-release app. Made-up data." | Matches: the app has no tagged release. |

## Not on this version of the page

Earlier versions claimed that data never leaves, that event data is pseudonymized before any model sees it, "open source
end to end" and a compliance roadmap. The page text no longer says these. For the record: pseudonymizing replaces
recognised patterns and **not** names of people, users or hosts, some calls are not pseudonymized at all
([what is sent](models-and-data.md#what-is-sent)), there is no compliance mapping or certification, and the folder above
this one now holds an Apache 2.0 `LICENSE`. The repository's `README.md` says "open source"; this page did not check
whether the repository is public.
