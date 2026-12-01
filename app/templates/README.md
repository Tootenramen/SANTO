# Template gallery

Playbooks as data. Each `templates/<id>.json` is one template: catalogue metadata, a guided lab, a workflow, and
synthetic fixtures with their exact expected outcome. `templates/gallery.test.ts` (part of `npm test`) validates each
one with `validateWorkflow` and runs every fixture through the real engine: offline AI provider, mocked egress,
scripted human decisions. It asserts the run status, every step's status, every outbound call, the cases opened, that
no secret value is ever recorded, and that the audit chain verifies.

All event data is synthetic (documentation IP ranges, `example.com` / `.test` domains). Every external API shape is
**unverified against the live API** until a real credential test exists. Templates are original work, not copied
from any vendor's library.

## Format

| Field | Meaning |
|---|---|
| `id` | file name without `.json`; also the workflow id |
| `title`, `summary`, `category`, `tags` | catalogue entry. Categories: phishing, identity, endpoint, cloud, threat-intel, vulnerability, devsecops, network, data-protection, it-ops, governance, intake |
| `secrets` | exactly the secret names the workflow uses (checked). Operator endpoints are secrets ending in `_URL`, so a template never hard-codes your tenant |
| `attack` | MITRE ATT&CK technique ids the template detects or responds to (our mapping; empty for governance/ops templates) |
| `egress_hosts` | exactly the fixed public hosts the workflow calls (checked; https only) |
| `packs` | the integration packs its `action` steps call (checked). Vendor calls go through `packs/` so pack approval gates, closed schemas and URL encoding apply; the gallery test loads the real pack library |
| `lab` | the guided lab: 3+ steps a new user follows with the fixtures |
| `workflow` | a normal workflow; `trigger.hook` is `"$HOOK"`, replaced by the hook id at install (never `*`) |
| `fixtures[]` | `name`, `event` (the body), optional `mocks` (`url_contains`, `status`, `body`), `decisions` (approval answers in order), `expect` (`status`, `steps`, `http` as `"METHOD host/path"`, `cases`) |

## Rules every template follows
- Call a vendor through its pack (`action` step) when one exists; raw `http` is for operator endpoints (`*_URL` secrets).
- In a raw `http` URL every value after the base goes through `urlencode()` (checked): the engine encodes pack URLs but not raw
  ones, and an event value such as `u/../../admin` must not change the path the approver read.
- In a raw `http` message to a chat or a person (`CHAT_WEBHOOK_URL`, `NOTIFY_USER_URL`), wrap every quoted value in
  `chat_safe()`, so an app or file name cannot ping a channel or hide a link. Leave SANTO's own `case_id` and an `ask` step's
  link as they are. A chat pack does this itself, with `escape` on its message fields. `chat_text.test.ts` checks both.
- Anything that **acts** (suspend, revoke, block, contain, delete, purge, grant) sits behind an `approval` step. Notifying, ticketing, paging and enrichment do not need one.
- AI output decides nothing that acts without a later approval; the engine enforces it, and `ai-incident-brief` teaches it.
- The approval card names what will be acted on. Where the card says `{{ event.body.user }}` and the write uses `user_id`, add
  `Acts on: user_id {{ default(event.body.user_id, 'MISSING') }}.` The person then sees the identifier itself, and sees when
  there is none. Never print a credential or an unlock code. `card_target.test.ts` checks every event field that fills a
  later write's URL or pack input; a value that reaches it through a step's output is not checked.
- Prefer a deterministic expression over AI when the event already carries the answer; it is explainable by reading it.
- At least one fixture shows the quiet path (a guarded step skipped).
- `==` is exact, so text from another tool is compared through `lower()` (`WINWORD.EXE`, `Critical`, `Admin`), and a number
  that may arrive as a string through `num()` before `==`. Otherwise the alert or the safety step is skipped and the run
  still succeeds. Keep an **allow-list** exact when a miss only causes an extra alert. Add a row to `VARIANTS` in
  `gallery.test.ts`: it replays a fixture with the other spelling and expects the identical outcome.
- Many tools send booleans as text (`"false"`, `"True"`), and `!x`, `x == true` and a bare `x` all misread it: `!"false"` is
  false. Use `bool(x)`, which is true or false for either spelling (`yes`, `no`, `1`, `0` too) and null for anything else.
  Where `true` **quiets** an alert, write `bool(x) != true` to act and `bool(x) == true` to stay quiet. Where `true`
  **raises** one, either raise on `bool(x) == true` and open the `unjudged` case on `bool(x) == null`, or raise on
  `x && bool(x) != false` so that an unclear value still raises. `string_booleans.test.ts` resends every fixture with its
  booleans as `"True"`/`"False"` and `"yes"`/`"no"` and its numbers as text, and expects the same outcome; it only sees a
  field that some fixture decides on.
- A step that branches on the model's severity gives the `ai` step an `output_schema` with a severity `enum`. With
  `expect_keys` alone, a reply of `High` or `critical` fails `== 'high'` and the response is silently skipped.
- A failed lookup is not a clean result. With `continue_on_error`, the failed step's output is
  `{failed: true, status}`. If the lookup decides whether anyone hears about the alert, open a case saying the answer is
  **unknown**. Treat a 404 as an answer only where the API uses it to mean "no record". An approval that cites a lookup
  says whether it failed. Add a fixture for the failure and a row to `SAID` in `gallery.test.ts`.
- A missing field is not a clean result either. Where an absent or renamed field would decide that nobody hears about an
  event, add an `unjudged` case step that says which field is missing, make it fire only when that field could have changed
  the outcome, and keep the log line from stating a conclusion. `missing_fields.test.ts` removes each field from every
  fixture that opens a case or asks, and a run that then ends green and silent fails it.
- Neither is a number the workflow cannot read (`"n/a"`, `"90%"`): every comparison with it is false. For one threshold,
  write the `unjudged` condition as `!(num(default(x, 'n/a')) >= 0)`. For several, write "no alarm, and nothing readable
  rules it out": `!vars.alarm && !(x < 500) && !(y < 40)`, since `!(x < 500)` is true both for an unreadable `x` and for one
  that meets the limit. The same rule replaces each number with `"n/a"`.
- First-run sample alerts live in [`samples/first-run.json`](samples/first-run.json): all SIMULATED, checked by
  `samples.test.ts`.

## Importing another tool's export

`import.ts` sends a whole CSV or JSON file to a hook running [case-import-row](case-import-row.json), one row per
request. Rename your export's columns to `title`, `severity`, `source`, `original_id` (only `title` is required;
`--source <name>` fills a missing source). Other columns are **not sent**, and the report names them. Fields may be separated by commas, semicolons or tabs (the header line says which). The file must be UTF-8, or UTF-16 with its byte order mark. Anything else is refused before anything is sent: Excel's plain "CSV" on Windows is not UTF-8, so save as "CSV UTF-8".

1. Install `case-import-row` and **enable** it. Installing saves it disabled. Keep the hook secret shown at install.
2. Check the file without sending anything: `node templates/import.ts export.csv --dry-run`
3. Send it, with the secret in the environment (not on the command line). PowerShell:
   `$env:SANTO_HOOK_SECRET = "<secret>"; node templates/import.ts export.csv <hook-url>`

The report counts `imported` and `duplicates` and lists every skipped row with its record number. A row with the wrong
number of fields (usually an unquoted comma) is skipped, not guessed at. Each row carries an idempotency key made from
`source` + `original_id` (without an id: the row's content and its position among identical rows), so running the same
file again adds no cases. A changed export with the same ids does not update existing cases. If the import stops, the
report says at which record and why; after fixing it, run the same command again. If it stopped because no workflow
ran, **replay the named event first**: that row was stored and its key is used, so the next run counts it as a duplicate.
The key is a header and is not covered by the signature: it protects against honest re-runs, not against someone who
captured a request. Use an `https` hook URL whenever the listener is on another machine.
Limits: 10,000 rows and 20 MB per file. A new hook accepts 600 requests a minute, so a larger file is slowed by `429`
answers, which the importer waits out. It retries one row at most 5 times, then stops.

## Index

Generated from the template files (regenerate with `node templates/index.mjs`). 83 templates.

| Category | Template | AI step | Approval | Fixtures |
|---|---|---|---|---|
| cloud | [AWS access key exposed: deactivate it](aws-key-exposed.json) | no | yes | 2 |
| cloud | [Owner role granted on an Azure subscription](azure-owner-grant.json) | no | yes | 3 |
| cloud | [Cloud privilege escalation: admin policy attached](cloud-admin-grant.json) | no | yes | 2 |
| cloud | [Cloud audit logging turned off](cloud-audit-disabled.json) | no | yes | 2 |
| cloud | [Cryptomining on a cloud instance](cloud-cryptomining.json) | no | yes | 2 |
| cloud | [Cloud root account signed in](cloud-root-login.json) | no | no | 2 |
| cloud | [GuardDuty finding: read the detail, escalate high, archive noise on approval](guardduty-finding-triage.json) | no | yes | 3 |
| cloud | [Mass deletion of cloud resources or backups](mass-cloud-deletion.json) | no | yes | 3 |
| cloud | [Risky OAuth app consent](oauth-consent-review.json) | no | yes | 2 |
| cloud | [Storage bucket made public](public-storage-bucket.json) | no | yes | 2 |
| cloud | [Cloud function created or changed with a public trigger](serverless-function-backdoor.json) | no | yes | 5 |
| cloud | [Service account key used from an unknown network](service-account-key-misuse.json) | no | yes | 2 |
| data-protection | [Mass download by a departing employee](departing-user-download.json) | no | yes | 3 |
| data-protection | [Large upload to an unsanctioned destination](dlp-large-upload.json) | no | yes | 2 |
| data-protection | [Bulk transfer to personal web storage](exfil-personal-web-storage.json) | no | yes | 3 |
| data-protection | [Lost or stolen laptop: lock it remotely](lost-device-lock.json) | no | yes | 4 |
| devsecops | [Vulnerable dependency advisory](dependency-advisory.json) | no | no | 2 |
| devsecops | [Secret pushed to a repository](github-secret-leak.json) | no | no | 3 |
| devsecops | [High-severity code finding: file it where engineers work and say so in chat](sast-finding-to-engineering.json) | no | no | 4 |
| devsecops | [Critical code or dependency issue found by Snyk](snyk-critical-issue.json) | no | no | 3 |
| endpoint | [Browser credential store read by an unexpected process](browser-credential-theft.json) | no | yes | 3 |
| endpoint | [CrowdStrike alert: contain the host](crowdstrike-alert-containment.json) | no | yes | 3 |
| endpoint | [EDR sensor stopped outside maintenance](edr-sensor-tampered.json) | no | yes | 4 |
| endpoint | [Endpoint detection: isolate the host](endpoint-isolation.json) | yes | yes | 4 |
| endpoint | [One workstation logs on to many hosts](lateral-movement-fanout.json) | no | yes | 5 |
| endpoint | [Signed system binary used to fetch or run remote code](lolbin-download-execute.json) | no | yes | 2 |
| endpoint | [LSASS memory access](lsass-memory-access.json) | no | yes | 3 |
| endpoint | [Office application spawned a shell or script host](office-spawns-shell.json) | no | yes | 2 |
| endpoint | [Unsigned service or scheduled task created on a server](persistence-new-service.json) | no | yes | 5 |
| endpoint | [Ransomware behaviour: contain fast, with a human](ransomware-containment.json) | no | yes | 4 |
| endpoint | [SentinelOne threat: disconnect the machine](sentinelone-threat-containment.json) | no | yes | 3 |
| endpoint | [Unapproved USB storage connected](usb-storage-policy.json) | no | no | 2 |
| endpoint | [WMI event subscription persistence](wmi-event-subscription.json) | no | yes | 2 |
| governance | [Admin access request: confirm with the requester first](access-request-requester-check.json) | no | yes (+ end-user `ask`) | 5 |
| governance | [Access request with two-step approval](access-request.json) | yes | yes | 3 |
| governance | [Analyst verdict on an alert: record it in Splunk, tell the team about true positives](alert-verdict-feedback.json) | no | no | 2 |
| governance | [Confirmed customer-data incident: brief legal, open a ticket, notify only after approval](customer-data-incident-notice.json) | no | yes | 2 |
| governance | [Firewall rule opens a management port to the internet](firewall-change-review.json) | no | yes | 2 |
| governance | [Dormant account review](stale-account-review.json) | no | yes | 4 |
| identity | [Sign-in from an anonymizing network](anonymizer-sign-in.json) | no | yes | 3 |
| identity | [Password spraying and brute force](brute-force-login.json) | no | yes | 5 |
| identity | [Compromised identity response](compromised-identity.json) | yes | yes | 3 |
| identity | [Burst of directory enumeration from one host](directory-enumeration.json) | no | yes | 5 |
| identity | [User reports a Duo push as fraud](duo-push-fraud.json) | no | yes | 2 |
| identity | [Employee email found in a public credential dump](employee-credential-breach.json) | no | yes | 8 |
| identity | [Entra ID Protection flags a high-risk user: read the risk, revoke sessions after approval](entra-risky-user-response.json) | no | yes | 5 |
| identity | [New federation trust or admin MFA method](idp-federation-trust-added.json) | no | yes | 3 |
| identity | [Impossible travel: ask the user first](impossible-travel-ask.json) | no | yes (+ end-user `ask`) | 5 |
| identity | [Impossible travel sign-in](impossible-travel.json) | yes | yes | 3 |
| identity | [Kerberoasting: burst of service ticket requests](kerberoasting-spike.json) | no | yes | 2 |
| identity | [MFA push fatigue](mfa-fatigue.json) | no | yes | 3 |
| identity | [Admin role granted without a change ticket](new-admin-unticketed.json) | no | yes | 2 |
| identity | [Repeated failed sign-ins to the team password vault](password-vault-signin-attack.json) | no | yes | 3 |
| identity | [Stolen session token replayed](token-replay.json) | no | yes | 5 |
| identity | [Google Workspace flags a suspicious login](workspace-suspicious-login.json) | no | yes | 2 |
| intake | [AI incident brief, posted after a human reads it](ai-incident-brief.json) | yes | yes | 3 |
| intake | [Import one row of another tool's export as a case](case-import-row.json) | no | no | 3 |
| intake | [Critical alert from a hostile source: enrich it, then text on-call after approval](critical-alert-sms-escalation.json) | no | yes | 3 |
| intake | [SIEM alert: page on critical, ticket the rest](siem-alert-paging.json) | yes | no | 2 |
| intake | [Employee-reported security concern](user-reported-incident.json) | yes | no | 2 |
| it-ops | [TLS certificate about to expire](certificate-expiry.json) | no | no | 3 |
| it-ops | [Employee offboarding](employee-offboarding.json) | no | yes | 2 |
| it-ops | [Offboarding: manager chooses who gets the files](offboarding-manager-handover.json) | no | yes (+ end-user `ask`) | 3 |
| network | [Beaconing to a newly registered domain](beaconing-new-domain.json) | no | yes | 2 |
| network | [Traffic flood: ticket it, and tell customers only after a human agrees](ddos-status-page.json) | no | yes | 2 |
| network | [DNS tunnelling suspected](dns-tunnelling.json) | no | yes | 2 |
| network | [Honeytoken used](honeytoken-tripped.json) | no | yes | 2 |
| network | [WAF block spike from one source](waf-block-spike.json) | no | yes | 5 |
| phishing | [Reported phish in Microsoft 365: read it, then move it to Junk after approval](m365-phish-quarantine.json) | no | yes | 3 |
| phishing | [Email gateway rule weakened or bypassed](mail-gateway-rule-tampered.json) | no | yes | 2 |
| phishing | [Mailbox rule forwards mail outside the company](mailbox-forwarding-rule.json) | no | yes | 4 |
| phishing | [Close the loop with the employee who reported a phish](phish-reporter-feedback.json) | no | yes | 2 |
| phishing | [Phishing report triage](phishing-triage.json) | yes | yes | 3 |
| phishing | [Confirmed phishing URL: block it at the web proxy](phishing-url-block.json) | no | yes | 3 |
| threat-intel | [IP indicator enrichment and block](ioc-enrichment.json) | no | yes | 7 |
| threat-intel | [New indicator: sweep Elastic for past contact, open a case only on a hit](ioc-sweep-elastic.json) | no | no | 3 |
| threat-intel | [Suspect IP: check OTX and MISP, open a ServiceNow incident on a hit](ioc-two-source-incident.json) | no | no | 7 |
| threat-intel | [Perimeter alert: drop internet background noise, escalate the rest](scanner-noise-triage.json) | no | no | 3 |
| threat-intel | [Look-alike domain registered](typosquat-domain.json) | no | yes | 2 |
| vulnerability | [New internet-facing asset: check its vulnerabilities](exposed-asset-vulns.json) | no | no | 3 |
| vulnerability | [New public IP: check what the internet can already see on it](new-public-ip-exposure.json) | no | no | 5 |
| vulnerability | [Vulnerability past its remediation SLA](vulnerability-sla-breach.json) | no | no | 2 |
| vulnerability | [Vulnerability triage with exploit likelihood](vulnerability-triage.json) | no | no | 4 |
