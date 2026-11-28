# Capability matrix - SANTO vs the SOAR / AI-SOC field

Accessed 2026-10-26 from public vendor pages and docs. Rules: every cell cites a source in the table below it, or says
**UNVERIFIED** (we did not find a primary source; this is NOT a claim the vendor lacks it). Vendor marketing numbers are
quoted as claims, not measured. Re-verify before quoting externally; vendors ship weekly.

SANTO column (updated 2026-11-27 from this repository; the vendor columns were NOT re-read then): **have** (built + tested here; not a claim of use by outside users), **partial**, **missing**, **BEYOND** (built, and goes past what the pages we read document; silence there does not show a vendor lacks it).

## Matrix

| # | Capability | Torq | Tines | Swimlane Turbine | 7AI | Prophet Security | Cortex XSOAR / AgentiX | Splunk SOAR | **SANTO** |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Workflow builder | Visual builder + AI Workflow Builder [T1][T2] | Storyboard visual builder [N1] | Turbine Canvas low-code, "human-readable components" [S1][S2] | No builder marketed; "Skills" teach agents [V1] | No builder marketed; agent plans investigations [P1] | YAML playbooks + visual editor [X1] | Visual Playbook Editor [K1][K2] | **have**: declarative JSON with a validator, plus a visual builder in the console (canvas, inspector, field picker from the learned shape). Tested by this project's own browser run, not by outside users |
| 2 | Triggers | Webhook, schedule, email, on-demand [T3][T4][T5] | Webhook/email/schedule UNVERIFIED in a primary page fetched | UNVERIFIED | Alert ingestion from "every source" [V1] | SIEM/EDR alert ingestion [P1] | Integrations fetch incidents; jobs (time/feed) [X1] | Containers ingested from apps [K3] | **have**: universal listener (5 auth schemes, replay window on the schemes that sign a timestamp, idempotency, any content type, learned shapes), cron schedule triggers, poll sources, hook forms. Raw mail posted to a hook is parsed; there is no SMTP listener, so email as a trigger is **partial** |
| 3 | Integration catalog | "300+ integrations, 4,000+ actions" (claim) [T2] | Integration library [N1]; count UNVERIFIED | Marketplace of connectors [S3][S2] | Endpoint, identity, cloud, email, network, TI; count not disclosed [V1] | "200+ out-of-the-box integrations" (claim) [P1] | "850+ product integrations" (claim) [X2][X3] | "300+ tools, 2,800+ actions" (claim) [K1] | **partial**: 52 declarative packs in 14 categories, tested against local fake servers, all `verified: false` (`packs/`). Hundreds fewer than the leaders' catalogs |
| 4 | Case management | Integrated case management [T6] | Cases + Records [N2][N3] | Case management solutions in Turbine Library [S2] | Tracks investigations to conclusion [V1] | Groups investigations into incidents [P1] | Incidents + War Room; Case Management pack [X1][X4] | Cases + workbooks [K1][K3] | **have**: timeline, assignment, status, SLA timers, comments, evidence, links and merge (`server/store/cases.test.ts`) |
| 5 | AI agents / AI SOC analyst | HyperAgents, Socrates orchestrator [T6][T7] | AI Agent actions, Workbench copilot [N1] | Hero AI agents, AI SOC deep agents [S4][S5] | Swarming agents: triage, investigate, respond, hunt [V1][V2] | AI SOC Analyst on 100% of alerts; Threat Hunter; Detection Engineer [P1] | Cortex AgentiX ("next generation of XSOAR") [X5] | "Agentic operations" (platform-level) [K1] | **partial**: bounded `agent` step (declared tools, step, token and budget caps; actions are only proposed) and an offline rules analyst used when no model is configured. Output is untrusted and taint-tracked. No measurement with a real model is quoted here |
| 6 | Approvals / human tasks | Human-in/on-the-loop "a dial, not a switch" [T6] | Pages (forms for end users) [N4] | UNVERIFIED | "Humans on the loop", guided or automatic [V1] | "Only takes actions you've approved"; actions previewed [P1] | UNVERIFIED in pages fetched | Prompts to teams outside the SOC [K1] | **BEYOND**: approval step + engine-enforced rule that AI-tainted data cannot reach an http action without a LATER human approval (tests/e2e.test.ts). Typed forms and end-user `ask` pages: **have** (PAR-6/PAR-9; template `impossible-travel-ask`, proof `templates/gallery.test.ts`) |
| 7 | Templates / library | "Dozens of OOTB agentic personas" [T6] | Story library, one-click import [N5] | Turbine Library end-to-end solutions [S2] | UNVERIFIED | UNVERIFIED | Marketplace content packs [X2] | UNVERIFIED | **have**: 81 templates in 12 categories, each with a guided lab, an ATT&CK mapping (55 techniques, `ATTACK_COVERAGE.md`) and synthetic fixtures run end to end in `npm test` (`templates/`); install saves them disabled with a checklist |
| 8 | Scheduling | Schedule trigger [T4] | UNVERIFIED | UNVERIFIED | n/a (always-on service) | n/a (always-on service) | Jobs [X1] | UNVERIFIED | **have**: cron schedule triggers and poll sources (`server/engine/scheduler.test.ts`, `server/hooks/sources.test.ts`) |
| 9 | Data tables / lists | UNVERIFIED | Records (structured, queryable) [N3] | Application records [S2] | UNVERIFIED | UNVERIFIED | Lists UNVERIFIED in page fetched | Custom lists [K4] | **have** (small): tables, lookups and watchlists; taint survives storage (`server/store/tables.test.ts`) |
| 10 | RBAC / SSO / multi-tenancy | RBAC with granular agent permissions [T6]; MSSP UNVERIFIED | SSO (SAML/OIDC), SCIM, tenants [N6][N7] | Workspaces, admin panel [S2]; MSSP pricing datasheet [S6] | UNVERIFIED | UNVERIFIED | UNVERIFIED in page fetched | UNVERIFIED | **partial**: local users with four roles and scoped API tokens; one app instance per tenant (hot provisioning and process-wide limits are open, `docs/security/TENANCY.md`). No single sign-on |
| 11 | Audit | Audit logs for create/update/delete, API export [T8] | Audit logs, 2-year retention, S3 export [N7] | Audit logging [S2] | Agents show steps taken [V1] | "Every question asked, every query run ... documented" [P1] | UNVERIFIED in page fetched | UNVERIFIED | **BEYOND**: hash-chained audit of runs, steps and decisions, a signed export and an offline verifier (`server/security/auditexport.test.ts`, `verifier/`) |
| 12 | Reporting / metrics | UNVERIFIED | Dashboards, P90/P95/P99 aggregations [N1] | Dashboards, reports [S2] | Platform-wide totals (marketing) [V1] | MTTR / ROI claims [P1] | Dashboards + scheduled reports [X1] | MTTD/MTTR, time and dollars saved dashboard [K1] | **have** (small): MTTD/MTTA/MTTR, per-workflow success and duration, time saved, AI cost, CSV export (`server/store/metrics.test.ts`) |
| 13 | Deployment model | SaaS; on-prem runners UNVERIFIED | Cloud and self-hosted [N1] | Turbine Cloud + remote agents [S2] | Self-managed platform or managed service PLAID ELITE [V1][V2] | SaaS; "setup takes 30 minutes or less" [P1] | Cloud; engines for on-prem reach [X1][X5] | Cloud and on-prem docs exist [K2][K5] | **have**: self-hosted, zero dependencies, single process, admin and ingress on separate ports |
| 14 | AI-assisted authoring | AI Workflow Builder, Agentic Builder [T2][T7] | Workbench copilot [N1] | Text-to-Code chatbot, Agent Builder [S1][S5] | Skills [V1] | n/a | AgentiX agent builder [X5] | Automation Builder Agent [K6] | **partial**: drafts a workflow from a sentence and the hook's learned shape, saved disabled, with an offline fallback (`server/ai/author.test.ts`) |
| 15 | Test / simulation | Agentic Builder "plans, builds, and tests" [T7] | Change control, drafts, test records [N8] | UNVERIFIED | UNVERIFIED | Backtesting against historical data [P1] | UNVERIFIED | UNVERIFIED | **have**: dry run against a stored event and simulate-before-enable; nothing is sent (`server/engine/dryrun.test.ts`, `simulate.test.ts`) |

## Where SANTO is already BEYOND (proven by tests today)
- Taint tracking of AI output as an engine invariant, not a policy setting (row 6).
- Hash-chained, verifiable audit of every run, step and decision (row 11).
- Pseudonymization of recognised patterns in event data for `ai` and `agent` steps, on by default. Not everything is
  pseudonymized: `docs/guide/models-and-data.md` says what each model call sends.
- Connect-time SSRF guard on every outbound call (private and metadata addresses blocked).

## Gaps pulled into BACKLOG.md
Rows 3 (catalog), 8 (scheduling), 9 (tables), 10 (RBAC/SSO), 12 (reporting), 14 (AI authoring), 15 (dry-run) map to
existing items CORE-1/PAR-2, CORE-3, PAR-6, SEC-1, PAR-7, AI-5, CORE-2. New items from this matrix: PAR-8 (email trigger),
PAR-9 (end-user pages / forms), PAR-10 (MSSP multi-tenancy) - see BACKLOG.md. Still short today (2026-11-27): catalog
size and live verification (row 3), single sign-on and the open multi-tenancy items (row 10), email delivery to the box
(row 2).

## Sources
Sources re-checked 2026-10-27 by `node docs/market/check_sources.mjs` (report in `Saved/market/freshness/latest.md`): redirected URLs
replaced by their final URL, N3 replaced (404). T7, S1, S3-S5 (BusinessWire) and K2-K6 (Splunk help) answer 403 to scripted clients;
they are bot-blocked, not dead, and need a browser re-read on the next refresh.

- [T1] https://kb.torq.io/en/articles/9445187-automate-with-ai-simplify-workflow-creation
- [T2] https://torq.io/blog/ai-security-operations-workflow/ (Build Security Workflows in Seconds with AI Workflow Builder)
- [T3] https://kb.torq.io/en/articles/9121101-workflow-triggers-in-torq-initiating-workflow-executions
- [T4] https://kb.torq.io/en/articles/9120989-schedule-triggers-in-torq-predefine-execution-timing
- [T5] https://kb.torq.io/en/articles/11560283-email-trigger
- [T6] https://torq.io/hyperagents/
- [T7] https://www.businesswire.com/news/home/20260318328878/en (Agentic Builder)
- [T8] https://kb.torq.io/en/articles/9174571-audit-logs-streamline-auditing-with-torq
- [N1] https://www.tines.com/stories/
- [N2] https://www.tines.com/stories/whats-new/introducing-cases-and-records/
- [N3] https://www.tines.com/university/specialist-records/records-design/what-is-a-record/ (replaces a 404'd page; "structured, persistent data storage ... queryable over time", links to cases)
- [N4] https://www.tines.com/stories/docs/pages/
- [N5] https://explained.tines.com/en/articles/10305474-building-blocks-utilize-the-story-library
- [N6] https://www.tines.com/llm/stories/docs/admin/single-sign-on.md
- [N7] https://www.tines.com/stories/docs/admin/audit-logs/
- [N8] https://www.tines.com/stories/docs/stories/change-control/
- [S1] https://www.businesswire.com/news/home/20240117387136/en (Turbine Canvas, Hero AI, Text-to-Code)
- [S2] https://docs.swimlane.com/ (Turbine user guide: Canvas, connectors, records, dashboards, reports, audit logging, remote agents, workspaces)
- [S3] https://www.businesswire.com/news/home/20240506729291/en/Swimlane-Delivers-the-First-Full-Stack-Modular-Marketplace-for-Security-Automation
- [S4] https://www.businesswire.com/news/home/20250910334619/en/Swimlane-Hero-AI-Super-Powers-Analysts-with-AI-Enabled-Incident-Response
- [S5] https://www.businesswire.com/news/home/20260127331259/en/Swimlane-Unveils-Fleet-of-AI-Agents-and-Agent-Builder-to-Power-the-Security-Workforce
- [S6] https://swimlane.com/wp-content/uploads/Datasheet-MSSP-Pricing-2.pdf
- [V1] https://7ai.com/platform
- [V2] https://siliconangle.com/2025/02/05/new-7ai-platform-deploys-autonomous-ai-agents-streamline-security-operations/
- [P1] https://www.prophetsecurity.ai/ai-soc-analyst
- [X1] https://cortex-docs.paloaltonetworks.com/cortex-xsoar-8-saas/troubleshoot-and-reference/reference/cortex-xsoar-concepts
- [X2] https://cortex-docs.paloaltonetworks.com/cortex-xsoar-8-saas/configure-cortex-xsoar/marketplace/content-packs
- [X3] https://www.paloaltonetworks.com/cortex/cortex-xsoar/marketplace
- [X4] https://www2.paloaltonetworks.com/blog/security-operations/playbook-of-the-week-incident-case-management-with-cortex-xsoar.md
- [X5] https://investors.paloaltonetworks.com/news-releases/news-release-details/palo-alto-networks-unveils-cortex-agentix-build-deploy-and
- [K1] https://www.splunk.com/en_us/products/splunk-security-orchestration-and-automation-features.html
- [K2] https://help.splunk.com/en/splunk-soar/soar-cloud/build-playbooks/use-the-playbook-editor-to-create-and-view-playbooks-to-automate-analyst-workflows
- [K3] https://docs.splunk.com/Documentation/SOARonprem/latest/User/Intro
- [K4] https://help.splunk.com/en/splunk-soar/soar-cloud/build-playbooks/manage-playbooks-and-playbook-settings/create-custom-lists-for-use-in-splunk-soar-cloud-playbook-comparisons
- [K5] https://help.splunk.com/en/splunk-soar/soar-on-premises/build-playbooks/6.4.1/introduction-to-splunk-soar-on-premises-playbooks
- [K6] https://help.splunk.com/en/splunk-soar/soar-cloud/build-playbooks/use-the-automation-builder-agent-to-build-and-understand-playbooks
