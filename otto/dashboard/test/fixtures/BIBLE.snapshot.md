# 00_BIBLE.md — this project

> **This document owns INTENT.** It supersedes `00_STORY.md`, which is preserved unchanged at
> `docs/archive/00_STORY_superseded_2026-09-12.md`. Nothing in it was deleted; every canon decision
> it held is carried forward below, and the three that the Director's 2026-09-12 brief
> reversed are marked ⛔ REVERSED with the date, never silently overwritten.
>
> `VIBE_CODEX.md` owns **fact** — what exists and is verified. This owns what the game *is*.
> When the two disagree, the Codex is right about the present and this is right about the future.
> `00_RULES.md` outranks both. Rule 1 — *proof or it didn't happen* — outranks everything.
>
> Written 2026-09-12 by Otto, under full artistic and vision control delegated by the Creative
> Director for that night. **Every decision tagged `(delegated)` was made by me, not by him.** The
> register of all ninety is `<EVIDENCE_DIR>\bible_2026-09-12\DECISIONS.md`, and each
> one names what reversing it costs.
>
> ✅ **CONFIRMED BY THE DIRECTOR — 2026-09-12, evening.** He took every recommendation in
> that night's report. These are now **his** canon, not delegation:
> **A.1** the reference game structure, the Runner as the car · **A.12** power level from upgrades only ·
> **A.20** night only · **C.1** no flight in game one · **F.2** the core is proven.
> And four new ones, from building the part tiers (§5):
> **gates are won in order** — a ladder, Gate2 is refused before Gate1 · **the tier handover** is
> Gate2 → tier 2 and Gate4 → tier 3 · **no upgrading before the suit-up** — a pre-suit-up "tier 0",
> built when the suit-up exists · **suit top speed: probe before any vendor patch** (rule 9).
> Still his and still open: DISTRICT COUNT, CURRENCY, CITY, the the reference game capture. The paid off-machine
> repo is **not yet**.

---

## 0 · HOW TO READ THIS

### The three layers

Every system in this bible is written three times, and confusing them is the most expensive mistake
a reader can make.

| Layer | What it is | Authority |
|---|---|---|
| 🔥 **ABSURD** | The trilogy's ceiling. The game at its most unreasonable. Written in the Director's voice, exaggerated deliberately and without apology. | **None.** Pure vision. It may contradict physics, budget and engineering reality. |
| ✅ **CANON** | What has actually been decided about this project, across all three games. | Binding on design. |
| 🎯 **GAME ONE SHIPS** | The subset that game one delivers, and that engineering builds. | Binding on the backlog. Everything here must be provable. |

> ⛔ **Do not build from the ABSURD layer.** It exists so the game has somewhere to grow and so
> nobody has to ask "how far does this go?" again. Old §18's scope rule still applies to everything
> else: *do not implement future systems merely because they appear in this document.*

### Status tags

`✅ CANON` decided · `✅ CANON (delegated)` decided for the DIRECTOR on 2026-09-12, cheap to reverse ·
`📝 DRAFT` written to be rejected freely · `⬜ OPEN` nobody has decided · `⛔ REVERSED` was canon,
is not any more, with the date.

### Placeholders

`[PLACEHOLDER: THING]` marks something the Director still owns. Every one is listed in
§17. A placeholder is not a gap in the design — the design around it is finished and waiting.

---

## 1 · THE SERIES ✅ CANON

**this project is three games.** Game one is primarily about the **PROJECT Mech Armor Racing Suits.**

| Game | One line |
|---|---|
| **One** | The rise — a nobody is given a suit, climbs a city's racing ladder, and never finishes the last race. 📝 |
| **Two** | [PLACEHOLDER: GAME TWO] |
| **Three** | [PLACEHOLDER: GAME THREE] |

The story progression evolves across the three. Game one's job in the arc is to make the player love
the suit and the city, and then take the ending away from them — see §12.

---

## 2 · THE CORE FANTASY

### 🔥 ABSURD

> I want the suit to be the most powerful thing ever strapped to a human being. Not a vehicle — a
> second body. I want a city so large that the people who live in it argue about whether the far
> districts exist. I want the runner to be the only object in the world that never stops: traffic
> stops, races stop, the story stops, the runner does not. I want a player to hit a wall at three
> thousand units a second and go *up* it, and for that to be the boring part of the run. I want the
> finale to be so absurdly overpowered that the player is embarrassed for the opposition, and then
> I want to take it away from them in one cut.

### ✅ CANON

Carried unchanged from old §1. You are a **Runner** — a human being wearing an armored suit,
racing on foot through a city that is itself the course. Speed is the point. Stopping is costly.

**The suit is an armored suit, not a mech.** Human-scaled, on the the base template humanoid skeleton — the
Iron Man / the reference game javelin read. This is load-bearing and not a matter of taste: a true large mech
would break every validated traversal traversal animation and put the project's one human-proven
pillar at risk. "Mech Armor Racing Suit" is the **name** for this suit. It is not a change of scale.

### 🎯 GAME ONE SHIPS

One suit, human-scaled, that the player upgrades from power level 0 to 100 over 4–6 hours.

---

## 3 · THE LOOP ✅ CANON (delegated)

**This is the section engineering builds from.** It is the Director's 2026-09-12 brief,
expressed as a state machine. Every transition has a gate and a proof.

```mermaid
flowchart TD
    A[INTRO CUTSCENE] --> B[ARRIVAL · the airport district]
    B --> C[FREE ROAM · light sprints, earn money, no upgrading]
    C -->|3 activities complete| D{MAP LOCKS<br/>one icon only}
    D --> E[STORY MOVIE 1]
    E --> F[CALIBRATION · L_TestTrack]
    F --> G[TEST MAP · L_BoxArena]
    G --> H[SUIT-UP SET PIECE · upgrading unlocks]
    H --> I[FREE ROAM · earn, upgrade, challenges]
    I --> J{CHALLENGES<br/>for this act all gold?}
    J -->|no| I
    J -->|yes| K{POWER LEVEL<br/>>= gate threshold?}
    K -->|no · DENIED AT THE DOOR| I
    K -->|yes| L[STORY RACE]
    L --> M{power level 100?}
    M -->|no| E
    M -->|yes| N[THE FINALE · you are cooking everybody]
    N --> O[⛔ THE CUTSCENE · you never finish]
    O --> P[CREDITS · cliffhanger into game two]
```

### The rules that make the loop work

1. **You never have to race everything.** Skipping is legitimate. The game never demands a
   particular race.
2. **But you cannot skip *enough*.** Money buys upgrades; upgrades are power level; power level is
   the door. A player who ignores racing arrives at a story race under-levelled and is **refused
   entry** — not beaten, refused. See §5.
3. **The refusal is in fiction and in the UI.** The organiser's people turn you away, and the UI
   states the exact shortfall: *"Power level 38. This event requires 45. You need 2 more upgrades."*
   A player must never be confused about why a door is shut or what opens it.
4. **Challenges gate the tracks; power level gates the story.** Two different locks. Core skills
   unlock the *racing*; money and upgrades unlock the *plot*.
5. **Six gates.** Thresholds **10 / 25 / 45 / 60 / 85 / 100** 📝 — the numbers are draft, the shape
   is canon.
6. **And the shop is tiered.** Money is not the only lock: parts are stocked in three tiers that the
   STORY unlocks, so a grind cannot reach power 100 in act one. At tier 1 the ceiling is 32, so a
   gate at 45 is impossible rather than expensive. See §5.

### 🎯 Proof standard

Every state, transition, gate and refusal in that diagram is provable headlessly via `proj.*` and the
suite run, and photographed. A loop that can only be verified by a person playing it is not done.

---

## 4 · THE WORLD

### 🔥 ABSURD

> The whole planet is track. Districts stacked on districts, a skyline you can cross without
> touching the ground, weather systems that live between towers. Somewhere out past the last
> district is a runner who has been going for a year and has not come back.

### ✅ CANON (delegated)

**[PLACEHOLDER: CITY]**, at night, always. One connected open world grown out of the existing
generated Hub and its districts — Bayview's role, not Bayview's content.

- **The airport** is a real, small district. The game opens there because arriving somewhere is the
  cleanest way to start a story and the cleanest way to teach a control scheme.
- **One district is open at the start**; the others unlock with story gates.
- **Events are found two ways**: icons on the world map, and Runners in the world who flag you down
  (the *outrun*).
- **Ambient events** fill the space between races — outruns, time trials, hazard runs.
- **Hazards are our traffic.** The existing hazard kit is what makes free roam dangerous.
- **A world map screen**, and **fast travel to a landmark once you have visited it**.

> ✅ **This closes old S4's open time-of-day question.** The emissive marker language — cyan edges,
> magenta hazards — is a night aesthetic, and old §S4 stated outright that *nothing further in the
> art pass can be finished until this is chosen.* It is chosen: **night**. A floodlit night city is
> still "bright" in the tonal sense the Story meant. *(DECISIONS A.20 — ✅ confirmed by the DIRECTOR 2026-09-12)*

### 🎯 GAME ONE SHIPS

The Hub, grown: the airport plus [PLACEHOLDER: DISTRICT COUNT] districts, map screen, fast travel,
ambient events, and the five existing event courses placed in it as destinations.

---

## 5 · THE ECONOMY ✅ CANON (delegated)

The most mechanically exact section in this bible, because the entire pacing of game one rests on it.

### Currency

**[PLACEHOLDER: CURRENCY]**, written `¤` until named. Earned from: race placings (the bulk),
challenge medals, style/flow scoring, outruns, and ambient events.

### Power level

```
POWER LEVEL = sum of the power contribution of every upgrade the player OWNS
```

**Upgrades only.** Not wins, not reputation, not time played. The Director's framing was
*"think of it as a power level"* — a pure function of what is bolted to the suit. One number,
0 to 100, shown everywhere.

> ⚠️ This is the single load-bearing formula in game one. If it changes to include wins, every gate
> threshold and the whole money curve move with it. *(DECISIONS A.12 — ✅ confirmed by the DIRECTOR 2026-09-12)*

### The part tiers ✅ CANON — the Director, 2026-09-12

Need For Speed Underground 2's rule: **the shop does not stock what the story has not unlocked.**
*"The story locked the upgrades to tier1 tier2 tier3, tier3 upgrades you have at the end game,
tier 2 mid game and tier 1 after going through the start."*

> ⚠️ **This is the only thing standing between a money grind and the plot.** Without it, a
> player who free-roams act one can buy all twelve upgrades, reach power 100 before the first story
> race, and walk through every gate the campaign owns. Money would control the entire ladder.

| Tier | Unlocks | Parts | Power | **Ceiling** | Gates it clears |
|---|---|---|---|---|---|
| **1** | after the calibration and suit-up | Thrust I & II, Wall Grip, Strike Actuators | 32 | **32** | 10 · 25 |
| **2** | mid-game | Boost Cell, Ledge Reach, Throw Gyros, Recall Tether | 32 | **64** | 45 · 60 |
| **3** | endgame | Boost Manifold, Dash Injector, Air Vectoring, Hazard Plating | 36 | **100** | 85 · 100 |

**The ceiling is the mechanism.** At tier 1 the most a player can reach is 32, so a gate at 45 is
not *expensive* — it is **impossible** until the story hands over tier 2. Two gates per tier.

**The refusal names the right blocker.** Tier is checked before money, because telling a player
they are short would send them grinding for something that is not on the shelf:

> *"Boost Manifold is a tier 3 part. The shop stocks up to tier 1 — tier 3 unlocks with the story,
> not with money."*

And when the ceiling rather than the wallet is what shuts a gate, the gate says so:

> *"Power level 32. This event requires 45, and every part in the shop together reaches only 32.
> Tier 2 parts are not stocked yet."*

**Locked parts stay visible in the catalogue.** the reference game showed you the parts you could not buy yet,
and that is half the motivation — you want the thing you can see.

### The upgrade catalogue 📝 DRAFT

Twelve upgrades in three categories, mapping onto the suit's loadout slots (§7). Each contributes to
power level; the numbers are draft and will be tuned against the real money curve.

| Category | What it improves | Items | Power each |
|---|---|---|---|
| **DRIVE** | top speed, acceleration, boost capacity | 4 | 8 |
| **FRAME** | traversal — wall-run height, ledge reach, dash, air control | 4 | 9 |
| **SYSTEMS** | combat, throw, recall, hazard resistance | 4 | 8 |

Sum at full ownership: **100.**

### The gates

| Gate | Story race | Power required | Tier needed |
|---|---|---|---|
| 1 | [PLACEHOLDER] | 10 | 1 |
| 2 | [PLACEHOLDER] | 25 | 1 |
| 3 | [PLACEHOLDER] | 45 | **2** |
| 4 | [PLACEHOLDER] | 60 | 2 |
| 5 | [PLACEHOLDER] | 85 | **3** |
| 6 | **THE FINALE** | **100** | 3 (all 12) |

📝 Gates 4 and 5 moved from 70 and 90 on 2026-09-12 so each tier's ceiling covers exactly two
gates. Pacing numbers — the DIRECTOR can move them.

### The guarantee, and the maths behind it

The design promises two things that pull against each other, and they must both be true:

- **You may skip any individual race.** Nothing is mandatory by name.
- **You cannot skip everything.** The door is power level, and power level is money.

That is only honest if there is **more money available in the world than the gates require**. The
rule: at every gate, the total ¤ earnable from all content unlocked so far must be **at least 1.6×**
the ¤ needed to reach that gate's threshold. That headroom is what turns "you must race" into "you
must race *some of it, your choice which*". 📝 the multiplier is draft; the rule is canon.

### 🎯 GAME ONE SHIPS

Currency, the 12-upgrade catalogue, the power-level formula, six gates, the garage purchase flow,
the refusal-at-the-door, and a headless self-test that walks a profile from 0 to 100 and asserts
every gate opens and closes exactly when it should.

---

## 6 · THE CHALLENGES ✅ CANON (delegated)

Marvel's the reference game's Taskmaster challenges, doing the Director's stated job: *"the
#challenges# essential for the basic core skills of the game."*

**Ten core skills. Bronze / silver / gold. Every challenge in the current act must be at gold before
that act's race tracks unlock.** Challenges are gated per act, so each act introduces skills rather
than dumping ten on the player at once.

| # | Challenge 📝 | Skill it proves | Act |
|---|---|---|---|
| 1 | [PLACEHOLDER] | **run** — sustained speed on a line | 1 |
| 2 | [PLACEHOLDER] | **boost** — spending and recovering energy | 1 |
| 3 | [PLACEHOLDER] | **wall-run** — jump then Left Ctrl, vertical traversal | 1 |
| 4 | [PLACEHOLDER] | **ledge** — grabbing and carrying speed over | 2 |
| 5 | [PLACEHOLDER] | **dash** — ground and air | 2 |
| 6 | [PLACEHOLDER] | **dodge** — hazards at speed | 2 |
| 7 | [PLACEHOLDER] | **strike** — without stopping | 3 |
| 8 | [PLACEHOLDER] | **throw** — at range, while moving | 3 |
| 9 | [PLACEHOLDER] | **recall** — the weapon returns, the run continues | 3 |
| 10 | [PLACEHOLDER] | **line choice** — the route *is* the skill | 4 |

Each challenge ships with the `proj.*` command that proves it headlessly. A challenge that can only
be verified by watching someone play is not finished.

---

## 7 · THE SUIT

### 🔥 ABSURD

> Javelin classes. Legendary tiers that change how the suit sounds. A flight ceiling that overheats
> and drops you, and the best runners in the world use it anyway.

### ✅ CANON

The **PROJECT Mech Armor Racing Suit** — human-scaled armored suit, the base template skeleton, Iron Man × F1 ×
the reference game with rendering realism. **the hero** is the character who wears it (175 cm, own 28-bone
skeleton, baked PBR via `M_the hero`).

- **Loadout slots** = the three upgrade categories of §5. The garage is where you fit them.
- **The garage is our Fort Tarsis** — the hub where the story's people talk to you.
- **The suit-up is a set piece**, the first time, immediately after calibration.
- **Liveries** are the visual customisation, drawn from the de-branded sheet that already exists
  (`Tools/SuitArt/suitLineup_FICTIONAL.png` — SCUDERIA CREMISI, IRONHAUS, HARRIER, ARGENT,
  NOCTURNE). The branded originals currently in `/Game/UI/Suits` are the shipping blocker and are
  replaced by re-import, never deleted.
- **No flight in game one.** *(DECISIONS C.1, the most expensive answer in the set — ✅ confirmed by the DIRECTOR 2026-09-12.)*
- **One suit that evolves.** Classes are absurd-layer.

### 🎯 GAME ONE SHIPS

One suit, twelve upgrades in three slots, five liveries, the garage, the suit-up set piece.
the hero with a retargeted idle — the static pose ships as the stand-in if retargeting slips.

---

## 8 · TRAVERSAL ✅ CANON

Carried from old §2, §3, §4, §8, §10, §11 — unchanged, because this is the part of the game that is
already proven.

- **This is not an autorunner.** The player retains meaningful control at all times.
- **Flow is the product.** Traversal is a continuous line, not a set of isolated abilities.
- **Assisted, not autopilot.** traversal helps the player commit; it does not drive.
- **The environment is the opponent** (old §6).

### The wall-run ✅ CANON — verified 2026-09-12

**Jump, *then* Left Ctrl.** traversal dashes you into the wall and you run straight up it. Holding
Ctrl + forward into a wall does **not** climb — the runner grinds against the face, cycling
`Blocked.HitWall → Failling.Low → Landing.Move`. Measured in the Hub soak: **Z 67 → 1913, an
1,846 uu climb.** Codex §54 holds the detail and the trap.

---

## 9 · RACING ✅ CANON — A.1 ✅ confirmed by the DIRECTOR 2026-09-12

the reference game's *structure*, with the Runner where the car goes. Old §22 forbids "a traditional racing game
— the player traverses physically, not in a vehicle", and that still stands: we are taking
Underground 2's **shape**, not its vehicles.

| Event type | Game one | Notes |
|---|---|---|
| **Sprint** — A to B | 🎯 ships | The existing sprint system is already this |
| **Circuit** — laps | 🎯 ships | The five existing courses |
| **Outrun** — challenge a Runner you meet in free roam | 🎯 ships | the reference game's best idea |
| **Style** — flow scoring | 🎯 ships | Pays ¤; "flow is the product" |
| Drag, URL tournaments | 🔥 absurd | Not game one |

---

## 10 · COMBAT ✅ CANON

Carried from old §7, and §22's guard holds: **combat must not dominate, and the player should not
repeatedly stop to clear enemies.** Combat is something you do *while moving* — strike, throw and
recall are traversal verbs that happen to do damage.

Verified at 5.3 parity on 5.8: four styles at exact damage, hit windows read from the animation,
57 hits / 1,654 damage / 10 kills across a five-minute soak with zero refused swings.

**The `Sword` style is dormant** in game one — no mesh, no slash animation. It exists in the absurd
layer. *(delegated — DECISIONS E.9; closes an open [DIRECTOR] item.)*

---

## 11 · THE STORY 📝 DRAFT (structure ✅ CANON)

### The cast — roles are canon, names are placeholders

| Role | Job | Name |
|---|---|---|
| **The Organiser** | Gives the player the opportunity. Something in the framing is off. | [PLACEHOLDER] |
| **The Mentor** | Teaches, then warns the player to stop without fully explaining why. | [PLACEHOLDER] |
| **The Rival** | The favourite. What the player is up against. | [PLACEHOLDER] |
| **The Handler** | The phone voice between races — the reference game's Rachel. | [PLACEHOLDER] |

### The beat sheet — on steroids

Old §17's spine, restructured around the open world and the six gates. **Each beat has one job. If a
cinematic is not doing its job, cut it.**

| # | Beat | Job | Gate |
|---|---|---|---|
| 1 | **INTRO** | Sell speed before anything else. Under 90 seconds — if the player has not moved, it is too long. | — |
| 2 | **ARRIVAL** | The airport. Teach the controls without saying so. | — |
| 3 | **FREE ROAM I** | Three activities. Earn. No upgrading — the player feels the ceiling. | — |
| 4 | **THE SUMMONS** | The map locks to one icon. The handler calls. | — |
| 5 | **MOVIE 1** | The Organiser, the opportunity, the thing that is slightly off. | — |
| 6 | **CALIBRATION** | The refresher course. Competence, formally. | — |
| 7 | **THE TEST** | Box Arena. Prove it under pressure. | — |
| 8 | **SUIT-UP** | The set piece. Upgrading unlocks. **LACED UP.** | — |
| 9 | **ACT I** | Free roam, money, upgrades, challenges 1–3 | Gate 1 · PL 10 |
| 10 | **ACT II** | The Rival established. Challenges 4–6 | Gate 2 · PL 25 |
| 11 | **ACT III** | The cost — someone is hurt or lost. Challenges 7–9 | Gate 3 · PL 45 |
| 12 | **ACT IV** | The Mentor's warning. Challenge 10 | Gate 4 · PL 70 |
| 13 | **ACT V** | The ladder's top. Everything at once. | Gate 5 · PL 90 |
| 14 | **THE FINALE** | See §12. | Gate 6 · PL 100 |
| 15 | **CREDITS** | Music carries it (Codex §13C). | — |

### The open story decisions, carried forward

`S1` what this project *is* — ⬜ OPEN · `S2` the player was *given* the opportunity — ✅ CANON ·
`S3` the final reveal — ⬜ OPEN, and it is the finale cutscene · `S4` tone — ✅ CANON, and time of
day is now night · `S5` the player is silent — ✅ CANON (delegated) · `S7` Sequencer, with
slides-and-VO as the stand-in — ✅ CANON (delegated).

---

## 12 · THE FINALE ✅ CANON (delegated)

> *"At the finale race you are all decked out, all super duper fast and powerful and just cooking
> everybody. But you will never finish this race."* — the Director, 2026-09-12

Power level **100**. Every upgrade owned. The suit at its absolute ceiling, and the design's job in
this race is to make the player feel **unreasonable** — the opposition should be embarrassing.

Then, at a scripted beat while the player is winning, **the cutscene fires and the race ends without
a finish line.** Content: **[PLACEHOLDER: THE REVEAL]** — this is `S3`.

The player is **interrupted, not defeated.** They must never feel they lost; they must feel it was
taken. The game ends there, on the cliffhanger into game two, and rolls credits.

> ⛔ **REVERSED 2026-09-12.** Old §17 and the old beat sheet made **VICTORY — the player wins** a
> canon beat, followed by a final movie. The Director's brief replaces it: there is no
> victory, because there is no finish. The old beat is preserved in the archived Story. *(DECISIONS
> B.6, B.7, B.8.)*

---

## 13 · CINEMATICS ✅ CANON (delegated)

**Eight movies**: intro, one per gate (6), and the finale. `S7` is answered: **Sequencer in-engine**,
with **slides-and-VO as the stand-in** so the loop can be proven end to end long before a single
cinematic is finished. A stand-in that lets the whole game be tested is worth more than one finished
minute of film.

---

## 14 · TERMINOLOGY ✅ CANON

Fix names once — renaming later costs UI, audio and subtitle rework.

| Term | Use for |
|---|---|
| **this project** | The organisation / sport / place |
| **Runner** | A competitor |
| **Suit** | The PROJECT Mech Armor Racing Suit — the suit |
| **Course** | One race environment (never "map" or "level" in fiction) |
| **Line** | A chosen route through a course |
| **Event** | One race, on the map |
| **Gate** | A story race with a power-level requirement |
| **Power Level** | The 0–100 number |
| **Championship** | The ladder of gates |
| **LACED UP** | The achievement at the suit-up |
| **CONTINUE CHAMPIONSHIP** | Campaign homepage primary action |
| **[PLACEHOLDER: CURRENCY]** | Money |

---

## 15 · WHAT THIS PROJECT MUST NOT BECOME

Old §22, extended with the drifts this bible's new influences introduce.

| Drift | Guard |
|---|---|
| A generic shooter | Combat must not dominate |
| A generic parkour game | Movement serves a competitive racing structure |
| A traditional racing game | The player traverses physically, not in a vehicle |
| An autorunner | The player retains meaningful control |
| A combat arena game | The player should not repeatedly stop to clear enemies |
| A content-first project | Do not mass-produce content before the core is proven fun |
| **the reference game with cars** | We took the structure. The Runner is the car. |
| **the reference game's looter grind** | Twelve upgrades, not a rarity treadmill. Power level is a gate, not a slot machine. |
| **A the reference game clone** | The traversal is the reference game's. The *point* is the race. |
| **A cutscene delivery system** | If the player has not moved in 90 seconds, cut the movie. |

---

## 16 · DONE LOOKS LIKE 🎯

Game one is done when a player can go from the intro cutscene to the finale interruption **without a
developer touching anything**, and every line below is ticked by a proof.

| # | Acceptance | Proof |
|---|---|---|
| 1 | The whole loop of §3 runs end to end | A headless walk-through self-test + the suite run |
| 2 | Money is earned from every source and spent in the garage | `proj.economy.*` self-test asserting exact balances |
| 3 | Power level is exactly the sum of owned upgrades | Self-test: buy all 12, assert 100 |
| 4 | Every gate opens at its threshold and refuses below it | Self-test walking 0→100, asserting each gate's open/closed transition |
| 5 | The refusal names the exact shortfall | Screenshot of the refusal UI |
| 6 | All ten challenges gold-able, gated per act | One self-test per challenge |
| 7 | The world: airport + districts, map, fast travel, ambient events | Stills + a free-roam soak |
| 8 | Eight cinematic slots filled, stand-ins acceptable | The loop test passes through all eight |
| 9 | The finale fires its cutscene at the scripted beat, with no finish | Self-test asserting the race never registers a FINISH |
| 10 | 4–6 hours, PC, single-player | A timed play-through |

---

## 17 · THE PLACEHOLDER REGISTER

Everything the Director still owns. Ordered by what blocks engineering soonest.

| # | Placeholder | Blocks | Urgency |
|---|---|---|---|
| 1 | **CURRENCY** name | Economy UI strings | Soon — cosmetic, but it is in every screen |
| 2 | **CITY** name | World, UI, fiction | Soon |
| 3 | **DISTRICT COUNT** and their names | World build | **Blocks §4 work** |
| 4 | Challenge names ×10 | Challenge UI | Medium |
| 5 | Gate / story-race names ×6 | Map, UI | Medium |
| 6 | **THE REVEAL** (S3) | The finale cutscene's content | Blocks cinematics, not the loop |
| 7 | Cast names ×4 | Dialogue, subtitles | Medium |
| 8 | S1 — what this project *is* | The whole story's meaning | Not blocking the build |
| 9 | GAME TWO and GAME THREE one-liners | Nothing yet | Low |

---

## 18 · THE CONTRADICTION REGISTER

Every place the 2026-09-12 brief disagreed with the old bible, and how it was resolved. **Nothing was
resolved silently.**

| # | Old canon | New brief | Resolution |
|---|---|---|---|
| 1 | §17 beat 12: **VICTORY — the player wins** | *"you will never finish this race"* | ⛔ **REVERSED 2026-09-12.** No victory; the finale is interrupted. §12. |
| 2 | §17: **TRAINING MAP** before the championship | Calibration comes *after* the first story movie | ✅ Resolved: the training beat moves. The airport's free roam now teaches implicitly, and calibration is a formal refresher at beat 6. |
| 3 | §22: **"not a traditional racing game"** | *"plays almost exactly like the reference game"* | ✅ Resolved: the reference game's **structure**, not its vehicles. The Runner is the car. Added as an explicit guard in §15. |
| 4 | §17: a **five-event championship** | An open world with story gates | ✅ Resolved: the five events survive as *courses inside* the open world; the championship becomes the six gates. Nothing is discarded. |
| 5 | §18: build campaign infrastructure **only when the core is proven** | Build the campaign now | ✅ Resolved: the gate is declared **passed** — suite run 6/6, strike and throw at exact parity, five consecutive 5-minute soaks at 14/14, and the DIRECTOR has played it. *(DECISIONS F.2 — ✅ confirmed by the DIRECTOR 2026-09-12.)* |
| 6 | S4: **time of day ⬜ OPEN**, and blocking the art pass | *(not addressed)* | ✅ Resolved: **night**, on the emissive-marker argument. *(A.20 — ✅ confirmed by the DIRECTOR 2026-09-12.)* |
| 7 | §16 racing scope: races are the product | *"you should be allowed to not race all the races"* | ✅ Resolved: races are optional individually, mandatory in aggregate, enforced by power level and the 1.6× headroom rule. §5. |
| 8 | Old bible has **no economy at all** | Money, upgrades, power level | ✅ New system. §5. Nothing contradicted. |

---

*Otto, 2026-09-12. Everything above marked `(delegated)` is mine and reversible in one word —
see `DECISIONS.md`. Everything else is the Director's, carried forward intact.*
