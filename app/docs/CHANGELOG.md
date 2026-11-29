# Changelog

What changed for someone running or building on SANTO, newest first. Each entry names the commit that delivered
it; `docs/guide/docs.test.ts` checks that every commit named in a current entry is in this branch's history. No releases
have been tagged yet.

**Older hashes cannot be looked up here.** The history has been squashed into one commit twice: when the engine was
imported (2026-11-21), and when the repository was started again under the SANTO name (2026-11-28, `7bc66ce`). Hashes in
entries dated before 2026-11-28 are not part of this branch, so the test checks only entries from that day on. Those
older entries were written under the engine's earlier name.

## 2026-11-28

**Known gaps today**
- The engine's [last check](guide/concepts.md#step-types) is off after an alarm once the run makes any later change,
  related or not, and a step that asks for no verdict or severity, whose answer decides nothing, is not a triage when
  its reply has neither.
- The offline rules are a fixed list: the last check opens a case only for events they read as an attack.
- The warning about where a proposed target [came from](guide/concepts.md#approvals) does not show when the sender can
  set a real field of the event, and an approval after a plain `ai` step has none.

**Open gaps filed late today**
- Many shipped templates quote event text, such as an app or file name, into a chat message. Only the Discord pack
  stops such text from pinging people; in other chat tools it might ping a channel or disguise a link (found by reading
  the packs, not tried against a live service).
- Because an agent's target must now be whole, an agent cannot propose an action on a sender's domain that appears only
  inside an email address.

**Fixed: values that reached a model unhidden** (23f63d7, bfb2fc7, abf00a9, 583381d)
- SANTO replaces recognised values with placeholders before event text goes to a model. Several slipped through. In a
  JSON event, a value at the **start of a line** inside a text field was sent as it was: in a test with made-up values,
  8 of 10 kinds (IP and MAC addresses, AWS key ids, GitHub and Slack tokens, card, social security and phone numbers),
  and email and IPv6 addresses were cut wrongly. Entra guest sign-in names were not hidden, names with an apostrophe or
  non-ASCII letters only half, and PEM private keys and `Basic` authorization values went whole.
- This applied to every model route that pseudonymizes, a hosted one too. **If a hosted model was configured on an
  earlier commit, assume such values in your events reached it, and consider replacing any keys or passwords among
  them.** Restart a running server to get the fix. JSON three strings deep is still not read this way.
- A first version of the name fix could freeze the server on a crafted event; it was fixed the same day (583381d).

**A gate on any model key counts** (7d98a28)
- The engine's last check now also treats a step as a triage when a condition reads anything it answered, such as
  `escalate` or `priority`. A recognised attack such a gate waved off now gets a case. This includes a gate written with
  brackets, such as `steps['triage'].output.json.escalate`, which was missed at first (0a0d2ce).

**`num()` is stricter** (7b426d9)
- Blank text and `true` or `false` are no longer read as 0 or 1 by `num()`, so a count nobody sent is not zero. A
  condition of your own that relied on that now compares as false.

**Yes and no sent as text** (fa6e72c, fe33b73)
- 18 shipped templates also read `"yes"`, `"no"`, `1` and `0` now, and an unclear value opens a "NOT judged" case.
- Expressions have a new function, [`bool()`](guide/concepts.md#expressions-and-templates).
- A model's draft whose condition would misread a yes or no sent as text goes back to the model (5418ae5), and a draft
  that dropped the condition you seemed to ask for now says it runs on every event (7b832c8).

**Confirmed facts about your environment** (7af63e7, 6e3d70b)
- An admin who is signed in can confirm facts such as "this host is a domain controller", through the
  [API](guide/api.md#post-apimemory); the console has no screen yet. They add a note beside an event's reading and can
  raise a row in the briefing's "do first". They change no reading, go into no prompt, and expire
  ([confirmed facts](guide/concepts.md#confirmed-facts)).

**Limit who may use a secret** (8a974ca, cad005e)
- An admin can now say which workflows, poll sources and packs may use a secret, with
  [`POST /api/secrets/:id/scopes`](guide/api.md#post-apisecretsidscopes), or offline with
  `server/security/scopesecret.ts`. The console cannot set it yet.
- The [posture check](guide/api.md#get-apiposture) reports a stored secret that would travel over plain HTTP, from a
  workflow step, a poll source or a pack's settings, as `egress.secret_cleartext` (79d40aa, 73758cf).

**Templates and events that differ from the samples** (b5ad593, fe19645, 1b3b080)
- 18 shipped templates no longer read a boolean sent as text the wrong way round: before, `"false"` could close a real
  alert.
- 18 templates now open a "NOT judged" case when the field that decides is missing, where they logged a clean result,
  and 19 do when a count or score is not a number, such as `"n/a"` (a66af3f).
- A Have I Been Pwned reply with no breach list now reads as unknown, not as "no breach on record".
- Workflows you installed earlier are your own copies and do not change. Tested against fake services.

**Approvals show where a proposed target came from** (c20c2ef, 39b65d7)
- A test of a local model proposed an address planted in an alert's text 15 times of 15. The approval now says where each
  value came from and warns when it is only mentioned in text or found nowhere. It informs; it does not block.
- An agent's proposed action may no longer name an IPv4 address, email address, URL or file hash that appears nowhere in
  the event, a lookup or the goal (0cecaf3). It must be there whole, not as a piece of a longer value (c92b458), and
  an email or IPv4 address in a lookup must be whole too (7597eb7).
- In the console, the warnings now stand above the explanation's scrolling box, and the builder no longer offers
  "continue on error" on an approval (439ab5e; the documentation lane has not run it in a browser).

**The last check covers more** (4979c25, 6f8ae1d, bf663ad)
- It now covers an `agent` step, and an `ai` step whose rating the workflow reads even when the reply is plain text or
  uses another shape.
- It now runs when a run ends failed, including after a restart or an internal error (df02781, 2fbf86d, ebe94a8). Before,
  a sender who could make a later step fail could leave a recognised attack with no case.

**Deeply nested events** (2334fee, 473bebb)
- Before, JSON nested a few thousand levels was stored, ran no workflow, and its retry was answered as a duplicate. Now
  [only 100 levels are kept](guide/concepts.md#events) in the parsed body and the rest becomes text; the stored bytes are
  unchanged. The console shows very deep values on one line.

**Smaller changes**
- ANA's chat can say which drafts SANTO proposes for each hook that is on; the shipped titles go to your local model
  (c53ff10).
- The CELIA policy gate takes the strictest matching rule in any file order and refuses some path spellings that stepped
  around a rule (0f61268, 2e14f65; see `security/CELIA.md`).
- A drafted workflow has every web address the model chose replaced, however large the draft (183ce7d).

**Fixes** (0c6eb38, dd4460c)
- A web or pack step that asks to wait longer than 30 seconds now does, up to 60 seconds; before, it was cut at 30.
- The Claude Code screen draws characters that can hide or reorder text as `[U+XXXX]`, so its Allow / Deny card is not
  reordered by them (read from its source; not run by the docs lane).

**Fixed: a sender could skip an approval** (e089c89)
- Before this commit, an `approval` step with `continue_on_error` that failed to be prepared was passed over, and what
  was behind it could be sent with nobody asked. Whoever sent the event could cause it with an over-long field quoted in
  the message. The console's builder offered the flag on approval steps; no shipped template set it there. Saving now
  refuses the flag, and the engine ignores it on stored workflows ([approvals](guide/concepts.md#approvals)). If you ran
  such a workflow on an earlier commit, check its runs: a skipped approval left its step `failed` in a run that went on.

**One failed action need not stop the next** (e7208d7)
- A top-level step can set [`fail_at_end`](guide/concepts.md#workflows) with `continue_on_error`: the steps after it
  still run, and the run ends `failed`, goes to the dead letters and is written on its cases. Requeuing it starts over,
  so successful actions would be attempted again.

**An alarm word alone no longer hides a recognised attack** (e66b541)
- When the model raised the alarm but the run opened, asked, changed and started nothing, the engine now opens its own
  case for an event the rules read as an attack. A workflow that only logs such an event will now get a case. Only what
  the run did after that triage counts, so an earlier `POST` lookup does not turn the check off (31f086c).

**A notice that fails no longer cancels the approval** (71ec15a)
- In 17 shipped templates, a page, chat post, ticket or log sent before the approval stopped the run when it failed, so
  the containment was never offered. Those steps now go on, the approval says the notice failed, and the run still ends
  failed. Tested against fake services. A workflow you already installed from a template is your own copy and does not
  change.
- In four more templates, a page or ticket service that was down no longer stops the run before its case is opened
  (d0a913b).

**A severity with no verdict is covered too** (21254b3, 0388a11)
- A triage that sends only a severity now counts: only the model's own `high` or `critical` is an alarm, so a low word on
  your own scale no longer closes a recognised attack with no case. This includes a failed triage that asked for a
  severity under `continue_on_error`, also when that triage sits inside `foreach` or `parallel`.

**A partly done change is not accepted** (dfc3f22)
- Ten pack actions now say how to read a refusal inside a success reply, and CrowdStrike and SentinelOne containment and
  release must confirm at least as many targets as were asked for. A two-host undo that confirms one is now `failed`
  and can be retried. A forward call that falls short is recorded `confirmed: false`. Judged against replies written for
  our own tests; no live service was called ([undo and acceptance](guide/packs.md#undo-and-acceptance)).

- Entra ID session revoke and Defender isolate and release replies are judged too, and the four shipped templates that
  call them open a "NOT confirmed" case. The rules come from Microsoft's public reference and were not tried on a
  tenant (9c42556).

**A failed triage cannot hide a recognised attack** (26347e3)
- When an `ai` step that asks for a verdict fails under `continue_on_error`, the engine's
  [last check](guide/concepts.md#step-types) now applies to it too.

**What a source's fields allow** (de8ad32, 5fb0603)
- The [drafts listing](guide/api.md#get-apihooksiddrafts) now returns `coverage`: how many events a hook has sent, which
  offline field rules have the fields they need or only some, and how many templates match too loosely to be drafted for
  their fields. It comes from field names and types, so it does not say a rule or template will fire.
- The console shows it on the hook's page (read from its source by the docs lane, not run by it).

**Failures and undecided agents reach a person** (2b74dd1, 23eb1a0)
- A failed run is now written on the timeline of each case it opened or joined, so a case does not read as handled when
  the run behind it stopped. In the console the case says this first, with a link to the run, and ANA says it too
  (de4f92b; read from the commit, not run by the docs lane).
- An agent step whose final verdict is `unknown` now escalates, however confident the model says it is.
- A case's [handover brief](guide/api.md#get-apicasesidbrief) lists runs that did not finish as its first open
  questions (52de7ca). A readiness warning no longer ends with an instruction meant for the drafting model (5ab5b15).
- The agent offers the model a read tool only once the data holds something it could be asked about, so a model is not
  invited to invent an address to look up (2aff81c).

**Breaking: the product and its identifiers are now named SANTO** (7bc66ce)
- The database is `data/santo.db`, environment variables start with `SANTO_`, the default signature scheme is `santo`
  with the header `x-santo-signature`, and signed receipts, audit exports and pack signatures use `santo.` format names.
  Sealed secrets are bound to a `santo.` label too. There is no migration in the code: do not expect a data directory,
  hook sender or signed file from an earlier build under the old name to work. (Read from the code; not tried on an old
  install.) No release had been tagged.

**New**
- When the rules read an attack, the model did not raise the alarm and the run showed it to nobody, the engine
  [opens a case itself](guide/concepts.md#step-types), whatever words the workflow's verdicts use (f3a1546).
- Workflow [readiness](guide/api.md#get-apiworkflowsidreadiness) warns about references that would read as nothing. It
  does not block (8c14d89), and the console shows the warnings (9e8c58d). A dismissal no verdict word could replace is
  audited as `ai.dismissal_kept` (8c14d89).
- [Drafts SANTO builds for you](guide/concepts.md#drafts-santo-builds-for-you): a hook's page proposes automations from
  the templates that fit your connected packs and the fields the source sends. Read one, dry-run it on a sample, and a
  signed-in admin turns it on. The approval is refused if what was shown has changed. No model chooses them (7bc66ce).
- [ANA](guide/concepts.md#ana-the-guide-in-the-console), the guide in the console: fixed explanations from the server's
  records, an optional chat answered only by local models, a first-launch setup screen and a walkthrough (7bc66ce).
  "Explain this" also covers events, cases and waiting approvals (41e8ec7).
- [Optional local tools](guide/selfhost.md#optional-local-tools), off unless set: a Claude Code screen served by a
  separate program, and a link to Mission Control (7bc66ce).
- A pack can say how to tell that a service accepted an undo ([`accepted_when`](guide/packs.md#undo-and-acceptance)).
  CrowdStrike's `lift_containment` uses it. The CrowdStrike pack is **built from public docs, not tested against
  CrowdStrike** (7bc66ce).
- The Cloudflare and SentinelOne undos have the same kind of rule, and seven shipped templates no longer report success
  when a service answers `2xx` and refuses inside the reply: they open a "NOT confirmed" case or say so in the approval.
  Tested against our own mocks only (973d68c).

**Changed**
- A pack's `accepted_when` now sees the request (`input`) as well as the reply, and is read on ordinary calls too: a
  reply that fails it does not fail the step, but the record says `confirmed: false` and the audit says
  `action.unconfirmed`
  ([undo and acceptance](guide/packs.md#undo-and-acceptance)) (643dfdb). The console's run page marks such a step "not
  confirmed" (cd11588), `foreach` and `parallel` steps included (ba9585e).
- A run and its rollback now name the changes SANTO has no undo for, as
  [`not_undone`](guide/guardrails.md#which-shipped-pack-actions-can-be-undone), so a rollback is not read as "everything
  is back" (8572863).
- A rollback is refused when [another run did the same thing to the same target](guide/guardrails.md#when-two-runs-did-the-same-thing),
  unless you send `shared_ok` (7bc66ce).
- A model's `benign` the rules cannot confirm becomes `unknown` only when a later top-level case or approval is sure
  to run on that word; a `log`, or a test joined to another with `&&`, no longer counts. `false_positive`, `clean`,
  `safe` and other dismissals are now held to the same rules as `benign` (7bc66ce, b3a47c6).
- The shared-rollback refusal compares targets, so hosts listed in another order, or one host of a longer list, are
  refused too (0318da5).
- The console's rollback dialog names the runs that share a target and asks for a ticked box before sending
  `shared_ok`; Home lists what SANTO drafted (9d527b9). An approval card shows each untested pack's own words about not
  being tested (d06072b).
- A `rebind` approval now has the same time limit as the one it replaces (7bc66ce).
- A dismissal is escalated in the words of the step's own verdict list, such as `true_positive` or `needs_review`
  (bd8164f).
- The strategist is called CELIA in new text (916f9e9).

**Fixed**
- The severity floor's record and audit row now say `severity_known: false` when the model sent no severity the rules
  know, and quote no model severity, instead of reading as if it had said `low` (f0c2348, ba9585e). The console's
  wording uses the flag (d06072b).
- `autonomy: "suggest"` now also refuses acting steps nested in `foreach`, `parallel` or an `ask` reminder (7bc66ce).
- Calls to a model were cut off after 30 seconds whatever `timeout_ms` said (local models default to 120000); the
  configured time now applies (19cfbd7).
- The offline workflow drafter read the triage result from the wrong place, so the approver saw an empty message and the
  case opened as `medium`. Model drafts are now checked for such references, for unasked-for steps and for acts nested
  after AI output (f7e1d03). A table change or a started child workflow is also refused unless the request asks
  (9d739ef).

## 2026-11-27

**New**
- The [watch briefing](guide/api.md#get-apibriefing) starts with what to do first: `do_first`, the top fifth by a
  score whose named parts are shown (abd7795). This replaces the entry below about a ranking that nothing used.
- Five pack actions can now be [rolled back](guide/guardrails.md#which-shipped-pack-actions-can-be-undone):
  Cloudflare, CrowdStrike, Defender, Okta and SentinelOne. Tested against a mock only. Okta gains `unsuspend_user`,
  which needs an approval. AWS keys are left out on purpose (4deec20).
- An opened event offers verdict, briefing, case, report and action in one place (1fe6572). "Open the case" opens that
  case, not the whole queue (c0dec94).
- Console: the run queue being full is said on Home and Runs (40e86b9); admins can set and watch decoy secrets
  (12cb484); a pack can be pointed at your own instance from the Library (c835728).
- The offline analyst reads six more structured detections, such as regular beaconing and a burst of RC4 ticket
  requests. Its offline score rose on the examples used to tune it and did not change on the held-out set (20b2c59).
- Approval previews show the cases that following steps would open (2865ed2). `users.manage` can read back a pack's
  saved config and which hooks are decoys (633e02b).
- In the code only, with no route or screen yet: facts about your environment that a person confirms (cc822d9), and
  which rules and templates a new source's fields could serve (68d04e4).

**Changed**
- A model's `benign` that the offline rules merely cannot confirm becomes `unknown` when the step's `verdict` list names
  it, where it became `suspicious`. A gate on `== 'suspicious'` does not match it; see
  [the severity floor](guide/concepts.md#step-types) (2976929).
- A case whose title template resolves to nothing takes the event's own title instead of `undefined` (ce24627).
- A viewer's console no longer shows lists or buttons the role cannot use as errors or as empty (a640a32).

**Fixed**
- An `ai` step's `benign` that came with no `severity`, or with one the rules cannot read, was never re-checked, so a
  recognised attack could end with no case. It is now re-read by the offline rules. A severity word the rules do not know
  is not overwritten unless it only means quiet, and only the verdict `benign` is rewritten
  ([which replies are read](guide/concepts.md#step-types)) (a2e94ee).

**New (earlier the same day)**
- The console can send eight SIMULATED sample alerts at once, with nothing built or switched on, and then shows the
  briefing (631954c, 094bf92). [Your first watch](guide/first-watch.md) does the same through the API.
- Home leads with what needs a person: the first three briefing rows, with nothing built. A briefing that failed or
  read only part is not shown as quiet (19bfbf8). A fresh install's home greets you until the first event (46c5d28).
- The posture check reports a local model reached over plain HTTP, and a hosted fallback behind a local model
  (ad3cbf1).
- A first, explainable ranking of what needs a person exists in the code (`server/ai/priority.ts`, 928ecf7). No screen
  or route uses it yet.

- The console's Approvals screen shows who else is being waited on, and can withdraw a link (2da1b73), and the Audit
  chain screen downloads the signed export (d3e8ca8).
- A failed run can be run again from its page, after the console says which finished steps would act again (cb98f26).
  Scheduled workflows can be built, reopened and saved in the console (9c7a078).

**Changed**
- If the "was this you?" notification cannot be delivered, `impossible-travel-ask` now still opens the case and the
  revoke approval, where it used to stop with no case. Approvals also say when a lookup they rest on failed (d6a9759).
- **Bulk jobs:** prompts are now pseudonymized unless a job says `"redact": false` (7ed8d07).
- Templates that look something up now say when the lookup failed, and several open an `UNKNOWN` case where they used
  to end quietly or report a clean result (631954c, 4c3cc9a).
- The same now holds when a service answers 200 but the reply lacks the data the template reads (2d0239b, tested against
  mocks only). The Entra risky-user and Elastic sweep templates open an `UNKNOWN` case; the Shodan, OTX with MISP, and
  VirusTotal with AbuseIPDB lookups count as unchecked; approvals say the lookup failed. A missing device name or
  message sender is shown as "not returned". Workflows you already installed from a template keep their old steps.
- Four containment templates (endpoint isolation, ransomware, lateral movement, directory enumeration) open a high
  "containment NOT confirmed" case when CrowdStrike's reply lists an error or names no accepted device. The pack's
  output now includes `errors`. The pack is built from public documentation, read through search results, and **has not
  been tested against CrowdStrike** ([sources](../packs/CROWDSTRIKE_SOURCES.md)). A rollback does not read those
  errors: [rolling a run back](guide/guardrails.md#rolling-a-run-back) (6ed1f95).
- The offline analyst no longer lists a failed lookup as a finding, and says what an earlier sighting was of (6bad115).
- Console fixes: an agent step's card no longer claims a severity was raised when nothing changed (5e2a869), a loop
  says which items' answers the rules changed (6393c31), and screens no longer scroll sideways when resized (5e1e16b).

**Documentation**
- [Your first watch, with nothing built](guide/first-watch.md), executed, and what each
  [offline verdict](guide/api.md#get-apieventsid) means and does not mean.

## 2026-11-26

**New**
- The console is named SANTO, looks like the preview page and is dark by default (895e023).
- `evals/bulk.ts` runs batch jobs on the local models only, and logs what ran where (d597412).
- Every stored event has an `answer` with no workflow built: a verdict, the rules that fired, what to check and a
  briefing, from offline rules; reading it changes nothing (3398245). One request opens a case from it (877dbe4).
- A case's severity is accepted in any letter case, and a replaced value is audited; a step that fails with
  `continue_on_error` now outputs `failed` and the HTTP status (f463e7c).
- Invisible characters can no longer hide an attack from an event's answer (34956c1), and a very long key can no longer
  blow up a hook's learned shape (993f978).
- A watch briefing, `GET /api/briefing`: what came in, what needs a person first and what was not read, from offline
  rules with no workflow (5199da6).
- The console shows the answer when you open an event, with one press to open a case (eb3818d), and has a Briefing
  screen (1bc4542).
- A second server on a busy port (40fbcb9), or on a data directory another server is using (bf6cbe5), now says so and
  exits instead of touching stored runs.

**Changed**
- **Check your environment:** if `SANTO_LABASE_TOKEN` or `SANTO_VERDE_TOKEN` is set, `npm start` now uses the matching
  local model config in `Tools/`. An empty `HYPERFLOW_LABASE_CONFIG` or `HYPERFLOW_VERDE_CONFIG` turns it off (2751e3f,
  3fa321b).
- A model's `benign` that the offline rules cannot confirm now escalates an agent run (81c69dd), and a plain `ai` step
  rewrites it to `suspicious` (a0ac39f).
- Checking the audit chain no longer stalls the webhook listener, and large stores are faster to list and brief
  (9c0fcca, 06238fa, 3b2fabe, f9ad6a5).
- The watch briefing groups alike events into one row with a count (a30007d).
- **An `ai` step's severity can be higher than the model said.** Where the offline rules read the event clearly higher,
  later steps see the raised value, and a model's `benign` verdict is escalated when the rules disagree;
  `output.floor` keeps what the model said and the change is audited (e465db7, 28f75d7). See
  [the severity floor](guide/concepts.md#step-types).
- A missing field now equals `null`, so `x != null` no longer matches events that lack `x` (3252072). Check any
  workflow condition that relied on the old answer.
- An approval shows the HTTP body being approved, with secrets masked and cut at 4000 characters (cf579f1); the
  console stops understating what approving or enabling will do (2a534d5).
- A model on your own network (LABASE) can be switched on; it is off by default (2880d4b). A configuration whose
  address is not private is refused (c123b84).
- Fixed: hostile event text could stall the server through redaction and indicator extraction (c123b84), and a
  payload with very many keys was slow to learn (0f1be45).
- The automatic hunt now skips only alerts over 256 KB, waits 5 seconds between runs and reads up to 20 MB, saying
  when the search was partial; the on-demand limit is 1 MB (922ccfb).
- Each tenant's console reports its own webhook address (11478fc). The first run in the console ends with a
  playbook switched on (d095a62).

**Documentation**
- [Which models can see your data](guide/models-and-data.md), and the self-host walkthrough now gets its first answer
  with nothing built.
- A new README, and [the SANTO page and the app compared](guide/page-vs-app.md), claim by claim.
- [Working a case](guide/cases.md) covers bringing cases over from another tool's export; executed.

## 2026-11-22

**Documentation**
- `api.md` now documents the case queue and escalation, the waiting inbox, schedules, break-glass, the CELIA routes
  (decide, audit verify, grants) and secret canaries; its permission check also covers grant ids.
- [Template catalog](guide/templates-catalog.md): every playbook template with its ATT&CK techniques, packs and
  secrets, generated by `docs/guide/catalog.ts` from `templates/*.json`.
- [Watch the guardrail work](guide/taint-in-action.md): an AI answer is refused at an outbound call
  (`tainted_input_requires_approval`), then an approval step makes it legal and a rejection stops it; executed.
- [Start from a playbook template](guide/templates.md): try a template on a synthetic event, install it disabled,
  fix what the dry run says is missing, enable it; every command executed by the docs test.
- [Architecture](guide/architecture.md): the components, trust boundaries, where the CELIA gate fits, and a
  verified / simulated / not-built table with a measured test count.
- [Self-host, offline](guide/selfhost.md): a first case from a clean copy of the folder with no install and no API
  key; its commands run on a `git archive` export in the docs test.
- Two executed guide pages: [Ask the person who did it](guide/end-user-tasks.md) (`ask` + `wait {task}`, hook forms,
  `HYPERFLOW_PUBLIC_URL`) and [Guardrails](guide/guardrails.md) (`limits.max_actions_per_hour`, pack `undo` and
  `POST /api/runs/:id/rollback`, `GET /api/posture`). `api.md` gains the task, compensation, rollback and posture
  routes; `troubleshooting.md` explains `breaker_tripped`, `ask`, `body_must_be_object`, `metadata_address`,
  `human_session_required` and `audit_unavailable`. This entry names no commit: it is written in the commit that adds
  the pages.

## 2026-10-27

**Operator console**
- New console: sidebar navigation, live pipeline, first-run wizard, visual workflow builder, run explainer, approvals
  that show what will happen (76dcba9).

**Accounts and access**
- Users with roles (`viewer`, `analyst`, `approver`, `admin`), password sessions, personal API tokens with scopes, login
  throttling, separation of duties on approvals (e425356, wired in 7952c0c). The bootstrap `data/api.token` now works
  only until the first user exists. Approvals are recorded under the signed-in identity; a `by` field in the request
  is ignored.
- Admin API refuses cross-site writes (foreign `Origin` gets `403`) and non-JSON bodies (`415`) (364e232).
- Re-queuing a dead-lettered run needs `runs.replay` instead of admin (1f54de4).
- Admin routes for API tokens (minted once, listed, revoked), listing users, changing a role and disabling a user;
  the last active admin cannot be demoted or disabled (f5bdb6b).

**Workflows**
- `action` steps call integration packs (7dcb1d7); 41 declarative packs, each tested against a local mock, all
  labelled unverified against the live service (9536706).
- `foreach`, `parallel` and `wait` steps, retries with capped backoff, per-workflow `egress.allow`, taint that follows
  control flow (29d7dc0, cb4618a).
- Schedule triggers (UTC cron), dry runs (`POST /api/workflows/dry-run`), case management with SLA, timeline,
  evidence, links and merge (7952c0c).
- Durable runs: resume after restart, at-most-once for interrupted outside effects, dead-letter list (7dcb1d7).
- Dedup windows and poll sources for tools that cannot send webhooks; live updates over `GET /api/stream` (364e232).
- Template gallery: 31 playbooks with synthetic fixtures (b1d63a4), tagged with ATT&CK techniques (996a956), 14 of them
  calling vendors through packs (a611b21); an ATT&CK coverage table of which techniques the templates handle, with
  the gaps named (459f7ed).
- Poll sources can be created and listed over the admin API (f5bdb6b).
- Data tables and watchlists with `lookup`, `table_upsert` and `table_delete` steps, where taint survives storage;
  approval forms with typed fields; schema-checked AI output; pack auth helpers (OAuth2 client credentials, AWS SigV4,
  Duo) and form bodies; templates that install disabled with a readiness checklist; simulate a draft against stored
  events next to the live version (02f6974).
- Enabled implies ready; per-hook redaction before storage; event search; approval timeouts that reject; per-workflow
  run limits that skip or pause; version history with append-only rollback; signed, offline-verifiable run receipts;
  metrics (MTTD, MTTR, MTTA, success rates, estimated time saved, AI cost) with CSV export (c1fb42f).
- `run_workflow` sub-workflows; hook secret rotation with a grace window; the store refuses to update or delete a raw
  event (3a7f62f).

**AI**
- Bounded agent step, prompt-injection corpus, offline eval harness (186cb40, dbb8cd3).
- Provider routing with fallback, timeouts, circuit breaker and a token/cost ledger (a34dcab).
- Structured output with one repair attempt; deterministic run explainer (17e75d9).
- Workflow authoring assistant (a module; no API route or console screen yet): drafts a workflow from a hook's learned event
  shape, validates and repairs it, and always puts an approval between AI and any action (26ef25e).

**Security**
- Egress: IPv6-literal SSRF bypass fixed; allowlists checked on every redirect hop (a9422cf, 659786e).
- Signed audit export with a standalone offline verifier (4dd0192); audit entries hashed in an unambiguous v2 form
  (7952c0c, 6d73271).
- Secret vault: scopes, rotation with grace, usage audit, master-key re-seal (d62cbc4).
- Built-in TLS 1.2+ and mutual TLS for ingress (fd9aeb8); flood-resistant ingress: rate budget spent only after
  authentication, rejected rows rolled up (7952c0c).
- Fuzzers for seven parsers and the live listener, with a replayed crash corpus (ead6e13, c452b64).
- Pack provenance (1f54de4); threat model (bbc85fb) and operations runbook (deb3016).
- Regression tests for encoded-secret masking and mutual TLS end to end (4fb84e0); a mutation check that weakens one
  security rule at a time in a throwaway copy and requires the tests to fail (3dc3de9).

**Docs**
- Quickstart, concepts, security model, API reference and comparison note, each executed or checked by a test
  (fd2c386, 2d9801f); users and roles walkthrough (c28ad15).
- Executed guides for cases and for run receipts with version rollback, a pack authoring guide whose pack the test
  loads and calls, troubleshooting for every error code, a guide index, link and anchor checks (2ee1ee7, b6f5e8f,
  700c2cf).

## 2026-10-26

- Foundation: universal webhook listener (five authentication schemes, replay window, idempotency, limits, learned
  shapes), flat resumable workflows with approvals and taint tracking, sealed secrets, connect-time egress guard,
  hash-chained audit, offline and Anthropic AI providers, admin API and a minimal console (26c1125).
- Capability matrix of seven vendors with cited sources (947549b); typecheck gate (38aeabf).
