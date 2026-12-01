# SentinelOne pack: what each call is based on

**Built from public docs. Not tested against SentinelOne.** No request from this project has reached a SentinelOne service.

Read on 2026-12-01 from public pages, through a fetch tool that returns a summary of each page (long pages were read in
parts, not all of them whole). SentinelOne's own API reference sits in each management console, behind a login: **it was
not read**. So **no row below is confirmed by SentinelOne's documentation**. Every source is third-party: another vendor's
integration code or docs. Nothing was downloaded or cloned.

Sources, by short name:
- **XSOAR code** (Palo Alto's public integration source): https://raw.githubusercontent.com/demisto/content/master/Packs/SentinelOne/Integrations/SentinelOne-V2/SentinelOne-V2.py
- **XSOAR docs**: https://xsoar.pan.dev/docs/reference/integrations/sentinel-one-v2
- **FortiSOAR docs**: https://docs.fortinet.com/document/fortisoar/3.2.0/sentinelone/353
- **Blink docs**: https://docs.blinkops.com/docs/integrations/sentinelone/actions/list-agents ,
  https://docs.blinkops.com/docs/integrations/sentinelone/actions/get-threats ,
  https://docs.blinkops.com/docs/integrations/sentinelone/actions/mitigate-threats
- **Elastic sample log**: https://raw.githubusercontent.com/elastic/integrations/main/packages/sentinel_one/data_stream/threat/_dev/test/pipeline/test-pipeline-threat.log

All paths are under `/web/api/v2.1/`. The header is `Authorization: ApiToken <token>` (XSOAR code).

## Operations

| Operation | What the sources say | Sources |
|---|---|---|
| `disconnect_agent` | `POST agents/actions/disconnect`, body `{"filter":{"ids":[...]}}`; the reply carries a count, `affected`. | XSOAR code https://raw.githubusercontent.com/demisto/content/master/Packs/SentinelOne/Integrations/SentinelOne-V2/SentinelOne-V2.py |
| `connect_agent` | `POST agents/actions/connect`, the same body and count. | XSOAR code https://raw.githubusercontent.com/demisto/content/master/Packs/SentinelOne/Integrations/SentinelOne-V2/SentinelOne-V2.py |
| `get_agent` | `GET agents?ids=`. Agents have `id`, `computerName`, `networkStatus`. | XSOAR code; https://docs.blinkops.com/docs/integrations/sentinelone/actions/list-agents |
| `get_threat` | `GET threats?ids=`. Threats have `id`, `threatInfo`, `agentRealtimeInfo`. | XSOAR code; https://docs.blinkops.com/docs/integrations/sentinelone/actions/get-threats |
| `quarantine_threat` | `POST threats/mitigate/{action}` with `filter.ids`; action `quarantine`. Reply `data.affected`. | XSOAR code and docs; https://docs.blinkops.com/docs/integrations/sentinelone/actions/mitigate-threats |
| `unquarantine_threat` | The same route, action `un-quarantine`. | https://xsoar.pan.dev/docs/reference/integrations/sentinel-one-v2 ; https://docs.fortinet.com/document/fortisoar/3.2.0/sentinelone/353 |
| `kill_threat` | The same route, action `kill`. | https://xsoar.pan.dev/docs/reference/integrations/sentinel-one-v2 |
| `set_analyst_verdict` | `POST threats/analyst-verdict`, `data.analystVerdict` (`undefined`, `true_positive`, `false_positive`, `suspicious`), `filter.ids`. XSOAR also sends `filter.tenant`; see below. | XSOAR code and docs https://xsoar.pan.dev/docs/reference/integrations/sentinel-one-v2 |
| `set_incident_status` | `POST threats/incident`, `data.incidentStatus` (`unresolved`, `in_progress`, `resolved`), `filter.ids`. | XSOAR code and docs https://xsoar.pan.dev/docs/reference/integrations/sentinel-one-v2 |
| `add_threat_note` | `POST threats/notes`, `data.text`, `filter.ids`. | XSOAR code https://raw.githubusercontent.com/demisto/content/master/Packs/SentinelOne/Integrations/SentinelOne-V2/SentinelOne-V2.py |

`sent` in outputs is not a SentinelOne field: only a dry run fills it (`false`).

## Error body (community source)

Public forum posts, seen through search results, show a 401 as
`{"errors":[{"code":4010010,"detail":null,"title":"Authentication Failed"}]}`:
https://live.paloaltonetworks.com/t5/cortex-xsoar-discussions/problems-with-sentinelone-v2-integration-401/m-p/515895

## Threat fields used by the containment template

`id`, `threatInfo.threatName`, `threatInfo.confidenceLevel`, `agentRealtimeInfo.agentId`,
`agentRealtimeInfo.agentComputerName` (XSOAR code, Elastic sample log). The Elastic sample shows `confidenceLevel`
`malicious`; `suspicious` as a second value is **UNVERIFIED**. How a real threat reaches SANTO (webhook or poll), and in
what layout, is **UNVERIFIED**: the template expects one threat object as the event body.

## UNVERIFIED (no public source confirmed it)

- **Anything against SentinelOne's own reference**, including every request above.
- **The reply of every POST.** `data.affected` is stated by Blink's docs for mitigation; FortiSOAR shows `affected` for
  agent actions and mitigation. The XSOAR code summary read `affected` for agent actions without saying clearly whether
  it sits under `data`; the pack keeps `data.affected`. For verdict, incident status and notes it is assumed. The pack's
  rule (`affected` at least the number of ids) is our own: if a real reply differs, the call is recorded
  `confirmed: false`.
- **Whether verdict or incident status calls need `filter.tenant`.** XSOAR's verdict call sends `tenant: "true"`. We leave
  it out because it names a wider scope; a real service might then refuse or match nothing.
- **What an empty or unknown filter does.** The pack never sends an empty id list (at least one non-blank id is required).
- **How a target already in the wanted state is counted**, and when a host is actually cut off or a file actually moved.
- **What un-quarantine restores.**
- **Status codes, rate limits** (third-party pages mention 429 without numbers), **token lifetime**, **required roles**
  (third-party pages disagree), and how many ids one call takes (10 is our own limit).
- **Console host names.** The allowlist stays `*.sentinelone.net`.

## Left out on purpose

- **Blocklist** (`POST restrictions`, XSOAR code): XSOAR's call applies tenant-wide, and the reply shape needed for an undo
  was not seen.
- **`remediate` and `rollback-remediation`**: the sources read here do not describe what they change on the machine.
- **Shutdown, uninstall, remote scripts, scans.**

## The fake

`fakes/sentinelone.ts` follows the rows above, and `sentinelone.test.ts` runs the pack against it. Where something is
unverified, the fake makes its own choice and says so in a comment.
