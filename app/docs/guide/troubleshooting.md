# Troubleshooting

What an error means and what to do about it. Most failures here are SANTO **refusing** something on purpose:
the fix is to change the workflow, not to switch the check off.

Two tools answer "why" without guessing:

- `GET /api/runs/<run-id>/explain` says why a run ended the way it did, citing the steps and events it is based on.
- `GET /api/events/<event-id>/explain?workflow=<id>` says whether that workflow starts for that event, and why not.

`docs/guide/docs.test.ts` checks that every error code named on this page exists in the code, and lists any code the
code has that this page does not explain yet.

## The server does not start

`SANTO could not start: <host>:<port> is already in use` means another process, often a SANTO that is already running,
has the port. Stop it, or pass `--ingress-port` or `--admin-port` with a free one. The server exits rather than run
with only one of its two listeners.

`SANTO could not start: another SANTO is already running on the data in <dir>` means a running server holds that data
directory, whatever ports it uses. Stop it, or pass `--data <another directory>`. The lock (`instance.lock` in the data
directory) is released by the operating system if the server crashes, so there is nothing to delete.

## A run failed

The run's `error` (in `GET /api/runs/<run-id>` and in the console's run view) starts with one of these.

| Error | What happened | What to do |
|---|---|---|
| `tainted_input_requires_approval` | An `http` step (or an `agent` step with read tools) used a value that came from AI output, and no person approved after the AI step. Nothing was sent. | Put an `approval` step between the `ai` step and the step that acts. See [Taint](concepts.md#taint). |
| `action_requires_approval` | The pack marks this action `requires_approval` and no approval came before it in the run. | Add an `approval` step before the `action` step. |
| `unknown_action` | No loaded pack provides `<pack>.<action>`. The run fails closed. | Check `GET /api/packs`: the pack may have been refused (see its `errors`) or not reloaded (`POST /api/packs/reload`). |
| `url:` | A value in the path of an `http` step's or a pack's URL is missing, `.` or `..`, or holds `?` or `#`. It would have sent the request to a different address. Nothing was sent. | The message names the expression. Check that the event or earlier step has the value, or skip the step with `when`; wrap text that may hold those characters in `urlencode()` ([URL values](concepts.md#url-values)). |
| `input_invalid` | The `action` step's input does not match the action's `input_schema`. Nothing was sent. `blank` means a field that must hold at least one character was given only spaces or invisible characters (cd927fe). `a whole number too large to hold exactly` means just that (c89bb5f): the pack must take it as a string. | The message lists each mismatch; fix the step's `input`, or what the event sends. |
| `egress_blocked` | The request was refused by the egress guard. The code in brackets says why (below). Nothing was sent. | See [Egress refusals](#egress-refusals). |
| `http <status>` | The service answered with a non-2xx status. | Fix the request, or set `"allow_failure": true` and branch on `steps.<id>.output.status`. 5xx and 429 can be retried with `retry`. A 5xx does not prove that nothing happened: for a call that changes something, check there before you send it again or add `retry`. |
| `timeout` | The service did not answer within `timeout_ms` (default 10000). | Raise `timeout_ms`, or add `"retry": {"on": ["network"]}`. |
| `ai_output_invalid` | The model's answer was not JSON with every key in `expect_keys` (after one repair attempt). | Make the instruction ask for exactly those keys, or relax `expect_keys`. |
| `agent_tools_invalid` | An `agent` step names a tool that is missing, or declares a writing or approval-gated action as `read`. | The message names the tool; only literal `GET`/`HEAD` (or `read_only`) actions may be `read`. |
| `breaker_tripped` | The workflow already performed `limits.max_actions_per_hour` real actions (`http` steps and pack actions) in the last hour. Nothing more was sent; the run is in the dead-letter queue. | Look at why it is acting so often. Then requeue it from `GET /api/dead-letters`, or raise the cap (an audited workflow edit). See [Guardrails](guardrails.md). |
| `ask` | An `ask` step ran on an install without end-user tasks configured (`ask: end-user tasks are not configured`). | Start through `server/main.ts` (`npm start`); an embedding that builds the app itself must provide the task store. See [end-user tasks](end-user-tasks.md). |
| `foreach_limit` | `items` had more entries than `max_items`. The loop never truncates silently. | Raise `max_items` (at most 1000) or filter the list first. |
| `foreach` | `items` did not resolve to an array. | Check the template: `{{ steps.x.output.body.items }}`, not a string. |
| `wait` | `seconds` did not resolve to a non-negative number. | Check the template or value. |
| `run_workflow` | The called workflow does not exist, is disabled, is over its run limit, or calls nest more than 5 deep. | The message says which; enable the target or flatten the chain. |
| `lookup` | A `lookup` step ran where data tables are not available. | Run it in the server (`npm start`), which always has tables. |
| `oauth2_token_failed` | A pack with `oauth2_client_credentials` auth could not get a token: the token endpoint refused, or its reply had no bearer `access_token`. Nothing else was sent. | Check the pack's client id and secret, and its `token_url` (it must be in the pack's egress hosts). |
| `secrets are only available in http steps` | A template outside an `http` step (or a pack's own template) read `secrets.NAME`. | Move the value into the `http` step that needs it, or call a pack that declares the secret. |
| `out_of_scope` | The secret exists but its scope does not include this workflow, poll source or pack. A run's error reads `expression: secret NAME is not available to workflow ...` (or `pack ...`); one for a name that does not exist reads `expression: unknown secret NAME`. Neither is a fault in a field name. | Set the limit again with every user of the secret on it ([`POST /api/secrets/:id/scopes`](api.md#post-apisecretsidscopes); it replaces the old list), or use a secret scoped to this consumer. |
| `expired` | The secret version was retired and its grace period ended. | Rotate the secret and use the current version. |
| `changed_midway` | A request of an approved `foreach` or `parallel` step changed (a rotated secret or a changed pack setting, say) after some of its calls may have gone out. Nothing more was started, and approval is not asked again, because approving would send the earlier calls twice. | Check in the other system what was sent, then decide what still needs doing. A requeue starts at the first step. See [approvals](concepts.md#approvals). |
| `undo_not_accepted` | A rollback's request went through, but the reply did not meet the pack's [`accepted_when`](packs.md#undo-and-acceptance). The undo is `failed`, not done. | Check the target in the service itself, fix the cause, then call rollback again. |

**Cut off by a restart.** One error names the step first: `<step>: interrupted: ...`. The server stopped while a step
that can act (such as `http` or `action`) was under way. The step may or may not have taken effect, and SANTO does not
try it again. **Check in the other system whether it happened before you requeue:** a requeue is a fresh run, so it can
send the same change again. A `foreach` or `parallel` step may have sent some of its calls ([runs](concepts.md#runs)).
Once you have looked, you can [record that you checked](api.md#post-apirunsidchecked).

### Egress refusals

`egress_blocked (<code>)`, and an `egress.blocked` audit entry with the host:

| Code | Meaning |
|---|---|
| `not_allowlisted` | The host is not in the workflow's `egress.allow` (or the pack's `egress_hosts`), checked on every redirect hop. |
| `no_allowlist` | `SANTO_EGRESS=allowlist` is set and the workflow declares no `egress.allow`. |
| `private_address` | The name resolved to a private, loopback, link-local or cloud-metadata address. This is checked at connect time, so DNS tricks do not get around it. It cannot be allowlisted. |
| `metadata_address` | The address, or the one the name resolved to, is link-local or a cloud-metadata endpoint. Blocked at connect time whatever the allowlist says. |
| `dns` | The name did not resolve. |
| `scheme` | Only `http:` and `https:` are allowed. |
| `credentials` | `user:password@` in a URL is refused; put credentials in a header from a secret. |
| `redirects` | More than 3 redirects. |
| `downgrade` | A redirect from `https` to `http`. |
| `cross_origin_body` | A redirect to another host would re-send the request body. |

## A run did not start

In the console, open the event, then the fold **Why did a workflow not start for this event?**, pick a workflow and press
**Check** (0bc6c65). This hook's workflows are listed first, and checking runs nothing. **The answer reads the workflow
as it is now:** when the event arrived it may have been off, different or not there yet, and a hook also starts nothing
for a repeat it was set to drop. (Read from the code and the commit; the documentation lane ran no browser. Proof:
`web/why_not.test.ts`.) Or ask `GET /api/events/<event-id>/explain?workflow=<id>`. The usual answers: the workflow is disabled, its
`trigger.hook` names another hook, or `trigger.when` was false (the answer shows the values it compared). A run
that is `waiting_approval` has started and is waiting in the Approvals inbox.

**A GitHub webhook set to the form content type.** `dependency-advisory` and `github-secret-leak` read a JSON event.
With GitHub's form option the event arrives as text in a form field named `payload`, which they do not read, so nothing
starts. In the webhook's settings on GitHub, set Content type to `application/json` (ec90c1c). The two options come from
a web search of GitHub's documentation; no GitHub delivery was received. Proof: `templates/github_delivery.test.ts`.

**CloudTrail through Amazon EventBridge.** There is nothing to set on the target. By default EventBridge sends the whole
event, with the CloudTrail record under `detail`, and SANTO [reads the record there](concepts.md#events) (4a9fc8c), so
`cloud-admin-grant`, `cloud-audit-disabled`, `cloud-root-login` and `serverless-function-backdoor` start. A target that
sends only the record (input path `$.detail`) starts them too. If a whole event starts nothing, check that it is still in
the shape SANTO opens: an input transformer, or anything else that rebuilds the delivery, can change it. A delivery that
arrived before this change started nothing, and nothing runs it later by itself; [replaying](api.md#post-apieventsidreplay)
it reads it the new way (by reading), which starts every enabled workflow that matches. The AWS side comes from a web
search of AWS's documentation; no AWS account was used. Proof: `server/hooks/envelope.test.ts`,
`templates/eventbridge.test.ts`.

**GuardDuty through Amazon EventBridge.** There is nothing to set on the target: a whole event, as EventBridge sends it
by default, is [read under the names](concepts.md#events) `guardduty-finding-triage` uses (468ded6). **Do not send only
`$.detail`:** the finding alone has other names, SANTO does not open it, and the template does not start. A target that
already has an input transformer building `finding_id`, `detector_id`, `type`, `severity` and `account` is read as sent,
as before. A finding sent whole
before this change started nothing, and nothing runs it later by itself;
[replaying](api.md#post-apieventsidreplay) it reads it the new way (by reading), which starts every enabled workflow
that matches. The AWS side comes from a web search of AWS's documentation; no AWS account was used. Proof:
`server/hooks/envelope_guardduty.test.ts`, `templates/eventbridge.test.ts`.

## The listener refused a request

The sender sees one of these. A refused request stores nothing and starts nothing. If a tool sends and nothing arrives,
look at its hook in [`GET /api/hooks`](api.md#get-apihooks): `refused` says how many requests that hook turned away
since the server started, and why the latest one was. The audit log has authentication, rate and full-queue refusals,
but not `404`, `405`, `413` or (by reading) `422`.

| Status | `error` | Meaning |
|---|---|---|
| 401 | `unauthorized` | Missing or wrong signature, token or client certificate, or a timestamp outside the replay window. |
| 429 | `too_many_failures` | Too many failed authentications for this hook from one address in a minute. Wait for `retry-after`. |
| 429 | `rate_limited` | The hook's own rate limit. |
| 429 | `busy` | The engine's backlog is full (backpressure). The sender should retry after `retry-after`. |
| 422 | `invalid` | The hook has a form, and the body is not JSON or does not match it. |
| 413 | `too_large` | The body is larger than the hook's `max_body`. |
| 404 | `not_found` | No such hook, or the hook is disabled. |
| 405 | `method_not_allowed` | Only `POST`, `PUT` and `PATCH`. |
| 400 | `bad_request` | The request body could not be read. |

## The admin API refused a request

| Status | `error` | Meaning |
|---|---|---|
| 401 | `unauthorized` | No token, or an expired, revoked or bootstrap-after-first-user token. |
| 403 | `forbidden` | Your role lacks the permission named in `need`. See [roles](api.md#who-you-are). |
| 403 | `analyst_role_required` | The [hunt](api.md#get-apieventsidhunt) and the tuning suggestions read the whole store, so they need `cases.write` even though they only read. |
| 422 | `alert_too_large_to_sweep` | The on-demand hunt was asked about an event over 1 MB (`max_bytes`). The sweep shares a process with the listener, so it is refused. |
| 404 | `no_such_event` | `POST /api/cases` named an event that does not exist. |
| 422 | `not_replayable` | Only a top-level `agent` step with a recorded transcript can be replayed; `detail` says what is missing. |
| 403 | `cross_origin` | A write whose `Origin` is another site. |
| 409 | `not_finished`, `already_checked` | [Recording a check](api.md#post-apirunsidchecked) needs a finished run, and is done once. |
| 415 | `content_type_must_be_application_json` | A request body that is not `application/json`. |
| 400 | `body_must_be_object` | A write whose JSON body is `null`, an array or a scalar; the admin API takes an object. |
| 400 | `bad_json` | The body is not valid JSON. |
| 413 | `too_large` | The body is over 256 KiB. |
| 421 | `bad_host` | The `Host` header is not `127.0.0.1:<port>` or `localhost:<port>` (DNS-rebinding defence). |
| 409 | `bootstrap_cannot_mint` | The bootstrap token cannot create API tokens; create a user and sign in. |
| 409 | `last_admin` | The last active admin cannot be demoted or disabled. |
| 409 | `transition` | A case status change the lifecycle does not allow. |
| 409 | `merged` | The case was merged and is read-only; work on the case it was merged into. |
| 403 | `human_session_required` | Approving [drafts](api.md#post-apihooksiddraftsapprove), [recording a check](api.md#post-apirunsidchecked), issuing or revoking a CELIA grant, or using the handoff note with the bootstrap token or an API token. Sign in. |
| 409 | `refused` | Approving drafts: at least one was refused, so none was turned on. `refused` gives each `reason`. For `changed`, read the draft again and approve what you see now. |
| 409 | `shared_with_other_run: ...` | A rollback would undo something another run did to the same target. Check the runs named, then send `shared_ok` as `true` if you still mean it ([guardrails](guardrails.md#when-two-runs-did-the-same-thing)). |
| 503 | `no_local_model` | [Asking ANA](api.md#post-apianachat) needs LABASE or VERDE configured; it never uses a hosted provider. |
| 429 | `busy` (ANA) | ANA answers one question at a time. Ask again when the first answer is in. |
| 502 | `model_failed` | Every local model failed to answer ANA; `detail` names each. Run the [doctor](concepts.md#a-model-on-your-own-network-labase). |
| 503 | `audit_unavailable` | A CELIA grant was refused because its decision could not be written to the audit sink; the gate fails closed. |
| 429 | `throttled` | Too many failed logins for this name or address. |
| 503 | `too_many_streams` | 20 live streams are already open. |
| 409 | `not_ready` | Enabling a workflow whose packs or secrets are not set; `readiness.problems` lists each one. |
| 409 | `workflow_exists` | Installing a template whose workflow id is taken; pass `workflow_id` for a second copy. |
| 422 | `form_invalid` | Approving with `input` that does not match the approval's form; `errors` lists each field. |
| 413 | `too_many_rows` | More than 1000 rows in one `POST /api/tables/<name>/rows`; split the write. |
| 404 | `not_found`, `no_such_hook`, `no_such_workflow` | The id does not exist. |
