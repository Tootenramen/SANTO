# How SANTO got here

From "SANTO does not exist" to a running, tested, pre-release security automation platform, in the order it happened.
Dates come from this project's commit history, its changelog and its directive docs. Where a number is quoted it is from
the files named beside it, and where something is not known it says so.

**Where it stands today (2026-12-01):** pre-release. Self-hosted, Windows with Node 24. 54 connector packs, 83 playbook
templates covering 55 MITRE ATT&CK techniques, and about 1,900 automated tests (the last full run before this page:
1,898 passed, 1 failed, 1 skipped; the one failure was a type error in a new test, fixed and rechecked on its own).
**No connector has been proven against a real vendor service.** Every one is tested against a stand-in on the same PC.

## The idea

Security teams spend years making platforms do something with what comes in. Every new tool means relearning.
SANTO's purpose, written down on 2026-11-24 (`docs/SANTO_PURPOSE.md`), is the opposite: a **raw, uncut jewel**. Light
(data: alerts, logs, events) goes in and comes out as color (a verdict, a case, an action ready for your call) with no
assembly by the user. Two rules sit under everything: **your data stays yours, and nothing acts without you.**

The design test for every feature: does it work out of the box, or does it ask the user to build first?

## Before the first commit

The engine did not start inside this repository. Before 2026-11-18 it existed as a separate project, **HYPERFLOW**: a
universal webhook listener that stores what your tools send, learns its shape and starts matching workflows, with bounded
AI, human approval and a hash-chained audit log. Beside it were **OTTO**, a build factory that runs several autonomous
coding sessions against a backlog, and a set of design mockups for an earlier product name, FR33. The earlier history of
those is not in this repository. SANTO's own history, in the order below, starts at the import.

## Timeline

### 2026-11-18: the import
One commit brings HYPERFLOW (717 files), OTTO (282 files), the mockups (10) and the docs (6) into one repository named
SANTO. This is the first commit that exists here.

### 2026-11-21: take stock
A read-only audit (`docs/SANTO_SYSTEM_AUDIT.md`) lists where everything lives, finds the duplicates and the copies with
no version control, and records what has no recovery point. The engine's history is squashed on import. The first
CELIA work lands: a policy gate for AI agents that rebuilds its grants from the audit chain on restart.

### 2026-11-22: the playbook flood, and a first look
- OTTO's lanes (core, AI, security, experience, quality, docs, packs) work through the backlog in parallel. The packs
  lane adds playbook templates at a steady pace: the gallery goes from 54 passing templates to 76 in a day, and ATT&CK
  coverage from 45 to 50 techniques, each template tested against a fixture that exercises its path and its failure.
- A separate preview page repository starts, with an interactive concept page, which is the beginning of the website.

### 2026-11-23 to 2026-11-24: the jewel and the family
- The jewel becomes the identity of the project, in the page (a faceted glass crystal turning in light) and in the docs.
- `SANTO_PURPOSE.md`, `SANTO_FAMILY.md` and `SANTO_SKILLSET.md` fix the shape: **SANTO replaces FR33 completely** and
  houses **POWER** (say what you want, it drafts the automation, you approve) and **FAST** (a guide that explains each
  step). **OTTO** builds, **ANA** makes what is learned usable and advises, **CELIA** prioritizes. ANA only advises; she
  never acts or approves.

### 2026-11-26 to 2026-11-27: an answer with nothing built
- Every stored event now gets a read-only answer from fixed offline rules, with no workflow and no model: a verdict,
  why, what to check. A briefing ranks what needs a person.
- Approvals show the exact HTTP body about to be sent, with secrets masked.
- A model on your own network ("LABASE", a second PC running a local model) can be used for bulk work, opt-in.
- Eight clearly simulated first-run sample alerts make the first minute usable. The console is renamed SANTO.
- The documentation lane writes a claim-by-claim comparison of the page and the app, so the public pitch cannot get
  ahead of what exists (`app/docs/guide/page-vs-app.md`). It still stands: it names the gaps.

### 2026-11-28: the public repository
The project is restarted as one public repository under Apache 2.0: the whole app, OTTO and the page together,
starting from a fresh history. The page gets its look (the jewel, a self-playing tour, music), the CELIA name is fixed
everywhere, and the team of ANA, POWER, CELIA and OTTO is introduced on it.

### 2026-11-29: the first real connector, from public docs
CrowdStrike is built from its public documentation alone: a pack, an alert puller, a template that waits for a person
before containing a host, and a runnable demo against a local stand-in. It is labelled "Built from public docs. Not
tested against CrowdStrike." and still is. 38 queued commits are tested on a clean clone and published
(1,552 passed, 0 failed, 1 skipped). The page's website links are removed from GitHub, and the ad image is remade.

### 2026-11-30 to 2026-12-01: more connectors, and the chain from words to action
- **Zscaler, SentinelOne and Microsoft Active Directory (through Defender for Identity)** are built from public
  documentation, each with a source list per operation, a local stand-in, fixtures and tests. SentinelOne's own API
  reference is behind a login, so its sources are third-party and say so. All actions that change something need approval.
- **Say it and it builds it:** the first retest showed the built-in drafter left the action out of "open a case, ask me,
  then disconnect the machine". It now writes six connector actions (SentinelOne, CrowdStrike, Zscaler, Active
  Directory, Okta, Entra ID) behind an approval that names the target, and never guesses a target. A connected model is
  held to the same rules.
- **An end-to-end test** runs plain words, then a drafted workflow, then an event, then a case and an approval, then a
  yes, then exactly one call to the connector's stand-in, for three connectors.
- The factory keeps finding and fixing its own problems: look-alike `admin` roles, invisible characters on approval
  screens, an event that could freeze the console, blank targets reaching an approved action. Each fix names its commit
  and its test in `app/docs/CHANGELOG.md`.

## How it is built

Seven OTTO lanes, each an autonomous coding-assistant session with its own area, work from `app/BACKLOG.md` and
`app/MISSION.md`: **core** (engine), **ai**, **security**, **experience** (the console), **quality** (tests, mutation
checks), **docs** and **packs** (connectors and templates). They commit with a proof line, review each other by filing
backlog items, and a supervisor keeps them running. Commits since the restart: about 840 in this repository's history,
with about 410 before it, in the earlier history that was squashed. The backlog file is about 1,800 lines.

## How it is tested

```
cd app
npm test
```

The suite covers the engine, the packs, every template against its fixtures, the console's pages, security guards
(including adversarial input), the documentation's own commands, and the end-to-end chains. A test that checks the
documentation runs the commands the guides print and compares their output, so a guide cannot drift from the code.
The changelog (`app/docs/CHANGELOG.md`) names a proof for each change.

## What is not done

- **No real vendor has been tested.** Connectors are written from public documentation and tested against stand-ins,
  which shows what SANTO sends and when, not what a real service does. Each pack has a sources file listing what is
  unconfirmed.
- **"Say it" is partly built:** the built-in drafter knows a small set of actions by keyword. A connected model is
  untested here with a real model.
- **Windows with Node 24 only;** other systems are untested.
- Compliance mapping and certification do not exist.

For the full list of what the public page claims and what is built, read `app/docs/guide/page-vs-app.md`.
