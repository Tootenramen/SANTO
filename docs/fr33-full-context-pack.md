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


---

# APPENDIX: FULL DOCUMENTS (verbatim)

Contents: A. FR33 blueprint v0.1 · B. Torq · C. Vega · D. 7AI · E. Dropzone · F. Prophet · G. Tines · H. Swimlane · I. Exaforce · J. Radiant · K. Blink · L. Command Zero · M. Conifers · N. Intezer · O. Anvilogic · P. Cortex



=====================================================================
## DOCUMENT: fr33-blueprint.md
=====================================================================

# FR33 — Blueprint v0.1
**The open-source AI SOC + security automation platform. Install in one command. Own everything.**

Built from 15 public-source teardowns (Torq, Vega, 7AI, Dropzone, Prophet, Tines, Swimlane, Exaforce, Radiant, Blink, Command Zero, Conifers, Intezer, Anvilogic, Cortex). Target #1: Torq.

---

## 0. Read this first (legal, 60 seconds)
You were a Torq employee. That creates real risk for FR33 that no architecture fixes.
- Build **only** from public sources (the teardowns) and your own ideas. Nothing from Torq's internal docs, customer data, roadmaps, Slack, code, pricing, or what you learned on the job. Not "just a little."
- Check your **employment agreement** (confidentiality, IP assignment, non-compete, non-solicit) and any **exit/severance terms** before you publish code or recruit anyone. Run this blueprint past the employment lawyer you are already considering. This is a question for them, not me.
- Keep a **dated log**: what you built, from which public source. That log is your clean-room evidence.
- Don't use Torq's name, logos, or UI copy. Don't clone their screens pixel-for-pixel.

Everything below is designed to be defensible: the ideas come from public docs and from 14 other vendors, and from standard open tech.

---

## 1. Why FR33 wins (the thesis)
Every vendor in the research makes the same trade: **closed platform, vendor-hosted brain, metered AI.** The market is converging on identical architecture (durable workflows + normalized data + context graph + skills + approvals). Nobody has shipped it **open, self-hostable, and simple.**

FR33's edge is not a secret algorithm. It is four things competitors structurally can't copy:
1. **Open core you can read and fork** (their moat is closure).
2. **Runs where your data is** — one command locally, or in your cloud; no data leaves unless you say so. Bring your own LLM, including local models.
3. **Everything is a file** — workflows, skills, detections, policies are markdown/YAML in git. Review, diff, roll back, share.
4. **Provable AI** — a public eval suite and a replayable audit trail for every agent decision. Closed vendors publish accuracy claims; FR33 publishes the benchmark.

**Tagline options:** "Free your SOC." / "Security automation you actually own." / "SOC-as-code."

---

## 2. Principles (what "intuitive" means here)
1. **Time to first wow < 10 minutes.** `docker compose up` → connect one tool → paste an alert → watch an investigation finish with a verdict and a cited timeline.
2. **Say it, don't wire it.** Describe a workflow in a sentence; FR33 drafts it; you review a diff. The visual canvas and the YAML are two views of the same file.
3. **Deterministic first, AI where it earns its keep.** Tools and rules do the judging; the LLM plans, explains, and handles ambiguity. (Intezer, Tines, Cortex AgentiX hybrid.)
4. **Staged autonomy.** Every action has a level: *suggest → ask → auto-with-undo → auto.* Defaults are conservative; trust is earned per workflow. (Conifers, Prophet, Cortex.)
5. **Show the work.** Every verdict links to the evidence and the exact steps. No black box. (Command Zero, Intezer, Torq-style transparency.)
6. **Small by default, scalable by choice.** Single node on Postgres. Scale-out is an adapter, not a rewrite.

---

## 3. Product surface (what users see)
| Surface | What it is | Steal from |
|---|---|---|
| **Inbox** | Unified alerts from all sources, deduped, already triaged. Each row = verdict + one-line why + confidence. | Dropzone, Intezer, Radiant |
| **Cases** | Alert → case with entities, evidence, timeline, agent notes, actions. One timeline per case (the "War Room"). | Cortex War Room, Torq |
| **Investigations** | Agent run view: plan, each tool call, evidence, reasoning, verdict. Replay and "challenge this verdict." | Prophet, Dropzone, Intezer |
| **Workflows** | Canvas + YAML. Triggers, steps, branches, approvals, sub-workflows, LLM nodes. | Tines, Torq, Swimlane |
| **Skills** | Markdown playbooks agents use (triage / investigate / tune). Share in a registry. | Vega, 7AI, Tines skills |
| **Connect** | Integration catalog, one-click auth, health checks. MCP-native. | Blink, Cortex, Tines |
| **Detections** | Sigma-based rules, tests, coverage map, auto-tuning with expiring exclusions. | Anvilogic, Conifers |
| **Approvals** | Slack/Teams/email/UI approvals with the evidence attached. | Blink, Anvilogic, Cortex |
| **Admin** | Tenants, RBAC, secrets, budgets, audit log, model settings. | Swimlane, Cortex MSSP |

**Command bar (⌘K) everywhere**: "isolate host X," "why was alert 123 closed," "build a workflow that ..." One interface for humans and agents.

---

## 4. Architecture
```
 Sources (EDR/SIEM/Email/Cloud/Identity)         Chat (Slack/Teams) · UI · API · MCP clients
        │  pull workers / webhooks                          │
        ▼                                                   ▼
 ┌─────────────────────────── FR33 CONTROL PLANE ───────────────────────────┐
 │ Ingest → Normalize (OCSF) → Dedup/Correlate → Case Engine                │
 │                                                                          │
 │  Workflow Engine (durable)  ◄──►  Agent Runtime (plan→act→verify)        │
 │      │                               │ uses                              │
 │      ▼                               ▼                                   │
 │  Action Gateway ── policy (OPA/Cedar) ── approvals ── audit log          │
 │      │ credential proxy (agents never see secrets)                       │
 │      ▼                                                                   │
 │  Integration Runtime (sandboxed containers / MCP servers / pull workers) │
 │                                                                          │
 │  Context Store: Postgres (+pgvector) = cases, entities graph, memory     │
 │  Data Access: optional federated query (DuckDB/Trino) to customer lake   │
 │  LLM Gateway (LiteLLM): any provider, local models, budgets, redaction   │
 └──────────────────────────────────────────────────────────────────────────┘
        ▲
 Outbound-only workers inside customer networks (no inbound firewall holes)
```

### Component decisions
| Layer | MVP choice | Scale-out option | Why |
|---|---|---|---|
| Language | **Go** (API, gateway) + **TypeScript/React** (UI) + **Python** (integrations, agent tools) | — | Go = tiny binary, easy self-host. Python = reuse the MIT XSOAR content ecosystem and security libs. |
| Datastore | **Postgres only** (+pgvector, JSONB, RLS) | ClickHouse for event volume | One dependency = easy install. |
| Durable execution | Postgres-backed job/workflow engine behind an interface | **Temporal** adapter | Temporal is great but heavy; don't make users run it on day one. |
| Queue / events | Postgres (LISTEN/NOTIFY + queue table) | NATS JetStream / Redpanda | Same reason. |
| Data model | **OCSF** for events, **STIX 2.1** for intel, own schema for cases | — | Open standards = community mappings. |
| Detections | **Sigma + pySigma** | Backends per SIEM | Open, portable, huge rule base. |
| Agents | Own small loop (plan → tool → observe → verify), schema-constrained outputs | LangGraph optional | Control and debuggability over framework magic. |
| LLM | **LiteLLM** gateway, BYO key or local (Ollama/vLLM) | — | Privacy + cost control. |
| Tools | **MCP-first** integrations | Native Python packs | Every vendor is going MCP; be both client and server. |
| Secrets | Vault / cloud KMS / env; **credential proxy** injects at call time | — | Agents never hold credentials (Blink, Tines pattern). |
| AuthZ | **OPA or Cedar** policies per action | — | Staged autonomy as policy, not code. |
| Deploy | Docker Compose → Helm | Multi-region | |

---

## 5. Core objects (the data model)
- **Alert**: normalized (OCSF-ish), source, raw payload, dedup key.
- **Case**: groups alerts; owner; status; severity; verdict; timeline.
- **Entity**: host, user, IP, domain, file hash, process, cloud resource. Edges: *logged_in_from, executed, communicated_with, owns...* → the **context graph** (start in Postgres tables, move to a graph engine only if needed).
- **Artifact**: a thing to analyze (file, URL, command line, email). **Judge each artifact independently, then aggregate to the case verdict.** (Intezer's cleanest idea.)
- **Verdict**: `malicious | suspicious | benign | needs_data` + confidence + evidence links + reasoning.
- **Run**: workflow or agent execution; every step logged with inputs, outputs, tool, duration, cost.
- **Skill**: `SKILL.md` (name, description, type: triage|investigate|tune|respond, inputs, steps, guardrails, tests).
- **Pack**: integration + actions + sample data + tests + docs, versioned and signed.
- **Policy**: who/what may do which action at which autonomy level.
- **Exclusion**: tuning rule with scope, author, approval, **expiry**.
- **Memory**: org context at 3 scopes — global, tenant, case. (Prophet.)

---

## 6. The agent system (the heart)
**Investigation loop**
1. **Intake**: normalize, enrich, dedupe, match to existing cases.
2. **Plan**: pick a skill (or write a short plan) and show it. Plan-then-execute so humans can read it. (Prophet)
3. **Gather**: run tools/queries. Prefer a **question library** (curated, tested questions like "what else did this user do in the last hour?") over free-form query generation — cheaper, more reliable, auditable. (Command Zero)
4. **Judge artifacts** with deterministic analyzers where possible (hash/IOC reputation, YARA, capa, sandbox); LLM only for text/context.
5. **Decide whether to spend more**: cheap checks first; escalate to expensive forensics only when confidence is low. (Intezer)
6. **Verdict + explain**: structured output with citations to evidence IDs. Any claim without a citation is rejected by a verifier step.
7. **Act per policy**: suggest / ask / auto-with-undo / auto.
8. **Learn**: analyst overrides become labeled examples and eval cases; tuning proposals generated with expiry and approval. (Anvilogic, Conifers)

**Guardrails built in**
- Verifier pass that checks citations and flags contradictions.
- Per-run and per-day **budgets** (tokens, tool calls, dollars). (Anvilogic credits)
- **Blast-radius limits** (max hosts isolated/hour), **dry-run** mode, **undo** for reversible actions.
- **Prompt-injection hygiene**: untrusted content (email bodies, command lines, ticket text) is quoted as data, never instructions; tool outputs can't change policy.
- Agents run as **service accounts with analyst-equivalent scoped roles**. (Cortex AgentiX)

**Agent roster (start with 3, add later)**
Triage agent · Investigation agent · Detection/tuning agent. Later: threat hunter, reporting, vuln/exposure, IR commander.

---

## 7. Workflows (the Torq-killer surface)
- File format: YAML with typed inputs/outputs. Canvas edits the same file.
- Step types: `action`, `branch`, `loop`, `wait/approval`, `sub-workflow`, `llm` (schema-constrained), `agent` (invoke a skill), `human-task`.
- Triggers: alert, schedule, webhook, chat command, case event.
- **Describe-to-build**: "When a phishing report arrives, detonate attachments, check sender reputation, and if malicious quarantine the email and message the user" → draft YAML + canvas → user reviews diff → publish.
- **Testing is mandatory-feeling**: every workflow has a "replay with sample data" button; packs ship recorded fixtures so CI can run integrations without vendor accounts.
- **Versioning**: git-native. Environments (dev/prod) are branches/tags.
- **Autofix**: when a run fails, an agent proposes a patch to the workflow as a PR/diff. (Tines Autofix idea)

---

## 8. Integrations strategy (the cold-start problem)
This is where open projects die. Plan:
1. **MCP-first**: every action is exposed as an MCP tool; any existing MCP server works day one.
2. **Port the top ~40** from the **MIT-licensed XSOAR content repo** (keep license notices) and from Shuffle/Tracecat/StackStorm where licenses allow: CrowdStrike, SentinelOne, Defender, Okta, Entra, AWS, Azure, GCP, Slack, Teams, Jira, ServiceNow, VirusTotal, Splunk, Sentinel, Elastic, Proofpoint, Mimecast, Google Workspace, M365...
3. **AI-assisted integration generator**: point at an OpenAPI spec → generates a pack with actions, tests, fixtures → human reviews. Aim: new integration in under an hour. (Blink's OpenAPI/AI approach)
4. **Contribution flywheel**: `fr33 pack new/test/publish` CLI, signed registry, "verified" badge after CI passes against fixtures.
5. Outbound-only **workers** for on-prem reach.

---

## 9. Data strategy
- **Phase 1**: don't be a SIEM. Pull alerts and query in place via connectors (Splunk, Sentinel, Elastic, EDR APIs).
- **Phase 2**: optional **federated query** layer (DuckDB/Trino) over customer S3/Snowflake/Databricks, with OCSF mappings as community content. (Vega, 7AI, Command Zero, Anvilogic)
- **Phase 3 (maybe)**: lightweight built-in log store for small shops (ClickHouse). Only if users demand it.

---

## 10. Where FR33 beats each competitor class
| Class | Their weakness (public-source view) | FR33 answer |
|---|---|---|
| SOAR (Torq, Tines, Swimlane, Cortex) | Closed, vendor-hosted or heavy; AI as add-on; integration moat | Open, self-hostable, hybrid workflows with typed LLM nodes, MCP-native, community packs |
| AI SOC (Dropzone, Prophet, 7AI, Radiant, Conifers, Exaforce) | Black-box accuracy claims, closed models/data, per-alert or credit pricing | Public eval benchmark, BYO model, replayable runs, no metering |
| Forensic AI (Intezer) | Proprietary corpus moat | Pluggable analyzers (YARA/capa/Volatility/CAPE) behind a JSON contract; integrate Intezer as one analyzer |
| Detection platforms (Anvilogic) | Closed content library | Sigma-based, tested, community-owned |
| Data mesh (Vega, Command Zero) | Gated docs, closed | Open OCSF mappings and query adapters |

---

## 11. Roadmap
**Phase 0 — Skeleton (weeks 1–3)**
Repo, license, CI, Postgres schema, alert ingest + OCSF normalization, case model, minimal UI (Inbox, Case, Run timeline), 3 integrations (one EDR, one SIEM, Slack), LLM gateway.
*Exit:* paste an alert JSON → case appears with timeline.

**Phase 1 — First wow (weeks 4–8)**
Agent loop + triage skill, artifact-first verdicts with citations, verifier, approvals in Slack, budgets, audit log, 10 integrations, 1-command install, public demo dataset.
*Exit:* end-to-end phishing + EDR alert triage demo in under 10 minutes on a laptop.

**Phase 2 — Workflows + ecosystem (weeks 9–16)**
Workflow YAML + canvas, describe-to-build, replay/testing, pack SDK + registry, OpenAPI→pack generator, 40 integrations, RBAC/multi-tenant, MCP server.
*Exit:* a non-author builds a working workflow without reading docs.

**Phase 3 — Trust + scale (weeks 17–28)**
Public eval suite and leaderboard, detection/tuning agent with expiring exclusions, federated query, Temporal/NATS adapters, Helm chart, SSO, SOC 2-style controls docs.
*Exit:* 3 design-partner SOCs running it in production on real alerts.

---

## 12. Open-source model
- **License:** Apache-2.0 for the core (patent grant, adoption-friendly). Keep a **CLA or DCO** from day one.
- **Avoid GPL contamination**: do not import GPL content (e.g., Anvilogic's Armory repo is GPL-3.0). Use SigmaHQ (DRL), Apache/MIT sources, and your own work. Track licenses of every dependency.
- **Business model options (decide later):** hosted FR33 Cloud, enterprise add-ons (SSO/SCIM, multi-region, support SLA), managed packs/MDR partners. Keep the core genuinely complete so the community trusts it.
- **Governance:** public roadmap, RFC process, security policy, signed releases. A security tool must itself be auditable.

---

## 13. Top risks (and what to do)
| Risk | Mitigation |
|---|---|
| **Legal/clean-room exposure (yours)** | Lawyer review first; dated build log; public sources only; no Torq marks. |
| Integration cold start | MCP-first, port MIT content, AI generator, fixtures-in-CI. |
| LLM mistakes cause bad actions | Staged autonomy, verifier, undo, blast-radius caps, default to *suggest*. |
| Prompt injection via alert content | Data-vs-instruction separation, constrained tool schemas, policy gate outside the model. |
| Solo-founder bandwidth | Ruthless MVP: triage + 10 integrations + workflows. Skip data lake and detections until Phase 3. |
| Trust (nobody installs a stranger's security tool) | Public evals, signed releases, security audit, clear threat model doc. |
| "Open source" with no revenue | Decide model by Phase 2; don't paywall the core. |

---

## 14. First 7 days
1. Lawyer call; read your agreement. Start the **build log**.
2. Reserve name/handle/domain for FR33; check trademark conflicts.
3. Create repo (Apache-2.0, DCO), README with the thesis and the "10-minute wow" goal.
4. Write the **OCSF-ish alert schema + case schema + Skill spec** (these are your API; get them right).
5. Stand up Postgres + Go API + UI shell showing Inbox/Case/Timeline with fake data.
6. Build the **triage skill** for one alert type (phishing) end-to-end with citations and a verifier.
7. Record a 2-minute demo GIF. Ship the README.

---

## Appendix A — What we took from whom
- **Torq**: hyper-automation framing, AI + deterministic hybrid, case management.
- **Tines**: simple primitives, credential proxy, agents+skills, Autofix.
- **Swimlane / Cortex**: multi-tenant, engines/agents for on-prem, content packs.
- **Blink**: runners with vaulted secrets, OpenAPI-driven integrations, MCP.
- **Dropzone / Prophet / Radiant**: analyst-style investigation with transparent case file and plan-then-execute.
- **Intezer**: artifact-first verdicts, deterministic analyzers, cost-aware escalation, write-back to source tool.
- **Command Zero**: question library, constrained selection.
- **Vega / 7AI / Exaforce**: federated data, context graph, skills as markdown.
- **Conifers**: staged autonomy, detection health, drift/quality agent.
- **Anvilogic**: normalize-on-read, tuning objects with expiry, budgets, runbook→workflow.

## Appendix B — Open questions for you
1. Primary user: SOC analyst, detection engineer, or MSSP? (Pick one for v0.1.)
2. Self-host only at first, or also a hosted demo?
3. Solo, or recruiting co-builders (affects governance and legal)?
4. Which 3 alert types should the first demo triage?



=====================================================================
## DOCUMENT: torq-teardown.md
=====================================================================

# Torq teardown: what it is and how it works (public docs only)

Sources: kb.torq.io, developers.torq.io (API ref + llms.txt), torq.io product pages. Everything below comes from public documentation. "Unknown" marks things the docs do not say.

## 1. Mental model

Torq = workflow engine (SOAR core) + case management + LLM "AI SOC" layer on top.

```
Alert sources (EDR/SIEM/IdP/cloud)
   -> data connectors / webhooks
   -> Auto Triage  (normalize -> enrich -> LLM verdict -> deterministic Rules -> action)
   -> Cases (OCSF-style system of record)
   -> Socrates + AI Agents (investigate/respond using tools)
   -> Workflows (deterministic automation, step runners execute steps)
   -> Context Graph + Memory (grounding + learning feedback loop)
```

Org -> Workspaces (isolation unit) -> resources (workflows, integrations, variables, runners, API keys). Resources can be shared across workspaces.

## 2. Workflow engine (the foundation)

- Workflow = one trigger + ordered steps/operators. States: draft (editable, never auto-runs), published (trigger enabled/disabled), published-with-unpublished-changes. Publishing adds version description/tags. Version history + restore.
- Triggers: on-demand, integration/webhook (vendor or generic), schedule, system events (workflow/step failure, share requests), case events, Interact forms, IMAP/email, file upload.
- Webhook trigger gives 3 URLs: all-workflows URL, async per-workflow URL, sync per-workflow URL (sync returns workflow output as the HTTP response). URL shape: `hooks.torq.io/v1/webhooks/<id>/`, per-workflow: `<hook>/workflows/<workflow_id>`.
- Event = JSON. Trigger conditions use `{{ $.event.<path> }}` with AND/OR. Past events kept 90 days (30 listable), resendable/editable for test.
- Context = one JSON tree per execution. References: `{{ $.<step_name>.<path> }}`, `$.event`, `$.secrets.<name>`, `$.integrations.<name>`, `$.loop_index`, `$.loop_value`, metadata. Nested expressions supported: `{{ $.step_1.{{ $.step_2.key }}.inner }}`. JSONPath + Go/Sprig templates + jq steps.
- Operators: If, Switch, Loop, Break, Collect, Wait, Exit (defines output schema), Parallel executions, Workflow (nested), Deduplicate (value unique within a time window across runs), Transform Data (natural-language JSON reshaping), AI Task (LLM call), Interact (human forms).
- Loop: types Items / Range / Until-Break. Sequential default; parallel in batches up to 10 threads. Limits: 50,000 iterations (items/range), 1,000 (until-break), 10,000 parallel threads per execution total. Break/Exit not allowed inside parallel loop.
- Parallel branches: implicit join after all branches finish; any branch failure fails workflow unless that step has Ignore failure. Output order not guaranteed.
- Nested workflows: must have on-demand trigger; inputs = trigger fields; outputs = Exit operator; "Wait for output" toggle; parent published runs nested published revision; failure propagates unless ignored.
- Step execution options: runner choice, ignore failure, retry-after (delay + attempts), discard data, return response as file (large/binary), shareable time-limited link. Mock outputs for testing. Step execution log 30 days. gRPC-style status codes (1 OK, 2 InvalidArgument, 3 DeadlineExceeded, 6 PermissionDenied, 9 Internal, 10 Unavailable, 11 Unauthenticated, 12 On hold).
- Execution statuses (API): SUCCESS, FAILED, RUNNING, STOPPED, ON_HOLD, QUEUED, DROPPED.
- Variables: workflow-scoped, global (persist across executions), workspace variables (number/JSON/string/bool/table).
- Export/import = YAML (structure, description, tags, section). Import resolves nested workflows/custom steps; conflict modes keep/override/duplicate. YAML schema itself is NOT documented publicly.
- Files: large/binary outputs referenced by `tqfile://steps/...` links.
- Torq Interact: forms/pages sent to humans mid-workflow; step status 12 "on hold" while waiting.

## 3. Steps, integrations, runners

- Step = single-purpose action. Categories: Operators, Integrations (vendor API steps), Cases, Utilities (arrays/strings/dates/math/hash/encode), Custom steps.
- HTTP mode: any HTTP-based integration step can be flipped to raw request; "Send HTTP request" can be saved as a reusable custom step. Custom steps can also come from cURL or nested workflows.
- Scripting steps: Python (several preloaded-library variants, optional REQUIREMENTS), PowerShell Core (MODULES), Bash (jq/sed/grep), Node.js.
- Custom container step: Docker image (linux/amd64, Alpine suggested); step params become env vars; output = JSON on stdout; exit code 0 success, 9 failure; image tag = step version; step defined in YAML (name=image ref, id, env list, pretty_name, isPrivate).
- Integration catalog: public numbers vary (200+ in KB, 300+ in analyst copy, 700+ in third-party copy). Custom integration builder: step integrations and trigger integrations; auth = custom params or OAuth2 (client credentials / authorization code); params typed short text or secret, required/displayed/default flags; optional connection test (URL, method, auth none/basic/bearer/AWS SigV4/Akamai EdgeGrid).
- Integration instances store auth + entitlements; steps reference an instance.
- Step Runner = component that executes steps. Default: Torq-hosted cloud runner. Self-hosted for private networks: Docker, Podman, or Kubernetes (not ECS/ACI). Wizard generates a 24h install command. Runner only makes OUTBOUND connections (artifact registry pull, one-time config fetch, Google Pub/Sub for dispatch, cloud storage for logs). Health collector every 2 min (CPU/mem >80%, disk >1GB alerts). Custom labels let workflows target specific runners. Quota default 10 runners/workspace. Runners can be shared across workspaces.
  - Design takeaway: pull-based runners over a pub/sub channel, no inbound ports. Easy to copy with NATS/Redis streams/Temporal task queues.
- Secrets: encrypted with Google KMS (HSM-backed); referenced `$.secrets.<name>` or dynamic `{{ secret $.workflow_parameters.NAME }}`; external stores supported (e.g. Vault). Never displayed/logged.

## 4. Cases (system of record)

- Case fields: id, pretty_id (#28), title, description, state (new / in progress / on hold / resolved / closed + custom), severity (informational/low/medium/high/critical, aligned to OCSF), assignee, reporter {kind USER|WORKFLOW|SOCRATES}, sla, start/end time, category, tags, tasks, resolution_summary {reason<=100 chars, details, runbook_id}.
- Sub-objects: observables (OCSF-compliant: IP, URL, hash, hostname, email, resource UID; list expanded to OCSF 1.8.0), notes, attachments, timeline comments/events, custom fields, case links with relation types, reviewers/reviews, custom case tabs, security context + MITRE ATT&CK fields, team/group assignment, restricted access.
- Runbooks attach to cases; "Quick actions" run suggested workflows from a case; Jira/ServiceNow sync; saved views; dashboards (P95/P99, scheduled PDF reports, cross-workspace).
- Everything is exposed both as workflow steps/triggers and in the public REST API (~45 case endpoints incl. bulk create).

## 5. Auto Triage (the LLM front door)

Pipeline: ingest (data connector, streaming) -> normalize to internal event + extract observables -> enrich (threat intel, identity context, URL/file sandbox, past cases) -> LLM assigns severity + verdict using alert + Guidance + context -> deterministic Rules override -> per-source config maps verdict to {open case, emit "alert triaged" system event, do nothing} -> analyst confirm/change feeds back.

- Verdicts: True Positive-Malicious / True Positive-Benign / False Positive. Severity: Critical/High/Medium/Low/Info. Confidence: High/Medium/Low.
- Alert object: source {integration_type_id, link, severity, detected_at}, verdict, alert_summary{description,timeline}, justification{reasoning, supporting_evidence}, mitre_attack{tactics,techniques}, observables with reputation (Unknown/Clean/Suspicious/Malicious), rules_and_guidance refs, suggested_actions(priority), verdict_review{Confirmed|Changed, who, comment}, categories (Endpoint, Identity, Cloud, Data, Email, General), actor kinds (USER, WORKFLOW, INTEGRATION, SERVICE_API_KEY, SOCRATES, TRIAGE, AGENT, BUILDER).
- Guidance = plain-language context, <=2000 chars/entry, scope always | by_source | by_categories. Influences, never forces. Applies only to alerts ingested after change.
- Rules = deterministic overrides: IF observable-type/field + operator (equals, in/not in, contains, RE2 regex) AND/OR -> THEN set severity and/or verdict. Top-to-bottom, first match wins. Preview against up to 10k recent alerts (30d) before saving. Good pattern: LLM interprets, rules enforce.
- Dashboard: noise reduction, MTTA, MTTT, verdict accuracy, volume/flows. Off by default (enabled by support).
- Torq-claimed numbers (vendor claims, unverified): ~60s mean time to triage, ~97% EDR noise reduction, accuracy ~94% -> 99% over weeks.

## 6. Memory layer ("SOC Brain") and Context Graph

- Context Graph: entity resolution across IdP/EDR/SIEM/HR into a normalized graph. Public KB detail: nodes = Person, Service account, Account, Device, Group, Native app, Third-party app; attributes = criticality, posture, privileged flag, tags, identifiers, contributing sources; typed edges = member of, has account, has permission, owns, manages. Facts time-stamped, source-tagged, access-controlled. Sources named: Entra ID, CrowdStrike, Defender, Okta, Wiz, ServiceNow. Health states per source. Query interface NOT documented.
- Recall: retrieve prior cases sharing entities/relationships (index similarity, ranked by overlap) -> LLM reads their notes/actions/rationale to judge applicability -> "Recall Impact" feeds verdict, which cites precedents.
- Reflex: per-tenant encoder + classifier trained continuously on confirmed analyst verdicts; outputs verdict + calibrated confidence. High confidence = fast path; low = escalate to deeper LLM + human.
- Retrospect: bootstrap by importing historical cases/observables to seed Recall index and Reflex training.
- Combination: Recall strong when entities have history; Reflex covers novel actors with familiar patterns; disagreement = human-review signal. Closed cases write decision traces back and retrain Reflex. Weighting between signals NOT documented. Tenant-isolated, no shared model training (their claim).

## 7. Agents (Socrates + AI Agents)

- AI Agent (hub entity, draft -> publish, versioned, dependency check on delete): name, description<=500, model + subscription (Torq default or BYOS: OpenAI, Azure OpenAI, Vertex, Anthropic, etc.), availability {workflows, socrates}, instructions (Role / Supported scenario / Behavior guidelines / Context) with `{{param}}` refs, params (<=20, typed, snake_case), tools, output JSON schema, execution log (input / reasoning / step / output per action).
- Tool types: integration steps, private steps, case actions, whole workflows (need on-demand trigger + Exit on every branch), other agents (chaining), utilities, MCP tools (GitHub, Wiz, Splunk). Per-tool param modes: AI-decided, static, dynamic reference. Tool description overrides instructions on conflict. Optional remote runner per tool.
- Export schema (API): name, description, model_name, prompt, subscription, integration_name, integration_additional_args, output_schema, parameters, tools[], availability.
- Socrates = orchestrator/chat agent: works inside a case (Socrates tab) or as "Investigator" outside. Tools: built-in (add tags, change state, create observable), workflow, step, MCP. Can only run valid + enabled tools. Approvals are built into workflow tools (confirm step). `@` to hint tools.
- Actionplan = runbook compiled into ordered Actions (types: regular, Loop, If; methods: "Use tool" or "Think"). Required for Socrates-assigned cases; validated before run; edits to runbook require regeneration; logged as System Events. Example: Triage Identity Alert -> Think identify users -> Loop Okta lookup -> If VIP -> Slack else note.
- Socrates Builder / Agentic Builder: NL -> workflows + agents + Auto Triage Guidance/Rules. Plan mode (ask questions, list integrations/creds, propose structure) vs Build mode. Validates structure + integration refs in a loop. Saves DRAFT only; publish is separate human step. Knows workspace state (integrations, credential status, workflows, execution history); references creds by name only; acts with caller's permissions; attachments <=3 files x 5MB.
- AI Task operator: single LLM call inside a workflow, temperature default 0, optional JSON response, no workspace access beyond the prompt, monthly credit pool.
- Pricing mechanics: AI Credits pool shared by AI Tasks, agents, Socrates; BYOS bypasses credits; 90%/100% usage notifications, executions fail at 100%.

## 8. Public API (developers.torq.io, 131 pages)

- Auth: create API key (client id/secret, per workspace) -> POST `auth.torq.io/v1/auth/token` with Basic auth + `grant_type=client_credentials` -> bearer token, 1h expiry. Base: `api.torq.io/public/v1alpha/...` (EU/JP regional hosts). 50 req/s limit. Cursor pagination. RFC3339 timestamps.
- Resource groups: workflows (list/get/update/import/publish/unpublish/delete/revisions/tags/sharing), executions + trigger events, integrations, step runners, agents (list/import/get/export), secrets, workspace variables, workspaces, users/roles/claim mappings (SSO attribute -> role), API keys, share requests, audit logs, activity logs, IP access rules, Auto Triage (alerts, guidance, verdict actions, alert history, confirm/change verdict), cases (create/query/update/timeline/notes/observables/links/custom fields/bulk), runbooks.
- Workflow definition travels as an escaped YAML string in `{yaml}` (import) and `GET /workflows/{id}/revision/{rev}` (`latest`/`published`, `with_nested`). The YAML grammar is not in the public docs.
- RBAC: scopes -> roles -> user per workspace; SSO claim mapping; org-managed roles; group-based access to restricted cases/dashboards.

## 9. Compliance / platform facts

SaaS on GCP + AWS, regional hosts (US/EU/JP). SOC 2 Type II, ISO 27001, ISO 42001, BSI C5. FedRAMP in progress (not authorized). Customer-facing AI governance + data residency pages.

## 10. What is NOT public (don't assume)

- Workflow YAML schema; execution engine internals (scheduler, state store, queueing); step runner "adapter" protocol; Context Graph query API; verdict-signal weighting; Reflex architecture/calibration; LLM routing; throughput/latency numbers; Torq's connector sync intervals.

## 11. Open-source build map (suggested)

| Torq piece | OSS building block | Notes |
|---|---|---|
| Workflow engine + durable execution | Temporal (or Restate / Inngest) | gives retries, waits, parallel, human-in-loop for free |
| Workflow definition | Own YAML/JSON DSL, JSONPath/jq/CEL expressions | keep `$.event`, `$.steps.x`, `$.secrets` style context |
| Step runners | pull-based workers on NATS/Redis streams/Temporal task queues; Docker/K8s job executor | outbound-only, labels, health pings |
| Integrations | OpenAPI-to-step generator + YAML connector spec + MCP servers | auth types: api key, basic, bearer, OAuth2, SigV4 |
| Cases | Postgres schema modeled on OCSF (severity, state, observables) | existing OSS: TheHive/Cortex, DFIR-IRIS, Shuffle, Tracecat |
| Auto Triage | queue + enrichment steps + LLM judge + Guidance (text) + Rules (RE2/CEL) | build deterministic Rules + Preview first; LLM second |
| Context graph | Postgres + pgvector or Neo4j/Memgraph; ingest from Okta/Entra/EDR | typed edges, source-tagged facts |
| Recall | vector/keyword index over closed cases + LLM judge with citations | |
| Reflex | small per-tenant classifier (embeddings + logistic/GBM) with confidence gating | |
| Agents | any LLM via LiteLLM; tool types: step, workflow, agent, MCP; JSON schema output | BYO model by default |
| Builder | LLM that emits workflow DSL + validator loop; always save as draft | |
| Secrets | Vault/SOPS/KMS | |
| Multi-tenancy | org/workspace/role/scope model | |

Existing OSS to study/reuse first (do not reinvent blindly): Tracecat, Shuffle, StackStorm, n8n/Activepieces (engine ideas), TheHive/DFIR-IRIS (cases), OpenCTI/MISP (intel), OCSF schema.

## 12. Boundaries for a clean-room build

Use only public docs and public API behavior. Do not reuse Torq code, internal docs, customer data, prompts, workflow templates, or anything from your time at Torq that is non-public; check your exit paperwork (confidentiality / non-compete / IP clauses) before building something competitive, especially with an employment-lawyer review already on your list.



=====================================================================
## DOCUMENT: vega-teardown.md
=====================================================================

# Vega (vega.io) Teardown — built only from public sources

Assumption: "Vega" = Vega Security (vega.io), NY/Tel Aviv AI-native "post-SIEM" company. Founded 2024 by Shay Sandler (CEO) and Eli Rozen (CTO), ex-Unit 8200 / Intel Granulate. $185M raised ($65M seed+A Sep 2025; $120M Series B Feb 2026, Accel-led, Cyberstarts/Redpoint/CRV). Valuation reported $700M–$800M. ~134–140 employees. Customers cited: Peloton, a top-4 US bank, Fortune 200s, healthcare. Compliance (per third-party profile): SOC 2 Type II, ISO 27001:2022, CSA STAR L1, GDPR.

## 1. Mental model
- **Not a SOAR. It's a SIEM replacement/augmentation.** Thesis: "centralize detections, not data." Move compute to data instead of data to compute.
- Product = **Security Analytics Mesh (SAM)**: federated query/detect/investigate in place across S3/GCS/Azure Blob, Splunk, Sentinel, Elastic, Snowflake, Databricks, CrowdStrike, etc.
- On top: agentic search, detection, triage, investigation, hunting, MITRE posture assessment, threat-intel-to-detection.
- Pairs with SOAR (Torq, Blink, XSOAR) for response. Vega = detect + triage; SOAR = act.

## 2. Federated query layer
- One surface, KQL-style interface (their triage page shows "Vega KQL" as evidence); cross-source correlation in a single query.
- Connectors to SIEMs/lakes/cloud storage/EDR, "pre-built"; no data movement, no re-ingest.
- **Distributed indexing**: Vega builds an index over your object storage *in your own S3/Blob/GCS, in-region*; kept current as data grows; claims "hot-storage speed" without rehydration; claims 1B logs searched <60s. Index format, partitioning, query engine: NOT public.
- Pricing: usage-based ("Detection Units" = volume of data used for detections on AWS Marketplace; one listing shows $10M/12mo), no ingestion fees; claims up to 82% cheaper than legacy SIEM.

## 3. AI data-onboarding pipeline (best-documented internals)
1. Data instance discovery — enumerate each stream/bucket/table, track separately.
2. Data source mapping — AI classifies instance (auth, endpoint, network…); unconfident ones flagged "Not mapped".
3. Parser generation — AI writes a parser per instance; upload sample log -> parser script; split-screen editor with live tests + schema violations.
4. Field mapping/normalization to **OCSF** target fields; reusable normalization files.
5. Indexing -> queryable and detection-ready.
- Human review only for AI-flagged instances; doesn't block others. Parsers/normalization files reusable across connectors. Claim: connector to detection-ready < 1 hour.
- Tech hint: Vega's GitHub org forks **VRL (Vector Remap Language, Rust, MPL-2.0)** — likely used for parsing/transforms.
- **Vega Gateway (Vega II)**: streams any source into low-cost object storage via OpenTelemetry, webhooks, or APIs.

## 4. Detections
- Detection = deterministic logic (KQL query, Sigma, or natural-language condition) + agentic steps on matches.
- Claims 800+ out-of-box detections; MITRE ATT&CK coverage assessment/gap closure; detection-as-code; cross-platform ("write once, run anywhere that honors the spec").
- Detection states: ENABLED / DISABLED / TEST_MODE; severities LOW–CRITICAL; tags; validation status.

## 5. Detection Skills (open standard, Apache-2.0, released Aug 4, 2026)
- Built on **Anthropic Agent Skills**: folder with `SKILL.md` (YAML frontmatter + Markdown body); optional `references/`, `assets/`, `scripts/`. Progressive disclosure (metadata ~100 tokens -> body -> resources).
- Frontmatter: `name`, `description`, `type` (triage|investigation|tuning), `version` (semver), optional `metadata` (author, labels).
- Phase contracts (agent enforces, values recommended not enforced; all emit `evidence` + `reasoning`):
  - Triage -> `decision` escalate|dismiss (dismissals logged, reversible; never silent drop).
  - Investigation -> `verdict` malicious|suspicious|inconclusive|benign + `recommended_actions`.
  - Tuning -> proposal `{action: exclude|include|modify|fork, target, value}`; **never auto-applied**.
- Wiring: a separate detection YAML declares metadata (`id,name,authors,version,mitre_techniques,tags`) and stages (`detection`, `investigation`, `tuning`), each an ordered list of steps: `id`, `type` (query|agentic), `language`/`search`, `skill.id`, `skill.extra_context`, `needs` (dependencies), `final_step`.
- Repo: github.com/CDESpace/Detection-Skills (`skills/{triage,investigation,tuning}/<Name>/SKILL.md`, `npm run validate`, CODEOWNERS). Library 35–50+ skills. Site: detectionskills.io.
- Dependency note: it's a spec you can implement yourself, legally, under Apache-2.0.

## 6. Triage / investigation
- Every alert evaluated (not only incidents), over the full dataset. Steps: triage label (Escalated/Not Escalated + reasoning) -> investigation (hypothesis, evidence gathering, verdict) -> prioritized next actions (isolate host, rotate keys).
- Output = decision-ready case: overview, verdict, evidence (with the KQL shown), actions. Analyst closes. Outcomes feed back into detection tuning.
- Object model (from XSOAR integration): **Alerts** (UUID + display ID, detectionId, severity, status OPEN/IN PROGRESS/PEER REVIEW/RESOLVED, verdict MALICIOUS/SUSPICIOUS/BENIGN/INCONCLUSIVE/NA, dataSources, labels, assignees), **Incidents** (status OPEN/IN REVIEW/ON HOLD/RESOLVED; investigationStatus NEW/INVESTIGATING/COMPLETED/FAILED), **Detections**, **Alert events** (paginated). GraphQL API (`updateDetections` mutation seen); auth = Access Key ID + Access Key + Base URL.

## 7. Context Fabric + memory + model (Vega II, Sep 29, 2026)
- **Context Fabric**: entity model resolving identities/assets across sources, with per-user/host/service behavioral baselines; refreshed by scheduled federated queries (no separate ingestion). Algorithms: NOT public.
- **Vega Memory**: records environment ground truth and actions; inspectable/controllable by engineers.
- **Own post-trained model** for cyber defense, runs beside frontier models. Base model/training data/benchmarks: NOT public.
- **Harness**: autonomous detection->triage->investigation loop directed by defenders' judgment.

## 8. Headless / MCP
- One scoped MCP endpoint (tenant + RBAC) exposing search, detection, triage. Same runtime serves UI, API, MCP. Example: agent builds a MITRE-mapped detection, validates against SIEM/cloud/EDR history, deploys. Tool schemas/auth: NOT public.

## 9. Integrations
Torq, Blink, Cortex XSOAR (public integration), Cyera (data sensitivity context), Splunk, Sentinel, Snowflake, Databricks, CrowdStrike, S3.

## 10. NOT publicly documented
- docs.vega.io is login-gated (region login "Global EU"); no public API reference.
- Index format, query planner/engine, federation pushdown strategy, entity-resolution and baseline math, model details, MCP tool schemas, RBAC model, deployment topology (sandbox pages show customer "deployed architecture" diagrams but are demo-only).

## 11. Open-source build map
| Vega piece | OSS option |
|---|---|
| Federated query over S3/lakes/SIEMs | Trino/Presto federation, DuckDB, Apache DataFusion, Iceberg/Delta; Query.ai-style connectors |
| Object-store index | Quickwit, Tantivy, Parquet + bloom/min-max stats, ClickHouse over S3 |
| Parsing/normalization | VRL (Vector), OCSF schema, Sigma/pySigma |
| AI onboarding | LLM-generated VRL/parsers + sample-log test harness + human review queue |
| Detections | Sigma, KQL/SPL transpilers, detection-as-code in Git |
| Detection Skills | implement the Apache-2.0 spec directly (Agent Skills runtime) |
| Agent loop/triage | LiteLLM + any agent framework; verdict contracts as above |
| Entity graph/baselines | Postgres/Neo4j + simple statistical baselines |
| Memory | pgvector + audit-able event log |
| MCP surface | official MCP SDKs, RBAC at gateway |
| Ingest gateway | OpenTelemetry Collector, webhooks, object-store writers |
Study: Tracecat, Panther, Sigma, OCSF, Matano, Apache Metron, Quickwit, Query.ai concepts.

## 12. Clean-room boundaries
- Use only public material (marketing, docs, open spec, third-party integration docs). No login-gated docs/demo content or customer data.
- Detection Skills spec: Apache-2.0, implement freely with attribution; don't copy Vega's library content outside the license terms.
- Don't use Torq confidential info; check exit paperwork and lawyer before launching anything in the Torq/Vega space.
- Vega marks (name, "SAM") are theirs — pick your own names.



=====================================================================
## DOCUMENT: 7ai-teardown.md
=====================================================================

# 7AI (7ai.com) Teardown — built only from public sources

**Company:** Boston HQ, Israel R&D. Founded 2024 by Lior Div (CEO) and Yonatan Striem-Amit (CTO), both Cybereason founders. $36M seed (Greylock, Spark, CRV) -> $130M Series A (Dec 2025, Index Ventures-led, Blackstone, Greylock, CRV, Spark). Total reported $166M (one aggregator says $202M; unverified). Reported valuation ~$700M. ~110–120 employees. Customers named: DXC Technology ("world's largest agentic security deployment in 8 weeks"), BigID, Duck Creek, Cole Scott & Kissane, Abacus Insights. Channel-first; partners ~45% of pipeline (their claim). Compliance: SOC 2 Type II; FedRAMP (Class D/High) for the Government offering delivered via Knox Systems. Closed-source SaaS; no public API/SDK/docs/developer portal.

## 1. Mental model
- **Agentic SOC, "Service as Software."** Sells outcomes (investigations closed) not a console. Humans "on the loop."
- Scope: detect, investigate, respond, hunt. Closest to Torq HyperSOC / Vega triage, but the core is the **investigation engine**, with a federated SIEM added in 2026.
- Services arm: **PLAID Elite** (24x7 agentic SecOps, IR retainer) — AI Security Engineers run it with customers.
- Their claims (unverified): 14M–23M+ alerts processed (site gives conflicting numbers), up to 99% false-positive reduction, 30 min–2.5 hr saved per investigation, DXC cites 80% less tier-1 time.

## 2. Agent architecture (best-documented part)
- **Domain-specialized agents** (phishing/email, identity, endpoint, cloud, network, threat intel) plus supporting agents (correlate alerts, compile case context, track remediation). Marketing says "60+ agents" (third-party).
- **Coordination:** shared context across agents (what one found about a user/host), handoff to a specialist when evidence leaves its domain, orchestration that dedups and assembles one case.
- **Per-alert loop:** claim alert -> classify and extract entities (users/hosts/IPs/files) -> query tools across endpoint/identity/email/cloud/network/SIEM -> iterative reasoning (each result shapes next query) -> verdict with confidence -> act or escalate with work attached.
- Each agent has: mission, inputs, toolset, conclusion. Every tool call shows exact request/response + reasoning trace. Full timeline per investigation. A built-in copilot answers questions using only that case's evidence.
- **Boundaries:** autonomy limited to admin-defined limits and connected sources; response ranges from suggestions to auto-remediation; high-impact actions can require approval; every action audit-logged; analysts can contest verdicts and that changes future behavior (mechanism not public).
- Verdict taxonomy, confidence scoring, model providers, tenant isolation: NOT public.

## 3. Context Graph / Enterprise Insights
- Shared model of the customer environment: assets, identities, policies, behavior, prior investigation decisions; improves with each investigation. Cited as built from 7M+ production investigations.
- **Enterprise Insights** (the visible feature): short structured facts about 4 artifact types — users, domains, hosts, files (e.g., exec frequently phished, banned domain, host purpose). Added by humans in plain language, or suggested by 7AI when it sees the same artifact repeatedly (one-click accept, with determination history). Agents auto-pull insights tied to involved artifacts; an insight can carry a simple rule (treat file X as suspicious). Tracks who added it, usage counts; retire unhelpful ones.
- Entity graph in the investigation UI: emails, domains, files, hashes, users; pivot to raw data; artifact prevalence across the environment.
- Storage/graph internals: NOT public.

## 4. Skills
- A skill = **plain markdown** (no query language/rules engine): review sequence, what to check, escalation criteria, references, checklists, examples.
- Relevance rules scope each skill to a module, alert type/category, or source connector. Library groups: investigation, threat hunt, chat. Can be authored by the team or generated by 7AI from the environment; draft/enable/disable states.
- Conditional branching by threat type, network segment/geo/user group, asset classification.
- Distinct from **Workflows** (automate actions). Authoring schema/versioning/testing: NOT public. (Contrast with Vega's open, Agent-Skills-based spec.)

## 5. Federated SIEM (2026)
- Search and detect where data lives (existing SIEM, data lake) and/or on logs 7AI collects itself (with hot storage and retention policy).
- Natural-language federated search -> 7AI builds queries across sources; results **normalized to OCSF at query time**; export CSV or turn into a draft detection.
- Detection modes: streaming rules on 7AI-collected data; scheduled queries on customer-held data. Rules mapped to MITRE ATT&CK; agents review coverage and noisy rules. Source health/volume monitoring.
- Query engine, latency, deployment model, cost model: NOT public.

## 6. Threat Hunt
- Hypothesis in plain language (technique, behavior, MITRE TTP) -> platform plans and runs hunt over live telemetry -> finding in minutes.
- **Threat Intel Hunt:** ingests intel continuously, matches against environment, auto-opens investigations.
- Claimed example: "CRXfiltrate" Chrome extension backdoor found via hunt (~60 domains over 16 months).

## 7. Integrations
- Site names none. AWS Marketplace listing: native to AWS Security Hub, GuardDuty, CloudTrail; AWS Security Hub Extended integration announced. Ingests alerts from endpoint/identity/cloud/email/network/TI tools.

## 8. NOT publicly documented
Models used and hosting, prompts/agent graph, tool-calling framework, verdict schema, API/MCP/webhooks, RBAC, deployment/tenancy, guardrail implementation, pricing, Workflow engine details, connector list.

## 9. Open-source build map
| 7AI piece | OSS option |
|---|---|
| Alert intake | webhooks + queue (NATS/Kafka), OCSF alert schema |
| Domain specialist agents | LangGraph/LiteLLM or any agent framework; one prompt+toolset per domain |
| Tool layer | MCP servers per security tool; allow-list + per-agent scopes |
| Orchestrator / dedupe / handoff | supervisor agent + case-correlation key (user/host/hash) in Postgres |
| Reasoning trace/audit | append-only event log of every tool call + model output |
| Context graph / insights | Postgres (entities + insights table with scope/rule/usage) + pgvector; Neo4j optional |
| Skills | markdown files with relevance-rule frontmatter; or adopt Detection Skills (Apache-2.0) |
| Federated search | Trino/DuckDB/DataFusion + OCSF mapping layer |
| Response gating | policy engine (OPA/Cedar) with approve/auto modes per action |
| Hunt | hypothesis -> LLM-planned queries -> notebook output; TI feed matcher |
Study: Tracecat, Shuffle, OCSF, Sigma, Detection Skills spec, Agent Skills.

## 10. Clean-room boundaries
- Public pages and press only; no customer data, demos under NDA, or non-public vendor material.
- Don't use Torq confidential info; check exit paperwork and a lawyer before launching something competitive.
- Don't reuse 7AI/PLAID names or marks.
- Treat every metric above as vendor claim (figures conflict across pages).

## Sources
7ai.com (home, /platform/investigations, /federated-siem, /enterprise-insights, /skills, /security, /what-is-an-ai-soc-agent-understanding-ai-soc-agents); blog.7ai.com/threat-hunt-skills-launch; msspalert.com 7AI federated SIEM article; Calcalist, Globes, SiliconANGLE, SC World, Index Ventures (funding/founders); AWS Marketplace listing; multiples.vc; apis.io/providers/7ai.



=====================================================================
## DOCUMENT: dropzone-teardown.md
=====================================================================

# Dropzone AI (dropzone.ai) Teardown — public sources only

**Company:** Seattle. Founded 2023, CEO Edward Wu. $3.5M seed (2023, Decibel), $16.85M Series A (Apr 2024, Theory Ventures), $37M Series B (Jul 2025, Theory-led; Madrona, Decibel, PSL, IQT). ~$57M total. Claims 300–400+ customers (many via MSSP/VAR channel); UiPath, Zapier, Pipe, Assala Energy, Indiana Farm Bureau, Mysten Labs. Compliance: SOC 2 Type II; FedRAMP High (Class D) claimed on product page. Closed source SaaS; docs at docs.dropzone.ai (GitBook, mostly high-level).

## 1. Mental model
- **Pre-trained autonomous Tier-1 SOC analyst agent** that "replicates techniques of elite analysts." No playbooks, code, or prompt engineering to configure. Software-only (no staffed service); strong MSSP motion.
- 2026 roadmap: from one analyst to a team of agents: Threat Hunter, Detection Engineer, Forensics Analyst, Threat Intel Analyst, Security Data Architect. Site lists AI SOC Analyst, AI Threat Hunter, AI Threat Intel Analyst.

## 2. Investigation flow (from product page)
1. Every alert enters a queue, worked 24/7, thousands in parallel.
2. Evidence gathering: agent queries connected tools (SIEM logs, EDR, identity, cloud, email security). 100+ integrations; "no data migration or normalization."
3. Correlation into a single evidence chain + timeline.
4. Verdict: **malicious / benign / needs more data**, with reasoning.
5. Output: **case file** showing tools checked, evidence, reasoning (anti black-box). Analysts can open, correct, learn from it.
- **Follow-up chat:** analyst asks questions; agent reads the case, reuses evidence, can call tools in the tenant; analysts can watch each step and stop it.
- **Context Memory:** analysts teach what's normal (host ownership, recent changes, routine alerts); persists and benefits whole team.
- **Response:** block IP, disable account, etc.; customer defines autonomous vs human-approval actions; expand over time.
- **Enrichment:** existing data sources + threat intel included in subscription.
- Claimed results: 90% less manual work, 3 min review vs 5–40 min, 63% false positive reduction, 70% automated at ECS.
- **COACH:** free browser extension showing the questions the analyst asks (training angle). Self-guided demo/sandbox.

## 3. Deployment/security
- Single-tenant, customer region; EU data residency page; audit trails; customer-controlled access. Model/provider, confidence scoring, failed-tool handling, permission enforcement: NOT public.

## 4. NOT publicly documented
Underlying models, agent graph and prompts, integration mechanism (API methods), verdict confidence, memory storage, pricing, full docs (llms.txt index exists at docs.dropzone.ai/llms.txt — not read).

## 5. Open-source build map
| Piece | OSS option |
|---|---|
| Alert intake | webhook/queue; per-source adapters |
| Investigator agent | LLM + per-alert-type investigation recipes; tool-calling via MCP |
| Tool layer | MCP servers for SIEM/EDR/IdP/email; read-only by default |
| Case file | structured JSON (tools called, queries, evidence, reasoning, verdict) rendered to UI |
| Timeline correlation | entity extraction + time-ordered event store |
| Context memory | Postgres rows (scope, fact, author, usage) injected into prompt |
| Response gating | allow-list policy per action: auto/approve/never |
| Human control | step streaming + kill switch |
| Eval | replay historical alerts with known verdicts; track agreement |
Study: Tracecat, Shuffle, Detection Skills spec, OCSF.

## 6. Clean-room boundaries
Public pages/press only. No Torq confidential info; check exit paperwork + lawyer. Don't reuse the Dropzone/COACH names. Metrics are vendor claims.

## Sources
dropzone.ai, /ai-soc-analyst, docs.dropzone.ai; BusinessWire Series A/B releases; GeekWire; Pulse2; CRN via pulse.bot; dropzone.ai Series B blog.



=====================================================================
## DOCUMENT: prophet-teardown.md
=====================================================================

# Prophet Security (prophetsecurity.ai) Teardown — public sources only

**Company:** Palo Alto/Menlo Park. Founded Sep 2023; CEO Kamal Shah, co-founder Vibhav Sreekanti. $11M seed (Apr 2024, Bain Capital Ventures), $30M Series A (Jul 2025, Accel-led + Bain), strategic round Feb 2026 (Amex Ventures, Citi Ventures, Accel, Bain; size undisclosed). Customers cited: Docker, Cabinet Works (33,200 alerts -> 6 for humans, customer claim). Claimed: 1M+ investigations / 360K hours saved / 10x faster / 96% fewer false positives (6-month vendor stat, mid-2025). SOC 2 Type 2. Closed source; no public docs link.

## 1. Mental model
- **Independent agentic AI SOC platform** across tools ("not just one or two"). "The SOC of the future isn't built around a SIEM or SOAR." Adds a human-expert service layer.
- Products: **AI SOC Analyst**, **AI Threat Hunter**, **AI Detection Engineer**, **Watchtower** (24x7x365 human experts reviewing malicious determinations/escalations, under-30-min claim). 200+ integrations.

## 2. Agent roster (coordinated by Watchtower per site)
- Threat Hunter group: Threat Researcher, Custom Hunter, Proactive Hunter, Reactive Hunter.
- SOC Analyst group: Investigator, Case Manager, Remediator.
- Detection Engineer group: Resilience Analyzer, Author, Tuner.
- Org context and policies steer every agent.

## 3. Investigation flow
1. **Triage + planning:** summarize alert, extract artifacts, build a dynamic investigation plan of expert questions; runs on 100% of alerts, all severities.
2. **Evidence:** run questions against SIEM, EDR, identity, cloud, email; alerts investigated in parallel.
3. **Determination:** verdict from evidence (categories/scoring not public).
- **Audit:** every question, query, reasoning step recorded.
- **Incident grouping:** merge related investigations into one incident. **Case management:** push results into existing case tools.
- **Remediation:** scoped, permissioned agent actions (notify -> quarantine host); previewed and **backtested against history**; only approved actions run; scope expands as trust grows.
- **Org context:** teach playbooks/policies/preferences in plain language at 3 levels (organization, per investigation, per step); each learned entry shows its source, can be corrected; changes previewed + backtested before taking effect; persists.
- **Hunter:** plain-language questions -> hunts run now or scheduled. **Detection Engineer:** maps MITRE coverage from investigations, proposes tuned, backtested detections for approval.
- **Deployment:** read-only connections to 2–3 sources, ~30 min setup claim; single-tenant dedicated, BYO key option, no training on personal data (site claims). Notifications: in-product, Slack, Teams, webhook.

## 4. NOT publicly documented
Models, hosting details, retention, verdict scoring, agent runtime, API/MCP, integration mechanism, pricing.

## 5. Open-source build map
| Piece | OSS option |
|---|---|
| Plan-then-execute investigation | LLM planner emitting question list -> executor with tool calls (LangGraph-style) |
| Parallelism | job queue (Temporal/NATS), per-alert workers |
| Audit trail | append-only log of questions/queries/results/reasoning |
| Incident grouping | entity-overlap clustering in Postgres |
| Backtesting of actions/rules/context | replay engine over stored historical alerts + verdicts |
| Org context at 3 scopes | context table keyed org / investigation-type / step; provenance + edit |
| Approval gating | policy engine (OPA/Cedar), approve/auto per action |
| Detection engineer | Sigma generation + backtest on historical data + PR for review |
| Human review tier | analyst queue UI; optional services overlay |
Study: Tracecat, Sigma/pySigma, Detection Skills spec, OCSF.

## 6. Clean-room boundaries
Public pages/press only. No Torq confidential info; check exit paperwork + lawyer. Don't reuse Prophet/Watchtower names. All metrics are vendor/customer claims.

## Sources
prophetsecurity.ai, /ai-soc-analyst; VentureBeat, BusinessWire, Axios, Pulse2, TechRepublic, Prophet blog (Series A).



=====================================================================
## DOCUMENT: tines-teardown.md
=====================================================================

# Tines (tines.com) Teardown — public sources only

**Company:** Dublin/Boston. Founded 2018 by Eoin Hinchy (CEO) and Thomas Kinsella. $125M Series C (Feb 2025, Goldman Sachs Alternatives-led) at $1.125B; ~$271–272M total (Accel, Addition, Blossom, Felicis, CrowdStrike Falcon Fund, Lux). 1B+ actions/week (early 2025), ~615 employees (Aug 2026 aggregator). Customers: Coinbase, Databricks, GitLab, Mars, Snowflake, Canva, LinkedIn. Started as security SOAR, now general workflow/AI-agent platform. Closed source; extensive public docs and llms.txt.

## 1. Mental model (two generations)
- **Tines Stories** (classic): no-code workflow canvas. A **Story** = graph of **Actions** that emit/receive **Events** (JSON).
- **Tines 3B** (current positioning): environment to "build, deploy, operationalize" AI agents, apps and automations; chat-driven builder; code-based steps; admin/governance. Build with chat or your own coding tools (docs name Claude Code); step tests; skills; MCP; CLI.

## 2. Stories core (best-documented)
- **8 action types:** Webhook (receive), HTTP Request (call any API), Receive Email, Send Email, Event Transformation, Condition/Trigger (branching), Send to Story (sub-workflows), **AI Agent**.
- Event Transform modes: message-only, explode, implode, delay, throttle, deduplicate, automatic.
- Data model: events are JSON passed action-to-action; references like `<<upstream_action.field>>`; **formulas** (e.g. `SIZE(...)`), run rules per action (`rules`, `must_match`).
- No required prebuilt connectors: everything can be an HTTP request; **Templates/Library** of prebuilt actions/stories. Credentials types incl. HTTP, mutual TLS, JWT. Storyboard, Pages/Apps (interfaces), Cases, Records, Dashboards, Workbench (AI chat that queries and acts), Resources.
- AI Agent action: invokes a "secure and private" LLM on demand; system instructions; chat mode.

## 3. Tines 3B concepts (docs index)
- Runtime: Run / Solo run / Execution; **containerized, isolated execution**; steps with stdin/stdout; triggers (cron, webhook, route, webpage); storage/volumes; dependencies.
- Agent features: Chat, Skills (custom instructions), **Autofix** (debug workflows), **Autotune** (suggest improvements); branches/fork as branch; GitHub sync.
- **Connectors** + **credential proxy** (keep secrets away from workflow code); per-user connector auth; workflow-as-connector; remote MCP servers; BYO AI provider; MCP server to connect AI clients to Tines.
- Org model: Tenant -> Spaces -> Groups/Members/Principals/Service accounts; Scopes/Roles/Grants (RBAC); SSO, SCIM; audit logs; watchtower oversight; monitoring dashboard (ROI, AI cost drivers, failing workflows, access map).
- **Tunnel:** customer-run container giving the cloud tenant access to private networks (outbound-style connection; cloud only, not self-hosted).

## 4. Deployment architecture (self-hosted docs)
- **Rails application** + **PostgreSQL** (persistent) + **Redis** (cache and queues). Two core containers from one image: `tines-app` (web/webhooks) and `tines-sidekiq` (background workers); optional command runner. 8 system components in reference architecture; optional LLM provider. Docker/Helm (EKS/GKE/OKE), Fargate, air-gapped, single-server. ~80% of enterprise workflows cloud-based (company claim).

## 5. API/automation surface
Public API docs, MCP server (Stories), CLI, GitHub sync; docs mark API reference at tines.com/stories/docs/api. Event retention controls.

## 6. NOT publicly documented
Execution engine internals beyond Rails/Sidekiq, scheduler guarantees, formula engine implementation, model providers for Tines-hosted AI, pricing details (plans exist: Community Edition free), 3B internals.

## 7. Open-source build map
| Tines piece | OSS option |
|---|---|
| Event-graph workflow engine | build on Temporal or Postgres+queue; actions as nodes, events as JSON |
| HTTP-first integrations | generic HTTP action + Templates repo (like Tracecat/Shuffle apps) |
| Formula/expressions | CEL, JSONata, JMESPath, or Liquid-like templating |
| Event transform modes | explode/implode/delay/throttle/dedupe operators |
| Credential proxy | Vault + sidecar injecting auth at request time |
| Isolated code steps | gVisor/Firecracker/Kubernetes jobs, stdin/stdout JSON contract |
| Tunnel | outbound-only agent (WireGuard/Cloudflare-tunnel-like, or NATS pull workers) |
| AI Agent action / Workbench | LiteLLM + MCP tools |
| Autofix/Autotune | LLM reading execution logs + proposing diffs for human approval |
| RBAC/spaces | Postgres + OPA/Cedar |
| Cases/Records | TheHive/DFIR-IRIS ideas, OCSF-style schema |
Study: Tracecat, Shuffle, n8n, Activepieces, StackStorm, Temporal.

## 8. Clean-room boundaries
Use only public docs. No Torq confidential info; check exit paperwork + lawyer. Don't copy Tines branding, action templates or docs text wholesale; reimplement concepts independently.

## Sources
tines.com home, docs.3b.tines.com/llms.txt, tines.com/docs (+ llms.txt pages: actions, tunnel, self-hosted architecture), Tines University, Tines Explained, BankInfoSecurity, Verdict, multiples.vc, Tines Series C blog.



=====================================================================
## DOCUMENT: swimlane-teardown.md
=====================================================================

# Swimlane Turbine (swimlane.com) Teardown — public sources only

**Company:** Denver. Founded 2014/2015 (Cory Mazzola / Swimlane). Funding: $70M growth (Jul 2022, Activate Capital), $45M growth (Jun 2025, Trinity Capital-led). Classic SOAR vendor repositioned as "agentic AI automation for every security function" / AI SOC. Cites 500+ connectors, 2,500+ prebuilt playbooks, TAG Cyber study 240% ROI (vendor-commissioned). SOC 2 Type II, ISO 27001/27701/42001. Closed source with the **richest public technical whitepaper** of the group. Docs: docs.swimlane.com; public REST API; open-source Python driver (github.com/swimlane/swimlane-python).

## 1. Mental model
- **Low-code SOAR + case management + agentic AI.** Intelligent routing: each alert goes to a deterministic playbook, AI-assisted investigation, or fully agentic investigation, so AI is used only when judgment is needed (cost argument).
- Pieces: **Turbine Canvas** (low-code playbook/agent studio), case/record management, dashboards, **Hero AI** (private agentic companion: generates playbooks/apps, ad-hoc actions, dashboards from prompts; agent builder), custom detections incl. for AI threats (prompt injection, runaway agent spend), **Active Sensing Fabric**, marketplace (agents, playbooks, integrations, widgets), MSSP multi-tenancy/co-branding, two-way **MCP** for headless playbook building, BYO model per agent.

## 2. Architecture (from 2024 technical whitepaper)
- Multi-tenant SaaS on AWS, **six regions** (US, UK, EU, Singapore, Japan, Australia), 3 AZs each, **EKS** with node/pod autoscaling; stateless microservices; entry via webhooks, WebSocket/public APIs, UI, **remote agents**; load balancer + WAF.
- **Isolation:** tenancy at account level; **private database per tenant**; connectors run in **sandboxed containers**; prioritization to prevent noisy neighbors; Canvas guardrails against infinite loops.
- **Message queue = core**: async, message-based, parallel fan-out; claimed 3B+ messages on peak days, "never loses alerts."
- **Runtime:** *Engine* pods (stateless orchestration: data flow, conditions, loops, parallel/sequential, validation, timeouts; 1,000–2,000 playbook runs/min each) and *Agents* (worker pods executing actions): **containerized actions** (inline Python, custom connectors; pre-warmed pool of 20 containers) and **native actions** (transform/normalize ~50% of workload, record CRUD ~21%, generic HTTP ~4%, containerized ~25%; Hero AI).
- Latencies (vendor): transform <50 ms, record search ~90 ms, record update ~900 ms.
- **Data:** polyglot — schema-less document store for records/playbooks, relational for users/permissions/tenants, graph where suited; 10 TB/month playbook telemetry indexed.
- Per-tenant certified capacity: 15K actions/min (peak 75K), 2K runs/min (peak 10K), 300 events/min. On-prem/air-gapped available.

## 3. Orchestration model (docs)
- **Playbook** = Canvas workflow with triggers (record change, schedule, webhook, flow event, button) + action flows. **Actions:** native (record ops, HTTP, script, transform data, condition, notifications) and **connector actions**. Reusable **Components**; **Assets** store credentials/values; Test Console; Orchestration Health (runs/events/alerts).
- Records ("applications") are configurable data apps; API: `/api/public/v1/...`, personal access token header; rate limiting; Turbine Cloud tenant URLs.

## 4. NOT publicly documented
Hero AI model/hosting details, agent prompts, routing logic, Active Sensing Fabric internals, on-prem architecture, pricing.

## 5. Open-source build map
| Swimlane piece | OSS option |
|---|---|
| Engine + queue | Temporal or NATS JetStream/Kafka + stateless workers |
| Containerized actions with warm pool | Kubernetes Jobs/Knative, gVisor/Firecracker, pre-warmed pods |
| Native actions (transform, HTTP, CRUD) | in-process operators for speed; JSONata/CEL transforms |
| Tenant isolation | schema/DB-per-tenant in Postgres, per-tenant namespaces, quotas for noisy neighbors |
| Records/cases | Postgres JSONB + schema registry; OCSF-style fields |
| Canvas | React Flow-style editor over YAML/JSON DSL |
| Routing (deterministic vs AI) | classifier + policy table keyed on alert type/severity/confidence |
| Hero AI builder | LLM generating playbook DSL + validation + draft-only save |
| Remote agent | outbound-only pull worker |
| Marketplace | Git-based registry of actions/playbooks |
Study: Shuffle, Tracecat, StackStorm, n8n, swimlane-python driver (API shape).

## 6. Clean-room boundaries
Public docs/whitepaper only. No Torq confidential info; check exit paperwork + lawyer. Don't reuse Swimlane/Turbine/Hero names or marketplace content. Figures are vendor claims.

## Sources
swimlane.com, /platform, swimlane.com Turbine whitepaper (2024) and cloud-native architecture PDF, docs.swimlane.com (orchestration, actions, api-docs), SiliconANGLE/BusinessWire funding releases, swimlane-python GitHub/RTD.



=====================================================================
## DOCUMENT: exaforce-teardown.md
=====================================================================

# Exaforce (exaforce.com) Teardown — public sources only

**Company:** San Francisco; founded 2023; CEO Ankur Singla (ex-Google, F5, Palo Alto background per press), co-founder Ariful Huq (product). $75M Series A (Apr 2025: Khosla, Mayfield, Thomvest) + $125M Series B (May 2026: HarbourVest, Peak XV, Mayfield, Khosla, Seligman, AICONIC) = $200M; reported ~$725M valuation. 130+ employees; ~20 customers (Replit, Guardant Health, Forcepoint, Automation Anywhere, Accton named). Tokyo office/MDR team. Claims SOC 2 Type 2, ISO 27001, HIPAA, HITRUST, PCI, GDPR. Closed source; docs behind login.

## 1. Mental model
- **Agentic SOC + SIEM-replacement data platform + MDR service.** Thesis: "agent output is only as good as the data" — build the knowledge graph at ingest so agents don't re-query raw logs. Focus on cloud/SaaS/identity (IaaS/SaaS attack surfaces). Also an "AI & Agent Security" offering for monitoring AI agents.
- Delivery: self-run by customer or Exaforce as extended SOC (MDR), same architecture.

## 2. Data platform
- Ingest high-volume cloud/SaaS telemetry; agentless API connectors; map to a common schema on landing; dedupe/transform/correlate; storage tiering (hot fast, full history cheaper); components: in-memory DB, built-in ETL, data warehouse, optional Security Data Lake; can read from existing lake/SIEM.
- **Real-time security knowledge graph built at ingest:** links events, identities, permissions, configurations, code, files, cloud activity as they arrive (press: Series B).

## 3. Multi-model AI (differentiator claim)
- Layered engine: **semantic data model** (meaning of fields/relationships) -> **statistical/ML + behavioral model** (baselines per entity) -> **knowledge model** (context/threat knowledge) -> **LLM reasoning** last. Mayfield: "unlike RAG," semantic layer upfront. Claims more deterministic, explainable, fewer hallucinations. How defined/stored/linked: NOT public.

## 4. Exabots
- **Detect** (behavioral detections over IaaS/SaaS logs beyond rules/UEBA), **Triage** (alerts from SIEM/EDR/phishing/Exaforce; Tier 1–3 style analysis; classify False Positive / Benign / Needs Investigation; auto-resolve routine, escalate rest), **Investigate** (BI-style UI, natural-language search, pivot across events/identities/devices/cloud resources), **Hunt** (research-driven hunts), **Respond** (stateful multi-step workflows: user verification, device containment, access revocation, error handling/retries).
- Claims: 90% fewer false positives, 95% lower MTTI, <30 min alert-to-response, 15-sec to disprove AWS compromise (Guardant), 14 min P0 MTTR (Forcepoint). Vendor-reported.

## 5. NOT publicly documented
NL-to-query translation, graph schema/engine, model details, LLM constraint/verification, deployment/tenancy, API, pricing.

## 6. Open-source build map
| Exaforce piece | OSS option |
|---|---|
| Ingest connectors (agentless API) | per-source pollers writing to object store + queue |
| Common schema | OCSF mapping |
| Hot/cold tiering | ClickHouse/DuckDB + Parquet/Iceberg on S3 |
| Knowledge graph at ingest | Postgres+recursive CTE, Neo4j/Memgraph, or Kuzu; entity resolution on identity/resource keys |
| Behavioral model | per-entity statistical baselines (z-score/isolation forest) in batch jobs |
| Semantic layer | metadata catalog describing fields/entities + ontology (SQL views/semantic layer like Cube) |
| LLM reasoning over curated facts | agent consumes graph-derived "fact packs," not raw logs |
| NL investigation UI | LLM -> SQL/graph query with guardrails, notebook output |
| Response workflows | durable workflows (Temporal) with retries |
| MDR overlay | analyst queue + escalation UI |
Study: Tracecat, OCSF, Neo4j/Kuzu, DuckDB, Cube, Detection Skills spec.

## 7. Clean-room boundaries
Public pages/press only. No Torq confidential info; check exit paperwork + lawyer. Don't reuse Exaforce/Exabot names. Metrics are vendor claims.

## Sources
exaforce.com, /platform; SecurityWeek, SiliconANGLE, BusinessWire, Help Net Security, Mayfield, Unite.AI, TFiR (Ariful Huq interview), Pulse2.



=====================================================================
## DOCUMENT: radiant-teardown.md
=====================================================================

# Radiant Security (radiantsecurity.ai) Teardown — public sources only

**Company:** SF Bay Area, Tel Aviv, São Paulo. Founded 2021; CEO Shahar Ben-Hador (ex-Imperva CISO), CTO Barry Shteiman; VP Product Katie Mulligan; VP Eng Manoj Radhakrishnan. $15M Series A (Nov 2023, Next47-led, Lightspeed) ; site says $28M+ total; ~56–60 employees. Customers/testimonials: Kyowa Kirin, Nutcracker Therapeutics, Spellman, RFA (MSP). SACR 2025 "most unique value proposition." Closed source; no public docs.

## 1. Mental model
- **"Unbounded" / adaptive AI SOC: triage 100% of alert types (including novel) + integrated log management ("no SIEM tax") + response**. Launched as SOC co-pilot (2023), evolved to adaptive agentic platform (Apr 2025). Strong MSSP angle ("Night Shift Analyst").
- No playbooks, no maintenance or coding: AI **dynamically builds a triage plan per alert**, then executes it.

## 2. How it works (public description)
- **Research agent:** for each alert, a "Security Research Agent" generates a fully transparent **triage outline** (what to check), executes it against tools/data, decides benign vs malicious.
- **Transparency:** every escalation/dismissal carries traceability: which data sources queried, patterns found, why concluded.
- **Response:** each escalated threat gets an incident-specific response plan; **1-click** (or fully automated) containment/remediation.
- **Context learning:** learns environment, tooling, normal behavior; evaluates alerts against baseline ("dynamic behavior analytics").
- **Integrations:** 100–120+ out of the box, API-based, minutes-scale deployment claim.
- **Log management:** integrated data lake on **customer's cloud archive storage (e.g., Amazon S3)**; query directly from archive; ~70% compression claim; unlimited retention; "up to 85% less" logging cost; customer-controlled storage; pricing "predictable, by security use case" (vs usage-based).
- Claims: 95% FP reduction, days->minutes MTTR, up to 98% alert reduction, up to 90% analyst workload cut (vendor).

## 3. NOT publicly documented
Models, agent architecture, tool-calling mechanism, verdict taxonomy, log engine/query engine, tenancy, API, trust center link (none on homepage).

## 4. Open-source build map
| Radiant piece | OSS option |
|---|---|
| Per-alert dynamic triage plan | LLM planner producing checklist -> executor with tool calls; persist plan as artifact |
| Transparent reasoning | store plan, queries, results, conclusion per alert |
| Behavior baselines | per-entity statistics + analyst-confirmed benign patterns |
| 1-click response | action registry with preview + approval + audit |
| Log mgmt on S3 | Parquet on S3 + Athena/Trino/DuckDB/Quickwit; compression via zstd |
| MSSP multi-tenancy | tenant-scoped storage/queues, per-tenant policies |
| Night-shift coverage | queue + escalation routing |
Study: Tracecat, Quickwit, DuckDB, OCSF, Detection Skills spec.

## 5. Clean-room boundaries
Public pages/press only. No Torq confidential info; check exit paperwork + lawyer. Don't reuse Radiant branding. Metrics are vendor claims.

## Sources
radiantsecurity.ai (index, /platform, /about-us), BusinessWire/PRWeb launch releases, SecurityWeek, Pulse2 CEO interview, StorageNewsletter, The Hacker News.



=====================================================================
## DOCUMENT: blink-teardown.md
=====================================================================

# Blink (BlinkOps, blinkops.com) Teardown — public sources only

**Company:** Tel Aviv / San Francisco / Austin. Founded 2021 by Gil Barak (CEO) and Zion Zatlavi (ex-Secdo, acquired by Palo Alto Networks). $26M Series A (2022), $50M Series B (Jul 2025, O.G. Venture Partners-led; Lightspeed, Hetz, Vertex Growth), ~$90–94M total. Fortune 500 customers (airline testimonial on site). Direct Torq competitor; also partners with Vega, Microsoft Sentinel (Azure Marketplace). Closed source SaaS; docs at docs.blinkops.com (public, llms.txt available), OpenAPI spec at `/api/openapi.yaml`.

## 1. Mental model
- **"Agentic Security Operations Platform (ASOP)":** two offerings on one platform — **AI SOC** (triage/investigation/response) and **Agentic SOAR** (workflow automation). Covers nine domains: SOC, cloud security, IAM, GRC, vuln mgmt, email/phishing, endpoint, IR, ITSM. Positioned to replace legacy SOAR + case management.
- Core design stance: **agentic reasoning paired with deterministic workflows**; "micro-agents" (role/scope-specific agents) rather than one giant agent; agents can form teams that communicate.

## 2. Platform pieces (site + docs index)
- **Workflows / playbooks:** drag-and-drop Workflow Studio + **Blink Copilot** (natural-language -> workflow). Playbook versions (draft/public branches), executions and step executions, triggers (incl. event-based), actions. 500+ agent templates, thousands of workflow templates (10,000+ claimed).
- **Actions:** hundreds of prebuilt **API actions** across 350+ deep integrations plus "30,000+ integrations" headline (a "Connectivity Mesh" — largely generated/long-tail API coverage; custom actions fill gaps). Connections object stores credentials.
- **Agents:** Agent Builder, skills, interactive mode, agent-generated workflows, run logs, usage tracking, RBAC permissions; doc topic "micro-agents vs deterministic workflows."
- **Case management:** alerts, observables, triage rules, deduplication, SLAs.
- **Runners:** customer-hosted execution (deploy via CloudFormation, Docker, Kubernetes); secrets managers (GCP Secret Manager, HashiCorp Vault AppRole); object storage backends (S3, GCS, Azure Blob).
- **API:** REST API + **RQL** query language; API keys, workspaces; RBAC roles/groups/SAML IdPs.
- **Guardrails (site claims):** enforced by platform not prompts; agents have scopes; **"agents never hold credentials directly"**; choose autonomous vs human-approval per action; every step logged with reasoning + evidence.

## 3. NOT publicly documented (or not retrievable)
Runner protocol/network direction (docs pages failed to load this session), model providers, agent runtime internals, how the 30,000 integrations are generated/maintained, pricing, MCP surface (not in docs index).

## 4. Open-source build map
| Blink piece | OSS option |
|---|---|
| Workflow engine + versions/executions | Temporal or own DSL; draft/published versions in Postgres |
| 30K integrations via OpenAPI | generate actions from OpenAPI specs automatically (openapi-generator style) + curated deep actions |
| NL -> workflow (Copilot) | LLM emitting DSL + schema validation + test run, saved as draft |
| Micro-agents / skills | agent = role prompt + scoped tool list + skills (markdown) |
| Credential isolation | credential proxy/Vault; agents call tools by reference, never see secrets |
| Runners | outbound-only pull workers (K8s/Docker), Vault integration |
| Case management | observables/dedup/SLA tables in Postgres; TheHive/DFIR-IRIS concepts |
| RQL / API | REST + OpenAPI |
| Approval gates | policy per action: auto/approve/never |
Study: Tracecat, Shuffle, StackStorm, n8n, Activepieces, openapi-generator.

## 5. Clean-room boundaries
Public docs only; do not use Torq confidential info (Blink is a direct Torq rival — be extra careful about anything learned at Torq about competitive positioning). Check exit paperwork + lawyer. Don't reuse Blink names or library content. Metrics are vendor claims.

## Sources
blinkops.com, /product/platform, /workflow-studio, docs.blinkops.com (llms.txt, getting-started, API actions), SiliconANGLE, MSSP Alert, Pulse2, BusinessWire, Dealroom, TechCrunch (2022).



=====================================================================
## DOCUMENT: commandzero-teardown.md
=====================================================================

# Command Zero (commandzero.io; commandzero.com is a placeholder) Teardown — public sources only

**Company:** Austin TX; founded 2021; co-founders Dov Yoran (CEO), Dean De Beer (CTO), Alfred Huger (CPO) — multiple prior security exits (Symantec, McAfee, Sourcefire, Cisco, IBM). $21M seed (Jul 2024, a16z + Insight Partners), $10M strategic (Okta Ventures, SE Ventures, Crosspoint), Cisco Investments; ~$31–45M total depending on aggregator. 10–49 employees. RSAC 2025 Innovation Sandbox finalist; 2026 award winner. Closed source; homepage fetch blocked by robots, so details come from press/third-party.

## 1. Mental model
- **Investigation platform, not alert triage-first.** Both autonomous and analyst-led. Focuses on **escalated** alerts needing deeper work (Tier 2/3). Thesis: investigations are **questions and answers** (dozens to thousands per case).
- **Federated data model:** connects directly to existing sources via their APIs (identity, EDR, cloud, SIEM) — no ingestion/migration.

## 2. Core concepts
- **Questions library:** expert-curated, technology-specific investigative questions mapped in a technology-independent way across data sources. Used by autonomous flows, AI-assisted flows, **Facets** (hunting/faceting system) and a rules engine. **Custom Questions** (2025) let teams codify own methods and query custom sources (Sentinel, Defender XDR advanced hunting, Splunk, data lakes) with custom schemas for **lead extraction**; share via GitHub community repo.
- **Autonomous question-asking is constrained:** LLM selects from predefined question/Facet knowledge vectors (RAG-style), not freeform query invention (third-party analysis of RSAC materials) -> predictable, auditable investigations.
- **Leads** drive pivots (entities extracted from answers become new questions).
- **Transparency & handoff:** shows every question asked, source queried, evidence considered; analyst can take over, extend, redirect, or ask agent to reconsider verdict; shared notes; complete decision trail.
- **Business context** data (e.g., from ServiceNow, CTEM, HR) feeds investigations.
- **APIs + MCP server (2026):** list/start/extend/update/retrieve investigations from templates; business context APIs; catalog/schema APIs (entity types, data sources, investigation templates); remediation actions; MCP for external agents. Use cases: SOAR playbook starts an investigation on alert; custom hunting framework turns intel hypotheses into questions and runs scheduled autonomous hunts.
- Response actions inside e.g. Okta (OIN integration: investigate + response actions).

## 3. NOT publicly documented
Model providers, agent internals, federation engine, data retention/tenancy, pricing, full question schema.

## 4. Open-source build map
| Command Zero piece | OSS option |
|---|---|
| Question library | YAML question objects: id, inputs (entity types), per-source query templates, output schema, lead extractors |
| Federated model | adapters per source API; entity-type catalog; query planner choosing templates by entity + source |
| LLM question selection | embed questions; retrieve top-k; LLM chooses next question — never raw query generation |
| Lead extraction | typed extractors turning answers into entities/IOCs |
| Facets/hunting | saved question sets run on schedule |
| Case/handoff UI | investigation graph: questions, answers, evidence, reasoning; human can extend/redirect |
| APIs/MCP | REST + MCP exposing investigation CRUD and catalog |
| Community sharing | public Git repo of questions (Apache-2.0) |
Study: Sigma-style content repos, Detection Skills spec, OCSF, Tracecat, Velociraptor/osquery-style hunt content.

## 5. Clean-room boundaries
Public/press sources only. No Torq confidential info; check exit paperwork + lawyer. Don't reuse Command Zero names, Facets, or question content (their GitHub content has its own license — check before reuse). Metrics are vendor claims.

## Sources
Insight Partners, Help Net Security, SecurityWeek, SiliconANGLE, PRNewswire/Yahoo (Custom Questions), Dark Reading, NSFOCUS RSAC analysis, IT Brief/Digital IT News (APIs+MCP), The Hacker News awards, Okta OIN listing, Verdantix.



=====================================================================
## DOCUMENT: conifers-teardown.md
=====================================================================

# Conifers.ai (conifers.ai) Teardown — public sources only

**Company:** Dallas + Tel Aviv. Founded 2024 (Mar); Tom Findling (CEO), Mark Kurman (CTO), Alon Yotvat (CPO/Data Science). $25M (Jan 2025, SYN Ventures-led, Picus Capital). ~33 employees. Customers/testimonials: DTX (Dutch MSSP), Critical Start, AMSYS, OneSecure. Cites Gartner Hype Cycle, IDC MarketScape Leader. Patent-pending architecture (EPO filing noted). SOC 2 Type II. Product: **CognitiveSOC**; May 2026 expanded to end-to-end agentic platform. Closed source; no public docs.

## 1. Mental model
- **"Mesh agentic AI" SOC where every SOC function is an agent and they feed each other through a shared "fabric."** Positioned to replace SOAR. Strong MSSP/enterprise focus, staged implementation framework to build trust.

## 2. Five agents (site)
1. **Threat intelligence:** maps active actors/campaigns to your environment; TTP heatmap (covered/amber/gap); feeds hunts and detections.
2. **Threat hunting:** proposes + scores hypotheses, runs across environment data; findings promoted to detections or escalated to investigations.
3. **Detection engineering:** classifies each rule healthy/silent/noisy/broken; proposes fixes (widen time window, remap retired field); **tests in sandbox before deploy**.
4. **Investigation:** correlates signals across sources (EDR+identity), matches prior TTPs, verdict + **confidence score**; Tier 1–3 depth.
5. **Response/remediation:** incident-scoped plan (isolate host, disable credential); executes across EDR/identity/ITSM; reviewable before run.
- Plus **Ask Conifers** (natural-language assistant for querying investigations/reports).

## 3. Fabric
- Sits on top of existing SIEM/EDR/identity/cloud/network/email. A **semantic layer** records where data lives, how it's structured, how to query it. Agent outputs become other agents' inputs (intel -> hunts -> detections -> investigations -> response -> back).
- **Data stays in place:** no lake, no migration; agents query live sources through the semantic layer. "Telemetry pipeline" mentioned in press but internals unspecified.
- **Learning:** outcomes and analyst feedback written back; institutional knowledge embedded; a **quality agent** reviews every investigation and validates against a ground-truth dataset to detect drift.
- **Evidence chain per conclusion:** queries run, data touched, hypotheses considered, timestamped event chain, entity map, blast radius, telemetry gaps + fixes.
- **Staged autonomy per scope:** human-in-the-loop -> on-the-loop -> autonomous.
- **Deployment:** SaaS or bring-your-own-cloud (customer Azure tenant), regional residency; onboarding 2–4 hours claim; multi-tenant for MSSPs.
- Claims: 87% investigation time reduction, 99%+ accuracy, 100% SOC coverage (vendor, no methodology).

## 4. NOT publicly documented
Models, semantic layer schema, learning mechanics, pipeline, API/MCP, pricing, drift-test dataset details.

## 5. Open-source build map
| Conifers piece | OSS option |
|---|---|
| Semantic layer | data-source catalog (YAML): systems, entity types, field maps, query templates; Cube/DataHub-like metadata |
| Agent fabric | shared event bus + typed artifacts (intel item, hypothesis, detection, investigation, action) in Postgres; each agent subscribes/publishes |
| TTP coverage heatmap | ATT&CK Navigator JSON + detection-to-technique mapping |
| Detection health classification | rule telemetry (fire counts, last-fire, error rates) -> healthy/silent/noisy/broken |
| Sandbox testing of rule fixes | replay against historical data (DuckDB/Parquet) before deploy |
| Quality/drift agent | replay labeled cases (golden set); compare verdicts; alert on regression |
| Staged autonomy | per-scope autonomy level config + approval gates |
| BYOC | Helm chart/Terraform for customer cloud |
Study: ATT&CK Navigator, Sigma, Detection Skills spec, OCSF, Tracecat.

## 6. Clean-room boundaries
Public/press sources only. No Torq confidential info; check exit paperwork + lawyer. Don't reuse Conifers/CognitiveSOC names. Metrics are vendor claims.

## Sources
conifers.ai, /ai-soc-agents/; PRNewswire funding release, Dallas Innovates, Maginative, Pulse2, IT Brief (May 2026 platform launch), startupim.



=====================================================================
## DOCUMENT: intezer-teardown.md
=====================================================================

# Intezer — Teardown (Forensic AI SOC)

Public-source teardown for the open-source build. Vendor claims are marked as claims. Gaps are listed explicitly.

## 1. Mental model
Intezer is **not** a general SOAR or a "chat over alerts" tool. It is an **alert-triage engine whose moat is forensics**: for every alert it pulls the actual artifacts (files, processes, command lines, memory) and analyzes them with deterministic tooling, then uses LLMs/ML to combine the results into one verdict.
- Positioning: "forensic-first" — deterministic analysis plus *strategic* LLM use. Pitch: AI SOC tools that only summarize and pull context vs. ones that actually investigate.
- Sits **beside** EDR/SIEM/SOAR as a forensic layer. Not a replacement for them.
- Claims (vendor): 100% of alerts investigated, <2% escalated, verdicts in under ~1–2 minutes, 98%+ accuracy, 150+ customers.
- Pricing is **endpoint-based, no volume fees** (vendor statement) — interesting because it decouples cost from alert count.

## 2. How it works (pipeline)
Their own 2023 walkthrough calls it "five-stage" but lists six: **Monitor → Collect Evidence → Investigate → Triage → Respond → Report**. Newer pages use Monitor / Extract / Investigate / Triage / Remediate-Escalate.

1. **Monitor** — connect via API key or plugin; ingestion within the hour, 24/7. Sources: EDR (CrowdStrike, SentinelOne, Defender), SIEM (Splunk, Sumo, Sentinel, Elastic), phishing abuse inboxes (O365, Google Workspace, Proofpoint, Sublime rules), SOAR (Tines, XSOAR, Splunk SOAR, Chronicle SOAR).
2. **Collect evidence** — from the alert tool's API (IPs, URLs, text) and the endpoint tool's API (files, processes, parent/child, command lines, memory images, user feedback). Dedup + edge-case handling claimed, no detail.
3. **Investigate** — *per-artifact* verdict (malicious / trusted / other) + classification (malware family, threat actor, or software vendor for trusted). Engines named: genetic (code-reuse) analysis, sandboxing, static analysis, OSINT, memory analysis, reverse engineering, proprietary ML, LLMs.
4. **Triage** — AI combines all artifact verdicts into one alert verdict + risk level + next steps. Escalation = Intezer's algorithm + customer policies + context from the source tool. Benign alerts are auto-resolved **in the source tool**.
5. **Respond** — escalate by email/webhook/SOAR/ServiceNow; for confirmed threats, give assessment, detection content, hunting rules. Can remotely run its **memory scanner** on suspicious endpoints *through the EDR* and triage additional endpoints. Auto-applying IOCs/hunting rules to tools was described as roadmap.
6. **Report** — weekly reports (threats, actions, stats, tuning suggestions), via UI, source tool, or API.

### Where AI is used (their list)
Escalation decision; verdict calculation per artifact; threat classification + family attribution (with genetic analysis); **deciding when to collect more evidence** (e.g., deep endpoint forensics); text evidence analysis (command lines, email bodies/HTML); script analysis (PowerShell, macros, Python); phishing email analysis. Model-to-task mapping is not published. They say they use **private instances of commercial LLMs** plus proprietary models.

### Feedback loop (claims)
Customers can challenge a verdict; feedback tunes triage logic and detection rules; "organizational memory" builds from analyst interactions. Mechanism not published.

### Workflows (newer)
"Intezer Workflows": plain-language automations that fire on the **verdict**, not the raw alert ("replace your SOAR"). Public page has almost no detail on triggers/actions.

## 3. Key architecture ideas worth stealing
- **Artifact-first, not alert-first**: break each alert into artifacts, judge each artifact independently, then aggregate to alert verdict. This is the cleanest decomposition in the set.
- **Deterministic tools do the judging, LLM does the orchestration/explanation**: reduces cost, hallucination, and makes verdicts auditable ("transparent reasoning").
- **Agent decides when to escalate evidence collection** (cheap triage first, expensive memory forensics only when needed). Cost-aware investigation.
- **Write verdict back to the source tool** (auto-close in EDR/SIEM) — no separate queue for analysts to live in.
- **Remote forensics via EDR's own response channel** (run a scanner through the EDR agent) — no new agent on endpoints.
- **Verdict-triggered response** rather than alert-triggered playbooks.

## 4. NOT publicly documented (gaps)
- Deployment model (SaaS vs on-prem vs hybrid); data residency; retention.
- What the memory scanner actually inspects and how it is delivered through each EDR.
- How the genetic-analysis database is built, sized, and updated (the real moat).
- Model choices, prompts, evaluation methodology behind "98% accuracy."
- Escalation thresholds, risk scale, policy language.
- How feedback/"organizational memory" changes future verdicts.
- Workflow builder internals. Developer docs live at analyze.intezer.com (not read; likely gated).
- Whether claims such as "<2% escalated" are measured on all customers or a subset.

## 5. Open-source build map
| Piece | What Intezer does | OSS option / approach |
|---|---|---|
| Alert intake | API pulls from EDR/SIEM/phishing inbox | Pull workers per vendor; reuse XSOAR MIT integrations as reference; OCSF/ECS-style normalized alert object |
| Artifact extraction | Files, procs, cmdlines, URLs, IPs, memory images | EDR response APIs (live response/RTR-style) + per-vendor extractor plugins |
| Code-reuse / "genetic" analysis | Proprietary patented code genome DB | YARA, capa (capability detection), ssdeep/TLSH fuzzy hashes, Ghidra/BinDiff/Diaphora function matching; build a reuse DB from open malware corpora + goodware sets. **Hardest piece; expect years of corpus work** |
| Memory forensics | Remote memory scanner via EDR | Volatility 3, Velociraptor (live collection + VQL), osquery |
| Sandbox | Detonation | CAPEv2 / Cuckoo-derived, Any.Run-like OSS alternatives |
| Static/script analysis | AI + static | oletools, pefile, LIEF, PowerShell deobfuscators + LLM for summarization |
| Threat intel | OSINT + built-in | MISP, OpenCTI, abuse.ch feeds, VirusTotal API (user-supplied key) |
| Verdict aggregation | ML + LLM + policy | Rule/score engine first (deterministic), LLM for explanation and for "need more evidence?" decision; policy in OPA/Cedar |
| Orchestration | Internal | Temporal workflow per alert; each artifact analysis as an activity |
| Verdict write-back | Auto-resolve in source tool | Connector `close_alert`/`add_comment` actions, gated by autonomy level |
| Reporting | Weekly report | Scheduled job + templated markdown/PDF |
| Feedback loop | Challenge verdict → tuning | Store analyst overrides as labeled examples; use as eval set + few-shot memory (pgvector) |

## 6. Where an open version could be *better*
- **Transparent eval set**: publish accuracy against a labeled public corpus. Vendor accuracy numbers are unverifiable.
- **Pluggable analyzers** (any engine as a container with a JSON contract) instead of one closed engine set.
- **Self-hostable / BYO LLM**: Intezer states private LLM instances but does not publish a self-hosted option.
- **Cost-aware planner** as a first-class, inspectable component (evidence-escalation policy as config).

## 7. Clean-room boundaries
- Everything above is from public marketing and blog pages; no product use, no private docs, no customer data.
- Do **not** reuse Intezer's code-genome data, analyzer outputs, or any scraped reports. Build corpora from lawfully obtainable open sources.
- Patent note: they describe genetic analysis as patented. Design your reuse-detection from published academic/open techniques (function-level similarity, fuzzy hashing, capability extraction) and have counsel review before shipping anything resembling the patented method.
- Don't use the Intezer name or marks.

## Sources
- https://intezer.com/blog/how-intezer-works (2023 walkthrough)
- https://intezer.com/blog/artificial-intelligence-powered-autonomous-soc (AI framework)
- https://intezer.com/use-cases/soar-workflows
- https://intezer.com/use-cases/endpoint-triage , /cloud-triage , /siem-triage
- https://intezer.com/tj-product-lp/ (Forensic AI SOC product page)
- https://intezer.com/?p=47796 (Forensic AI FAQ and claims)
- https://intezer.com/mdr-soc-lp/
- Gartner Peer Insights listing for Intezer AI SOC (updated June 2026)



=====================================================================
## DOCUMENT: anvilogic-teardown.md
=====================================================================

# Anvilogic — Teardown (Agentic SecOps / Detection Engineering on SIEM + Data Lake)

Public-source teardown for the open-source build. Vendor claims are marked. Gaps are listed.

## 1. Mental model
Anvilogic started (2019) as a **detection-engineering platform on top of Splunk/Azure**, then moved to **decoupling detection and triage from storage** (SIEM *and* data lakes: Snowflake, Databricks, Azure, Splunk), and now brands itself an **"AI Operating System" / Agentic SecOps platform**: onboarding, search, detection, hunting, triage, investigation as agents and "Blueprints."
- Core thesis: **"Without strong detection engineering, AI becomes noise."** AI is built on a detection-engineering foundation (schemas, deployed rules, normalized fields), not on generic LLM context.
- "No rip-and-replace. No SIEM required." Runs standalone on a data lake, or alongside Splunk.
- Pricing: AI work is **metered in credits** across Blueprints, the Triage Agent, AI Chat, and the MCP server.

## 2. How it works

### a) Enterprise Security Graph (the core asset)
Per their webinar write-up: one graph of enterprise-specific state, built by extracting, linking, enriching entities against a common data model. Node categories (five):
1. Data feeds
2. Events + normalization-as-code
3. Detections
4. Alerts
5. Allowlists / exclusions
Runs on the customer's platform (Snowflake, Databricks, etc.). Every detection links to its TTPs, threat actors, exploit tools, data feeds, normalization logic, and enrichment sources (identity, asset).

### b) Data onboarding + classification
- ML/AI classifies **every data feed** by detection domain (endpoint, network, auth) using **MITRE Data Sources / Data Categories**. E.g., a Windows event feed maps to Process/Command/File/Registry depending on event code.
- Prioritizes feeds that most improve detection maturity.
- **Normalize on read** (query time) so existing rules run without re-coding; normalize-on-ingest also available via integrations/pipeline.
- **Normalization-as-code** covers hundreds of event types: regex field extraction, renaming, coalescing into a CIM-style model. Example: Okta, Entra, Auth0, CrowdStrike auth logs → one model → one detection runs across all.
- The normalization corpus is intended as training/grounding material for agents that generate new normalization code.

### c) Detection engineering
- **Armory**: curated detection library (vendor claims: 2,400–3,500+ detections). Built by the Forge purple team. Mapped to MITRE ATT&CK. Multi-language (SPL, SQL, KQL).
- **Threat Identifiers** (atomic detections) → composed into **Threat Scenarios** (sequenced/correlated detections, no-code builder; underlying code viewable).
- **Detection recommender**: uses data classification + threat prioritization + attack-surface model (platforms, threat actors, TTPs) to deploy **only rules that match your data and threat profile**.
- Detection-as-code, cross-platform translation (third-party listings say 65+ SIEM/EDR/XDR targets — treat as unverified).
- **Maturity scoring** vs. your prioritized threats; "Define your company's threat profile" is a literal onboarding step.

### d) Tuning + prioritization
- AI finds noisy rules per environment; **Tuning Insight** generates **allowlists** (suppress benign behavior) and **exclusions** (modify rule logic); some exclusions **expire**.
- Contextual indicators across alerts used to rank which alerts need investigation first.

### e) Triage / investigation agents
- **Triage Analyzer** builds an **"alert graph object"** from normalized alerts (hosts, users, IPs, apps, enriched IoCs) and writes the attack narrative.
- Agent loop: natural-language query (from analyst or another agent) → LLM planning → RAG over the graph (**embeddings + keyword hybrid**) → tool calls for live facts (is this host a jump box? is this user privileged? IP history?) → other agents.
- **Customers add tools via MCP.** Anvilogic also exposes its own **MCP server**.
- Agents named as released: threat intel, triage analysis, detection engineering.

### f) Blueprints (workflow layer)
Turn a team's runbook into AI workflows: lifecycle **Build → Orchestrate → Approve → Scale**. Each step becomes an AI-automated action; **approval gates built in**; scheduled triggers (recurring onboarding, coverage checks, hunts); shareable across teams; "update once, everyone runs latest." Credit monitoring with **daily budgets**. Orchestrates native platform capabilities + customer MCP connectors.

### g) Deployment (from public docs index)
Reference architectures for: Splunk (cloud/on-prem via **Anvilogic App for Splunk**, custom indexes, `avl_admin` role, HEC token), Azure (Data Explorer, Log Analytics, Fabric; Lighthouse cross-tenant search), Snowflake (FluentBit/Fluentd feeders), Databricks, and hybrids (Splunk+Snowflake, Splunk+Azure). Free-trial docs walk through onboarding, Armory exploration, scenario builder.

## 3. Key architecture ideas worth stealing
- **Graph of data feeds → events → detections → alerts → exclusions** as the shared substrate for every agent. Detection and triage reason over the same objects.
- **Normalize on read** + normalization-as-code: no re-ingest, rules portable across sources.
- **Data-source classification via MITRE Data Sources** to recommend detections that can actually run.
- **Allowlist/exclusion objects with expiry** as first-class tuning artifacts (reviewable, reversible).
- **Credit metering + daily budget** as a built-in guardrail for agent spend.
- **Decoupled compute**: detection engine runs where data lives; push queries down, pull results up.
- **Runbook → Blueprint**: capture the human process as the workflow, with approvals as steps.

## 4. NOT publicly documented (gaps)
- Query-pushdown engine details (how a scenario compiles to SPL vs SQL vs KQL; how sequencing/correlation runs across platforms).
- The model(s) used; fine-tuning status (they say "exploring"); eval methodology.
- Blueprint authoring UI, component list, permission model, audit/execution history.
- Detection-as-code file schema in the product (the public Armory repo gives only a partial view).
- Normalization-as-code syntax; CIM mapping rules.
- Full API surface (public docs index shows no dedicated API/detection-as-code/Monte pages; Monte/Copilot appears in release notes only).
- Several numbers conflict between pages (Armory size 2,400 vs 3,500+; "15K saved" hours stat unlabeled). Treat as marketing.

## 5. Open-source build map
| Piece | What Anvilogic does | OSS option / approach |
|---|---|---|
| Data platform | Runs on Snowflake/Databricks/Splunk/Azure | Trino + Iceberg/Delta on S3, ClickHouse, DuckDB, Quickwit; adapters per backend |
| Normalization | Normalize on read + as-code | OCSF as target; Vector (VRL) / Benthos for ingest-side; query-time views (dbt-style SQL views or Trino views) |
| Feed classification | ML maps feeds to MITRE data sources | LLM + sampled events → classify against MITRE Data Sources / OCSF classes; human review step |
| Detection format | YAML detections w/ macros, MITRE metadata | **Sigma** (SigmaHQ) as base + pySigma backends (Splunk, Sentinel/KQL, Elastic, SQL via extensions); add your own sequencing layer |
| Scenarios / correlation | Threat Scenario sequencing | Sigma correlation rules (supported in Sigma spec) + SQL window functions / MATCH_RECOGNIZE-style patterns |
| Detection library | Armory (curated by purple team) | SigmaHQ rules, Elastic detection-rules (check license), Splunk Security Content (Apache-2.0) |
| Recommender | Data class + threat profile → rules | Rule-to-required-fields index; filter by available OCSF fields + threat profile tags |
| Security graph | Proprietary graph on lake | Postgres (relational + pgvector) first; Kuzu/Neo4j if graph traversal becomes the bottleneck |
| Tuning | Tuning Insight allowlists/exclusions w/ expiry | Exclusion objects (query predicate + TTL + author + approval); LLM proposes, human approves |
| Triage agent | Alert graph object + RAG + tools | LangGraph/own loop; hybrid retrieval (pgvector + Postgres FTS); MCP tools for environment questions |
| Workflows | Blueprints w/ approvals | Temporal workflows with signal-based approval steps; steps defined in YAML/markdown |
| Budget guardrails | Credits + daily caps | LiteLLM budgets per tenant/workflow |
| Extensibility | MCP connectors + MCP server | Same; ship an MCP server day one |

## 6. Where an open version could be *better*
- **Open detection format with portable correlation** (Sigma + correlation + tests) rather than a proprietary scenario builder.
- **Published normalization rules** (OCSF mappings as community content) — Anvilogic keeps theirs internal.
- **Explainable recommender**: show exactly which required fields/feeds made a rule eligible or ineligible.
- **Detection test harness** in CI (replay attack data, assert fires) as a first-class feature.

## 7. Clean-room boundaries — **license warning**
- The public **Forge Armory repo is GPL-3.0**. Copying or adapting those detections into a permissively licensed project would force GPL obligations. Either keep that content out, or knowingly license accordingly. Safer: build on SigmaHQ (Detection Rule License) and your own rules.
- Everything here comes from public marketing, webinar text, public docs index, and the open GitHub README. No trial account, no private docs (note: Snowflake docs are explicitly gated).
- Don't reuse the Armory name, "Threat Identifier/Threat Scenario" branding, or Monte/Blueprints marks.

## Sources
- https://anvilogic.com/ (platform positioning, timeline)
- https://www.anvilogic.com/learn/the-anvilogic-approach-to-the-agentic-ai-soc (graph, classification, normalization, tuning, agents)
- https://anvilogic.com/blueprints
- https://www.anvilogic.com/detection-engineering
- https://www.anvilogic.com/unify , /solution-guide-unify , /solution-guide-detect
- https://public-docs.anvilogic.com/llms.txt (docs index) and /anvilogic-free-trial pages (Armory, scenario builder)
- https://github.com/anvilogic-forge/armory (YAML detections, GPL-3.0)
- https://medium.com/snowflake/fortune-500-financial-company-improves-data-onboarding-and-threat-detection-with-anvilogic-d8577eebf3c
- AWS Marketplace listing; PeerSpot reviews; cybersectools.com listing (third-party, lower confidence)



=====================================================================
## DOCUMENT: cortex-teardown.md
=====================================================================

# Palo Alto Cortex (XSOAR → AgentiX, and XSIAM) — Teardown

Cortex is the **incumbent**. It matters most because (a) XSOAR defined what "SOAR" means, (b) its content repo is **MIT-licensed and public**, and (c) XSIAM/AgentiX show where a big vendor is taking SOAR + SIEM + agents. Vendor claims are marked; gaps listed.

## 1. Mental model
Three layers, three eras:
1. **XSOAR** (ex-Demisto): playbook-driven SOAR + case management + threat-intel management. Content lives in **packs**.
2. **XSIAM**: SIEM + XDR + SOAR + ASM + TIM on one data lake (**Cortex Extended Data Lake, XDL**) with XQL and a normalized model (XDM).
3. **AgentiX** (Oct 2025): "next generation of XSOAR." Agents embedded in XSIAM, XDR, Cortex Cloud (standalone planned 2026). Plus the **Cortex Agentic Assistant** and an **MCP server**.

## 2. XSOAR — how it works

### Core objects
- **Incidents**: created by integrations (fetch), mail, SIEM alerts, CSV, API. Types + custom fields. Lifecycle: integration creates → playbook enriches → rules/scripts decide investigate or close.
- **Playbooks**: YAML in the **COPS** format. Task types: *standard* (manual or automated; automated runs a script/integration command), *conditional* (branching, can host a one-question survey), *data collection* (external survey, answers into context/custom fields), *section headers* (grouping only). Sub-playbooks are reusable; updating one propagates everywhere (per WWT). Inputs/outputs can map straight to incident fields.
- **Context data**: each incident/playbook has a **JSON context** that stores the output of every command/script. Tasks read/write it.
- **War Room**: chronological journal of every action, artifact, comment; run commands/playbooks from it. **Playground** = non-production sandbox for testing commands.
- **Commands**: `/system` commands and `!external` commands (e.g., `!ip`).
- **Scripts**: Python or JavaScript, access platform APIs, used in tasks and War Room.
- **Integrations**: commands per product (BYOI supported). **Integration instance** = configured connection; multiple instances (e.g., per tenant for MSSPs). Types include fetch (ingest alerts), command, feed, bidirectional.
- **Engines**: proxy on a remote machine → run integrations/scripts that need on-prem access, EDL export service, load-balance command execution. (Same shape as Torq/Tines/Blink runners.)
- **Indicators**: types defined by regex; per-type formatting, enhancement, reputation scripts; verdicts; "hits" for malicious indicators seen in your network. **DBot** = the automated analyzer label.
- **Jobs**: scheduled/feed-triggered runs. **Dashboards/reports/widgets**.
- **Content packs / Marketplace**: packs bundle integrations, scripts, playbooks, widgets, classifiers, layouts; free to all customers; dependent packs auto-update; content repository syncs dev ↔ prod via a private repo. Scale (varies by source): 700+ packs; 900–1,100+ integrations.
- **Multi-tenant / MSSP** architecture is first-class (tenants, per-tenant integration instances).

### Developer model (public)
- Repo **github.com/demisto/content**: **MIT license**, ~46K commits. Top-level: `Packs`, `Tests`, `TestPlaybooks`, `TestData`, `Templates`, `Documentation`, `contribution`, etc. Integrations/scripts in Python or JS, run in **Docker**; reports in JSON; playbooks YAML. Tooling: **demisto-sdk** (e.g., `generate-docs` from the integration YAML), Poetry/Ruff/mypy.
- Pack docs include `pack_metadata.json`, READMEs generated from YAML.

## 3. XSIAM — how it works
- **XDL** = single source of truth: endpoint (XDR agents forward directly), network/SASE (Strata Logging Service), cloud/CI-CD, identity (Cloud Identity Engine syncing AD/Entra/Okta/Google), ASM exposures, plus open ecosystem via **HTTP Log Collector** or **Broker VM** applets (Syslog, DB, CSV, Kafka, FTP). Broker VM = on-prem gateway/proxy, supports restricted/air-gapped networks.
- **Two-stage normalization**:
  - **Parsing Rules** (ingest-time, **XQLp**): transform raw logs, drop unneeded data to cut storage.
  - **Data Model Rules** (query-time, **XQLm**): map vendor datasets (e.g., `vendor_product_raw`) to **XDM** fields — a logical *view* applied via the `datamodel` command. Reusable `[RULE: ...]` blocks and `[MODEL: dataset=...]` sections. AI-generated DMRs exist (preview) with **mandatory human approval** before activation.
- **XQL**: the query language across everything; natural-language-to-XQL added (XSIAM 3.4, Feb 2026, per third-party summary).
- **XDL 2.0 (Feb 2026)**: cost-efficient lake tier for long retention; **Federated Search** across AWS/GCP/Azure (XSIAM 3.3, Nov 2025). Vendor claim: 17PB/day telemetry scale, 1,100+ integrations.
- **Cortex Agentic Assistant**: agents that plan/reason/investigate (cloud identity theft, container breaches). **Resolution Center** in a unified case workspace (3.4).
- Broader claim: "SIEM + SOAR + XDR + ASM + TIM" replacing legacy SIEM.

## 4. AgentiX — how it works (public)
- Positioned as **next-gen XSOAR**: build, deploy, govern an agent workforce.
- **Agentic workflows**: an **AI prompt builder embeds dynamic AI tasks inside deterministic playbooks** — hybrid, not replace.
- Prebuilt agents (e.g., Threat Intelligence Agent) + no-code **GenAI agent builder**; **1,000–1,100+ prebuilt integrations** and **native MCP** (assign external MCP servers' tools to agents; Cortex MCP Server exposes Cortex data to your own LLM).
- **Governance**: agents bound by the **same roles/permissions as analysts**; human-in-the-loop approvals; "you decide when the agent acts, is supervised, or is autonomous"; full traceability; zero-training policy on customer data/prompts.
- **Case Investigation Agent**: persona-based agent embedded in the investigation UI with visible logic (the "no black box" pitch).
- Adoption claims: "over 1,000 Cortex customers enabled AgentiX" (page) vs "over 200 XSIAM customers" (early-access page) — conflicting/time-dependent; treat as marketing.

## 5. Key architecture ideas worth stealing
- **Packs as the unit of distribution** (integration + scripts + playbooks + layouts + classifiers + docs) with dependency auto-update. This is why XSOAR has the biggest ecosystem.
- **JSON context bag + War Room journal**: every step's output is stored and every action is on an auditable timeline.
- **Indicator model** (regex types + reputation scripts + verdicts) as a first-class entity, not just strings in a case.
- **Engines** for on-prem reach; **Broker VM** for air-gapped ingestion.
- **Ingest-time parse (drop/shape) vs query-time model (normalize)** — two separate rule types with a simulate view and mandatory approval for AI-generated rules.
- **Hybrid deterministic + AI tasks** in one workflow, with agents inheriting analyst RBAC.
- **MCP both ways** (consume tools, expose data).
- **Playground** for safe command testing; **docs generated from YAML** via SDK.

## 6. NOT publicly documented (gaps)
- XSOAR 8 internals: how the engine schedules tasks, storage, scaling (a third-party blog claims a distributed design with a routing layer and playbook runner; treat as unverified).
- Playbook YAML field-level schema and sub-playbook/loop/polling semantics (the fetched overview page didn't cover them; they are in the playbook design guide and the repo).
- Integration YAML schema and the `demisto` Python API details (not on the pages fetched; read the repo directly).
- AgentiX agent runtime: planning algorithm, model choices, prompt-builder internals, guardrail implementation, how agent actions are logged.
- XSIAM backend storage/query engine, XQL execution internals, detection (BIOC/correlation) internals.
- Real pricing; real adoption numbers.
- Some source pages were Palo Alto docs with an "ask" query endpoint that I did not use.

## 7. Open-source build map
| Piece | What Cortex does | OSS option / approach |
|---|---|---|
| Integration catalog | 1,000+ integrations, MIT repo | **Study and port from demisto/content (MIT, keep notices)**: YAML manifest + Python + Docker image; reimplement as MCP servers/pull-worker plugins |
| Playbook format | YAML (COPS), task types, sub-playbooks | Your own YAML/JSON DSL compiled to Temporal workflows; same task taxonomy (standard/conditional/data-collection/section/sub-workflow) |
| Context + War Room | JSON context + journal | Per-case JSONB context + append-only event log table (audit trail); UI timeline |
| Indicators / TIM | Types, reputation, verdicts, EDL export | OpenCTI/MISP integration; STIX 2.1 model; reputation scripts as plugins; export to firewall blocklists |
| Engines | On-prem proxy | Outbound-only pull workers (Temporal workers / NATS consumers) |
| Packs/Marketplace | Bundles w/ deps | OCI artifacts or git-based packs with `pack.yaml`, semver, dependency resolution, signing |
| MSSP multi-tenancy | Tenants + instances | Tenant ID on every table + per-tenant secrets path in Vault; Postgres RLS |
| SDK + docs | demisto-sdk (generate-docs, lint, validate) | CLI that validates pack/integration schemas, generates README from manifest, runs unit tests in container |
| Data lake | XDL + XQL + XDM | ClickHouse or Trino+Iceberg; OCSF as XDM analog; a small query DSL or SQL |
| Parse vs model rules | XQLp ingest / XQLm query | Vector/VRL or Benthos at ingest; SQL views at query time; "simulate" tab on sample logs |
| AI-generated mapping rules | Preview, human approves | LLM proposes OCSF mapping; diff + approve + test on sample logs |
| Broker VM | On-prem collector | Vector/OpenTelemetry Collector + Kafka-compatible gateway (Redpanda), air-gap-friendly |
| Hybrid AI tasks | Prompt builder in playbooks | "LLM task" node type with schema-constrained output + budget + approval policy |
| Agent permissions | Inherit analyst RBAC | Agent identity = service account with scoped roles; OPA/Cedar for per-action policy |
| MCP | Consume + expose | Same; ship MCP server first |

## 8. Where an open version could be *better*
- **Hybrid by design from day one**: deterministic workflow nodes + typed LLM nodes, instead of a legacy engine with agents added on.
- **Pack ecosystem with signing + CI that actually runs integration tests** (XSOAR needs vendor accounts to test; build mocks/recorded fixtures into the SDK).
- **Single-binary / small-footprint deploy** vs XSOAR/XSIAM weight; self-host in one Docker Compose.
- **Open data model** (OCSF) instead of proprietary XDM, with community mappings.

## 9. Clean-room boundaries
- **Reusable with attribution**: demisto/content is **MIT**. You may study and adapt integration/playbook content, keeping the license notice. Check each pack's own metadata/licenses before bulk-copying (third-party contributions and product-specific assets may differ).
- **Not reusable**: XSOAR/XSIAM/AgentiX product code, closed docs, UI assets, trademarks (Cortex, XSOAR, XSIAM, AgentiX, Demisto, XQL names/marks). Don't clone the XQL language verbatim; design your own query layer.
- Everything above comes from public docs, GitHub, press releases, and community posts. No product access.

## Sources
- XSOAR concepts: https://cortex-docs.paloaltonetworks.com/r/Cortex-XSOAR/8.13/Cortex-XSOAR-On-prem-Documentation/Cortex-XSOAR-concepts ; https://xsoar.pan.dev/docs/concepts/concepts
- Playbook overview: https://xsoar.pan.dev/docs/playbooks/playbooks-overview ; WWT playbook concepts: https://www.wwt.com/blog/the-journey-of-a-cortex-xsoar-playbook-theory-and-concepts
- Content packs: https://cortex-docs.paloaltonetworks.com/cortex-xsoar-8-saas/configure-cortex-xsoar/marketplace/content-packs
- Repo: https://github.com/demisto/content (MIT)
- Integration docs tooling: https://xsoar.pan.dev/docs/integrations/integration-docs
- XSIAM architecture: https://cortex-docs.paloaltonetworks.com/cortex-xsiam/learn-about-cortex-xsiam/get-started-cortex-xsiam/cortex-xsiam-architecture
- Parsing / Data Model Rules: https://cortex-docs.paloaltonetworks.com/cortex-xsiam/configure-cortex-xsiam/data-management/parsing-rules ; .../data-model-rules/data-model-rules-file-structure-and-syntax ; .../generate-data-model-rules-with-ai-preview
- XDL 2.0 / agentic SOC blog (Feb 2026): https://paloaltonetworks.com/blog/2026/02/soc-agentic-next-evolution-cortex
- AgentiX: https://www.paloaltonetworks.com/cortex/agentix ; press release (Oct 28, 2025); PANW community posts "Architecting Autonomous SecOps: Cortex AgentiX" and "Beyond Playbooks: Case Investigation Agent"
- Third-party summary (lower confidence): securityscientist.net XSOAR Q&A; LLMpedia entry; a non-official showcase page for XSIAM 3.3/3.4 release lists
