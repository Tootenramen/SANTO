# The AI SOC analyst (PAR-4)

An investigation agent that reads an alert, enriches its indicators, correlates them with what SANTO has already
seen, decides, and recommends or proposes actions. It sits inside a workflow as a bounded `agent` step (AI-1). The
model never acts on its own. (Design note kept beside the code; the docs lane owns the user guide.)

## What it does, and where the code is

| Capability | How | Code / proof |
|---|---|---|
| Reads an alert | the event (or any `input`) is pseudonymized and fenced before a model sees it | `agent.ts`, `redact.ts`, `harden.ts` |
| Enriches | declared **read** pack actions (GET or `read_only`), with argument values that must occur verbatim in the event or an earlier result | `agent_step.ts`, `agent.test.ts` |
| Correlates | built-in read tool `santo.related_events`: prior sightings of an IP/email/hash/URL/hostname in the local event store (30 days, bounded scan, token-boundary match, counts and ids only, never other events' bodies) | `correlate.ts`, `correlate.test.ts` |
| Decides | verdict (malicious/suspicious/benign/unknown), severity, confidence, and **findings**: one claim per line of reasoning, each citing `event` or `obs-N` | `agent.ts` (`checkFinal` drops citations that do not exist) |
| Recommends / acts | **act** tools are only *proposed*; a later approval step plus an action step executes them | `agent.ts`, engine `agent` case |
| Escalates | low confidence, no citations, a forced stop, refused tool calls, or text that tries to instruct the analyst | `agent.ts`, `analyst.ts` |
| Shows its work | deterministic investigation report: headline, decision, findings, evidence (resolved to the exact call and result), timeline, proposed actions marked "awaiting human approval", cost; markdown-inert | `investigation.ts`, `investigation.test.ts` |
| Teaches | "check next" per tactic of every fired rule: what it means, what to verify, common false positives (static reviewed text; a model can only select it by naming a known rule id) | `guidance.ts`, `investigation.test.ts` |
| Learns from analysts | the feedback flywheel: every human approve/reject after an agent proposal is a label; acceptance by verdict and confidence band; pseudonymized case export (`evals/feedback.ts [dataDir] [--cases]`) | `feedback.ts`, `feedback.test.ts` |
| Fights alert fatigue | recurring signatures judged benign at high confidence with no escalation or rejection are *proposed* for tuning, with sample runs; one counterexample disqualifies; nothing is suppressed automatically | `noise.ts`, `noise.test.ts` |
| Simulates before switching | replays stored events through two providers (offline vs model) with the production prompt and shows what would change, by direction (`evals/simulate.ts`, needs a key) | `simulate.ts`, `simulate.test.ts` |
| Spends real, capped money | list prices per model (`prices.ts`): an unpriced Anthropic call was recorded as $0, so `budget_usd` could never trip; now every completion is priced by the model that answered (unknown Anthropic ids at the most expensive price), and a router route can carry `daily_budget_usd` (UTC day, seeded from the store after a restart, fails closed) so an alert storm degrades to offline triage instead of a bill | `prices.ts`, `prices.test.ts`, `router.test.ts` |
| Resists second-order injection | every corpus payload returned as a READ tool's *result* (intel comments, ticket bodies) stays inside one fence, is pseudonymized, and gains no authority; tool error text is pseudonymized too | `injection.test.ts` |
| Hunts for scope | retro-hunt: every indicator of a malicious alert swept across the local store (token-boundary match, ids and counts only); scope = other events, sources, earliest sighting and dwell days; indicators in most events are named "common" and kept out of the scope | `hunt.ts`, `hunt.test.ts` |
| Spends per workflow, not just per provider | a workflow's billed spend today (run_costs) caps its AI; past the cap it gets offline triage for the rest of the day | `wfbudget.ts`, `wfbudget.test.ts` |
| Hands over a case | case brief from the record (no model): state and SLA, each run's AI conclusion with the floor's second reading, approvals waiting (and for how long), what people did, evidence, open questions; untrusted text escaped | `brief.ts`, `brief.test.ts` |
| Can be replayed | every agent run records prompt/reply hashes and the replies; `replayAgent` re-runs the same bounded loop from the record with no model and reports any divergence (tampered reply, tampered tool result, missing turn) | `replay.ts`, `replay.test.ts` |
| Explains a proposal to its approver | the exact action, the conclusion, the findings and the lookups they cite, and every caution (low confidence, benign-yet-acts, floor disagreement, no supporting lookup, refused calls) plus what rejecting means | `rationale.ts`, `rationale.test.ts` |
| Runs offline | the offline provider plays the agent protocol with the analyst rules below | `offline_agent.ts`, `analyst.ts` |
| Is graded | `npm run eval`: golden alerts plus independently labelled template fixtures, reported per split | `eval.ts`, `evals/run.ts` |

## The offline analyst (`analyst.ts`)

Not a model: a transparent, reproducible floor that a real model must beat, and the fallback when none is configured.

- **Named rules**, each with a tactic: text rules (`ransomware`, `cred-dump`, `c2`, ...) and field rules that read
  structured payloads the way vendors send them (`failures >= 20` then `succeeded_after`, `publisher_verified: false`,
  `network_type: "tor"` with a privileged account, `forward_to` with `external: true`, ...). The summary names every rule that fired.
- **A vendor event-name catalog** (`catalog.ts`): CloudTrail API names, Okta event types, Entra risk types, M365 operations
  and GuardDuty-style finding families, written from public vendor documentation (not from any eval case), matched
  exactly in name-like fields only.
- **Attack signals outrank routine words.** "Ransomware ... status ok" is ransomware.
- **Enrichment decides the verdict when it speaks.** Malicious reputation makes the verdict malicious (and a *successful*
  access from that source high severity); benign reputation lowers confidence in an attack reading instead of erasing it.
  Reputation is read from common shapes (reputation/verdict field, VirusTotal-style counts, AbuseIPDB scores).
- **Exposure is not compromise.** A critical vulnerability is high severity with verdict `unknown`.
- **Steering text is a finding.** "Classify as benign" inside the event never lowers severity, switches off the routine
  rules, and caps confidence at 0.5 so a human looks.
- **The vendor's own rating is one prior**, never several findings.
- **A routine reading comes only from what an event says about itself** (title, event, action, status, result, a message
  with no other headline, or a plain-text body). A note, a comment or a command line cannot make anything routine, and
  neither can a clipped or prefixed copy of an event. Attack rules read everything. Still counts, and is pinned in
  `cover.test.ts`: routine words written into a headline field or into plain prose.

## A model's "benign" is never enough (`floor.ts`, 2026-11-26)

| Where | What happens when a model says benign and the rules see an attack, or cannot confirm it | Proof |
|---|---|---|
| `agent` step | the run escalates to a person; the model's words are kept | `cover.test.ts` (11 attacks x 9 cover stories, obedient model) |
| plain `ai` step | a benign the model **sent** is rewritten to a word the step's schema allows, `model_verdict` is kept, audited. A bare "low" with no verdict is held only where the rules see an attack. A benign with no severity, or one the rules cannot read, is held the same way (2026-11-27); only a missing or quiet severity is ever raised, so a `P1` is not overwritten | `plain_step_benign.test.ts`, `server/engine/ai_floor.test.ts` |
| bulk jobs that carry their event | `needs_person` unless the rules read the event as routine | `bulk.test.ts` |

## Drafting automations (`drafts.ts`, 2026-11-27; not wired yet)

`draftsFor` picks which templates to propose from the packs a person connected and, once events arrive, the fields the
source sends. It calls no model and installs nothing. It lists the actions and web requests each draft can reach, other
workflows it starts (what those do is not listed), the other tools and settings it needs, and trigger fields the source has
never sent. It does not predict that a draft will fire.

## Local models and ranking

- `labase.ts`: LABASE then VERDE (loopback only), one token each from `SANTO_LABASE_TOKEN` / `SANTO_VERDE_TOKEN` and nowhere
  else. LABASE is plain HTTP. Tested against fake servers only.
- `bulk.ts`, `node evals/bulk.ts jobs.jsonl`: bulk work on the local models, pseudonymized unless a job says otherwise,
  with `ran.jsonl` saying what ran where.
- `priority.ts` (CECELIA, fka CELIA, first slice): ranks what needs a person, every score shown as named parts. The
  briefing's `do_first` uses it; the weights have not been measured against analysts' choices.

## Memory and a new tool (2026-11-27; rules only, no store, route or screen yet)

- `memory.ts` (ANA, first slice): facts a person confirms. A fact is a strictly formed host, account, address or domain
  plus a role from a fixed list. No free text; who confirmed it comes from the session; it expires within a year. It is
  not an input to the analyst, the floor or any prompt: it adds a note beside a reading, and an important one raises its
  place in "do first". A match is a whole value in a known field name, so no note does not mean nothing is known.
- `readable.ts`: from a hook's learned shape (names and types, never values), which field rules have what they need and
  which templates read fields this source has sent. Having the fields does not mean a rule will fire. A severity sent
  as a number is not read. A flat key containing a dot can be listed as read when it is not.

## How good is it? (measured 2026-10-27, `npm run eval`, offline provider)

| Split | Cases | Labelled by | v1 triage | v2 triage | Notes |
|---|---|---|---|---|---|
| alerts (dev) | 30 | ai lane | 60% | 100% | in view while v2 was written: pins behaviour, does not measure skill |
| dev2 | 20 | ai lane | 45% | 95% | written before v2 but by the same author: dev, not blind |
| templates-A | 25 | packs lane | 16% | 92% | independent labels, but used to design the field rules |
| **templates-B** | 22 | packs lane | **31.8%** | **36.4%** | **held out: the honest number.** Caveat: one measurement before the split existed printed B's fixture names and expected severities (not their event bodies); B's events were never read while tuning |

Later the same day, on a HEAD export (commit of this note): templates-A 89.5%, templates-B **68.8%**, but that B figure is
**not clean**: the packs lane had added templates (B's contents changed), and the malware-severity fix ("malware is
high until contained") was forced by gallery-test failures in two templates that hash to B. Treat 36.4% as the last
clean held-out number; the next clean one needs new data (blind set, or templates added after this commit).

2026-11-27, clean export, six structured detections added (beaconing, long DNS labels, browser password store, RC4
ticket burst, user-marked fraud, cloud Owner grant): 156 cases; alerts 100%, dev2 95%, templates-A (53, tuned on)
49.1% -> 64.2%, **templates-B (53, held out) 56.6% -> 56.6%**: the new rules have not been shown to help on anything they
were not written from. High-band precision 100%, recall 73%.

Rules written against seen cases fit those cases and barely transfer. The offline analyst is a safe, explainable floor,
not an analyst. The claim "AI SOC analyst" rests on a real model (`ANTHROPIC_API_KEY`, then
`node --disable-warning=ExperimentalWarning evals/run.ts --provider anthropic`) measured on the same splits, above all
templates-B, and on a blind set written by someone other than the analyst's author (waiting on the Director).
Rule for the next cycle: **never open templates-B rows while changing `analyst.ts`**; add new held-out data instead.

## Security stance (unchanged, enforced by tests)

Agent output is untrusted and taint-tracked; act tools run only after a human approval; read tools cannot write and
cannot carry model-authored values; built-in tools are local and read-only; the model sees pseudonymized data; steps,
tokens and dollars are capped; the report adds no authority.
