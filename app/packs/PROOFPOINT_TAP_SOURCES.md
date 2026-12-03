# Proofpoint TAP pack: what each call is based on

**Built from public docs. Not tested against Proofpoint.** No request from this project has reached a Proofpoint service.

Read on 2026-12-01 with a page fetcher (a text conversion of each page). Only public pages; nothing downloaded, installed or
cloned, and nothing behind a login. Proofpoint's own SIEM API page was public and is the main source. This pack is
read-only: Proofpoint's public SIEM API reads events and the pack changes nothing anywhere.

## Operations

All calls are `GET` over HTTPS on `tap-api-v2.proofpoint.com`, under `/v2/siem/`.

| Operation | What the sources say | Sources |
|---|---|---|
| `auth` | HTTP Basic authentication with the service principal and secret; every request must use SSL and GET. The pack takes `base64(principal:secret)` as one secret. Access to the SIEM API must be granted to the service principal (a third-party page reports a missing-access error otherwise). | https://help.proofpoint.com/Threat_Insight_Dashboard/API_Documentation/SIEM_API , https://www.coralogix.com/docs/integrations/security/proofpoint.md |
| `get_clicks_blocked` | `GET /v2/siem/clicks/blocked`. Time: exactly one of `interval`, `sinceSeconds`, `sinceTime`. `sinceSeconds` is a number of seconds before the API server time, rounded to the nearest minute. `format` is `syslog` (default) or `JSON`; the pack sends `JSON`. Top-level JSON fields `queryEndTime`, `messagesDelivered`, `messagesBlocked`, `clicksPermitted`, `clicksBlocked` are always present. | https://help.proofpoint.com/Threat_Insight_Dashboard/API_Documentation/SIEM_API |
| `get_clicks_permitted` | `GET /v2/siem/clicks/permitted`, the same parameters. | https://help.proofpoint.com/Threat_Insight_Dashboard/API_Documentation/SIEM_API |
| `get_messages_blocked` | `GET /v2/siem/messages/blocked`, the same parameters. | https://help.proofpoint.com/Threat_Insight_Dashboard/API_Documentation/SIEM_API |
| `get_messages_delivered` | `GET /v2/siem/messages/delivered`, the same parameters. | https://help.proofpoint.com/Threat_Insight_Dashboard/API_Documentation/SIEM_API |
| `get_issues` | `GET /v2/siem/issues`: permitted clicks and delivered messages together. (`/v2/siem/all`, every event, exists and is not exposed by the pack.) | https://help.proofpoint.com/Threat_Insight_Dashboard/API_Documentation/SIEM_API |

## What the documentation says that the pack relies on

- A request covers at most one hour and reaches back at most seven days. The pack caps `since_seconds` at 3600.
- Results are not paged, may not be in logical order, and are filtered on when the event was created in the SIEM, not when
  it happened. Overlapping windows return duplicates, so a caller that polls must deduplicate on `GUID` or `id`.
- Status codes documented: 200, 204 (syslog only), 400, 401, 403, 429, 500.
- Rate limit: 1800 requests per rolling 24 hours per pool. `clicks/permitted` has its own pool; `all`, `issues`,
  `clicks/blocked`, `messages/delivered` and `messages/blocked` share another. The platform does not pace calls, so a
  schedule faster than about one call a minute per pool will be throttled with a 429.

## UNVERIFIED (no public source confirmed it)

- **The pack's minimum of 60 seconds** for `since_seconds`. The page gives a 30-second minimum for `interval` only.
- **`threatType` and `threatStatus` filters** are documented but not offered by the pack.
- **Whether the service accepts `JSON` in capitals or lower case.** The page prints `JSON`.
- **Event fields beyond the top-level ones.** The pack passes the arrays through unread.
- **Forensics, campaign, URL decoding and people (VAP) endpoints** are not used.

## The fake

`fakes/proofpoint_tap.ts` covers every action. Its event contents, error bodies and its refusal of a window under 60
seconds are our own choices.
