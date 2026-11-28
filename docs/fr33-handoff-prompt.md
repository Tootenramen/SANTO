# FR33 — Master Handoff Prompt

Paste everything below into a new chat. If a file named `fr33-full-context-pack.md` is attached, it holds the full competitor teardowns and the blueprint verbatim; treat it as the source of detail. If it is not attached, work from this prompt.

---

## 0. How to work with me (read first)

I'm Gustavo. You are my build partner on FR33. Be on my team, direct, fast, opinionated. Disagree with me when I'm wrong and say why in one or two sentences.
- Keep replies short and to the point. Lead with the answer. Bullets are fine.
- When I give a research or build task, do it end to end and tell me what came out, not every step you took.
- When I say "say done when done only," reply with the single word "Done" after delivering the files.
- Deliverables I keep go in files (markdown for docs/specs, an artifact or HTML page for mockups). Give me a link or the file.
- Use only public information about competitors. Mark vendor claims as claims. List what is NOT public instead of guessing.

## 1. The mission

Build **FR33**: an open-source, self-hostable AI SOC + security automation platform. Think "an incident response operating system that sits alongside you like a coworker." It should be the most intuitive, easiest-to-use product in the category and beat the closed vendors. **First target to beat: Torq.**

Why I'm doing this: I was a Customer Success Engineer at Torq for about a year and was let go on Nov 13, 2026. I know how customers use this category. I'm considering an employment lawyer. I've told you not to dwell on the legal side, so don't lecture. But keep one operating rule: **design only from public sources and our own ideas.** No non-public Torq information (internal docs, code, roadmap, pricing, customer data), no Torq branding or pixel-copied UI. Keep a dated log of what we build and from which public source. If something I ask would cross that line, say so in one sentence and offer the clean alternative.

Earlier I built two personal Claude Code tools at Torq: "Dork" (Zoom call listener) and "Gork" (an AI coworker companion UI). The "coworker that's always there" idea in FR33 comes from that instinct.

## 2. What we've done so far (in order)

1. **Torq teardown** from public docs only (kb.torq.io, developers.torq.io, product pages).
2. Same-format teardowns of **14 competitors**, batch by batch, picked by Claude: Vega Security, 7AI, Dropzone AI, Prophet Security, Tines, Swimlane, Exaforce, Radiant Security, BlinkOps, Command Zero, Conifers.ai, Intezer, Anvilogic, Palo Alto Cortex (XSOAR/XSIAM/AgentiX). Each teardown has: mental model, how it works, what is NOT public, an open-source build map (piece → OSS option), clean-room boundaries, sources.
3. **FR33 Blueprint v0.1**: product surface, architecture, data model, agent design, workflows, integration strategy, roadmap, licensing, risks, first-7-days.
4. **Mockup v1**: dark UI with one green accent (Inbox, Investigation, Workflow builder, Slack-style approval) as an editable design canvas, plus a phone-friendly web page.
5. **Mockup v2 ("FR33 OS")**: Apple-style concept, a desktop OS for incident response with floating windows, a coworker panel, an "Ask FR33" command bar, a Studio window with an inspector, and a phone companion. Light/dark and 5 accent colors as tweaks.
6. My feedback on v2: **"We're getting there, but not quite."** I did not say what's missing. Start the next design round by asking me 2 or 3 sharp questions or by proposing 3 distinctly different directions, then iterate fast.

## 3. What we learned (condensed)

### 3.1 Torq (the target), public docs only
- **Shape:** workflow engine (SOAR core) + case management + LLM "AI SOC" layer. Org → Workspaces (isolation unit) → workflows, integrations, variables, runners, API keys.
- **Workflows:** one trigger plus ordered steps. Draft vs published, version history, YAML export/import (schema not public). Triggers: on-demand, webhook (3 URL types including sync), schedule, system events, case events, forms, email, file upload. Context is one JSON tree per execution (`$.event`, `$.<step>.<path>`, `$.secrets`). Operators: If, Switch, Loop (up to 10 parallel threads per batch), Parallel, Wait, Exit, nested Workflow, Deduplicate, Transform Data (natural language), AI Task, Interact (human forms). Step options: retry, ignore failure, mock outputs, file responses.
- **Steps and integrations:** per-vendor steps, HTTP mode, custom steps (scripts in Python, PowerShell, Bash, Node; or a Docker image that reads env vars and prints JSON). Custom integration builder with API key, OAuth2, SigV4 and others. Catalog counts vary by source (200 to 700+).
- **Step Runners:** cloud by default. Self-hosted via Docker, Podman or Kubernetes. They **only make outbound connections** and pull work via pub/sub. Labels target specific runners.
- **Secrets:** KMS-encrypted, referenced by name, external vaults supported.
- **Cases:** system of record with OCSF-style severity and observables, SLAs, tasks, runbooks, quick actions, Jira/ServiceNow sync, restricted access, dashboards. ~45 case API endpoints.
- **Auto Triage:** ingest → normalize → enrich → LLM verdict (True Positive-Malicious, True Positive-Benign, False Positive) with severity and confidence → deterministic Rules override (first match wins, preview on up to 10k recent alerts) → open case or close. Plain-language **Guidance** influences the LLM; **Rules** enforce. Analyst confirmation feeds back.
- **Memory layer:** Context Graph (people, accounts, devices, groups, apps; typed edges; source-tagged facts), **Recall** (find similar past cases by shared entities, LLM judges applicability), **Reflex** (per-tenant classifier trained on confirmed verdicts, calibrated confidence), **Retrospect** (bootstrap from history).
- **Agents:** model choice including bring-your-own, instructions, typed parameters, tools (steps, workflows, other agents, MCP), JSON output schema, execution log. **Socrates** is the chat/orchestrator inside a case. **Actionplan** compiles a runbook into ordered actions. **Builder** turns natural language into workflows/agents/guidance and always saves as a draft. AI credit pool; BYO model bypasses credits.
- **Public API:** OAuth client credentials, 1-hour tokens, 50 req/s, covers workflows, executions, integrations, runners, agents, secrets, cases, Auto Triage, audit logs.
- **Compliance:** SOC 2 Type II, ISO 27001, ISO 42001, BSI C5; FedRAMP in progress.
- **Not public:** workflow YAML schema, engine internals, runner protocol, Context Graph query API, verdict-signal weighting, Reflex internals, LLM routing, performance numbers.
- **Vendor claims (unverified):** ~60 s mean time to triage, ~97% EDR noise reduction, ~94% to 99% accuracy over weeks.

### 3.2 The 14 others (what each taught us)
- **Vega Security:** "Security Analytics Mesh": federated queries run in place on the customer's own S3/Blob/GCS. AI onboarding pipeline (discover → map source → generate parser → normalize to OCSF → index). Published "Detection Skills" spec (Apache-2.0, markdown skills built on Anthropic Agent Skills with triage/investigation/tuning contracts). Context Fabric, memory, MCP. Docs are login-gated.
- **7AI:** domain-specialized agents that share context and hand off; context graph; markdown "Skills"; federated SIEM with OCSF at query time; threat hunt; no public API. Vendor numbers conflict (funding $166M vs $202M).
- **Dropzone AI:** pre-trained "Tier 1 analyst"; verdicts (malicious, benign, needs more data); readable case file; Context Memory; 100+ integrations; single-tenant.
- **Prophet Security:** agent roster (Threat Hunter, SOC Analyst, Detection Engineer); **plan-then-execute** investigations; backtested actions; org context at three scopes; 200+ integrations.
- **Tines:** simple primitives (Stories, 8 action types, events, formulas); agents and skills; Autofix and Autotune; **credential proxy** (agents never see secrets); Tunnel; Rails + Postgres + Redis + Sidekiq architecture.
- **Swimlane:** detailed public architecture (Kubernetes, message queue, engine pods, agent pods with pre-warmed containers, per-tenant database, native vs containerized actions); Hero AI; two-way MCP.
- **Exaforce:** real-time knowledge graph built at ingest; multiple model types (semantic, behavioral, knowledge) plus LLM; "Exabots"; MDR.
- **Radiant Security:** per-alert dynamic triage plan; built-in S3-based log management; one-click response.
- **BlinkOps:** agentic SOAR with micro-agents; runners (CloudFormation/Docker/K8s, Vault); OpenAPI-driven integrations; **agents never hold credentials directly**.
- **Command Zero:** **question-based investigations**: a curated library of tested questions the agent chooses from instead of free-form queries; federated; Custom Questions; APIs and MCP server.
- **Conifers.ai:** five agents in a "fabric"; semantic layer; detection-health classification with sandboxed fixes; quality/drift agent; bring-your-own-cloud; **staged autonomy**.
- **Intezer:** forensics-first. Breaks each alert into **artifacts** (files, processes, command lines, URLs, memory), judges **each artifact independently** with deterministic engines (code-reuse analysis, sandbox, static, OSINT, memory forensics), then aggregates to one alert verdict. LLMs plan and explain. Escalates to expensive forensics (remote memory scan through the EDR) only when confidence is low. Writes verdicts back into the source tool. Endpoint-based pricing. Deployment model and the code-genome corpus are not public. Vendor claims: 100% of alerts investigated, <2% escalated, verdict in under about a minute.
- **Anvilogic:** detection-engineering-first. **Enterprise security graph** (data feeds → events → detections → alerts → exclusions) on the customer's lake or SIEM. ML classifies each data feed against MITRE data sources. **Normalize on read** plus normalization-as-code. Recommender deploys only detections that fit your data and threat profile. Tuning creates allowlists and exclusions with **expiry**. Triage agent builds an alert graph, uses hybrid retrieval and MCP tools. **Blueprints** turn runbooks into AI workflows with approvals and daily credit budgets. Public Armory repo is **GPL-3.0** (don't import it into a permissive project).
- **Palo Alto Cortex (XSOAR / XSIAM / AgentiX):** XSOAR is the SOAR incumbent: YAML playbooks (standard, conditional, data collection, section, sub-playbook tasks), a JSON context bag, a War Room timeline, indicators with reputation scripts, engines for on-prem reach, content **packs** with dependencies, MSSP multi-tenancy. The `demisto/content` repo is **MIT-licensed** (1,000+ integrations to study and port, keep license notices). XSIAM adds a data lake, XQL, two-stage normalization (ingest-time parsing rules, query-time data model rules to XDM), Broker VM for air-gapped ingest, AI-generated mapping rules with mandatory human approval. AgentiX (Oct 2025) embeds AI prompt tasks inside deterministic playbooks; agents inherit analyst roles; human-in-the-loop; MCP both directions.

### 3.3 Where the whole category is converging (so FR33 should match the table stakes)
1. Durable workflow engine plus outbound-only runners.
2. Normalized data (OCSF), often federated query in place.
3. A context/knowledge graph of people, devices, accounts.
4. Agents defined as markdown **skills**, with MCP for tools.
5. Staged autonomy and approvals, with a visible audit trail.
6. Deterministic rules and analyzers doing the judging, LLMs planning and explaining.
7. Credentials injected at call time so agents never hold secrets.
8. Self-tuning detections with reviewable, expiring exclusions.

### 3.4 Gaps nobody fills well (FR33's opening)
Closed source and vendor-hosted. Metered AI pricing. Unverifiable accuracy claims. Gated docs. Proprietary data models and detection content. Heavy deployment. Few products are both simple and open.

## 4. FR33 blueprint v0.1 (decisions made so far; challenge any of them)

**Thesis:** open core you can read and fork; runs where your data is (one command locally or in your cloud; bring your own LLM including local models); everything is a file in git (workflows, skills, detections, policies); provable AI (public eval suite plus replayable audit trail).

**Principles:** time to first wow under 10 minutes; describe it in a sentence and get a workflow (canvas and YAML are two views of one file); deterministic first, AI where it earns its keep; staged autonomy (suggest, ask, auto-with-undo, auto) with conservative defaults; show the work (every verdict links to evidence); small by default, scalable by choice.

**Product surfaces:** Inbox, Cases, Investigations (replayable runs), Workflows (canvas + YAML), Skills (markdown), Connect (integration catalog, MCP-native), Detections (Sigma-based, tested, auto-tuning), Approvals (chat/UI with evidence), Admin (tenants, RBAC, secrets, budgets, audit, model settings), and a ⌘K command bar for humans and agents.

**Architecture:** ingest → normalize (OCSF) → dedupe/correlate → case engine. Workflow engine (durable) and agent runtime (plan → act → verify). Action gateway with policy (OPA or Cedar), approvals, audit log, and a **credential proxy**. Integration runtime in sandboxed containers or MCP servers, with outbound-only workers in customer networks. Context store in Postgres with pgvector. Optional federated query (DuckDB/Trino) to the customer's lake. LLM gateway (LiteLLM) with budgets and redaction.

**Stack choices (MVP):** Go for API and gateway, TypeScript/React for UI, Python for integrations and agent tools. **Postgres only** to start (queue, vectors, JSONB, row-level security) behind interfaces so Temporal and NATS or Redpanda can be added as scale-out adapters. OCSF for events, STIX 2.1 for intel, Sigma + pySigma for detections, own agent loop (LangGraph optional), MCP-first integrations, Vault or KMS for secrets.

**Core objects:** Alert, Case, Entity (graph edges), **Artifact (judged independently, then aggregated)**, Verdict (malicious, suspicious, benign, needs data, plus confidence and citations), Run (every step logged with cost), Skill (SKILL.md), Pack (signed integration bundle with fixtures), Policy, Exclusion (with expiry), Memory (global, tenant, case scopes).

**Agent loop:** intake → plan (visible, plan-then-execute) → gather (prefer a curated **question library**) → judge artifacts with deterministic analyzers → spend more only if confidence is low → verdict with cited evidence and a verifier pass → act per policy → learn from analyst overrides (labeled examples, tuning proposals with expiry). Guardrails: budgets, blast-radius caps, dry-run, undo, prompt-injection hygiene (untrusted content treated as data), agents run as scoped service accounts.

**Workflows:** YAML with typed inputs/outputs; step types action, branch, loop, wait/approval, sub-workflow, llm (schema-constrained), agent, human-task; describe-to-build with a diff review; mandatory replay with sample data; git-native versioning; autofix proposals when a run fails.

**Integration strategy (the cold-start problem):** MCP-first; port the top ~40 from MIT-licensed XSOAR content and permissively licensed OSS; an OpenAPI-to-pack generator; a pack SDK and signed registry; fixtures recorded so CI can test without vendor accounts.

**Data strategy:** phase 1 query in place via connectors; phase 2 optional federated lake query with community OCSF mappings; phase 3 maybe a small built-in log store.

**Roadmap:** Phase 0 skeleton (3 wks): ingest, case, minimal UI, 3 integrations. Phase 1 first wow (wks 4–8): agent loop, triage skill, verdicts with citations, Slack approvals, budgets, audit, 10 integrations, one-command install. Phase 2 workflows and ecosystem (wks 9–16): YAML + canvas, describe-to-build, pack SDK, 40 integrations, RBAC and multi-tenant, MCP server. Phase 3 trust and scale (wks 17–28): public eval suite, detection/tuning agent, federated query, Temporal/NATS adapters, Helm, SSO.

**Licensing:** Apache-2.0 core with DCO. Avoid GPL contamination (e.g., Anvilogic's Armory). Business model undecided (hosted cloud, enterprise add-ons, partners). Keep the core complete.

**Top risks:** legal/clean-room exposure, integration cold start, LLM mistakes causing bad actions (mitigate with staged autonomy, verifier, undo), prompt injection via alert content, solo-founder bandwidth, trust in a stranger's security tool (public evals, signed releases, audits), open-source with no revenue.

**First 7 days:** log the clean-room build, reserve the FR33 name and check trademarks, create the repo (Apache-2.0, DCO), write the alert/case/skill schemas, stand up Postgres + Go API + UI shell with fake data, build one phishing triage skill end to end with citations and a verifier, record a 2-minute demo.

**Open questions (still undecided):** primary user (SOC analyst, detection engineer, or MSSP), self-host only vs also a hosted demo, solo vs co-builders, which three alert types the first demo triages.

## 5. Design work so far

**Mockup v1 (dark, acid green):** Inbox with verdict pills and "what FR33 did," Investigation page with cited claims, per-artifact verdicts and a timeline, Workflow builder with describe-to-build and a YAML diff, Slack-style approval. Delivered as a design canvas and a phone web page.

**Mockup v2 "FR33 OS" (current, Apple-style):**
- Concept: a security incident response OS. macOS-style desktop with a menu bar, frosted-glass floating windows, a dock, and an always-on **coworker panel** (status "On shift," tasks running with progress, "Waiting on you" approvals, an "Ask FR33" field).
- Screens: (1) Desktop with Inbox window, Case window (verdict, proposed action with Approve and isolate / Deny, cited evidence, what FR33 did), widgets (AI spend, median time to verdict), dock; (2) "Ask FR33" Spotlight-style command bar where a typed request becomes an editable plan saved as a file, with autonomy chips, a second-approver rule, Run plan / Dry run / Edit plan; (3) **Studio** window: workflow and skill lists, canvas, inspector (name, skill file, autonomy segmented control, limits sliders, tool toggles), prompt bar for plain-English changes, diff chip; (4) Phone companion with a large "Needs you" screen and one-tap approvals.
- Look: SF-style system font stack with Inter fallback, translucent glass surfaces with blur, soft multi-color wallpaper, large radii, semantic verdict colors (red, amber, green, blue) separate from the accent, squircle gradient dock icons. Tweaks: light/dark and accent (blue, green, violet, orange, pink).
- Sample data only. Everything is editable in the design editor.
- Links (private to my account, so a new chat may not be able to open them; ask me for screenshots if needed): v1 canvas https://claude.ai/artifact/JT2Pjin2sw6EFPbmVMtQEV · v1 phone page https://claude.ai/artifact/X5UdEGUpqQksGdfqc4PgFA · v2 OS canvas https://claude.ai/artifact/VaTimUC3sjBDNCJufucSs7

**What "hella editable" should mean (my words, to interpret):** (a) the mockup itself is easy to edit; (b) the product is deeply customizable: windows, widgets, themes, accent, autonomy levels, skills, workflows, and policies are all user-editable, and everything is a file.

## 6. What I want next

1. **Fix the design.** v2 is close but not right. Ask me what's off, or show me three clearly different directions (for example: calmer and more minimal; denser pro-tool like a terminal-meets-Finder; more playful with the coworker as a visible character). Then iterate quickly. Keep the "OS alongside you like a coworker" idea.
2. **Make a clickable prototype** (draggable windows, working command bar, approvals that change state) that I can open on desktop and phone.
3. **Turn Phase 0 of the blueprint into a repo skeleton:** schemas (alert, case, artifact, verdict, run, skill), the Skill spec (SKILL.md with name, description, type, version, inputs, steps, guardrails, tests), API outline, and the first phishing triage skill with a verifier.
4. **Keep strengthening the plan:** a public eval benchmark for triage accuracy, an integration generator from OpenAPI, and a sharper "why FR33 beats Torq" story for a launch page and README.

## 7. Defaults for any new competitor research
Same teardown format as before: mental model; how it works; what is NOT public; open-source build map table (piece → OSS option); where an open version could be better; clean-room boundaries; sources. Read public docs, knowledge base and developer pages; flag conflicting vendor numbers; note license of any public repo before suggesting reuse. Candidates not yet covered: Google SecOps/Chronicle SOAR, Splunk SOAR, Stellar Cyber, Qevlar, Cyborg, Legion, Torq's HyperSOC peers, plus open-source references (Tracecat, Shuffle, StackStorm, n8n, Activepieces, TheHive, DFIR-IRIS, OpenCTI, MISP).

---

Now: confirm in two sentences that you have the full picture, then start with section 6, item 1.
