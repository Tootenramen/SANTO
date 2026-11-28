# How SANTO compares

A short, honest note for someone choosing between SANTO and the established SOAR / AI-SOC products. Every claim
about another product cites a source id (`[T1]`, `[N2]`, ...) from the cited
[capability matrix](../market/CAPABILITIES.md), accessed 2026-10-26. A capability we could not confirm from a primary
source is not mentioned here at all: silence here says nothing about a product. Vendor numbers are
their claims, not our measurements. `docs/guide/docs.test.ts` checks that every source id cited here exists in the
matrix.

## Where SANTO is behind today

Be clear about this first. It is not a released product: no release is tagged and there is no certification. (The folder
above the app holds an Apache 2.0 `LICENSE`.) Compared on 2026-11-28 on the SANTO side; the vendor side is as of the
matrix's access date.

- **Integrations.** The field ships large catalogs: Torq claims 300+ integrations [T2], Prophet Security 200+ [P1],
  Cortex XSOAR 850+ [X2], Splunk SOAR 300+ tools [K1]. SANTO has a generic SSRF-safe `http` step and 52
  [declarative packs](packs.md). They are tested against local fake servers, and **no pack is marked as verified against
  the live service**.
- **Visual building.** Torq [T1], Tines [N1], Swimlane [S1], Cortex XSOAR [X1] and Splunk SOAR [K2] all document
  visual or low-code builders. SANTO's console has a visual workflow builder too. It is new, tested by this
  project's own browser run and not by outside users, and we have not compared it side by side with theirs.
- **Agentic AI.** Torq HyperAgents [T6], 7AI's agents [V1], Prophet's AI SOC Analyst [P1], Swimlane's agent fleet
  [S5] and Cortex AgentiX [X5] investigate autonomously. SANTO has a bounded [agent step](concepts.md#step-types)
  that only reads and proposes: limits on steps, tokens and budget, and nothing it proposes runs without a later
  approval. With no model configured it is a fixed set of offline rules, which miss what they do not know. This guide
  has no measurement of it with a real model.
- **Enterprise identity.** Tines documents single sign-on [N6]; Torq documents granular RBAC [T6]. SANTO has local
  users with four [roles](users.md) and scoped API tokens. It has no single sign-on.
- **Breadth.** Data tables, reporting and drafting a workflow from a sentence exist here and are small. Several vendors
  document these areas (matrix rows 9, 12, 14); we have not measured ours against theirs.

## Where SANTO is different

These are properties of the code. The [Security model](security-model.md) names the tests for the first three.

- **AI cannot act on its own output.** Several vendors describe human oversight as a product choice: Torq calls it
  "a dial, not a switch" [T6], 7AI "humans on the loop" [V1], Prophet acts only on approved actions [P1]. In
  SANTO it is an engine rule that no setting turns off: a value derived from model output cannot reach an
  outbound HTTP call or pack action unless a human approved a step after the AI step in that run.
- **A verifiable audit chain.** Torq [T8] and Tines [N7] document audit logs with export. SANTO's audit log is
  hash-chained: anyone with the database can recompute it and find where an entry was edited or removed from inside
  it. Catching a rewritten or cut-off chain takes a [signed export](receipts.md) or the chain head kept elsewhere.
- **No model unless you add one.** Out of the box the AI is offline rules inside the server. If you configure a model,
  recognised patterns in event data are pseudonymized for `ai` and `agent` steps; not everything is:
  [what each model call sends](models-and-data.md).
- **An answer with nothing built.** A stored event has an offline verdict, reasons and next checks before any workflow
  exists ([Your first watch](first-watch.md)). It is rules, not a model.
- **Automations proposed from what you connect.** SANTO [drafts them from its templates](concepts.md#drafts-santo-builds-for-you),
  and a signed-in admin turns them on after reading and dry-running them. This note makes no claim about whether other
  products do the same.
- **One listener for anything, runnable anywhere.** One webhook endpoint per source with five authentication
  schemes, a replay window on the schemes that sign a timestamp, idempotency and learned payload shapes; a single
  self-hosted Node process with no dependencies, ingress and admin on separate ports. Tines [N1] and Splunk SOAR [K5]
  also document self-hosted deployment; 7AI offers a self-managed platform [V1].

## Bottom line

Choose an established product today if you need a released and supported product, a large integration catalog proven
against live services, autonomous investigation or single sign-on. SANTO is for teams that want a small,
self-hosted automation core where the safety rules around AI and the audit trail are enforced by the engine and checked
by tests, and who can verify the connectors they rely on.
