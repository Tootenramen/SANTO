# SANTO: directives and instructions (living file)
Last updated 2026-11-18. Source: the Director (Gustavo), in chat. Update this file whenever a directive changes.

## RULE ZERO (above all others)
> The product is an open, self-hostable SOC hub where AI waits for your call. The company is the trust layer around that: the people who've carried the pager and built the tool so the next person doesn't have to. "Patron saint of tired souls" is the brand, and the thing underneath it is a promise: **your data stays yours, and nothing acts without you.**

Verbatim, by the Director (2026-11-18). Every feature, agent, integration and model choice is checked against this first. If something breaks it, it does not ship.

## THE JEWEL (identity, 2026-11-23, verbatim intent of the Director)
SANTO is the prized jewel: raw, uncut, unfiltered in a way, and just gorgeous. It should be viewed like that, and this is part of its identity.
- **Light in, color out.** Light (data) comes into the jewel and the jewel refracts it into colors (data -> output). That is what SANTO does for others: it takes in all the data and gives you output, WITHOUT you having to create something to do that.
- **No assembly required.** You do not bend light into color; you do not bend data into results. Other tools in the category (Torq, Vega, 7AI, Swimlane, Tines, Prophet and the rest) make the user build something to make it work. SANTO does it as a natural result of what it is: ingest, understand, route, summarize and propose with no workflow-building as the price of entry.
- **Patron saint of lost causes.** The jewel serves the tired and the stuck, consistent with Rule Zero: your data stays yours, nothing acts without you.
- **Goal:** a competitor to that whole category, better in every way, measured by how little the user must construct. Design test for every feature: does it work out of the box, or does it ask the user to build something first? If the second, redesign it.
- **Visual identity:** the jewel (an irregular, faceted, iridescent glass crystal turning in the light on grey) is the SANTO mark. The public preview (github.com/Tootenramen/SANTO-Preview) uses it as its hero. Keep it raw and uncut: no clutter, no gloss for its own sake.
- Brand rule still holds: never bad-mouth anyone. State differences as design goals, and cite a current primary source before claiming a competitor lacks anything (see app/MISSION.md rule 4).

## PEOPLE OVER WORK (founding principle, 2026-11-18)
We build SANTO because people matter more than output: the people we can see and the people we can't. SANTO refuses to burn people out, and so do we.
- Product: no burnout-by-design. Humane defaults, quiet hours, workload visibility, gentle on-call handoffs, never reward overwork.
- Team: this project is never worth a person's health or the people around them. Protect the builders as well as the users.

## 1. What SANTO is
- Private, built in silence. It contains everything FR33 (hub), POWER (chat-bar builder) and FAST (mentor) have, and goes further.
- Built with OTTO (factory), Cecelia (supervised operation) and Mission Control (dashboard).
- Repo: github.com/Tootenramen/SANTO (PRIVATE). Never make it public without the Director saying so in chat.
- Layout: `app/` engine, `otto/` suite, `mockups/` concept pages + BIBLE, `docs/` this file, handoff prompt, context pack, strategy.
- Not in the repo on purpose: legal/attorney files, personal documents. Mission Control and Cecelia live in the Unreal project folders and are not imported yet.

## 2. The two machines
| Name | Role | Runs |
|---|---|---|
| **VERDE** (big bro) | Directs, teaches, orchestrates | Claude Code + a local model |
| **LABASE** (lil bro) | Does the bulk of the heavy lifting, ALWAYS | Its own local model |

- Rule: bulk generation, evals, builds and repetitive work go to LABASE's model. Claude is for planning, review and teaching. Goal: fewer Claude tokens, better local models.
- Unknown (ask, do not guess): LABASE host/port/runtime, LABASE model, VERDE's local model. Earlier build log used qwen3-coder-30b via LM Studio.

## 3. Hardware change in progress (2026-11-18)
- VERDE (the PC the Director is using now) has the strong GPU. The Director is moving that GPU into LABASE and putting LABASE's GPU into VERDE.
- Expect VERDE and Claude Code to be OFF during the swap. After it:
  1. Reinstall/verify GPU drivers on both machines.
  2. Re-check LM Studio (or runtime) sees the right GPU on each; reload models.
  3. Re-measure draft speed (earlier: ~37 s per POWER draft on the old setup) and record it in the BIBLE build log.
  4. LABASE becomes the default target for bulk jobs once its endpoint is known.
- Known trap: UE5 ray tracing crashed the RX 6700 XT (see memory notes); do not assume GPU parity between machines.

## 4. Standing rules (inherited from the BIBLE; all subordinate to Rule Zero)
1. The user runs the show: open source in spirit, self-hosted, no phone-home, everything a readable file in git.
2. AI never acts alone: AI-derived data cannot reach an action without a later human approval, at every autonomy level.
3. Never bad-mouth a competitor in product, site, docs or marketing. Categories only.
4. A claim ships only when proven (test or measured number). No invented numbers.
5. Mockup = spec. Replace simulations with the real thing and update the BIBLE in the same commit.
6. Clean-room: public sources and our own ideas only. No former-employer material, ever. Keep a dated log of what was built from which source.
7. Honest status: label simulated things, report what is not verified.
8. Models: local first. Hosted is optional and pseudonymized.
9. No secrets in git. Test fixtures must be obviously fake.

## 5. Working style
- Be direct, fast, opinionated. Short replies, answer first. Deliverables as files.
- Work autonomously; do not stop to ask what is next. Ask only when genuinely blocked.
- Put files for the Director on the Desktop and give the full path.

## 6. Next work (in order, from BIBLE section E)
1. F19 case queue (assign, escalate, live SLA clocks), F16 scheduling, F22 roles. Tests per claim.
2. LABASE router: send bulk jobs to LABASE's model, keep Claude for direction; log tokens and cost per job.
3. F12 hardening: OpenAPI input, a 10-real-API run, measured time-to-connector.
4. F20/F21/F23 onboarding, import, Microsoft packs. Then S2/S3/S5 FAST interview and coach marks. Then F7/F8 signed export and live tamper test.
5. Import Mission Control and Cecelia into SANTO once the Director confirms.

## 6b. Company
See `docs/COMPANY.md` (promise, revenue options, risks) and `docs/SANTO_LORE.md` (mission, saint, prayer). The promise line is canon: your data stays yours, and nothing acts without you.

## 7. Open decisions for the Director
- Company questions in `docs/COMPANY.md`: bootstrapped or raise, solo or co-builders, first paying customer.
- Make the public FR33, POWER and FAST repos private / turn off Pages? (still public as of 2026-11-18)
- Final answers for the three unknowns in section 2.
