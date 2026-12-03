# Integration packs

Each `packs/<id>.json` is one integration, declared as **data**: catalogue metadata, the secrets it may use, the hosts it may
reach, operator config (`base_url` and friends), and actions (an input schema plus an http template). The format and its
security rules are owned by the core lane (`server/packs/packs.ts`, `docs/PACKS.md`). A workflow calls an action with
`{ "type": "action", "action": "<pack>.<action>", "input": { ... } }`.

**Every pack here is `verified: false`.** `packs/library.test.ts` (part of `npm test`) proves each pack's declared shape: for
every action it runs a real workflow against a local mock and asserts the exact request (method, path and query, auth
header, body), the mapped output, and a fail-closed case for bad input. It does not prove the live vendor API. A pack is
promoted to verified only by a test that uses a real credential, which is not in this repo and never will be.

## Rules every pack follows
- Every URL starts with `{{ config.base_url }}` (or the operator's sealed `*_URL` secret), so the operator can point it at a
  region, a self-hosted instance or a mock. Input values in URLs are percent-encoded by the engine; `config.*` is not.
- Input schemas are closed (`additionalProperties: false`). Ids that land in a path are constrained with `format`, `enum` and
  length limits, because the schema subset has no `pattern`.
- Any action that is not a plain read either **requires an approval**, is flagged **`read_only`** (a POST that only reads),
  or carries an **`ungated_reason`** (notify, ticket, page, log). Suspend, revoke, contain, isolate, delete, close a page and
  send email are always behind an approval.
- Credentials are only the pack's declared secrets, only inside the http template, masked in every record.

## Rollback (which actions can be reversed)
After a run ends, `POST /api/runs/:id/rollback` (with a note; needs `approvals.decide`) calls the reverse of each reversible
action the run made, newest first. These pairs are declared, and `packs/rollback.test.ts` checks the exact reverse request
against a local mock:

| Call | Rollback calls | Reverses |
|---|---|---|
| `cloudflare.block_ip` | `delete_rule` | the rule this call created (id from its reply) |
| `crowdstrike.contain_host` | `lift_containment` | the same device ids |
| `cortex_xdr.isolate_endpoint` | `unisolate_endpoint` | the same endpoint id |
| `defender.isolate` | `unisolate` | the same machine |
| `fortigate.create_address` | `delete_address` | the object named `santo-block-<ip>` (it must be out of every group first) |
| `fortigate.add_group_member` | `remove_group_member` | the same group and member |
| `active_directory.disable_account` | `enable_account` | the same account ids |
| `okta.suspend_user` | `unsuspend_user` | the same user |
| `sentinelone.disconnect_agent` | `connect_agent` | the same agent ids |
| `sentinelone.quarantine_threat` | `unquarantine_threat` | the same threat ids (files only) |
| `zscaler.block_urls` | `unblock_urls` | the same URLs (staged: run `activate_changes` after) |
| `zscaler.add_category_urls` | `remove_category_urls` | the same URLs (staged: run `activate_changes` after) |

**A rollback reverses what was asked for, not what changed.** The platform does not read the target's state first. Where
the vendor accepts a call that changes nothing (a host already contained, for instance by an earlier run on a repeat
alert), rollback still reverses it. Cloudflare is the exception, because the rule id comes from the reply. Check the target
before rolling back.

**A success status is not proof.** Some services answer 2xx and say "no" inside the reply. Where the reply has an explicit
answer, the pack declares `accepted_when` (CrowdStrike containment and release, SentinelOne disconnect and reconnect,
Cloudflare block and unblock, Slack, Linear, Entra ID session revoke, Defender isolate and release). For CrowdStrike and SentinelOne the reply must confirm at least as many
targets as were asked for. A reverse call that fails its rule is a failed rollback and can be retried. A forward call
that fails it is recorded `confirmed: false` with an `action.unconfirmed` audit row; the step does **not** fail, because the
change may have happened, so a template that acts on it still checks the reply and says so (the shipped ones do).
`packs/accepted.test.ts` judges every rule. How a real service counts a target that was already in the wanted state is
not verified: such a call may be reported as not confirmed. Okta has no rule: status code only. The Entra ID and Defender
rules rest on Microsoft's public reference (`revokeSignInSessions` answers `value: true`; a machine action's `status` is one
of Pending, InProgress, Succeeded, Failed, TimeOut, Cancelled), read as search extracts, not tested against a tenant:
https://learn.microsoft.com/graph/api/user-revokesigninsessions ,
https://learn.microsoft.com/en-us/defender-endpoint/api/isolate-machine ,
https://learn.microsoft.com/en-us/defender-endpoint/api/machineaction .
Even an accepted reply means the request was taken, not that the machine is already cut off.

**Nothing else is reversed.** A rollback skips every other action without saying so, for example Entra ID or Google
Workspace account disable, GCP key disable, Duo lockout, session revocation, URL-list changes and sent messages.
**AWS access keys are left out on purpose:** a second alert about a leaked key deactivates it again, and rolling back that
run would switch the leaked key back on. To re-activate a key, call `aws_iam.activate_access_key`.

## Pack auth (CORE-8)
A pack may declare an `auth` block; the engine does the token exchange or signing and masks every derived credential.
- `oauth2_client_credentials`: Entra ID, Intune, Defender (Microsoft identity platform, `config.tenant_id`), CrowdStrike and Jamf mint
  their own tokens from a client id/secret pair. The library test's mock answers the token request and checks it was a
  client-credentials grant and that the minted token is never recorded.
- `aws_sigv4`: AWS IAM (form-encoded query API) and GuardDuty (REST JSON).
- `duo_hmac` and `body_encoding: "form"` are available for Duo and Twilio/Mailgun packs.

## Known gaps (need core-lane features, not more data)
- **XML responses** (Qualys VMDR v2 API, AWS IAM): output mapping reads JSON only, so such packs return the HTTP status only.
- **Session-cookie auth** (Zscaler's older ZIA login: obfuscated key, then a JSESSIONID cookie; the zscaler pack uses OneAPI instead): needs a login step the pack format lacks.
- **Google service accounts** sign a JWT assertion (not client credentials); the GCP IAM and Google Workspace packs still take a token.

## Index

| Category | Pack | Actions | Secrets |
|---|---|---|---|
| case-management | [TheHive](thehive.json) | create_alert, comment_case | THEHIVE_API_KEY |
| chat | [Discord (webhook)](discord.json) | send_message | DISCORD_WEBHOOK_ID, DISCORD_WEBHOOK_TOKEN |
| chat | [Google Chat (webhook)](google_chat.json) | post_message | GOOGLE_CHAT_KEY, GOOGLE_CHAT_TOKEN |
| chat | [Mattermost (incoming webhook)](mattermost.json) | post_message | MATTERMOST_HOOK_KEY |
| chat | [Microsoft Teams (workflow webhook)](teams.json) | post_card | TEAMS_WEBHOOK_SIG |
| chat | [Slack](slack.json) | post_message, lookup_user_by_email, archive_channel (approval) | SLACK_BOT_TOKEN |
| cloud | [Amazon GuardDuty](aws_guardduty.json) | get_findings (read), archive_findings (approval) | AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY |
| cloud | [AWS IAM (access keys)](aws_iam.json) | deactivate_access_key (approval), activate_access_key (approval) | AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY |
| cloud | [Azure role assignments (ARM)](azure_rbac.json) | get_assignment, delete_assignment (approval) | ARM_TOKEN |
| cloud | [Google Cloud IAM (service accounts)](gcp_iam.json) | disable_key (approval), disable_service_account (approval) | GCP_TOKEN |
| device-management | [Jamf Pro](jamf.json) | get_computer, lock_computer (approval) | JAMF_CLIENT_ID, JAMF_CLIENT_SECRET |
| device-management | [Microsoft Intune (Graph managed devices)](intune.json) | get_device, sync_device, remote_lock (approval) | GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET |
| edr | [CrowdStrike Falcon](crowdstrike.json) (Built from public docs. Not tested against CrowdStrike. [Sources](CROWDSTRIKE_SOURCES.md)) | contain_host (approval), lift_containment (approval) | FALCON_CLIENT_ID, FALCON_CLIENT_SECRET |
| edr | [Palo Alto Cortex XDR](cortex_xdr.json) (Built from public docs. Not tested against Palo Alto Networks. [Sources](CORTEX_XDR_SOURCES.md)) | list_incidents (read), get_incident (read), list_alerts (read), isolate_endpoint (approval), unisolate_endpoint (approval) | XDR_API_KEY, XDR_API_KEY_ID |
| edr | [Microsoft Defender for Endpoint](defender.json) | isolate (approval), unisolate (approval) | MDE_CLIENT_ID, MDE_CLIENT_SECRET |
| edr | [SentinelOne](sentinelone.json) (Built from public docs. Not tested against SentinelOne. [Sources](SENTINELONE_SOURCES.md)) | get_agent (read), get_threat (read), disconnect_agent (approval), connect_agent (approval), quarantine_threat (approval), unquarantine_threat (approval), kill_threat (approval), set_analyst_verdict (approval), set_incident_status (approval), add_threat_note (approval) | S1_API_TOKEN |
| email | [Proofpoint TAP (SIEM API)](proofpoint_tap.json) (Built from public docs. Not tested against Proofpoint. [Sources](PROOFPOINT_TAP_SOURCES.md)) | get_clicks_blocked (read), get_clicks_permitted (read), get_messages_blocked (read), get_messages_delivered (read), get_issues (read) | TAP_BASIC_B64 |
| email | [Postmark](postmark.json) | send (approval) | POSTMARK_SERVER_TOKEN |
| email | [SendGrid Mail Send](sendgrid.json) | send (approval) | SENDGRID_API_KEY |
| generic | [Generic JSON webhook](webhook.json) | post_json | WEBHOOK_BEARER |
| identity | [1Password Events API](onepassword_events.json) | sign_in_attempts (read), item_usages (read), audit_events (read) | OP_EVENTS_TOKEN |
| identity | [Duo Admin API (users)](duo.json) | get_user, lock_out_user (approval) | DUO_IKEY, DUO_SKEY |
| identity | [Google Workspace Admin (Directory API)](google_workspace.json) | suspend_user (approval), sign_out (approval) | GOOGLE_ADMIN_TOKEN |
| identity | [Microsoft Entra ID (Graph)](entra_id.json) | revoke_sessions (approval), set_account_enabled (approval) | GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET |
| identity | [Microsoft Active Directory (via Defender for Identity)](active_directory.json) (Built from public docs. Not tested against Microsoft. [Sources](ACTIVE_DIRECTORY_SOURCES.md)) | find_account (read), get_account (read), disable_account (approval), enable_account (approval), force_password_reset (approval) | AD_GRAPH_CLIENT_ID, AD_GRAPH_CLIENT_SECRET |
| identity | [Okta](okta.json) | get_user, suspend_user (approval), unsuspend_user (approval), clear_sessions (approval) | OKTA_API_TOKEN |
| network | [Fortinet FortiGate (address objects and groups)](fortigate.json) (Built from public docs. Not tested against Fortinet. [Sources](FORTIGATE_SOURCES.md)) | get_address (read), create_address (approval), delete_address (approval), get_group (read), add_group_member (approval), remove_group_member (approval) | FORTIGATE_API_TOKEN |
| network | [Cloudflare IP access rules](cloudflare.json) | block_ip (approval), delete_rule (approval) | CF_API_TOKEN |
| network | [Zscaler ZIA (OneAPI)](zscaler.json) (Built from public docs. Not tested against Zscaler. [Sources](ZSCALER_SOURCES.md)) | lookup_urls (read), get_denylist (read), block_urls (approval), unblock_urls (approval), get_url_category (read), add_category_urls (approval), remove_category_urls (approval), get_activation_status (read), activate_changes (approval) | ZSCALER_CLIENT_ID, ZSCALER_CLIENT_SECRET |
| network | [Netskope (URL lists)](netskope.json) | get_url_list, append_urls (approval), deploy (approval) | NETSKOPE_TOKEN |
| paging | [Atlassian Statuspage](statuspage.json) | create_incident (approval) | STATUSPAGE_API_KEY |
| paging | [Opsgenie](opsgenie.json) | create_alert, close_alert (approval) | OPSGENIE_API_KEY |
| paging | [PagerDuty Events API v2](pagerduty.json) | trigger, resolve (approval) | PAGERDUTY_ROUTING_KEY |
| paging | [Twilio SMS](twilio.json) | send_sms (approval) | TWILIO_BASIC_B64 |
| siem | [Elasticsearch](elastic.json) | index_document, search (read) | ELASTIC_API_KEY |
| siem | [Microsoft Sentinel (Logs Ingestion API)](sentinel.json) | upload | MONITOR_TOKEN |
| siem | [Splunk HTTP Event Collector](splunk_hec.json) | send_event | SPLUNK_HEC_TOKEN |
| threat-intel | [AbuseIPDB](abuseipdb.json) | check, report (approval) | ABUSEIPDB_KEY |
| threat-intel | [AlienVault OTX](otx.json) | ip_general, domain_general | OTX_API_KEY |
| threat-intel | [CrowdSec CTI](crowdsec.json) | smoke | CROWDSEC_CTI_KEY |
| threat-intel | [FIRST EPSS](epss.json) | score | none |
| threat-intel | [GreyNoise Community](greynoise.json) | community_ip | GREYNOISE_API_KEY |
| threat-intel | [Have I Been Pwned](hibp.json) | breached_account | HIBP_API_KEY |
| threat-intel | [IPinfo](ipinfo.json) | lookup | IPINFO_TOKEN |
| threat-intel | [MISP](misp.json) | search_attributes (read) | MISP_AUTH_KEY |
| threat-intel | [Shodan](shodan.json) | host | SHODAN_API_KEY |
| threat-intel | [urlscan.io](urlscan.json) | submit, result | URLSCAN_API_KEY |
| threat-intel | [VirusTotal](virustotal.json) | ip_report, domain_report, file_report | VT_API_KEY |
| ticketing | [GitHub](github.json) | create_issue, comment | GITHUB_TOKEN |
| ticketing | [GitLab](gitlab.json) | create_issue | GITLAB_TOKEN |
| ticketing | [Jira Cloud](jira.json) | create_issue, add_comment | JIRA_BASIC_B64 |
| ticketing | [Linear](linear.json) | create_issue | LINEAR_API_KEY |
| ticketing | [ServiceNow](servicenow.json) | create_incident, add_work_note | SN_BASIC_B64 |
| ticketing | [Zendesk Support](zendesk.json) | create_ticket | ZENDESK_BASIC_B64 |
| vulnerability | [Snyk (REST API)](snyk.json) | get_project, list_project_issues | SNYK_TOKEN |
| vulnerability | [Tenable Vulnerability Management](tenable.json) | get_asset, asset_vulnerabilities | TENABLE_ACCESS_KEY, TENABLE_SECRET_KEY |

## Generated connectors (FR33 Bible F12)
POWER can write a pack from example `curl` calls: `POST /api/packs/generate` (preview + proof, writes nothing) then
`POST /api/packs/install` (admin; writes to `<data dir>/installed_packs/`, never to this folder, so the library test is not
affected). The generator (`server/packs/generate.ts`) never stores a credential from an example (it declares a secret name
instead), refuses cookie auth, raw bodies and a second host, and requires an approval for anything that is not a plain read.
Each generated pack is proven on a throwaway loopback mock (`server/packs/mocktest.ts`): exactly the request the example
sent, and fail-closed on bad input. It is always `verified: false`.
