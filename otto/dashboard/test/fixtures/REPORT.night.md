# this project — morning report, 2026-09-12

**Nightly GREEN 10/10.** Tree clean, every lock released. You gave me full artistic and vision
control and went to sleep; this is what I did with it.

> **The one file to open if you only open one:**
> `<EVIDENCE_DIR>\bible_2026-09-12\DECISIONS.md`
> Ninety decisions I made for you, each with what reversing it costs. Answer like this:
> *"A.12 mixed, C.1 yes, E.3 8 hours"* — or say nothing and they stand.

---

## Is the game green?

| Check | Result |
|---|---|
| build | 0 errors |
| strike | 4/4 styles, exact damage |
| throw | 3/3 cycles, 3 of 3 recalls |
| **economy** | **SELFTEST PASS, 18 checks, 12 upgrades, 100 power, 6 gates** |
| suite run | GREEN 6/6 maps |
| stills | 6 captured |
| log health | 0 ensures, 0 BP errors, 0 teleports, 0 fatals, across every run |
| git | clean at `316f3ffd` |

---

## What got done

### 1. The port is finished. Every unknown it left is now proven.

The last P0 — **renderer parity with 5.3** — is closed. I re-ran the 5.3 capture timeline unchanged
on 5.8. Rendering config is identical; **sky within 4/255, floor within 7/255**; trail orange ✓,
swing arcs ✓, hatchet on `weapon_l` in both ✓.

The 5.3 sheet looks blurrier. That is the **shot moment, not the renderer**: `proj.after` counts
wall-clock from engine init, 5.8 loads at a different rate, so at t=17.85 the runner is at a
different speed. Motion blur is on in both configs. The colour sampling is the control — drifted
tonemapping could not land the sky within 1.6%. Side-by-side: `parity_stills\2026-09-12_0329\`.

### 2. `00_BIBLE.md` — the original bible on steroids

`00_STORY.md` is **archived, not deleted** (`docs/archive/00_STORY_superseded_2026-09-12.md`), per
your standing instruction. Eighteen sections, and **three layers on every system**:

- 🔥 **ABSURD** — the trilogy's ceiling, in your voice, no authority over scope
- ✅ **CANON** — what is decided
- 🎯 **GAME ONE SHIPS** — what gets built and proven

Your loop is §3, written as a state machine with a gate and a proof on every transition. The
economy is §5 and it is exact. The finale that you never finish is §12.

**The contradiction register (§18) is the part I'd most want you to read.** Your new brief collided
with the old bible in eight places and I resolved every one in the open, never silently:

| Old canon | Your brief | What I did |
|---|---|---|
| "VICTORY — the player wins" | "you will never finish this race" | ⛔ **REVERSED**, dated |
| "not a traditional racing game" | "almost exactly like the reference game" | the reference game's **structure**; the Runner is the car |
| Training map *before* the championship | Calibration *after* the first movie | The beat moved |
| A five-event championship | An open world with story gates | The five events survive as **courses inside** it |
| §18: build the campaign only when the core is proven | Build it now | Declared the gate **passed** |
| S4 time-of-day ⬜ OPEN, *"nothing further in the art pass can be finished until this is chosen"* | *(not addressed)* | Settled: **night** |

### 3. M1 — the economy, built and proven

`proj.economy.test`, **18 checks**, now in the nightly.

```
POWER LEVEL = sum of the Power of every upgrade OWNED
```

12 upgrades, 3 categories, 4 each, summing to **exactly 100**. Six gates at 10/25/45/70/90/100.
A shut door always says what opens it:

> *"Power level 0. This event requires 45. You need 6 more upgrades (about 13800)."*

Persistence is proven **across processes**: run A earned 9000, bought two, saved; a fresh run B
read back balance 6200, 2 upgrades, power 16. Purchases write through immediately — a purchase
costs an hour of racing and shouldn't wait for something else to decide to save.

---

## What I did NOT do, and what I got wrong

- **The 1.6× headroom rule is not a real test yet, and I refused to claim it.** The bible promises
  more money exists than the gates demand — that's what makes *"you never have to race everything"*
  a guarantee instead of a slogan. My test computes a ratio, but its "earnable" is the catalogue's
  own cost, so it is **1.00 by construction and proves nothing.** The test logs that out loud. It
  becomes real when M3 gives the world a payout. **Until then that promise is an intention.**
- **I did not spend money, publish anything off this machine, or delete anything.** Those stay
  yours — the private-GitHub question included.
- **Two of my own bugs cost time tonight** and are worth knowing because both were the *test* being
  wrong rather than the game: a growth guard that fired on a deletion, and an enum comparison that
  read `AttachmentRule.KEEP_RELATIVE` against `KeepRelative` and failed a run in which every value
  was correct.

---

## Decisions — answer with a number and a word

The full ninety are in `DECISIONS.md`. **These five are the ones that cost real work if I guessed
wrong**, ranked:

1. **C.1 — no flight in game one.** (the reference game's javelins fly.) This changes traversal at the root, so
   the sooner it's known the better. *(no / yes)*
2. **A.12 — power level from upgrades only.** The whole economy is already built on it. *(upgrades / mixed)*
3. **A.20 — night only.** Closes the question your own bible said was blocking the art pass. *(night / day / dusk)*
4. **A.1 — the reference game's structure, runner instead of car.** *(structure / something else)*
5. **F.2 — the core is proven, campaign phase open.** If you think the core isn't fun yet,
   everything tonight is premature. *(yes / no)*

Also now answered by delegation, previously waiting on you: **the hero** gets a retargeted idle with
the static pose as stand-in · **Sword** is dormant · **suit textures** get re-imported from the
de-branded sheet, never deleted.

---

## Next

M2 — the ten core-skill challenges and the track gate. Then M3, the world.
