# Security operations runbook

What an operator runs to keep SANTO's security controls working. Every `sh` block on this page is executed by
`server/security/operations.test.ts` against a temporary data dir (`$DATA`) and output path (`$OUT`). If a command here stops
working, that test fails. Background and the abuse cases these steps answer: [THREAT_MODEL.md](THREAT_MODEL.md).

## 1. Transport: putting ingress on the internet

Ingress (`:4781`) is the only port that may be exposed. Admin (`:4782`) stays on loopback and is never proxied.

**Recommended:** terminate TLS at a reverse proxy (Caddy, nginx, a cloud load balancer) and forward only `/hook/*` to `127.0.0.1:4781`.
Let the proxy handle certificates and HTTP/2. Do not forward any other path.

**Small installs:** SANTO can serve ingress over TLS itself (`server/security/tls.ts`; wiring in `server/main.ts` is pending, see
BACKLOG SEC-5):

| Variable | Meaning |
|---|---|
| `SANTO_TLS_CERT`, `SANTO_TLS_KEY` | PEM files. Set both or neither; one alone refuses to start. |
| `SANTO_TLS_CLIENT_CA` | Optional PEM CA bundle. When set, ingress **requires** a client certificate signed by it (mutual TLS). Use it when the sending tool supports client certificates; the certificate's CN and SHA-256 fingerprint are available for the audit. |

TLS 1.2 is the minimum. HSTS is sent on TLS responses. Webhook signatures (per-hook HMAC) still apply on top of TLS: TLS protects the
channel, the signature proves the sender.

## 2. Audit: exporting and verifying offline

The audit log is a hash chain. A signed export lets anyone check it on another machine, with nothing but Node and the public key.

Export (writes the export, the public key `.pub`, and a pin `.pin.json` for this point in the chain):

```sh
node --disable-warning=ExperimentalWarning server/security/auditexport.ts $DATA $OUT/export.json
```

Verify, anywhere. `verifier/verify-audit.ts` is a single standalone file; copy it to the auditor's machine:

```sh
node verifier/verify-audit.ts $OUT/export.json --public-key $OUT/export.json.pub --pin $OUT/export.json.pin.json
```

Exit code 0 prints `VERIFIED`, 1 prints `REJECTED` with the failing check, 2 means usage error. Rules that matter:

- **Get the public key from a channel you trust**, not from the export. The verifier ignores the key embedded in an export on purpose:
  anyone can re-sign a forged export with their own key. Record the key (the `.pub` file, or its `kid`) once, out of band.
- **Keep the `.pin.json` of each export.** Verifying a later export with an earlier pin proves no history before that point was rewritten
  or rolled back. Without a pin, an older but genuine export also verifies, and the verifier says so.
- The audit signing key is `data/audit_ed25519.pem`. Back it up with `data/master.key`. Losing it means a new key and a new `kid`, so
  re-distribute the `.pub`.

## 3. Incident: a hook secret leaked

1. Rotate it: `POST /api/hooks/<id>/rotate` (admin API). The response shows the new secret once. Requests signed with the old secret are
   refused from that moment (there is no grace window for hook secrets yet).
2. Update the sending tool with the new secret.
3. Review what arrived with the old secret: in the console's event list for that hook, or `GET /api/events?hook=<id>`. Look for events
   whose source or shape you don't recognise.
4. Export and verify the audit (section 2) to fix the record of what happened.

## 4. Incident: an outbound credential (a pack secret) leaked

Secrets live in the SEC-4 vault. Set the new value with `POST /api/secrets` (the old value is wiped at once); the vault's
`rotate(name, newValue, graceMs)` instead keeps the old value usable for in-flight runs for at most the grace window (capped at 7 days).
Every use is audited as `secret.used` with the consumer, never the value, so the audit shows which workflows and packs used the secret
and when. Revoke the leaked credential at the provider as well: rotating here does not make the old value useless there.

## 4b. Incident: the master key leaked (a copied `data/`, a stolen backup)

`data/master.key` (or `SANTO_KEY`) seals every secret at rest. Rotate it offline:

1. Stop the service. The tool refuses while it runs on that data (`SANTO is running`): it takes the lock the server holds on
   `data/instance.lock`, and for a tenant's folder the one above it too (`server/security/offline.ts`; until 2026-11-29 this was only
   written here, and a running server would have gone on sealing new secrets with the old key). Take a backup of `data/` and keep it
   offline (it is still readable with the OLD key).
2. `node --disable-warning=ExperimentalWarning server/security/rotatekey.ts data` re-seals, in one transaction, the vault, every hook
   secret (current and in-grace previous), legacy secrets and the task-link tokens of parked runs, proving each opens under the new key
   first. Any failure changes nothing. It prints the counts and audits `master_key.rotated`.
3. With `SANTO_KEY` in the environment, the new key is left in `data/master.key.next`: move it into the environment, then delete the
   file. Otherwise `data/master.key` now holds the new key.
4. Start the service. Expect: each pending approval re-asks once (its binding digest was keyed by the old key), pseudonyms in new AI
   prompts differ from earlier ones, and canary refs in old audit rows no longer match (`GET /api/secrets/canaries` shows the new ones).
5. A rotation only protects data from now on. Everything the leaked key could open was exposed: rotate every hook secret
   (section 3) and every outbound credential (section 4), then destroy the old backup when it is no longer needed.

If the machine crashed during step 2 and `master.key.next` exists, run the same command with `--resume`: it adopts the new key only if
the database proves it was re-sealed under it. Proof: `server/security/rotatekey.test.ts` (round trip through a restarted app,
all-or-nothing on one bad value, interrupted rotation).

## 4c. Limit which workflows may use a secret

A new secret can be used by every workflow, poll source and pack (the posture check reports `secrets.unscoped`).

With the service running, an admin sends `POST /api/secrets/SLACK_TOKEN/scopes` with
`{"workflows": ["triage", "source:src_0123456789abcdef"], "packs": ["slack"]}` (replaces any earlier limit) or `{"clear": true}`.
The rules of steps 3 to 5 below apply. Proof: `server/secret_scopes.test.ts`.

Without the API, offline:

1. Stop the service. An audit row written by a second process while it runs can break the hash chain, so setting or clearing a
   limit is refused while the server runs (listing is not). Proof: `server/security/offline.test.ts`.
2. `node --disable-warning=ExperimentalWarning server/security/scopesecret.ts data` lists the secret names and their limits. It
   reads and prints no value.
3. `... scopesecret.ts data SLACK_TOKEN --workflows triage,source:src_0123456789abcdef --packs slack` sets the limit, replacing any
   earlier one. List **everything** that uses the secret: anything left out fails at its next use, with `secret.denied` in the audit.
   A poll source is `source:<id>`. An unknown workflow or source id is refused; a pack id is not checked, so spell it with care.
4. `... scopesecret.ts data SLACK_TOKEN --clear` removes the limit. Replacing or rotating the value keeps it.
5. Start the service. A workflow you add later is not on the list until you add it.

Proof: `server/security/scopesecret.test.ts`.

## 5. Egress: what a workflow may call

- Private, loopback, link-local and cloud-metadata addresses are always refused, including IPv6 spellings and DNS that rebinds to them.
- A workflow can restrict itself with `"egress": { "allow": ["api.example.com", "*.slack.com", "mock.internal:8443"] }`. A bare host means
  the default port only, and `*.domain` means subdomains only, never the apex. Patterns must be canonical hosts; IP aliases like `0x7f.1` are rejected.
- `SANTO_EGRESS=allowlist` makes an allowlist mandatory for every workflow that makes http calls. Refusals are audited as `egress.blocked`.
