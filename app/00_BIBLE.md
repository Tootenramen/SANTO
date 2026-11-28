# 00_BIBLE.md - intent (SANTO, working name)

## The product

**SANTO is an AI-native security-automation platform in the SOAR / AI-SOC category, built to be extended by anyone and
trusted by security teams.** One universal webhook listener receives *whatever any tool sends*, learns its shape, stores it raw
and immutable, and starts the workflows that match. Workflows are declarative, resumable and loop-free; AI does the reading,
summarizing and drafting; **humans and signed policy decide anything that acts**. Every step leaves an audit entry in a
hash chain that anyone can verify.

It is an original implementation of the category. It copies no vendor's code, UI, branding or templates. Branding comes later
("I'll give it a vybe later"): the UI must nevertheless be sleek, modern and intuitive from day one, built on design tokens so a reskin is one file.
Functional parity with the vendors in the category is the goal, and the differentiators (proof-carrying actions, simulate-before-enable, taint-tracked and
edge-private AI, learning mode) are the "and more".

## The pillars (the user's words, made testable)

| Pillar | What it means here | Proof looks like |
|---|---|---|
| **Extensibility** | Integrations are *packs*: JSON-declared actions with schemas, no code required, shareable, versioned, signed | A pack defines an action; a workflow calls it; removing the pack fails closed |
| **Usability** | Create a hook, see real payloads arrive, build a workflow from them, test it, ship it, in minutes | Time-to-first-automation measured in the UI tests (target: under 5 minutes from a clean install) |
| **Hyperfacilitation** | Describe a workflow in English, get a validated draft that is *never* auto-enabled; "why did this run / not run" explained for every run | Draft passes `validateWorkflow`; explainer cites step ids and event fields |
| **Hyperautomation** | Branching, parallel, bounded loops, waits, schedules, retries, sub-workflows, dead-letter, replay | Each has a test that proves its limit (no infinite loop, no runaway fan-out) |
| **Hyperacceleration** | Fast ingest and a queue that degrades gracefully | Benchmark in `bench/` with a number in the report (ingest events/s, p99 to first step) |
| **Hypereducation** | A learning mode: guided labs with synthetic incidents, inline explainers, a template gallery | A new user completes lab 1 unaided in the UI e2e test |
| **Modern AI** | Bounded agents (declared tools, step and token budgets, per-run cost), structured output, evals with golden sets, model routing and fallback, injection defenses | Eval harness runs in CI offline; injection corpus never triggers an action |
| **Security** | See below | Each rule has a failing-first test |

## Security stance (non-negotiable)

1. **Deny by default.** Unknown hook, bad signature, stale timestamp, oversize body, unknown step type: refuse and audit.
2. **AI output is untrusted data.** Taint-tracked; it can never reach an outbound action without a later human approval step.
   AI never receives secrets or raw identifiers (pseudonymized first) and has no tools except those a workflow declares.
3. **Secrets are sealed** (AES-256-GCM), never logged, never returned by the API, masked in every recorded step.
4. **Egress is controlled.** Outbound HTTP blocks private/loopback/link-local/metadata addresses at connect time
   (anti-rebinding), caps redirects, time and size. Per-workflow allowlists come next.
5. **Ingress is separate from admin.** Ingress may be exposed; admin is loopback, bearer-token, host-checked, strict CSP.
6. **Everything is auditable and verifiable.** Hash-chained audit; offline verifier; signed run records (reuse Proofplane's
   verifier design in `C:\Users\gusta\OneDrive\Documents\Proofplane`).
7. **Honest claims.** No "enterprise-ready", no invented numbers, simulated things labelled.

## What it must never do

Run model output as code. Send a secret to a model. Follow instructions found inside event data. Let an unauthenticated request
reach an engine. Store a secret or token in the clear. Mutate or delete a stored raw event.

## Done looks like (v1)

- Install and first automation in under 5 minutes, proven by the UI e2e test.
- Universal listener with signature schemes (santo, github, slack, stripe-style, bearer), replay window, idempotency,
  limits, learned payload shapes: **done in the foundation**.
- Workflow engine with approvals, taint tracking, resumable runs: **done in the foundation**.
- Packs, visual builder, case management, RBAC, branching/parallel/loops/waits, agents with tools, evals, learning mode,
  benchmarks, offline-verifiable audit export: the backlog.

## THE JEWEL (identity, 2026-11-23, verbatim intent of the Director)
SANTO is the prized jewel: raw, uncut, unfiltered in a way, and just gorgeous. It should be viewed like that, and this is part of its identity.
- **Light in, color out.** Light (data) comes into the jewel and the jewel refracts it into colors (data -> output). That is what SANTO does for others: it takes in all the data and gives you output, WITHOUT you having to create something to do that.
- **No assembly required.** You do not bend light into color; you do not bend data into results. Other tools in the category (Torq, Vega, 7AI, Swimlane, Tines, Prophet and the rest) make the user build something to make it work. SANTO does it as a natural result of what it is: ingest, understand, route, summarize and propose with no workflow-building as the price of entry.
- **Patron saint of lost causes.** The jewel serves the tired and the stuck, consistent with Rule Zero: your data stays yours, nothing acts without you.
- **Goal:** a competitor to that whole category, better in every way, measured by how little the user must construct. Design test for every feature: does it work out of the box, or does it ask the user to build something first? If the second, redesign it.
- **Visual identity:** the jewel (an irregular, faceted, iridescent glass crystal turning in the light on grey) is the SANTO mark. The public preview (github.com/Tootenramen/SANTO-Preview) uses it as its hero. Keep it raw and uncut: no clutter, no gloss for its own sake.
- Brand rule still holds: never bad-mouth anyone. State differences as design goals, and cite a current primary source before claiming a competitor lacks anything (see app/MISSION.md rule 4).
