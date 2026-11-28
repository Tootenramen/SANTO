# FR33 / POWER / FAST - strategy brief (2026-11-17)

Built on: Desktop\HYPERFLOW\docs\market\CAPABILITIES.md (15-row matrix, Torq/Tines/Swimlane/7AI/Prophet/XSOAR/Splunk, sourced 2026-10-26),
docs\guide\comparison.md, MISSION.md, and memory note fr33-project (FR33 OS mockups published as Artifacts 2026-11-14).

## Pitch
"Automation you own." Self-hosted, files-not-black-boxes, a chat bar that builds it, a mentor that never leaves.
Sell it as the better alternative to SOAR and low/no-code automation. Don't pitch revenge; pitch the pain.

## Architecture
- FR33  = hub: SIEM/EDR/email/ticket ingest -> normalize -> cases. Door = Hyperflow universal webhook listener (have).
- POWER = chat-bar builder: reads connected systems -> plans -> emits workflow in strict DSL (Hyperflow JSON) -> dry-run on samples -> diff -> human approves -> live.
          Local model (Qwen/GLM via LM Studio). Small model works because the DSL and connector specs are typed and tiny.
- FAST  = mentor layer between user and POWER: asks "what are you actually trying to do?", writes the spec, explains each step. Motto stays.
- Hyperflow is the engine. Its BEYOND items are the moat: taint-tracked AI, hash-chained audit, pseudonymized prompts, SSRF guard.

## Gaps vs the field (from our own matrix) = the build order
1. AI-assisted authoring (row 14, backlog AI-5)  <- this IS POWER. Torq, Tines, Swimlane, Splunk all have it. Top priority.
2. Dry-run / simulate-before-enable (row 15, CORE-2, PAR-5)  <- POWER's safety gate.
3. Integration catalog (row 3): 51 packs, all verified:false. Test 10 against live services first.
4. Scheduling (row 8, CORE-3), data tables (row 9, PAR-6), reporting (row 12, PAR-7), RBAC/SSO (row 10, SEC-1).
5. Agentic investigation (row 5, PAR-4). Visual canvas (EXP-1) is last: chat first, canvas as a view of the same file.

## Where Torq is weak (sourced; reviews, not Reddit)
PeerSpot reviewers cite: surprise execution-based pricing, lag/downtime, basic support, thin case-management dashboards.
Your CSE experience (unmodifiable, request-queue dependence, steep learning curve) is first-hand; keep it as story, not as cited fact.

## Honest flags
- I could NOT confirm Torq layoffs or Reddit threads: searches found Jan 2026 $140M Series D, plans to hire 200, ~300 staff, no known layoffs.
  Paste the threads here and I will read them; do not put "Torq is collapsing" in any pitch until verified.
- Check the actual restriction/confidentiality terms (offer letter is on Desktop). Clean-room: public docs only, no Torq internals or customer names.
  Hyperflow MISSION rule 4 already says original work only.

## First 4 weeks
W1 POWER v0: chat -> Hyperflow JSON for 5 template flows (phishing, EDR isolate, IAM disable, vuln ticket, alert enrich), dry-run + diff.
W2 FAST v0: intent interview -> spec, explains steps. Reuse FR33 OS mockup (Artifact VaTimUC3sjBDNCJufucSs7) for the shell.
W3 Eval: 30 SOC scenarios, measure local model pass rate vs a hosted model. Numbers, not vibes.
W4 Live-test 10 packs; demo video; 3 design-partner conversations.

---
## Addendum 2026-11-17: BlinkOps (from a pasted comparison table; vendor-style claims, UNVERIFIED, re-check primary sources before quoting)

Claimed: flexible security + cloud + IT automation; AI Copilot makes workflows from prompts; 150+ pre-built micro-agents + no-code agent builder;
30,000+ pre-built actions across 500+ vendors; strong Microsoft ecosystem. Torq (same table): SOC-specialist, "AI SOC", Socrates + HyperAgents, 300-400+ integrations.

Where they are ahead of us today: catalog breadth (500+ vendors vs our 51 untested packs), an agent builder, prompt-to-workflow (POWER is not built yet).
How FR33 beats them (each is a design decision, not a slogan):
1. Breadth without waiting on a catalog: POWER generates a connector pack from any API docs/curl, with a mock test, in minutes. Catalog = head start, not ceiling. (Must be built + measured before we claim it publicly.)
2. Agents are files you own: micro-agents/agents as readable, forkable, diffable files; an autonomy dial (suggest / ask first / auto for reversible only) that the engine enforces.
3. One engine, every team: SecOps first (our home turf), same engine for CloudOps, IAM, vuln mgmt, compliance evidence. Beats "SOC only" and "jack of all trades" by being SOC-first and general underneath.
4. Own vs rent: self-hosted, open source, local models, no per-run meter. Neither vendor can match this by nature of their business model.
5. Keep the moat: taint-tracked AI, hash-chained audit, pseudonymized prompts.
Build-order impact: connector generation (POWER) moves up next to prompt-to-workflow; both are the headline demo.

## Addendum 2: BlinkOps vs Torq summary (pasted 2026-11-17; third-party + vendor-blog sources, UNVERIFIED)
Summary says BlinkOps wins on: prompt-to-workflow speed, cross-team (SecOps+CloudOps+GRC), Microsoft-stack coverage / Logic Apps replacement, "harness-enforced" guardrailed autonomy, fast self-service setup.
Torq wins on: enterprise SOC scale, unified case management + autonomous investigation, structured onboarding/support.
Our answer, mapped (all concept until built; mockup sections on 1-FR33.html):
- Speed: POWER chat-to-workflow + connector generation. Needs a measured time-to-first-automation before we quote one.
- Cross-team + Microsoft: one engine, 5 team tabs; Microsoft ecosystem packs (Entra, Defender, Sentinel, M365) are an early pack priority. NOT built.
- Guardrails: theirs is vendor-enforced; ours is engine-enforced AND independently verifiable (hash chain you can recompute, taint-tracked AI). Strongest differentiator; real in Hyperflow today.
- Enterprise SOC: case queue/assign/escalate/SLA clocks (Hyperflow gap CORE-5; mockup only).
- Onboarding/support: FAST is the answer to "structured onboarding"; built-in, always there, no services contract.
Next: verify claims against primary sources before any external use.
