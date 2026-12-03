# Cortex XDR pack: what each call is based on

**Built from public docs. Not tested against Palo Alto Networks.** No request from this project has reached a Palo Alto Networks service.

Read on 2026-12-01 with a page fetcher (a text conversion of each page). Only public pages; nothing downloaded, installed or
cloned, and nothing behind a customer login. The official REST API reference pages on `docs-cortex.paloaltonetworks.com`
(`/r/Cortex-XDR-REST-API/...`) returned "not found" or a redirect to a page that did not hold the text, so the facts below come
from the public `cortex-docs.paloaltonetworks.com` incident-management page where it had them, and otherwise from public
third-party sources (a vendor-published integration file and an automation vendor's action page). Those show what a client
sends, not what the service guarantees.

## Operations

All paths are under `/public_api/v1` on the tenant's API address (`https://api-<fqdn>`, copied from Settings, API Keys).
Every call is a `POST` with the arguments in a JSON `request_data` object and the answer under `reply`.

| Operation | What the sources say | Sources |
|---|---|---|
| `auth` | Two headers: `Authorization` (the API key) and `x-xdr-auth-id` (the API key ID). That is the whole scheme for a Standard key. An Advanced key adds a nonce and a timestamp and sends a SHA-256 of key, nonce and timestamp as `Authorization`: the pack cannot compute that, so it supports Standard keys only. Which key type a given call needs is UNVERIFIED. | https://cortex-docs.paloaltonetworks.com/xdr-3-api/cortex-xdr-3.x-apis/incident-management , https://raw.githubusercontent.com/demisto/content/master/Packs/CortexXDR/Integrations/CortexXDRIR/CortexXDRIR.py |
| `list_incidents` | `POST /incidents/get_incidents/`; `request_data` has `search_from`, `search_to` (zero-based offsets), `sort` (`field`, `keyword`) and `filters`. Reply: `total_count`, `result_count`, `incidents`. | https://cortex-docs.paloaltonetworks.com/xdr-3-api/cortex-xdr-3.x-apis/incident-management , https://raw.githubusercontent.com/demisto/content/master/Packs/ApiModules/Scripts/CoreIRApiModule/CoreIRApiModule.py |
| `get_incident` | The same call with the filter `{"field":"incident_id_list","operator":"in","value":[...]}`. The documented filter fields include `incident_id_list`; that its value must be an array of strings is from the integration file and a forum thread (UNVERIFIED in the official reference). | https://cortex-docs.paloaltonetworks.com/xdr-3-api/cortex-xdr-3.x-apis/incident-management , https://raw.githubusercontent.com/demisto/content/master/Packs/ApiModules/Scripts/CoreIRApiModule/CoreIRApiModule.py |
| `list_alerts` | `POST /alerts/get_alerts/`; filters on `severity` (operator `in`), `alert_id_list`, `alert_source`, `creation_time`; `sort`; `search_from`, `search_to`; reply `total_count`, `result_count`, `alerts`. Severity values listed: informational, low, medium, high, critical. At most 100 alerts per call. | https://cortex-docs.paloaltonetworks.com/xdr-3-api/cortex-xdr-3.x-apis/incident-management , https://docs-cortex.paloaltonetworks.com/r/Cortex-XDR-REST-API/Get-Alerts-Multi-Events-v1 |
| `isolate_endpoint` | `POST /endpoints/isolate`, `request_data.endpoint_id` (and an optional `incident_id`, not used). Up to 1000 endpoints per call with `filters` instead (the pack sends one id). Reply fields `action_id`, `status`, `endpoints_count` come from a third-party action page, not the official reference (UNVERIFIED). | https://docs-cortex.paloaltonetworks.com/r/Cortex-XDR-REST-API/Isolate-Endpoints (search extract; the page itself did not open), https://raw.githubusercontent.com/demisto/content/master/Packs/ApiModules/Scripts/CoreIRApiModule/CoreIRApiModule.py , https://docs.blinkops.com/docs/integrations/cortex-xdr/actions/isolate-endpoint.md |
| `unisolate_endpoint` | `POST /endpoints/unisolate`, same body and reply shape. | https://docs-cortex.paloaltonetworks.com/r/Cortex-XDR-REST-API/Unisolate-Endpoints (search extract; the page itself did not open), https://raw.githubusercontent.com/demisto/content/master/Packs/ApiModules/Scripts/CoreIRApiModule/CoreIRApiModule.py |

## What the pack cannot do

- **Advanced API keys** (per-request nonce, timestamp and hash) cannot be expressed in the pack format. Standard keys only.
- **Selecting endpoints by filter** (hostname, IP list) is not offered: one endpoint id per call.

## UNVERIFIED (no public source confirmed it)

- **Success and error status codes** for every call, and the error body. No `accepted_when` is declared, because the
  reply of isolate (a request is accepted, not necessarily carried out by the agent) is known only from a third party.
- **Whether isolation takes effect at once.** `action_id` is returned; the pack does not poll an action's status.
- **Rollback.** It releases the endpoint id that was isolated, even one that was already isolated before the run.
- **Rate limits.** The incident-management page gives 10 requests per second per tenant (429 above it) and, for extra
  incident data (not used here), 10 per minute. The platform does not pace calls.
- **Permissions** a key's role needs for each call.
- **Other regions and clouds.** The default `egress_hosts` is `*.paloaltonetworks.com`; narrow it to your tenant.

## The fake

`fakes/cortex_xdr.ts` covers every action. Its status codes, error bodies, action ids and its handling of an unknown
endpoint are our own choices.
