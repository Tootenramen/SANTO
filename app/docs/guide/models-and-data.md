# Which models can see your data

Out of the box, **no model sees anything**. AI in the app is the offline analyst: a fixed set of rules running inside
the server. It is not a language model and it sends nothing out. A model sees your data only after you configure one.

## The routes, in the order they are tried

These are the routes for AI work inside workflows. [Asking ANA](api.md#post-apianachat) uses the two local routes only.
The optional [Claude Code screen](selfhost.md#optional-local-tools) is a separate developer tool that uses your own
hosted account.

| Order | Route | Where it runs | Turned on by |
|---|---|---|---|
| 1 | LABASE | an OpenAI-compatible server at a private network address | its [config](concepts.md#a-model-on-your-own-network-labase), with `"enabled": true` |
| 2 | VERDE | the same kind of server on this machine only (loopback) | its own config, with `"enabled": true` |
| 3 | Hosted (Anthropic) | the provider's service, off your network | `ANTHROPIC_API_KEY` |
| 4 | Offline analyst | inside the server | always there |

**With both local routes on, the `ai` and `agent` steps of workflows try VERDE (order 2) before LABASE (order 1)**, because
triage goes to the stronger model. `evals/bulk.ts` and the other model calls keep the order above. With only LABASE on,
it takes triage too.

Only routes you turned on are in the list. **The next route is tried when one fails.** So if you have a local model and
also a hosted key, a stopped or slow local server sends that request to the hosted provider. If event text must never
leave your network, do not set the key.

`npm start` also treats a saved token variable (`SANTO_LABASE_TOKEN`, `SANTO_VERDE_TOKEN`) as turning on the matching
file in `Tools/`, if that file says it is enabled. Setting `SANTO_LABASE_CONFIG` or `SANTO_VERDE_CONFIG` to an
empty string turns that route off. Tenants use a local model only through an explicit config variable.

## To see what your install will do

- The `AI` line printed at start names the routes in order when a local model is on.
- `GET /api/posture` ([posture check](guardrails.md#the-posture-check)) reports `models.hosted_fallback` and, for a
  model reached over the network without TLS, `models.cleartext_network`.
- A refused local config is not silent: the server warns, says where AI goes instead, and audits `ai.labase_refused`.

## What is sent

"Pseudonymized" means recognised patterns are replaced by placeholders: URL passwords, values of secret-named keys,
known vendor key formats, PEM private keys, email, IP and MAC addresses, bearer, `Basic` authorization and JSON web
tokens, card, social security and phone numbers, and other long token-like strings. So are secrets in some known
shapes that no key announces, such as `--password x`, `curl -u name:x`, `net user name x /add`, `<Password>x</Password>`,
cookie and token headers, Azure `sig=` and `AccountKey=` values, Slack, Discord and Teams webhook addresses,
SendGrid keys, some vendors' key headers (such as `X-Auth-Key`), `<add key="..Password" value="..">` lines, link
passwords that hold `?` or `#`, `pass=` and `pw=` when the value has a digit or a symbol, and the password options of
named programs (among them `plink`, `cmdkey`, `schtasks`, `docker login`, `sqlcmd`, `7z`, `smbclient` and
`openssl ... pass:`). **It is a list of shapes.** These are sent as written, for example: "the password is x",
`password -> x`, `pass: x`, a `pass=` value made of letters only, `Authorization: x` with no scheme, an OAuth `?code=`,
`openssl -k`, `runas`, a bare AWS secret key with nothing naming it, session IDs outside a `Cookie` header and the
password options of a program not on the list. Line breaks in JSON are read as
line breaks. Text is also read a second time as decoded (percent escapes, `\u` and other backslash escapes, terminal
colour codes, JSON nested inside strings), and what is found is hidden as it was written. **HTML entities (`&#64;`),
quoted-printable and base64 are not decoded. Names of people, users and hosts are not recognised**, and neither is
free text that describes your business. Pseudonymizing narrows what a model learns; it does not make an event
anonymous.

**Fixed leaks.** Before commits 36749e3, 2ebdbce, b997940, d61781b, 7ac5644, f3a4409, 37bdc64, 0fade22 and bd3962a, some values these rules should replace reached
the model as written; the [changelog](../CHANGELOG.md) says which. A server that was already running needs a restart to
get the fix. Proof: `server/ai/redact_lines.test.ts`, `server/ai/redact_names.test.ts`,
`server/ai/redact_secrets.test.ts`, `server/ai/redact_encoded.test.ts`,
`server/ai/redact_context.test.ts`, `server/ai/redact_overlap.test.ts`, `server/ai/redact_commands.test.ts`.

| What calls a model | What the model receives |
|---|---|
| `ai` step | the instruction, and the step's input pseudonymized. **`"redact": false` sends the input as it is.** |
| `agent` step | the event and tool results, pseudonymized |
| Drafting a workflow from a sentence | **your sentence as typed**, and the field paths and types learned from the hook's events |
| Comparing providers on stored events (simulation, evals) | the events, pseudonymized |
| `evals/bulk.ts` (run by hand, local models only) | each prompt pseudonymized, unless the job says `"redact": false`; the `system` text as written |
| [Asking ANA](api.md#post-apianachat) (local models only, no hosted fallback) | your question and recent turns, plus counts, the names of hooks and workflows, workflow ids, run statuses, case counts, audit action names, and the shipped titles of the drafts proposed for hooks that are on. No event bodies. **Not pseudonymized.** |
| The local model doctor | one fixed test prompt, no event |

A key inside an event can be part of a learned field path, so do not assume the paths sent when drafting are free of
data.

## What never uses a model

The [answer on every event](api.md#get-apieventsid), the [watch briefing](api.md#get-apibriefing), the
[hunt](api.md#get-apieventsidhunt) and the [case handover brief](api.md#get-apicasesidbrief) are rules and database
reads. [Confirmed facts](concepts.md#confirmed-facts) about your environment are not put into any prompt.

## Not the same as: what leaves your network

Models are one way out. An enabled workflow's `http` steps and pack actions send data to whatever service they call,
some pack actions without asking for an approval. See [the security model](security-model.md).

## A model on your own network is still not trusted

Model output is untrusted and [tainted](taint-in-action.md), whichever route produced it. In `ai` steps that rate or
dismiss an event, and in `agent` steps, a model's `benign` that the offline rules cannot confirm is not meant to stand on
its own, with the limit stated under [the severity floor](concepts.md#step-types). The rules only know what they know.

## What the tests prove, and what they do not

| Claim | Test |
|---|---|
| Address rules, tokens from the environment only, no redirects | `server/ai/labase.test.ts` |
| How the local routes are wired into the app | `server/local_wiring.test.ts` |
| What pseudonymizing replaces | `server/ai/redact.test.ts` |
| Bulk jobs: local only, pseudonymized, logged without prompts or tokens | `server/ai/bulk.test.ts` |
| Every model call in the code is listed with what stops its `benign` | `server/security/model_routes.test.ts` |
| The answer and the briefing | `server/answer.test.ts`, `server/briefing.test.ts` |

These tests use fake model servers. The documentation lane has not run anything against a real local server or the
hosted provider.
