# Active Directory pack: what each call is based on

**Built from public docs. Not tested against Microsoft.** No request from this project has reached a Microsoft service.

Pages were read on 2026-12-01 with a page fetcher (a text conversion of each page). Only public pages; nothing downloaded or
cloned.

## Route

On-premises Active Directory is reached through Microsoft Graph security `identityAccounts` (Microsoft Defender for
Identity), which has v1.0 pages (and beta ones). It is HTTPS to `graph.microsoft.com`, so it fits the pack format and the
egress guard without any change. The v1.0 pages list the **global cloud only** (US Government L4 and L5 are marked on the
beta invokeAction page, not on v1.0).

## Operations

| Operation | What the sources say | Sources |
|---|---|---|
| `token` | Not specific to this API: the same client-credentials request the Entra ID pack uses, scope `https://graph.microsoft.com/.default`. This page was NOT re-read for this pack. | https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow |
| `find_account` | `GET /security/identities/identityAccounts`; `$filter` and `$select`; an example filters `onPremisesSecurityIdentifier eq '<SID>'`; reply `value` list. Application permission `SecurityIdentitiesAccount.Read.All`. | https://learn.microsoft.com/en-us/graph/api/security-identitycontainer-list-identityaccounts?view=graph-rest-1.0 |
| `get_account` | `GET /security/identities/identityAccounts/{identityAccountsId}`; same permission. Properties `displayName`, `domain`, `onPremisesSecurityIdentifier`, `isEnabled`, `accounts`. | https://learn.microsoft.com/en-us/graph/api/security-identityaccounts-get?view=graph-rest-1.0 , https://learn.microsoft.com/en-us/graph/api/resources/security-identityaccounts?view=graph-rest-1.0 , https://learn.microsoft.com/en-us/graph/api/resources/security-account?view=graph-rest-1.0 |
| `disable_account` | `POST /security/identities/identityAccounts/{identityAccountsId}/invokeAction`; body `accountId`, `action` = `disable`, `identityProvider` = `activeDirectory`; 200 with an invoke action result. Application permission `SecurityIdentitiesActions.ReadWrite.All`. | https://learn.microsoft.com/en-us/graph/api/security-identityaccounts-invokeaction?view=graph-rest-1.0 |
| `enable_account` | The same operation with `action` = `enable`. | https://learn.microsoft.com/en-us/graph/api/security-identityaccounts-invokeaction?view=graph-rest-1.0 |
| `force_password_reset` | The same operation with `action` = `forcePasswordReset` (listed for `activeDirectory` only). The Defender page describes a change required at next sign-in. | https://learn.microsoft.com/en-us/graph/api/security-identityaccounts-invokeaction?view=graph-rest-1.0 , https://learn.microsoft.com/en-us/defender-for-identity/remediation-actions |

Reply fields of invokeAction: https://learn.microsoft.com/en-us/graph/api/resources/security-invokeactionresult?view=graph-rest-1.0

For delegated access the pages name Security Administrator as the least privileged role. This pack uses app-only access.

## Requirements in the customer's environment

- The Defender for Identity sensor on domain controllers performs Active Directory actions. Sensors on AD FS, AD CS or
  Entra Connect servers do not: https://learn.microsoft.com/en-us/defender-for-identity/remediation-actions
- Sensor v3.x always uses the domain controller's local system account, and the portal setting "Automatically use the
  sensor's local system account" must be selected. A gMSA action account is optional and applies to v2.x only; it needs
  Reset password with read and write `pwdLastSet`, read and write `userAccountControl`, and "Log on as a service":
  https://learn.microsoft.com/en-us/defender-for-identity/deploy/manage-action-accounts
- Sensor deployment, licensing and sensor v3.x prerequisites were not read.

## Where the pages disagree

- The reference examples wrap a single object in `value`; the resource pages show it unwrapped. The pack reads either.
- The result's provider is `identityProvider` on the resource page and `provider` in the invokeAction example. The pack
  reads neither.
- In `accounts`, the resource page says `identityProvider` with `activeDirectory`; examples say `provider` with
  `ActiveDirectory`. A workflow picking the Active Directory entry must allow for both.
- The invokeAction table gives `disable` and `enable` to `activeDirectory` and `okta`; the account resource page also
  lists `entraID`. The pack always sends `activeDirectory`.

## UNVERIFIED

- **Anything against a real tenant**, including whether app-only calls also need a Defender role assignment (the portal
  prerequisites on the remediation page are about signed-in users).
- **What `accountId` is.** The docs say "the identifier of the account"; we take it to be `identifier` of the
  `activeDirectory` entry in `accounts` (the examples' values match). Whether it is the AD objectGUID is not stated.
- **The format of the two ids.** The pack accepts letters, digits, hyphens and dots, each label up to 63. One example id in
  the docs has 35 characters, so no GUID length is required.
- **What a 200 means.** No page read says whether the change is done, queued or can still fail on the domain controller,
  how long it takes, or how to look up `correlationId`. The accepted rule (a `correlationId` and the same `accountId`) is
  ours.
- **Error statuses and bodies**, **rate limits**, and acting on an account already in the wanted state.
- **When `isEnabled` and `actions` update** after a change.
- **Paging and other filters.** Looking a user up by name or UPN is not built.
- **The `$filter` encoding**: the platform sends spaces as `%20` and quotes as `%27`.

## Gaps

No setting a password to a value, unlock, create, delete, move, group or computer changes, general attribute reads, or
Active Directory session or Kerberos ticket revocation (`revokeAllSessions` is not listed for `activeDirectory`). Without
Defender for Identity this pack does nothing. Those would need direct directory access (LDAPS) or a local agent beside the
directory; neither is built, and the guard against private addresses is unchanged.

A rollback of `disable_account` enables the account even if it was disabled before the run. `get_account` can be read
first, but how current its `isEnabled` is has not been verified.

## The fake

`fakes/active_directory.ts` follows the rows above. Its error replies and timing are our own choices.
`active_directory.test.ts` runs the pack against it.
