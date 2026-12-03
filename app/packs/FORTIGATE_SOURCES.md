# FortiGate pack: what each call is based on

**Built from public docs. Not tested against Fortinet.** No request from this project has reached a Fortinet device.

Read on 2026-12-01 with a page fetcher (a text conversion of each page). Only public pages; nothing downloaded, installed or
cloned. **The official FortiOS REST API reference (the Fortinet Developer Network) is behind a login and was not used.** The
public administration guide's "Using APIs" page was too long for the fetcher to return its API text, so what it says about
tokens comes from a search extract. The routes, bodies and the group member forms below come from public third-party
sources (a Python client's documentation, Ansible's module documentation, and Fortinet community forum posts). Forum posts
are unofficial and show what worked for one person on one version.

## Operations

All paths are under `/api/v2/cmdb/firewall` on the device. The pack adds `?vdom=<config.vdom>` to every call (default `root`).

| Operation | What the sources say | Sources |
|---|---|---|
| `auth` | An API administrator's token is sent as `Authorization: Bearer <token>` (a forum post that worked), or as an `access_token` query parameter (the Fortinet technical tip). The pack uses the header so the token is not in a URL. Tokens cannot be used in FIPS CC mode. Session-cookie login with a CSRF token is a different scheme and cannot be expressed in the pack format. | https://community.fortinet.com/t5/Support-Forum/FortiOS-API-addgrp/m-p/306535 , https://community.fortinet.com/t5/FortiGate/Technical-Tip-About-REST-API/ta-p/195425 , https://docs.fortinet.com/document/fortigate/7.4.6/administration-guide/940602 |
| `get_address` | `GET /address/{name}`. The Python client's page says the object's identifier is `name`; it does not print the single-object URL, so that form is UNVERIFIED (it follows the group member paths in the forum threads). | https://fortigate-api.readthedocs.io/en/stable/fortigateapi/cmdb/firewall/address.html |
| `create_address` | `POST /address` with `name`, `type` (`ipmask`), `subnet` (`"<ip> <mask>"`). The pack adds `comment`. A forum thread reports a 424 when adding an address through the API; the cause is not stated. | https://fortigate-api.readthedocs.io/en/stable/fortigateapi/cmdb/firewall/address.html , https://docs.ansible.com/ansible/latest/collections/fortinet/fortios/fortios_firewall_address_module.html , https://community.fortinet.com/t5/Support-Forum/Error-424-when-trying-to-add-an-IP-address-via-REST-API/td-p/283007 |
| `delete_address` | `DELETE /address/{name}` (the Python client maps delete to DELETE by name). That the device refuses while the object is in a group is the pack's expectation (UNVERIFIED). | https://fortigate-api.readthedocs.io/en/stable/fortigateapi/cmdb/firewall/address.html |
| `get_group` | `GET /addrgrp/{group}`. Group fields: `name`, `member` (a list of objects each with a `name`), `comment`, `type`, `allow-routing`. | https://docs.ansible.com/ansible/latest/collections/fortinet/fortios/fortios_firewall_addrgrp_module.html , https://community.fortinet.com/t5/Support-Forum/FortiOS-API-addgrp/m-p/306535 |
| `add_group_member` | `POST /addrgrp/{group}/member` with the JSON body `{"name": "<member>"}`; the thread's author confirmed it worked. A `PUT` of the whole group wrapped in `data` returned 200 and changed nothing. | https://community.fortinet.com/t5/Support-Forum/FortiOS-API-addgrp/m-p/306535 |
| `remove_group_member` | `DELETE /addrgrp/{group}/member/{name}`, no body. One member per call. A name with a slash (a `/32` subnet name) needs encoding as `%2F`; the platform encodes path values. | https://community.fortinet.com/t5/Support-Forum/Fortigate-API-Remove-address-from-group-address/m-p/210349 , https://community.fortinet.com/support-forum-92/fortigate-api-bulk-remove-addresses-154842 |

## What the pack cannot do

- **Create or change policies.** The pack changes address objects and group membership only. A deny policy that uses the
  group must already exist, or nothing is blocked.
- **Session-cookie login** and **FortiManager** or **FortiOS Cloud** routes.
- **Self-signed certificates.** The platform verifies the device's certificate; a device with a private CA or a
  self-signed certificate is not reachable by this pack as it is.

## UNVERIFIED (no public source confirmed it)

- **The reply envelope.** The pack reads `status` and `http_status` from the JSON reply, and `results` for the two reads.
  Those names are from our memory of FortiOS replies, not from a page we read.
- **The `vdom` query parameter** on every call.
- **Success and error status codes** for every call. No `accepted_when` is declared.
- **Name rules.** The pack's limit of 79 characters is our own; `santo-block-<ip>` is our own naming.
- **Adding a member twice, or deleting an object that is in a group.** A run rollback of `create_address` deletes the
  object named `santo-block-<ip>`; if it is still in a group the device may refuse, so roll back `add_group_member` first.
  Rolling back a whole run does that in reverse order.
- **Which admin profile permissions** the token needs.
- **Rate limits.**

## The fake

`fakes/fortigate.ts` covers every action. The reply envelope, every status code and the way it refuses a duplicate or a
referenced object are our own choices.
