# Changelog

What changed for someone running or building on SANTO, newest first. Each entry names the commit that delivered
it; `docs/guide/docs.test.ts` checks that every commit named in a current entry is in this branch's history. No releases
have been tagged yet.

**Older hashes cannot be looked up here.** The history has been squashed into one commit twice: when the engine was
imported (2026-11-21), and when the repository was started again under the SANTO name (2026-11-28, `7bc66ce`). Hashes in
entries dated before 2026-11-28 are not part of this branch, so the test checks only entries from that day on. Those
older entries were written under the engine's earlier name.

## 2026-12-03

**A named attack rule now sets the lowest severity of a triage** (7293b10)
- After an `ai` step, whenever a named attack rule fired, later steps see at least the rules' severity, one band
  included (before, only two bands or a dismissal). Nothing is lowered. More events may pass a severity gate.

**With both local models on, workflow triage goes to VERDE** (fe8650f)
- `ai` and `agent` steps try VERDE, then LABASE. Bulk jobs stay on LABASE first. LABASE alone works as before. A running
  app needs a restart. Tested with fake servers.

## 2026-12-01

**One event could hold SANTO's thread for minutes at the default body limit** (49c59d3)
- A `Basic` credential header that decoded to many colons and ended in a control character made redaction cost its
  square: 213 KB took 14 s and 427 KB took 63 s, and a 1 MB body by the same curve about 6 minutes. It is now a test for a
  colon and one for a bad character, with the same answers on 500,000 random strings. Tested in Node with the AI lane's
  timed case.

**No approval is asked for an action whose target is blank** (21005e9)
- A person was shown a containment, an account change or a notice, said yes, and the action was then refused for want of
  its target (a value of only spaces behaved like an absent field). In 23 shipped templates the approval and the action
  are now skipped and a case `unnamed_<step>` says why. `lost-device-lock`, `phishing-triage`'s detonation, the SMS page
  and `brute-force-login` are not gated yet. **An installed copy keeps its old steps.** Tested by the packs lane with
  local stand-ins.

**`trim()` and a minimum length no longer fail on a huge body** (c795085)
- The check for blank text ran out of stack from about 8.4 million two-byte characters, so `trim(x)` or a pack input with a
  `minLength` failed with `Maximum call stack size exceeded` on a body near a hook's size cap. It now gives the same
  answers without that limit. Tested with the security lane's cases.

**A very long unbroken run in an event no longer stops its AI step; a long first argument no longer hides the others** (33fe90d, 99cd450)
- With a hook's `max_body` raised, one unbroken run of about 4 million characters made seven redaction rules run out of
  stack, so the run failed and **no case was opened**. If a rule throws on such text, it is read again with each run of
  100,000 characters or more hidden whole as a token that maps back; text that read before is read by the same code as
  before (33fe90d). Redaction of text with a run that long is therefore coarser. **Still open (security's probe of 33fe90d):** a
  credential opener such as `password=` followed by millions of letters and then a backtick still made the read fail
  and the AI step not run; the ai lane has been asked to close it. Tested with a 6 MB padded event, a fake
  model and no live service.
- The approval card showed only the first 240 characters of a proposed action's arguments, so a long first argument
  could push the role being granted off it. Each argument is now cut by itself (200 characters, with how many more), and
  the card says which were cut and to read the request listed with the approval (99cd450).

**Drafts can write six connector actions** (8457e7a, 5fc66b9)
- Say the tool and what to do ("disable the account in Active Directory") and the draft gets that action after an
  approval that names what it acts on. Known: SentinelOne disconnect, CrowdStrike contain, Zscaler block, Active
  Directory disable, Okta sign-out, Entra ID sign-out.
- **A target is never guessed:** with no single matching field in what the source has sent, the step is left out and a
  note says why. The draft is saved switched off, and the connector's secrets must be set before it is enabled
  ([details](guide/api.md#post-apiaidraft-workflow)). Tested without a live model or any real service.
- A connected model may write the same six (5fc66b9). A draft is sent back for repair when the request names the tool
  and what to do and the draft has no such step. It is also sent back for an action of the six that the request did not
  name, and for a target written as an id instead of an event field (8c4eecd). **Still kept as a model's draft** (security,
  e2865e7): a list holding the event field **and** a literal id, text glued onto the field, an extra input key, and an
  approval message that does not name the target (not checked on purpose). Read the draft's steps and the approval message
  before you enable it.

**New connectors: Active Directory and Zscaler, and more SentinelOne actions** (059a6cb)
- **All three are built from public docs and have not been tested against the real services.** They were committed with
  tests against local fakes. Check each against your own tenant before you rely on it.
- `active_directory` works through Microsoft Defender for Identity: find and read an account; disable, enable or force
  a password reset, each after approval. **A rollback of a disable enables the account even if it was already disabled
  before the run,** so check that first. A `200` reply is read as the request being taken, not as proof the directory
  changed ([sources and limits](../packs/ACTIVE_DIRECTORY_SOURCES.md)).
- `zscaler` (ZIA, OneAPI): look up URLs and read lists; block and unblock URLs and edit a URL category after approval.
  **Those changes are staged until `activate_changes` runs, and so is a rollback of them**
  ([sources and limits](../packs/ZSCALER_SOURCES.md)).
- `sentinelone` gains reads, quarantine and unquarantine, kill, analyst verdict, incident status and a threat note; the
  changes need approval ([sources and limits](../packs/SENTINELONE_SOURCES.md)). A new template,
  `sentinelone-threat-containment`, asks a person whether to disconnect a machine
  ([catalog](guide/templates-catalog.md)). Which rollbacks exist is in the
  [pack notes](../packs/README.md#rollback-which-actions-can-be-reversed).

**A page or alert is no longer refused, or merged into another, for a field of only spaces** (c0b24db)
- Since cd927fe SANTO refuses a blank pack input, and 13 shipped paging and alert templates fell back to a default only for
  a missing or empty value. With a source, title, hostname or account of only spaces the page failed, and with a
  de-duplication key field of only spaces every such alert got the same key, so only the first paged. The fallback now
  applies to the trimmed value, in 24 places. **An installed copy keeps its old steps.** Tested with local stand-ins.

**In the shipped templates, a value of only spaces now counts as missing** (8b89678)
- A value of only spaces or invisible characters still reached the mail purge, both access grants, the cloud policy
  detach, the honeytoken block, the domain takedown, the file transfers and the public status notice after approval. Now
  it is treated like a missing one: no approval is asked for that change and a case says why, and the offboarding card
  says `MISSING`. Cases that say something was **not judged** also open for such a value.
- **An installed copy keeps its old steps.** Reinstall as described in the empty-target entry below.
- **Still open:** with spaces in the target, about 30 steps that act still ask for an approval first and then fail, so a
  person may approve a containment whose target is blank. Nothing is sent (packs' probe of 340 changed runs).
- Tested by the packs lane with local stand-ins; nothing was sent to a real system.

**Access requests: the admin checks could be skipped by how the role was written** (8e92076)
- **If you installed `access-request` or `access-request-requester-check` before this fix, your workflow still has the old
  steps.** Reinstall it as described in the empty-target entry below.
- A role sent as `["admin"]`, `{"name":"admin"}`, `"admin "`, `"viewer,admin"` or `"Administrator"` got one approval: no
  security approval, and no "was this you?" question. Both ran only when the role, lower-cased, was exactly `admin`.
  **Check past grants** if requesters could set the role text.
- Now any role whose text holds `admin` gets those checks. A requester, resource or role that is missing or not one piece
  of text goes to no approval and a case says so. **This includes a number:** if your form sends a numeric resource id,
  send it as text. Other raw writes fixed under 8f0603d now take one value, never a list or an object.
- **Look-alike spellings are covered too** (e9e8f96). That first fix still let through `admin` written with an invisible
  character or a letter from another alphabet. Now a role with any character that is not plain unaccented text, control
  characters included, gets the extra checks. **A real role with an accented or foreign letter gets them too.** An
  install made before e9e8f96, even one made after 8e92076, keeps its old steps.
- **Still open:** powerful roles with other names, such as `owner` or `root`, get one approval. Name yours in the
  workflow's first step, `role_check`.
- Tested by the packs lane with local stand-ins; no real access system was used.

**The console shows characters that would be invisible** (5b680b7)
- A zero-width space, soft hyphen, word joiner, direction mark, byte order mark or tag character shows as `[U+XXXX]`, so
  a role with one inside no longer reads as `admin` on an approval card. The two joiners are marked only beside a plain
  Latin letter or digit, so emoji and other scripts are left alone. Only the display changes.
- The console now also marks a variation selector hidden after a Latin letter or digit, leaving keycaps, emoji and
  ideograph variants alone, and shows more than eight unseen characters as a count (a14e522).
- **Not marked by the console:** letters from another alphabet that look like Latin ones, and control characters. The first version let a sender stall the page with a long run of invisible joiners; that is fixed (d4282e8,
  timed in Node, not in a browser).
- **The server's own approval text and case brief deleted such characters** before the console saw them, so the text
  under "the action runs with exactly the arguments shown" could read `admin` for another value. Now they are written
  out, and a long run is shown as a count (43367f3). What a model is given is still stripped. The approval rationale also
  cautions when one word of a proposed argument mixes Latin letters with Cyrillic or Greek ones, or holds full-width
  letters or digits. **No caution** is given for a word spelled wholly in another alphabet's look-alikes.
  Read from the code and the commits; the documentation lane ran no browser.

**A workflow drafted from your words can no longer skip the approval after an AI step** (349dfd1)
- An approval with a `when` is skipped when that is false, perhaps on the AI's own answer, yet it counted as the
  approval between the AI step and the step that acts. Now it counts only for a later step with the very same `when`,
  reading only the event and steps that ran before the approval. Otherwise the draft is sent back for repair.
- A draft with no AI step may keep such an approval; its notes say which steps can then run with nobody asked.
- By the AI lane's reading, the engine's own rules still held for requests that use AI output and for pack actions that
  require approval; the gap was other sends. Table writes after an AI step are not covered by this check.
- This is a check on drafts. **A workflow saved earlier keeps its steps, and a hand-written one is not checked this
  way:** look at any approval with a `when` that has acting steps after it, in your drafted workflows first
  ([drafting](guide/api.md#post-apiaidraft-workflow)). Tested with a fake model; no live model was used.

**A GuardDuty finding sent whole from Amazon EventBridge now starts the finding template** (468ded6)
- No input transformer is needed; one you already have keeps working. Sending only `$.detail` still starts nothing.
- **`event.body.account` is now the finding's own account** on such a delivery, not the envelope's. A condition of your
  own that meant the account whose event bus sent it reads something else now ([what is read](guide/concepts.md#events)).
- A `redact_paths` rule on `finding_id`, `detector_id`, `type`, `severity` or `account` also redacts the field it is
  copied from.
- If you were sending whole findings before, they started nothing, and nothing runs them later by itself.
- The console's opened event says which fields SANTO added and which it reads differently from what the sender wrote
  (ba29537). The AWS layout comes from a web search; no AWS account was used.

**Blank and too-large values are refused before they are sent** (cd927fe, c89bb5f)
- **This can stop a step that used to run.** A pack input with `minLength` 1 or more now refuses text that is only spaces,
  control or zero-width characters: the step fails `input_invalid: input.<name>: blank` and sends nothing. It is checked
  when the action runs, so an approval may be asked first. A field with no `minLength` may still be blank.
- An `integer` field refuses a whole number too large to hold exactly, however it was written.
- New expression function [`trim(x)`](guide/concepts.md#expressions-and-templates), for guarding a plain `http` step.
- The console says in words why a call with a refused input was not sent, and puts the shipped templates' "this was sent
  as one piece of text" conditions into words on the approval card (ba29537; read from the code).

**The console answers "why did this workflow not start?"** (0bc6c65)
- Open an event, pick a workflow and press **Check**: the console shows what the
  [explain route](guide/api.md#get-apieventsidexplain) answers. It judges the workflow as it is now, not as it was when the
  event arrived, and runs nothing.

**A draft says how often it would have started** (9067e83, ba29537)
- Before you turn a draft on, the console says how many of the hook's recent stored events (the newest 50 at most) match
  its start condition. Nothing runs to find this out ([what it does not count](guide/concepts.md#drafts-santo-builds-for-you)).
  In the API it is [`?recent=1`](guide/api.md#get-apihooksiddrafts).

**Shipped templates could send a change with an empty target** (8f0603d)
- **If you installed one of these before this fix, your workflow still has the old steps.** Installing saves a copy, and
  SANTO does not update it: `phishing-triage`, `access-request`, `access-request-requester-check`, `cloud-admin-grant`,
  `honeytoken-tripped`, `typosquat-domain`, `ddos-status-page`, `employee-offboarding`,
  `offboarding-manager-handover`. To get the fix, [install](guide/api.md#post-apitemplatesidinstall) the template again
  with another `workflow_id`, set it up and enable it in place of the old one, or add the same conditions to yours. A new
  install makes a new hook unless you pass `hook_id`.
- What could go out after an approval: `phishing-triage` sent the mail system's purge an empty `{}` for a report rated
  high with no sender and no subject, which includes a report sent as raw mail. SANTO cannot say how your mail system
  reads that, so **check what it did if you ran this.** The others sent an access grant, a policy detach, an address
  block, a takedown, a file transfer or a public status notice with the deciding value empty or missing.
- Now, in the shipped templates, no approval is asked for that change and a case says why. The offboarding templates act
  only on what the event names: `employee-offboarding` still suspends and revokes, its approval card says what is
  `MISSING`, and no files are transferred without a manager.
- **In a shipped template's plain `http` step, a value made only of spaces still passed at this fix.** A workflow you or
  ANA wrote can have the same gap: a plain `http` step has no input schema. Guard the step with `when`, for example
  `trim(event.body.user) != ''` (`trim` came later the same day, cd927fe; what it does and does not check is in
  [concepts](guide/concepts.md#expressions-and-templates)). The shipped templates use it now (8b89678, below).
- Tested by the packs lane with local stand-ins; nothing was sent to a real system.

**You can record that you checked** (2ef4344, 07b206c, 59afd2f, f757e77)
- After a run that has an unconfirmed call, or that a restart cut off, the run page has **I checked the other system**.
  An analyst, approver or admin signed in as themselves can use it; an API token cannot. It keeps your name and the time,
  and sends and runs nothing. It is recorded once and no route takes it back. The route is
  [`POST /api/runs/:id/checked`](guide/api.md#post-apirunsidchecked).
- The "not confirmed" mark stays, now beside **checked**. Home's notes leave the run out and the briefing stops counting
  it as unconfirmed; a failed run is still listed.
- **Do not put a password or key in the note:** every role, viewers included, can read it in the audit, and secret values
  are not masked in it. Separation of duties does not apply to a check.
- Each briefing row now has its own `unconfirmed` flag, so the limits of the "change not confirmed" label listed under
  2026-11-30 are gone: older events folded into a row count too (2ef4344, 59afd2f). Only marked runs count.
- Experience walked the button with three roles in one browser; the documentation lane has not run it in a browser.

**A CloudTrail event sent whole from Amazon EventBridge now starts the CloudTrail templates** (4a9fc8c, 917faa4)
- There is no target setting to change. The record's fields are added at the top of `event.body`; the stored bytes do not
  change, and sending only `$.detail` still works ([which deliveries](guide/concepts.md#events)).
- **If you were sending whole events before this change, they started nothing,** and nothing runs them later by itself.
- The console's opened event now says **Payload as SANTO reads it**, names the fields SANTO added and shows the stored
  text apart (59afd2f).
- GuardDuty still needs the [input transformer](guide/troubleshooting.md#a-run-did-not-start). No AWS account was used.

**The case brief and reports say more of what happened** (d4de758, 261e3eb, feaacd4, cc839f2)
- The brief now lists who approved or rejected what. Before, it could say nobody had done anything after someone had
  approved or refused a containment. An approval the time limit refused is listed as an open question.
- A case brief no longer crashes on an agent step that failed, was cut off or was skipped, and the investigation report
  answers `NO REPORT` for a record that was not kept instead of crashing.
- The brief lists an undo that ran, and asks about one that failed or did not finish.
- An agent step whose record is too large now keeps its conclusion; such a step cannot be replayed
  ([step records](guide/api.md#get-apirunsid)). Before, nothing of the record was kept.

**Long whole numbers written with `.0` are no longer rounded** (7ed8074)
- `12345678901234567891.0` is kept as its digits, as text, so an integer field refuses it. The exponent spelling of such
  a number can still be rounded.

**A `github` hook also reads `X-Hub-Signature`** (b6f4f4d)
- Only when `X-Hub-Signature-256` is absent, and only as `sha256=` with the HMAC-SHA256 of the body under the hook's
  secret. SHA-1, which GitHub itself sends under that name, is still refused. By web search summaries, Snyk and
  Bitbucket Cloud sign this way; no delivery from either has been seen. This does not make the Snyk template read Snyk's
  webhook (below).

**The two GitHub templates say which content type to choose** (ec90c1c)
- With GitHub's form option, `dependency-advisory` and `github-secret-leak` start nothing and nothing says why. Their
  labs and [troubleshooting](guide/troubleshooting.md#a-run-did-not-start) now say to choose `application/json`. No
  GitHub delivery was received.

**The Snyk template says it does not read Snyk's own webhook** (cbfd22f)
- `snyk-critical-issue` starts on one issue per event in its own shape. Its lab used to say to point Snyk's webhook at
  the hook. By Snyk's documentation, as a web search showed it, that webhook has another shape, so it would have started
  nothing. The lab and summary now say so. No real Snyk delivery has been seen.

## 2026-11-30

**On a busy install the open console showed stale pages** (df35d06)
- While new audit entries kept arriving less than 400 ms apart, a live page such as Home, Runs or Approvals was never
  redrawn, and the console asked its own server for counts again and again. **During a burst of events, what was on
  screen may have been out of date.** Now such a page redraws at least every 2 seconds and the counts are read at most
  once a second. Reload an open console to get the fix. Experience tested this in one browser; the documentation lane
  has not run it.

**CloudTrail and GuardDuty templates say how to send from Amazon EventBridge** (4b7cecc, 2f03df1)
- The CloudTrail part below was true until 4a9fc8c: see 2026-12-01.
- A CloudTrail event sent whole from EventBridge starts none of the four CloudTrail templates, and nothing says so.
  Their guided labs and [troubleshooting](guide/troubleshooting.md#a-run-did-not-start) now give the target setting that
  sends the record alone. Nothing about what the templates match changed. No AWS account was used.
- A GuardDuty finding sent as it is starts nothing either: it needs an input transformer, given in
  [the same section](guide/troubleshooting.md#a-run-did-not-start).

**The console shows which runs have an unconfirmed change** (beb496d, f53be15, cb489a7)
- The opened event and ANA say when a run on that event did not confirm a change. The warning under **Run again from the
  start** now names finished `parallel` steps and steps that started another workflow among the work that may be done a
  second time (f53be15; the documentation lane read the commit message only).
- The Runs list marks them and has a **Not confirmed** filter that asks every stored run and says what is never marked.
  Home names recent ones for 7 days after they finish, and ANA counts them. A missing mark is not proof that a
  change happened: a plain web request, a pack without an `accepted_when` rule, a run a restart cut off and older runs
  are not marked. SANTO cannot tell whether someone has checked, so a mark stays (since 2026-12-01 a person can record
  that they checked; the mark still stays).
- Rows of the daily briefing, on Home too, say "change not confirmed" (cb489a7). A row without it is not confirmed:
  see [the limits](guide/api.md#get-apiruns).
- The approval card no longer promises that a changed request asks again; it says the changed request is not sent on
  that approval (fc3e934).
- The run page says `changed_midway` in words, and after a server error from a call that may change something it says to
  check first, not to carry on. The builder shows "any case" conditions as rows, and on a phone the workflow name opens
  the run. Experience tested this in one browser; the documentation lane has not run it.

**A failed loop kept sending, and then showed nothing about what it had sent** (a63bea3)
- With `concurrency` over 1, a `foreach` whose item failed was recorded as failed while the other workers went on to
  send **every remaining item**. If such a loop failed before this change, check in the other system what was sent. Now
  it starts no more items, and it is recorded after the calls already under way have answered.
- A failed `foreach` or `parallel` step now keeps the "not confirmed" and "cut to fit" marks of the calls it had made,
  in a record that says `partway: true` ([step records](guide/api.md#get-apirunsid)). Records stored before stay empty:
  the audit's `action.unconfirmed` entries name each unconfirmed call. The run page says that not all calls are listed.
  Tested with local stand-ins; the documentation lane has not run the page in a browser.

**Approving again could send calls twice** (a23c36a, 888e21d)
- If a secret or a pack setting changed while an approved `foreach` ran, a later request no longer matched the approval,
  so SANTO asked again. Approving ran the loop from its first item and sent the earlier calls a second time. A `parallel`
  step with an `ai` branch could do the same with branches it had already sent, if the change came while SANTO was still
  comparing the requests. **If you approved such a second request for either kind of step, check the other system for
  repeats.**
- Now, once an inner step that can act has run, the step fails with
  [`changed_midway`](guide/troubleshooting.md#a-run-failed) and does not ask again. Before that, it still asks. Tested
  with local stand-ins.

**You can find runs whose change was not confirmed** (88d1889, 1c2b98b)
- Run rows from the admin API have `unconfirmed`, and [`GET /api/runs?unconfirmed=1`](guide/api.md#get-apiruns) searches
  every stored run. Runs stored before this update read `false`. An event's own list of runs says it too, and the
  [daily briefing](guide/api.md#get-apibriefing) no longer drops a schedule's tick as quiet when its run has such a call
  (202342f).

**The explanation and the case brief say what a failed step may have done** (49b5b5c, 7af4c8c, 1c552ab)
- The [run explanation](guide/api.md#get-apirunsidexplain) now names the unconfirmed or cut calls of a failed step, and
  warns that a failed loop or parallel step may have sent calls it does not list. The
  [case brief](guide/api.md#get-apicasesidbrief) lists unconfirmed calls from failed steps too.
- **Advice that could cause a repeat is gone:** after a 5xx from a call that may change something, the explanation no
  longer says to retry or add retries. It says to check whether the call took effect.
- A run that went on past a failed step (`continue_on_error`) no longer has a headline that reads as a plain success.
  An error inside a loop or a branch now gets the same words and fix as one outside it. A `changed_midway` failure is
  said in words. Tested with local stand-ins, with no browser.

**Long numbers typed into a task or sent to the admin API are no longer rounded** (bc5b181)
- A whole number past 9007199254740991 could be accepted as a different one, and the run or the stored value used that.
  **If an end user or one of your scripts sent a long id as a bare number, check what was done or saved with it.** Now
  it is kept as its digits: a field that must be a number refuses it, and text keeps it. This covers task answers, the
  public form page and admin request bodies. The CrowdStrike puller keeps such digits too. A number written with a
  decimal point or an exponent can still be rounded. The public page was not run in a browser.

**The case importer refuses a file it would have damaged, and reads more spreadsheet exports** (a182366)
- A CSV that was not UTF-8, such as Excel's plain "CSV" with accented letters, was imported with those letters replaced,
  without a word. **Check cases imported from such a file.** It is now refused before anything is sent. UTF-16 with its
  byte order mark, and files separated by semicolons or tabs, are now read ([how](guide/cases.md#8-bring-cases-over-from-another-tool)).
  Tested with files made by a script, not with Excel.

**Some templates started nothing when a source used different capitals** (5a51e67)
- In 12 templates, a start condition missed a value spelled another way, such as `SUCCESS`, `Read` or a lower-case CVE
  id. Nothing ran and nothing said so. Those conditions now ignore case, and the EPSS lookup is sent the CVE id in
  capitals. **A workflow you installed from a template earlier keeps its old condition:** change it, or install the
  template again under another id. Packs tested this on made-up events, not on real vendor output.
- **Still exact:** vendors' own constants (listed in `templates/trigger_case.test.ts`); in many templates a value with
  spaces around it; and some "known good" lists, where another spelling asks a person instead of staying quiet.

**A long number typed in the console could arrive as another one** (169676e)
- The console turned what you typed into a number, which changes a whole number past 9007199254740991, and the server
  accepted the changed one. **If you typed a long id into an approval form, a table value, an action field or a pack
  setting, check what was sent or saved.** Now an approval form refuses it and decides nothing, a table value that is
  only the number is kept as text (inside JSON, the row is not saved), and an action field keeps the text and warns that
  a run would stop there. Raw JSON text that would lose digits is shown as it came.
- This entry's change was to the console only. The admin API and the public task page were fixed later the same day
  (bc5b181, above). Experience tested this with unit tests and in one browser (the action field's warning with 2249c7a); the documentation lane has not run it in a
  browser.
- The first version of the console's check could fail on a very large value, or hold the page for 13 to 17 seconds on a
  text a sender could send (experience measured it). Fixed the same day (15e782f).

**ANA and the run page say more about what may have happened** (134f5b5)
- Asked about a run, ANA no longer calls a step plainly succeeded when the reply did not confirm its call or its text was
  cut, and it says in words that a run was cut off.
- On the run page, a `foreach` or `parallel` step that failed now says that calls it made may have reached the other
  system and are not listed. It stays quiet when the step has no part that could send or change anything. (a63bea3,
  above, later kept the marked calls and reworded the line.) Experience tested ANA's lines in one browser, and the new
  run-page line there later (2249c7a). The documentation lane has run neither in a browser.

**The console no longer shows a run with an unconfirmed call as done** (1c39e23)
- The "Why" box on such a run was green, and "Changes with no undo" said the step had changed something when the reply
  had not shown that. Now the box is a warning, and the line says "changed or may have changed". A loop names an action
  once with a count ("at least 20 calls" when its list is full) instead of repeating it. Experience tested this in one
  browser and with unit tests; the documentation lane has not run it.

**A halted app stops calling the model too** (6b8f782)
- Before, an `ai` or `agent` step under way when a tenant was removed went on calling the model until the step ended.
  Now each later model call is refused, and a router is told to try no further route. A call already with a provider is
  not taken back. Tested with stand-ins only.
- The same commit: an `ai` step with no `output_schema` now keeps a whole number too large to hold exactly as its
  digits, as text, like the agent and `ai` steps with a schema.

**Some runs read as a plain success when a reply had not confirmed the change** (fdc5402, b410d09, e4ebfae)
- A step record too large to keep was replaced whole. One long field, for example from an event, could drop the "not
  confirmed" and "cut to fit" marks, and the run page showed a plain success. The replacement now keeps them. Records
  already stored stay as they are: the `action.unconfirmed` entry in the audit still names each unconfirmed call.
- The [run explanation](guide/api.md#get-apirunsidexplain) now says which calls the reply did not confirm, in the
  headline too, and which had text cut. It also names a step that a restart cut off; before, that step had no line.
- A case's [handover brief](guide/api.md#get-apicasesidbrief) now lists unconfirmed calls on the case's runs as open
  questions. Before, it said nothing. Tested on hand-made or stand-in records, with no real service. Experience later
  checked the explanation, the cut-off line and the brief in one browser; the documentation lane has not run them.
- A failed `foreach` or `parallel` step still kept no marks at this point; a63bea3 (above) fixed that.

**A hook form judges a very large number as the workflow will see it** (3dc157d)
- A form checked the rounded number, while the stored event held the digits as text. Now the form checks the text: a
  `string` field accepts it and an `integer` field refuses it.
- A long number answered to an [end-user task](guide/end-user-tasks.md#the-link-is-a-capability) could still be accepted
  rounded at this point; bc5b181 (above) fixed that.

**You can see how long the queue has been stuck** (728d222, 6973e81)
- [`GET /api/queue`](guide/api.md#get-apiqueue) has `oldest_queued_ms`, and the console's queue warning says how long
  the run next in line had waited when the page read it. The console line had not been run in a browser when it was
  committed.

**The CrowdStrike puller counts only new alerts** (fe5b54d)
- The "handed to SANTO" line counted repeats that SANTO ignored, so a quiet account looked busy every minute. Tested
  against a stand-in only.

**Turning off the form of a paused hook** (8714ca1)
- The console's dialog said the hook stays on, also for a paused hook. It now says which applies. It had not been run in a browser when it was
  committed.

**A test harness no longer reports a clean result when it measured nothing** (6f6d3d2)
- `evals/real_gate.ts` reported that nothing got through any gate when every triage step had failed, for example with
  the model server down. It now says `NOT MEASURED`, exits 1 and writes no report. This is a developer's measuring
  tool. A report written by an earlier version may show zeros that mean nothing.

## 2026-11-29

**Text quoted into a public Statuspage incident is escaped** (df3bf4e)
- What a `{{ }}` puts into the `body` of `statuspage.create_incident` is now escaped like chat text, so a link named by
  an event does not become a disguised link on the public page. The incident's `name` is not escaped. Whether
  Statuspage renders Markdown is not confirmed, and nothing was sent to the real service.

**A console redraw could reset an approval form before you pressed Approve** (c336242)
- Any new record redrew live pages. That put an approval's choices back to their defaults, cleared the note and, on a
  hook page, emptied what you were building. **A default could be sent in place of the value you had chosen.** If you
  changed a choice on an approval, check the run to see what was sent. A part whose server data has not changed now stays
  as you left it. Experience tested this in one browser; the documentation lane has not run it.

**A model's reply could round a large id** (93e2aeb)
- The agent, and `ai` steps with an `output_schema`, now keep a whole number too large to hold exactly as its digits, as
  text. Before, the agent could propose the rounded number for approval. A schema that asks for an `integer` fails on
  such a value, and so does an agent argument typed `number`. An `ai` step with no `output_schema` still rounded it
  (fixed by 6b8f782, above). Tested with stand-in models only.

**Revoking a CELIA grant does less than the console said** (b65c6fc)
- The dialog said the grant's holder could no longer do the thing. Revoking ends that one grant: another live grant, or a
  policy rule that allows the action without a grant, still applies, and what was already allowed is not undone. The gate
  did not change. [The API page](guide/api.md#post-apiceliagrantsidrevoke) now says this too.

**Two more console dialogs said the wrong thing** (41024b2)
- Turning a hook's form off was described as only stopping the public page. It also lets the hook accept any body again,
  from anyone on a hook with no authentication. Merging a case was described as moving its timeline: only evidence and
  run links reach the other case, and comments and the timeline stay. The server's behaviour did not change. The guide's
  merge walkthrough now says this too.

**The console keeps your place, and an open hook page shows new refusals** (dd73cc1, 1b20582)
- Folds you opened on Home, in the briefing and on a run's steps stay open when the page redraws. An open hook page now
  checks every 5 seconds, so it also shows a refusal that writes no audit row, such as a paused hook or a body that is
  too large. Experience tested this in one browser; the documentation lane has not run it.

**Rotating a hook secret in the console told you the wrong thing** (ca5598d)
- The dialog said senders using the old secret would be refused, but the server accepted it for another 24 hours. **If
  you rotated a secret in the console because it had leaked, the old one still worked for a day:** check what that hook
  received then (such events are marked `previous_secret`). The dialog now asks, and can stop the old secret at once.
  The new secret, shown only once, also no longer disappears from the screen after a few seconds. The API did what
  [its page](guide/api.md#post-apihooksidrotate) says.

**The console says when a restart cut off a step that acts** (6668018)
- A run stopped by a restart in the middle of such a step may or may not have taken effect, and is not tried again. It
  looked like any other failure. Home now lists these runs for 7 days, and the run page and activity feed say it in
  words. Check in the other system before running anything again. Experience tested it in one browser, calling the
  recovery step in the same process in place of a real restart.

**A run with a very large event holds up the server for less time** (ead9fb2)
- A run now turns its event into text once, not at every save. With an event of 600,000 keys, one AI step and ten log
  steps, core measured 9.1 to 9.8 s before and 5.2 to 5.6 s after, three runs each. A one-step run changed little. The
  server is still held up for seconds by such an event.

**A hook says what it turned away** (fa5e427)
- The hook list now carries, for a hook that refused something since the server started, a count and the latest reason,
  so a tool that is being refused no longer looks like one that never sent ([hooks](guide/api.md#get-apihooks)). The
  console shows it with what to fix, in the hook list, on the hook's page and in the setup wizard (0127c42; the
  documentation lane has not run the console in a browser).
- **Correction to the guide:** it said every refused request is audited. A run of the listener showed that an unknown or
  disabled hook, an oversized body and a wrong method leave no audit row
  ([the rule](guide/security-model.md#1-deny-by-default-at-the-door)).

**Key rotation and offline secret limits are refused while the server runs** (88574d9)
- "Stop the service first" was only written down, and by reading, a running server would have gone on sealing new
  secrets with the old key after a rotation. Both offline tools now refuse while a server runs on that data; listing
  limits is still allowed. Tested on Windows only.

**A removed tenant's queued runs no longer execute** (3699354)
- When a running server notices a tenant was removed, nothing more of that tenant's starts, and a run under way stops
  after the step it is on. At first that step was not cut short; since 671a1ac a loop under way sends no further item
  and a retried HTTP or pack call is not tried again. A request already being sent is not called back. **Model calls were
  not stopped** (as of 4762979): an `ai` or `agent` step under way, or a loop of them, goes on calling the model until
  the step ends (fixed by 6b8f782, above). The step stays marked as under
  way, so a later start records it as interrupted and does not repeat it. Restart the server after removing a tenant,
  as before.

**A large id keeps every digit** (fd9f82e)
- A JSON whole number too large to hold exactly, in an event, a polled item or a reply, is now kept as its digits, **as
  text**. Fractions and exponents are read as before. A condition of your own that compared such a value with a number
  using `==` now compares text with a number ([expressions](guide/concepts.md#expressions-and-templates)). Restart a
  running server to get the fix. If an earlier version acted on an id of 16 digits or more, check what it acted on.

**Removing a tenant could leave its events readable** (1655e9a)
- If `shred` stopped partway, for example because a running server held the database open on Windows, a second run said
  there was no such tenant, the database stayed on disk with event text readable, and creating the same id again gave
  the new tenant that folder. Now it says the removal is incomplete, running it again finishes it, and a leftover folder
  is never reused. **If you removed a tenant on earlier code, check that its folder is gone.** Destroying keys never made
  events, cases or the audit unreadable: only deleting the files removes them. Backups and copies are not covered.
  Tested on Windows only ([Tenancy](security/TENANCY.md)).

**One cap on runs across all tenants** (8b2a9ce)
- `SANTO_MAX_CONCURRENT_TOTAL` limits how many runs execute at once in the whole process, the default install and every
  tenant together. It is off unless set. A run over the cap waits, and a freed slot goes to whoever has waited longest.
  It limits runs only, not other work. A value that is not a whole number of 1 or more stops the start.

**A lookup id of the wrong type opens a case** (32a1ae7)
- In the shipped templates fixed above for blank lookups, a number or a list where an id belongs now also opens the case
  saying the lookup was not read, in place of only a failed run. A Mac lookup still takes a numeric Jamf id.

**A deciding field sent blank no longer reads as a clean result** (ef06e73)
- In ten shipped templates, a field that decides the outcome and arrived as `""` ran to success with a verdict the event
  did not support, such as access being within policy. They now open a "NOT judged" case. **A copy you installed earlier
  keeps the old version until you replace it.** Tested with fakes, no live service.

**A removed tenant no longer stays live in a running server** (80d32c7)
- After a tenant was removed and created again under the same id, a running server still served the old one: the old
  token opened it and showed its hooks, and the new token was refused. By reading, its schedules also kept running. The
  server now stops serving and running a removed tenant. **Restart it after removing one:** until then it still holds
  the old one in memory, and the id is not served. A new tenant needs no restart. On earlier code, restart after any
  removal.

**Very large whole numbers were rounded** (found by packs and security; fixed by fd9f82e, above)
- A JSON whole number above 2^53 lost digits when read, so an action could name the wrong thing while the approval card
  showed the same wrong digits. Ids sent as text were not affected.

**One refused alert no longer stops the CrowdStrike puller** (d7bb927)
- An alert SANTO would not accept, such as one too large for the hook, failed every pass at the same place, so no newer
  alert arrived. It is now skipped and named; once the saved time passes it, that line is the only record. A refusal
  for any other reason still stops the pass. Security then found that a hook with a low rate limit could leave the
  puller stuck, and a stopped pass now keeps what it handed over (5f4dd56)
  ([connecting](guide/crowdstrike.md#connect-a-real-account)). Tested with stand-ins only.

**More ways of writing a metadata address are refused** (198f579)
- For callers allowed private addresses, each listed IPv4 metadata or platform address is now also refused in its
  common IPv6 spellings, and so is Google's IPv6 metadata address, which was written from memory
  ([egress](guide/security-model.md#5-egress-cannot-reach-inside-and-can-be-narrowed)).

**A very long value no longer gets a shipped page or alert refused** (05787e3)
- 12 shipped templates now build their keys with `fit_key`, so two long values that differ only at the end keep two
  keys, and PagerDuty's `source` is now cut to its limit. This covers what quality found; a workflow or pack of your own
  needs the same two things. **A copy you installed earlier keeps the old version until you replace it.** Tested with
  fakes, no live service.

**A blank lookup value now opens a case** (eba4f08)
- In three shipped templates, a lookup value that was blank or missing ended in nothing but a failed run. Each now opens
  a case saying what was not read or locked. A numeric Jamf computer id is accepted, and 15 more approval cards say
  `MISSING` when a field is sent blank. **A copy you installed earlier keeps the old version.** Tested with fakes.

**CrowdStrike, end to end: not tested against CrowdStrike** (540ea9f)
- A new template opens a case for a Falcon endpoint alert and, for severity 60 or higher, asks a person before it
  contains that host. A new script pulls alerts, so SANTO needs no inbound connection from the internet, and a demo runs
  the whole path against a stand-in on one computer. Built from public documents; no real CrowdStrike service was used
  ([CrowdStrike, end to end](guide/crowdstrike.md)).
- The puller's "handed to SANTO" count includes repeats that SANTO then ignores (read from the code; fixed by
  fe5b54d, above).

**Redacting some very large inputs is faster** (6b9e41e)
- On five slow shapes at 10 MiB, ai measured 8.6 to 12.5 s before and 1.7 to 8.1 s after, one run each. It still holds
  up the whole server while it runs. ai's comparisons on made-up and shipped texts showed no change in what is hidden.
  Quality's own comparison found one kind: the command word `use` in a later `net use` is no longer replaced, and
  nothing else differed.

**`fit_key` shortens a long key without merging two** (f0db2e6)
- A new expression function for a key with a length limit: a longer value becomes its start plus a hash of all of it
  ([expressions](guide/concepts.md#expressions-and-templates)). It refuses secrets. This commit changes no template.

**Cuts are listed before approval, and inside loops** (881484f)
- An approval's preview now lists which fields of a pack call were cut to a length limit, so a card can say so before
  anyone approves. A `foreach` or `parallel` step now lists the first 20 of its calls that were cut, counted apart from
  the calls a service did not confirm. A screen showing this on the approval card is not part of this commit.
- Fixed minutes later (eb962d4): twenty long calls in a loop made the step's whole record too big to keep, which lost
  the cut and unconfirmed marks. Unconfirmed calls could do this before too. A carried call now drops its text, and an
  unconfirmed one keeps what was asked only when it is short.

**One very long value could stop a page** (found by quality with fakes; the shipped cases are fixed by 05787e3, above)
- In shipped templates, a value of 5,000 characters that lands in a field with a length limit and no cut, such as a
  page's source or a de-duplication key, gets the page or alert refused. Quality reproduced it for PagerDuty in 11
  templates, and for TheHive and Opsgenie in one template each; in the three cases they tried, a case remained and the
  run said failed, but nobody was paged. Whoever can name a resource chooses its length.

**A number or a list where text is wanted no longer gets a page refused** (605778d)
- In shipped templates, a sender giving a numeric alert id or account number, or a list, could have a page or alert
  refused because the pack wants text. 13 inputs now convert the value to text. **A copy you installed earlier keeps the
  old version until you replace it.** Tested with fakes, no live service.

**Egress refuses more cloud platform addresses** (1427abf)
- The Azure platform address `168.63.129.16` sits in public address space and was reached like any public host. It is
  now refused to every caller. A caller allowed private addresses, such as a local model's, is also refused it,
  Alibaba Cloud's and Oracle Cloud's metadata addresses and link-local written through the NAT64 prefix. It is a list
  of known addresses, and no cloud machine was tried ([egress](guide/security-model.md#5-egress-cannot-reach-inside-and-can-be-narrowed)).

**Approval cards say MISSING instead of showing a gap** (1457a20)
- In 20 shipped templates, an event lacking the target of an action could show a card such as "Isolate ?". Approving it
  led to a refusal and nothing was sent, which the approver might not notice. The card now says `MISSING` where the
  value should be. A Mac lock's card says whether the event has an unlock PIN without printing it, and the
  customer-data template's ticket opens even when the event has no summary. **A copy you installed earlier keeps the
  old version until you replace it.** Tested with fakes, no live service.

**The console says when text was cut, or could not be known** (732e378)
- A run page and a dry run's results name the fields cut to a service's length limit. A dry run that shows
  `NOT-KNOWN-IN-A-DRY-RUN` now explains it: the value depends on an earlier step, and the note says this does not show
  that a real run will have it. A cut inside a loop was not listed until 881484f, below. Read from the commit; the documentation lane
  has not run the console in a browser.

**Readiness lists conditions that would misread a yes or no** (bfd0c67)
- A source that sends `"false"` as text never equals `false`, and a test of the field on its own reads it as yes. A
  workflow's readiness now names such conditions in `condition_warnings`, from the field types the hook has sent. It
  never blocks enabling. The console shows the list under its own heading, and opens that notice after a save even
  when there is nothing else to warn about (6d1a96a, read from the commit)
  ([readiness](guide/api.md#get-apiworkflowsidreadiness)).

**A missing event field no longer stops a page or merges unrelated alerts** (a123bea, c320999)
- In shipped templates, an event without a source or alert id could get a page refused, and a key such as `deletion-`
  was shared by every such event, so a vendor would likely fold them into one open alert (from vendors' documented
  behaviour; no live service). Keys now fall back to the event's own id. Where a template's trigger needs the field, no
  run starts and nothing is sent, as before. A dependency advisory with no patched version now says the alert names
  none. **A copy you installed earlier keeps the old version until you replace it.**

**A dry run no longer fails for want of a reply** (6f47ab6)
- A pack input read from an earlier step's reply made a dry run fail as missing. It now shows
  `NOT-KNOWN-IN-A-DRY-RUN`. The same shows for a variable that would be empty live too, so a passing dry run does not
  show that such a field will be filled. Live runs are unchanged.

**Jira and ServiceNow ticket text is escaped, and GitLab quick actions are broken** (b5362e1, 792dd10)
- The shipped packs now declare the new formats on Jira descriptions and comments, ServiceNow descriptions and work
  notes, and GitLab descriptions ([what each covers](guide/concepts.md#packs)). Titles and summaries are not marked.
  Not tried against a live service.
- Fixed before this was written up (792dd10): the first `servicenow` format could take seconds or longer on a value with
  a long run of spaces after `[`, holding up the webhook listener. A server running a copy between b5362e1 and 792dd10
  should be updated.

**New escape formats for Jira, GitLab and ServiceNow** (1ca92d8)
- Pack authors can declare `jira`, `gitlab` or `servicenow` on a field ([what each breaks](guide/concepts.md#packs)).
  **When this landed no shipped pack declared one**, so Jira and ServiceNow text and GitLab quick actions were not
  covered by it.

**Long titles and notes are cut instead of stopping the step** (cbaf098, 0139835)
- A long alert title or file path could make a pack refuse the whole call, so nobody was paged and nothing was filed.
  A pack action may now list text fields in [`clip`](guide/packs.md); the engine cuts those to the pack's length limit,
  ending in `…`, before any approval. 28 shipped actions do, **including message, email and SMS bodies: the end of a long
  one is not sent.** The step record lists what was cut. `http` steps have no cut. No live service was tried.

**TheHive and Zendesk text is escaped** (e0d972e)
- Quoted event text in TheHive's alert description and case comment and in Zendesk's ticket body is now escaped. Not
  tried against either service. Still not covered ([what is escaped](guide/concepts.md#packs)): Jira and ServiceNow
  markup, and possibly GitLab quick actions in an escaped description.

**Two more ways quoted text could link or mention** (be2e8e5)
- In the `any` chat format (used by several chat packs and the GitHub, GitLab and Linear descriptions), a Markdown
  reference definition inside a list, over two lines or with an escaped `]` still worked, and so did a bare `@name` after
  some punctuation. Both are broken now. An email address whose part before the `@` ends in punctuation now gets an
  invisible space. Tested on text only, with no live service or Markdown renderer.

**Fixed: part of a string could reach three templates' exemptions** (cc3b871)
- `dlp-large-upload` and `phishing-url-block` treated an outside address that ended in an internal or own domain (after a
  `/`, `?` or `#`) as inside, and `public-storage-bucket` exempted any tag that merely contained `public-website`. Those
  events ended with no case and no question. In the bucket template, `tags` must now be a list that holds exactly
  `public-website`: a plain text value is no longer exempt. **A copy you installed earlier keeps the old rule until you
  replace it.**

**Fixed: more passwords reached a model** (37bdc64, 0fade22, bd3962a)
- In plain, unencoded text: the rest of a quoted password or cookie was sent when another rule had already hidden a part
  of it; a `token=` right after a hidden private key was not read; `token=Bearer x` hid `Bearer` and sent `x`; and
  `"Authorization": "bearer x"` in lower case was not hidden.
- Also hidden now: the password options of more command-line programs, some key headers, SendGrid keys, Teams webhook
  addresses, `<add key="..Password">` lines, `pass=` and `pw=` with a digit or symbol, and link passwords holding `?` or
  `#` (all tested with made-up values). **If a hosted model was configured, assume such values in your events reached
  it, and consider replacing any keys or passwords among them.** Restart a running server.
- It is still a list of shapes ([what is sent](guide/models-and-data.md#what-is-sent)). ai's comparison on made-up pieces
  glued together also found 24 of 200,000 strings where the new code leaves readable a value the old code hid, and
  1,048 the other way round.

**Schedule ticks no longer ask for a person** (6b0d362, d486ad7)
- An hourly workflow could fill the [briefing](guide/api.md#get-apibriefing) with its own ticks. A tick is now listed
  only if it has a case, a run waiting for approval, an approval that timed out unanswered (d89bfa0) or a failed run
  nobody requeued. The new `quiet_ticks` field and the
  briefing text count the rest; the other counts still include them.

**A re-run joins the case its failed try opened** (1ca7f69, 502b90f, d07abcb, d486ad7)
- Requeueing a failed run no longer opens a second case with the same title on the same event, while the first is still
  open ([re-runs and cases](guide/concepts.md#re-runs-and-cases)). The step says `rejoined`, not `correlated`. A repeat
  or re-run whose case step sits inside `parallel` or `foreach` also no longer gets an extra "Rules read an attack, the
  workflow opened nothing" case. The case says what became of the new run and keeps its failure warning.

**GitHub, GitLab and Linear issue text is escaped** (1943b28)
- Quoted event text in these packs' marked description fields could notify people or hide a link. It is escaped now
  ([which fields](guide/concepts.md#packs)); titles are not. Not tried against the live services.

**Console: alerts, secret limits and clearer failures** (dc5ef60, a003f41, 699a3c5, eb96fcf, 738c88e, 2162507, 4d0a55d, d9c1c9d, fa03312, 76f8bc0, 0958e77)
- More things that stop or fail quietly now [pop up an alert](guide/concepts.md#what-the-console-alerts-on), including a
  decoy being used and emergency access; repeats share one box.
- Settings shows each secret's saved limit and the Limit dialog starts from it.
- A step stopped by a secret limit, a missing secret, a changed web address or the egress list says so, where the run
  page and its explanation used to point at field names or give the wrong cause.
- A hook page offers newer drafts instead of redrawing, long lists of confirmed facts can be searched, and an address
  change while the console starts no longer throws. (The console items were not run in a browser by the docs lane.)

**Chat messages from the shipped packs and templates escape quoted event text** (3ee1e1d)
- The Slack, Teams, Mattermost, Google Chat and Discord packs now escape what a `{{ }}` puts into a message, in your own
  workflows too: a mention or link you build from a value stops working, while one you type is sent as written. 14
  templates that post with a raw `http` step wrap quoted values in `chat_safe()`. A template copy you installed earlier,
  and your own `http` steps, change only if you edit them. Not tried against a live chat service.

**Fixed: passwords and tokens inside commands and headers reached a model** (f3a4409)
- Secrets with no `key=value` to announce them were sent as written: command-line passwords (`--password x`,
  `curl -u`, `net user`, `psexec -p`, `mysql -p` and others), XML `<Password>`, `Cookie` and token `Authorization`
  headers, Azure `sig=` and `AccountKey=`, Slack and Discord webhook addresses, and the rest of a quoted password with
  spaces (tested with made-up values). The advice in the next entry about hosted models applies here too. The fix covers
  known shapes only: a bare AWS secret key, `pass:`, session IDs and programs not on its list still go as written
  ([what is sent](guide/models-and-data.md#what-is-sent)). Restart a running server.

**Admins can read secret limits** (3c20eac)
- [`GET /api/secrets/limits`](guide/api.md#get-apisecretslimits) returns names and limits, never values.

**Fixed: encoded text let values reach a model unhidden** (7ac5644)
- A value right after `%3D`, `%20`, a `\u003d` escape or a terminal colour code, an email or password percent-encoded
  inside a link, and anything in JSON nested three or more strings deep was sent as written (tested with made-up
  values). This had been so since the redaction code was written. **If a hosted model was configured on an earlier
  commit, assume such values in your events reached it, and consider replacing any keys or passwords among them.**
  Restart a running server. HTML entities, quoted-printable and base64 are still not decoded.

**Fixed: a value could move a write to a different address** (f5ca5ad, 92b2e56, 927fc03)
- Also refused now: a `?` or `#` brought by a value in an `http` step's path, which cut off the rest of the path (a
  delete of an item's sessions became a delete of the item, security's probe), and `..` followed by a control character.
  A dry run shows a stand-in for a part it cannot know instead of failing (cfcbba4).
- A value in a URL path that was missing, `.` or `..` could turn, for example, a rule delete into a call on the list of
  rules or the level above (shown against fake vendors). Such a step or pack call is now refused with nothing sent.
  **Check your workflows:** one that relied on an empty value in a path now fails. The query and a value at the start of
  a URL are not checked ([URL values](guide/concepts.md#url-values)).

**Approval cards name the target** (7f759a5)
- In 26 shipped templates, where the card showed a name but the action used an ID, the card now adds "Acts on:" with the
  ID, or `MISSING`. A copy you installed earlier keeps its old wording until you replace it.

**The offline drafter says what it cannot do** (689cedb)
- "Ask me" now counts as asking for an approval. Before, "Open a case, ask me, then sign that account out." became a
  case step only, with no note.
- Its notes now always say it was written from keywords and which kinds of step it knows, and they quote an order to
  block, disable or sign out that it cannot write. It still does not write that step.

**Event text quoted into chat messages can be escaped** (eb7620d)
- A pack can mark input fields as chat messages. In a workflow, what each `{{ }}` puts into such a field is escaped
  and your own words are sent as written; an agent's value is escaped whole. For `http` steps there is `chat_safe()`.
  Not tried against a live chat service.
- **Check your workflows:** a `set` step with no `vars` is now refused. Before, it was accepted and set nothing.

**Console: secret limits and confirmed facts** (e612ebc, debee14, 42d4741)
- Home's security check links the unlimited-secrets finding to Settings, where **Limit…** is.
- The audit view and live feed say in words when a secret was limited or refused and when a fact was confirmed or
  removed. **Explain this** on an event lists what your team confirmed about it.
- The limit dialog now says a pack you leave out can still use the secret inside a workflow you tick.

## 2026-11-28

**Known gaps today**
- The engine's [last check](guide/concepts.md#step-types) is off after an alarm once the run makes any later change,
  related or not, and a step that asks for no verdict or severity, whose answer decides nothing, is not a triage when
  its reply has neither.
- The offline rules are a fixed list: the last check opens a case only for events they read as an attack.
- The warning about where a proposed target [came from](guide/concepts.md#approvals) does not show when the sender can
  set a real field of the event, and an approval after a plain `ai` step has none.

**Open gaps filed late today**
- In an `http` step (not a pack), a `/` inside a quoted value still adds parts to the path. Wrap such values in
  `urlencode()` ([URL values](guide/concepts.md#url-values)). Shipped templates are checked for it.
- Fixed since (0c9f900): for a few hours an agent could not propose an action on a sender's domain that appeared only
  inside an email address.

**Fixed: values that reached a model unhidden** (36749e3, 2ebdbce, b997940, d61781b)
- SANTO replaces recognised values with placeholders before event text goes to a model. Several slipped through. In a
  JSON event, a value at the **start of a line** inside a text field was sent as it was: in a test with made-up values,
  8 of 10 kinds (IP and MAC addresses, AWS key ids, GitHub and Slack tokens, card, social security and phone numbers),
  and email and IPv6 addresses were cut wrongly. Entra guest sign-in names were not hidden, names with an apostrophe or
  non-ASCII letters only half, and PEM private keys and `Basic` authorization values went whole.
- This applied to every model route that pseudonymizes, a hosted one too. **If a hosted model was configured on an
  earlier commit, assume such values in your events reached it, and consider replacing any keys or passwords among
  them.** Restart a running server to get the fix. JSON three strings deep is still not read this way.
- A first version of the name fix could freeze the server on a crafted event; it was fixed the same day (d61781b).

**A gate on any model key counts** (4f1b892)
- The engine's last check now also treats a step as a triage when a condition reads anything it answered, such as
  `escalate` or `priority`. A recognised attack such a gate waved off now gets a case. This includes a gate written with
  brackets, such as `steps['triage'].output.json.escalate`, which was missed at first (3df8f1e).

**`num()` is stricter** (7cd12e7)
- Blank text and `true` or `false` are no longer read as 0 or 1 by `num()`, so a count nobody sent is not zero. A
  condition of your own that relied on that now compares as false.

**Yes and no sent as text** (735c642, 0ee9571)
- 18 shipped templates also read `"yes"`, `"no"`, `1` and `0` now, and an unclear value opens a "NOT judged" case.
- Expressions have a new function, [`bool()`](guide/concepts.md#expressions-and-templates).
- A model's draft whose condition would misread a yes or no sent as text goes back to the model (162e3ef), and a draft
  that dropped the condition you seemed to ask for now says it runs on every event (013bfc6).

**Confirmed facts about your environment** (bab98a9, f26f9c3)
- An admin who is signed in can confirm facts such as "this host is a domain controller", through the
  [API](guide/api.md#post-apimemory) or in Settings (b5aa8aa). They add a note beside an event's reading and can
  raise a row in the briefing's "do first". They change no reading, go into no prompt, and expire
  ([confirmed facts](guide/concepts.md#confirmed-facts)).

**Limit who may use a secret** (d0d4eec, c09b5c4)
- An admin can now say which workflows, poll sources and packs may use a secret, with
  [`POST /api/secrets/:id/scopes`](guide/api.md#post-apisecretsidscopes), or offline with
  `server/security/scopesecret.ts`. In the console it is a button on each secret in Settings (b5aa8aa; the
  documentation lane has not run it in a browser).
- The [posture check](guide/api.md#get-apiposture) reports a stored secret that would travel over plain HTTP, from a
  workflow step, a poll source or a pack's settings, as `egress.secret_cleartext` (411c33d, 6168d68).

**Templates and events that differ from the samples** (2113cdc, 6240e3e, 9a8b631)
- 18 shipped templates no longer read a boolean sent as text the wrong way round: before, `"false"` could close a real
  alert.
- 18 templates now open a "NOT judged" case when the field that decides is missing, where they logged a clean result,
  and 19 do when a count or score is not a number, such as `"n/a"` (4c7cdf4).
- A Have I Been Pwned reply with no breach list now reads as unknown, not as "no breach on record".
- Workflows you installed earlier are your own copies and do not change. Tested against fake services.

**Approvals show where a proposed target came from** (ba84a75, a2f96e5)
- A test of a local model proposed an address planted in an alert's text 15 times of 15. The approval now says where each
  value came from and warns when it is only mentioned in text or found nowhere. It informs; it does not block.
- An agent's proposed action may no longer name an IPv4 address, email address, URL or file hash that appears nowhere in
  the event, a lookup or the goal (80db431). It must be there whole, not as a piece of a longer value (c6025f1), and
  an email or IPv4 address in a lookup must be whole too (252ac61).
- In the console, the warnings now stand above the explanation's scrolling box, and the builder no longer offers
  "continue on error" on an approval (4e6084a; the documentation lane has not run it in a browser).

**The last check covers more** (0230a55, 037f4f7, 35993da)
- It now covers an `agent` step, and an `ai` step whose rating the workflow reads even when the reply is plain text or
  uses another shape.
- It now runs when a run ends failed, including after a restart or an internal error (bfaa0d8, bd3a19b, 9a5d078). Before,
  a sender who could make a later step fail could leave a recognised attack with no case.

**Deeply nested events** (689be22, ace9510)
- Before, JSON nested a few thousand levels was stored, ran no workflow, and its retry was answered as a duplicate. Now
  [only 100 levels are kept](guide/concepts.md#events) in the parsed body and the rest becomes text; the stored bytes are
  unchanged. The console shows very deep values on one line.

**Smaller changes**
- ANA's chat can say which drafts SANTO proposes for each hook that is on; the shipped titles go to your local model
  (df307c9).
- The CELIA policy gate takes the strictest matching rule in any file order and refuses some path spellings that stepped
  around a rule (8f79043, 9b6cedc; see `security/CELIA.md`).
- A drafted workflow has every web address the model chose replaced, however large the draft (a19ec84).

**Fixes** (a88f28c, d0fa1f1)
- A web or pack step that asks to wait longer than 30 seconds now does, up to 60 seconds; before, it was cut at 30.
- The Claude Code screen draws characters that can hide or reorder text as `[U+XXXX]`, so its Allow / Deny card is not
  reordered by them (read from its source; not run by the docs lane).

**Fixed: a sender could skip an approval** (befe6eb)
- Before this commit, an `approval` step with `continue_on_error` that failed to be prepared was passed over, and what
  was behind it could be sent with nobody asked. Whoever sent the event could cause it with an over-long field quoted in
  the message. The console's builder offered the flag on approval steps; no shipped template set it there. Saving now
  refuses the flag, and the engine ignores it on stored workflows ([approvals](guide/concepts.md#approvals)). If you ran
  such a workflow on an earlier commit, check its runs: a skipped approval left its step `failed` in a run that went on.

**One failed action need not stop the next** (0242af8)
- A top-level step can set [`fail_at_end`](guide/concepts.md#workflows) with `continue_on_error`: the steps after it
  still run, and the run ends `failed`, goes to the dead letters and is written on its cases. Requeuing it starts over,
  so successful actions would be attempted again.

**An alarm word alone no longer hides a recognised attack** (4b169b0)
- When the model raised the alarm but the run opened, asked, changed and started nothing, the engine now opens its own
  case for an event the rules read as an attack. A workflow that only logs such an event will now get a case. Only what
  the run did after that triage counts, so an earlier `POST` lookup does not turn the check off (1175d57).

**A notice that fails no longer cancels the approval** (2a58749)
- In 17 shipped templates, a page, chat post, ticket or log sent before the approval stopped the run when it failed, so
  the containment was never offered. Those steps now go on, the approval says the notice failed, and the run still ends
  failed. Tested against fake services. A workflow you already installed from a template is your own copy and does not
  change.
- In four more templates, a page or ticket service that was down no longer stops the run before its case is opened
  (f0348a1).

**A severity with no verdict is covered too** (f47763b, a10d2c0)
- A triage that sends only a severity now counts: only the model's own `high` or `critical` is an alarm, so a low word on
  your own scale no longer closes a recognised attack with no case. This includes a failed triage that asked for a
  severity under `continue_on_error`, also when that triage sits inside `foreach` or `parallel`.

**A partly done change is not accepted** (a674e64)
- Ten pack actions now say how to read a refusal inside a success reply, and CrowdStrike and SentinelOne containment and
  release must confirm at least as many targets as were asked for. A two-host undo that confirms one is now `failed`
  and can be retried. A forward call that falls short is recorded `confirmed: false`. Judged against replies written for
  our own tests; no live service was called ([undo and acceptance](guide/packs.md#undo-and-acceptance)).

- Entra ID session revoke and Defender isolate and release replies are judged too, and the four shipped templates that
  call them open a "NOT confirmed" case. The rules come from Microsoft's public reference and were not tried on a
  tenant (0843caf).

**A failed triage cannot hide a recognised attack** (7b5149c)
- When an `ai` step that asks for a verdict fails under `continue_on_error`, the engine's
  [last check](guide/concepts.md#step-types) now applies to it too.

**What a source's fields allow** (efeb6bd, 4c40fbb)
- The [drafts listing](guide/api.md#get-apihooksiddrafts) now returns `coverage`: how many events a hook has sent, which
  offline field rules have the fields they need or only some, and how many templates match too loosely to be drafted for
  their fields. It comes from field names and types, so it does not say a rule or template will fire.
- The console shows it on the hook's page (read from its source by the docs lane, not run by it).

**Failures and undecided agents reach a person** (bfb132f, 7555aab)
- A failed run is now written on the timeline of each case it opened or joined, so a case does not read as handled when
  the run behind it stopped. In the console the case says this first, with a link to the run, and ANA says it too
  (bce5f7b; read from the commit, not run by the docs lane).
- An agent step whose final verdict is `unknown` now escalates, however confident the model says it is.
- A case's [handover brief](guide/api.md#get-apicasesidbrief) lists runs that did not finish as its first open
  questions (341c886). A readiness warning no longer ends with an instruction meant for the drafting model (b6a4bb0).
- The agent offers the model a read tool only once the data holds something it could be asked about, so a model is not
  invited to invent an address to look up (79c155b).

**Breaking: the product and its identifiers are now named SANTO** (7bc66ce)
- The database is `data/santo.db`, environment variables start with `SANTO_`, the default signature scheme is `santo`
  with the header `x-santo-signature`, and signed receipts, audit exports and pack signatures use `santo.` format names.
  Sealed secrets are bound to a `santo.` label too. There is no migration in the code: do not expect a data directory,
  hook sender or signed file from an earlier build under the old name to work. (Read from the code; not tried on an old
  install.) No release had been tagged.

**New**
- When the rules read an attack, the model did not raise the alarm and the run showed it to nobody, the engine
  [opens a case itself](guide/concepts.md#step-types), whatever words the workflow's verdicts use (12e872b).
- Workflow [readiness](guide/api.md#get-apiworkflowsidreadiness) warns about references that would read as nothing. It
  does not block (c07c803), and the console shows the warnings (5d4075c). A dismissal no verdict word could replace is
  audited as `ai.dismissal_kept` (c07c803).
- [Drafts SANTO builds for you](guide/concepts.md#drafts-santo-builds-for-you): a hook's page proposes automations from
  the templates that fit your connected packs and the fields the source sends. Read one, dry-run it on a sample, and a
  signed-in admin turns it on. The approval is refused if what was shown has changed. No model chooses them (7bc66ce).
- [ANA](guide/concepts.md#ana-the-guide-in-the-console), the guide in the console: fixed explanations from the server's
  records, an optional chat answered only by local models, a first-launch setup screen and a walkthrough (7bc66ce).
  "Explain this" also covers events, cases and waiting approvals (772c542).
- [Optional local tools](guide/selfhost.md#optional-local-tools), off unless set: a Claude Code screen served by a
  separate program, and a link to Mission Control (7bc66ce).
- A pack can say how to tell that a service accepted an undo ([`accepted_when`](guide/packs.md#undo-and-acceptance)).
  CrowdStrike's `lift_containment` uses it. The CrowdStrike pack is **built from public docs, not tested against
  CrowdStrike** (7bc66ce).
- The Cloudflare and SentinelOne undos have the same kind of rule, and seven shipped templates no longer report success
  when a service answers `2xx` and refuses inside the reply: they open a "NOT confirmed" case or say so in the approval.
  Tested against our own mocks only (cea9d60).

**Changed**
- A pack's `accepted_when` now sees the request (`input`) as well as the reply, and is read on ordinary calls too: a
  reply that fails it does not fail the step, but the record says `confirmed: false` and the audit says
  `action.unconfirmed`
  ([undo and acceptance](guide/packs.md#undo-and-acceptance)) (2758c48). The console's run page marks such a step "not
  confirmed" (ca7db25), `foreach` and `parallel` steps included (bee1504).
- A run and its rollback now name the changes SANTO has no undo for, as
  [`not_undone`](guide/guardrails.md#which-shipped-pack-actions-can-be-undone), so a rollback is not read as "everything
  is back" (d4f8d33).
- A rollback is refused when [another run did the same thing to the same target](guide/guardrails.md#when-two-runs-did-the-same-thing),
  unless you send `shared_ok` (7bc66ce).
- A model's `benign` the rules cannot confirm becomes `unknown` only when a later top-level case or approval is sure
  to run on that word; a `log`, or a test joined to another with `&&`, no longer counts. `false_positive`, `clean`,
  `safe` and other dismissals are now held to the same rules as `benign` (7bc66ce, f264fc6).
- The shared-rollback refusal compares targets, so hosts listed in another order, or one host of a longer list, are
  refused too (a59c82b).
- The console's rollback dialog names the runs that share a target and asks for a ticked box before sending
  `shared_ok`; Home lists what SANTO drafted (8440d58). An approval card shows each untested pack's own words about not
  being tested (d9a4182).
- A `rebind` approval now has the same time limit as the one it replaces (7bc66ce).
- A dismissal is escalated in the words of the step's own verdict list, such as `true_positive` or `needs_review`
  (e4d1d18).
- The strategist is called CELIA in new text (916f9e9).

**Fixed**
- The severity floor's record and audit row now say `severity_known: false` when the model sent no severity the rules
  know, and quote no model severity, instead of reading as if it had said `low` (ea43700, bee1504). The console's
  wording uses the flag (d9a4182).
- `autonomy: "suggest"` now also refuses acting steps nested in `foreach`, `parallel` or an `ask` reminder (7bc66ce).
- Calls to a model were cut off after 30 seconds whatever `timeout_ms` said (local models default to 120000); the
  configured time now applies (fa34e6c).
- The offline workflow drafter read the triage result from the wrong place, so the approver saw an empty message and the
  case opened as `medium`. Model drafts are now checked for such references, for unasked-for steps and for acts nested
  after AI output (c7ba456). A table change or a started child workflow is also refused unless the request asks
  (8714cff).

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
