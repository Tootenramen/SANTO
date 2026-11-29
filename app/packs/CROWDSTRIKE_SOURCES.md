# CrowdStrike pack: what each call is based on

**Built from public docs. Not tested against CrowdStrike.** No request from this project has reached a CrowdStrike service.

Read on 2026-11-27 **through web search results** (the search tool's extracts and summary of each page). The pages were not
opened and read whole: the session's guard blocks the page-fetching helper, and nothing was downloaded or cloned. Treat every
"documented" below as "reported by a search of that page", and re-read the pages before relying on this. Only public pages
were used; nothing behind a login.

## Operations

| Operation | What the sources say | Sources |
|---|---|---|
| `oauth2AccessToken` | `POST /oauth2/token`, form fields `client_id`, `client_secret`, optional `member_cid`. 201 on success; 400, 403, 429, 500 listed as errors, without further explanation. The sample reply has `access_token`, `token_type`, `expires_in` (sample value 0). Tokens are described as expiring after 30 minutes. | https://developer.crowdstrike.com/api-reference/collections/oauth2/ |
| `contain_host` | `PerformActionV2`: `POST /devices/entities/devices-actions/v2`, query `action_name=contain`, body `ids` (array; `action_parameters` also exists). Scope **Hosts: Write**. 202 on success, body keys `meta`, `resources` (entries with `id`, `path`), `errors`. 400, 403, 409, 429, 500 listed. No 404 listed. | https://developer.crowdstrike.com/api-reference/collections/hosts/ , https://www.falconpy.io/Service-Collections/Hosts.html |
| `lift_containment` | The same operation with `action_name=lift_containment`, described as returning the host's network communication to normal. Same scope, codes and body. | https://developer.crowdstrike.com/api-reference/collections/hosts/ , https://github.com/CrowdStrike/falconpy/blob/main/src/falconpy/hosts.py |

Both actions also return `sent`. It is not a CrowdStrike field: only a dry run fills it (`false`), so a check on the reply can tell that nothing was sent.

## Base URLs

`api.crowdstrike.com` (US-1), `api.us-2.crowdstrike.com`, `api.eu-1.crowdstrike.com`, `api.laggar.gcw.crowdstrike.com`
(US-GOV-1): https://www.falconpy.io/Usage/Environment-Configuration.html . The same page lists
`api.us-gov-2.crowdstrike.mil` and a US-3 region. **Neither is in the pack's `egress_hosts`**: widening the allowlist waits
for a security review, and no US-3 host name was seen. Third-party pages disagreed about the US-GOV-1 host.

## Error body (community source, not reference docs)

A 403 seen in a public log has `meta.powered_by`, `meta.trace_id` and `errors` (a list; entries with `code` and
`message`): https://github.com/CrowdStrike/falconpy/discussions/1098 . The response-handling page says `errors` is a list
of error objects and `resources` holds the successful results: https://github.com/CrowdStrike/falconpy/wiki/Response-Handling

## UNVERIFIED (no public source confirmed it)

- **Rate limits.** No official CrowdStrike page was found. A maintainer's comment says limits reset each minute, token calls
  are counted separately, and an `X-Ratelimit-Remaining` header exists
  (https://github.com/CrowdStrike/falconpy/discussions/717). The figure of 6000 per minute and an `X-RateLimit-RetryAfter`
  header appear only in third-party pages. The platform does not read any rate-limit header; a 429 fails the step.
- **How many ids one call takes.** Not found. The pack's limit of 10 is our own, chosen to keep one approval small.
- **When a 202 lists errors.** The reply body has an `errors` key, but no page said which per-device problems arrive there
  instead of as an error status.
- **Whether `resources` names every id that was accepted.** Assumed by our own rule: since pack 1.4.0 a reply is accepted
  only with no errors and at least as many `resources` as ids asked for. If the real service names fewer for a harmless
  reason, a containment is flagged `confirmed: false` and a rollback reads as failed (retryable).
- **Containing a host that is already contained**, or lifting one that is not. Not found. A run rollback lifts containment
  for the ids the run contained, whatever their state was before.
- **Whether the token route accepts `grant_type=client_credentials`.** The platform sends it (standard OAuth2) with
  `client_id` and `client_secret` in the form body; the reference lists no such field.
- **The status for a missing or expired bearer token** on the device route. The platform refreshes a token once on 401.
- **202 means accepted.** No page read here says when the host is actually cut off the network. Nothing in the platform
  checks the host's state afterwards, so never read a successful step as "the host is contained".

## The fake

`fakes/crowdstrike.ts` follows the rows above, and `crowdstrike.test.ts` runs the pack against it. Where the list above says
unverified, the fake makes its own choice and says so in a comment.

## Alert reads used by `scripts/crowdstrike_pull.ts`

Read on 2026-11-29 from public pages. These are not pack operations; the puller only reads.

| Call | What the sources say | Sources |
|---|---|---|
| List ids | `GET /alerts/queries/alerts/v2`, scope **Alerts: Read**; `filter`, `sort` (`field|direction`), `offset`, `limit` (up to 10000). | https://github.com/CrowdStrike/falconpy/blob/main/src/falconpy/_endpoint/_alerts.py , https://developer.crowdstrike.com/api-reference/collections/alerts/ |
| Read details | `POST /alerts/entities/alerts/v2`. The body `{"composite_ids": [...]}` and the scope are **UNVERIFIED**. | the same two pages |
| Alert fields | `composite_id`, `created_timestamp`, `name`, `description`, `severity` (1 to 100; 60 and up is High or Critical), `device.device_id`, `device.hostname`. | https://github.com/CrowdStrike/falcon-mcp , Elastic's public CrowdStrike sample event |

The filter `product:'epp'` (endpoint alerts) and paging by `offset` are also unconfirmed against a real service.
