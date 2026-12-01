# Zscaler (ZIA) pack: what each call is based on

**Built from public docs. Not tested against Zscaler.** No request from this project has reached a Zscaler service.

Read on 2026-12-01. The Zscaler help pages that were opened returned empty text to the page fetcher (probably because they
need JavaScript), so facts attributed to `help.zscaler.com` come from web search extracts only. Public SDK source files
were read as web pages through a summarising fetcher (nothing cloned or installed). SDK code shows what a client sends,
not what the service guarantees. Only public pages were used; nothing behind a login.

## Operations

All ZIA paths are under `/zia/api/v1` on `https://api.zsapi.net`
(https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/request_executor.py).

| Operation | What the sources say | Sources |
|---|---|---|
| `oauth2Token` | `POST https://<vanity>.zslogin.net/oauth2/v1/token`, form `grant_type=client_credentials`, `client_id`, `client_secret`, `audience=https://api.zscaler.com`. The reply's fields are UNVERIFIED. | https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/oneapi_oauth_client.py , https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/README.md |
| `lookup_urls` | `POST /urlLookup`, body a bare JSON array of URLs. The Python SDK sends at most 100 per call, one second apart. Reply: array with `url`, `urlClassifications`, `urlClassificationsWithSecurityAlert`, `application`. XSOAR says 1024 characters per URL. | https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/zia/url_categories.py , https://raw.githubusercontent.com/zscaler/zscaler-sdk-go/master/zscaler/zia/services/urlcategories/urlcategories.go , https://xsoar.pan.dev/docs/reference/integrations/zscaler |
| `get_denylist` | `GET /security/advanced`, field `blacklistUrls`. | https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/zia/security_policy_settings.py |
| `block_urls` | `POST /security/advanced/blacklistUrls?action=ADD_TO_LIST`, body `blacklistUrls`; activate afterwards. (The Go SDK file read replaces the whole list with `PUT /security/advanced`; the pack does not.) | https://help.zscaler.com/zia/managing-url-allowlist-and-denylist-using-api , https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/zia/security_policy_settings.py |
| `unblock_urls` | The same call with `action=REMOVE_FROM_LIST`. | https://help.zscaler.com/zia/managing-url-allowlist-and-denylist-using-api , https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/zia/security_policy_settings.py |
| `get_url_category` | `GET /urlCategories/{id}`; fields include `id`, `configuredName`, `urls`. | https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/zia/url_categories.py , https://raw.githubusercontent.com/zscaler/zscaler-sdk-go/master/zscaler/zia/services/urlcategories/urlcategories.go |
| `add_category_urls` | `PUT /urlCategories/{id}?action=ADD_TO_LIST`; the SDK example passes `configured_name` and `urls`. That a body of only `configuredName` and `urls` is accepted is UNVERIFIED (the Go SDK sends the whole category object). | https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/zia/url_categories.py , https://raw.githubusercontent.com/zscaler/zscaler-sdk-go/master/zscaler/zia/services/urlcategories/urlcategories.go |
| `remove_category_urls` | The same with `action=REMOVE_FROM_LIST`. Same UNVERIFIED body. | https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/zia/url_categories.py |
| `get_activation_status` | `GET /status`, field `status` (a string). `ACTIVE` is the only value seen documented. | https://raw.githubusercontent.com/zscaler/zscaler-sdk-go/master/zscaler/zia/services/activation/activation.go , https://zscaler.github.io/ziacloud-ansible/modules/zia_activation_status_info_module.html |
| `activate_changes` | `POST /status/activate`; reply has `status`. The Python SDK sends an empty JSON object; the pack sends no body, which is UNVERIFIED. | https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/zscaler/zia/activate.py , https://raw.githubusercontent.com/zscaler/zscaler-sdk-go/master/zscaler/zia/services/activation/activation.go |

## Authentication: what the pack cannot do

- **Legacy ZIA login** (username, password, obfuscated API key, then a session cookie), which the SDK README says tenants
  not migrated to ZIdentity must use, **cannot be expressed** in the pack format: it has no login step or cookie
  handling. Those tenants cannot use this pack.
  https://raw.githubusercontent.com/zscaler/zscaler-sdk-python/master/README.md
- **Private-key (JWT assertion) client authentication** cannot be expressed either. Client secret only.
- **Other clouds.** The SDK describes `api.<cloud>.zsapi.net`, a `zslogin<cloud>.net` login host and separate government
  hosts. The pack's default `egress_hosts` cover only `api.zsapi.net` and `*.zslogin.net`.

## UNVERIFIED (no public source confirmed it)

- **Success status codes** for every call. No `accepted_when` is declared.
- **Error bodies** and which status means what. The Python SDK retries 409 `EDIT_LOCK_NOT_AVAILABLE` and 429; the
  platform fails the step instead (it refreshes a token once on 401).
- **Which API client role or scope** each call needs.
- **Rate limits.** A search extract of a third-party page lists `/urlLookup` at 1 per second and 400 per hour, and
  activation at 10 per minute and 40 per hour (https://docs.d3security.com/integration-docs/latest-version/zscaler ,
  which answered 404 when opened). The platform does not pace calls.
- **Activation.** Values other than `ACTIVE`, how long it takes, and whether it publishes only this API client's changes
  or others too. Treat it as able to publish more than the run made.
- **URL format** ZIA accepts (scheme, wildcards, IP addresses). The pack checks length only.
- **Adding a URL already listed, or removing one that is not.** A run rollback removes every URL the run asked to add,
  even one that was blocked before the run, so read the list first. A rollback does not activate.
- **Size limits.** The Go SDK comments give 25,000 URLs per organization across URL categories. The pack's limit of 50
  URLs per change is our own.

## The fake

`fakes/zscaler.ts` covers the token, denylist and activation calls only (the other actions are covered by the fixtures).
Its status codes, error bodies, `PENDING` text and staging behaviour are our own choices.
