# Morning report — 2026-09-12 (evening session, OTTO)

## Is the game green?

**Final nightly on `e1f5f65e`: GREEN — 14 checks passed, 0 failed.** Build · strike 4/4 · throw 3/3 ·
economy 52 checks · 0 profile writes · challenges 21 checks · 0 profile writes · log health ×4 ·
suite run 6/6 · 6 stills · git clean. No locks or checkouts held.

- Started the session GREEN 12/12 on `2d74315f` (nightly `_1519`).
- The nightly on `37b71e09` went **RED** (2 fails, both from one crashed process). Its throw test died
  at frame 0 inside the ENGINE: `Array index out of bounds: 7 into an array of size 0`, with a stack of
  Niagara / NiagaraEditor / Slate. It crashed **before `ProjRaceRuntime` had even loaded**, so no project
  code ran. The identical command re-run passed `CYCLETEST PASS | 3 cycles`. Logged under P2.

## Done, with proof

**1. Winning a story gate now restocks the shop** (`37b71e09`). Before this, tiers were enforced but
never advanced.
- Gate2 hands over tier 2, and Gate4 hands over tier 3.
- `CompleteGate()` refuses a gate that is unknown, already cleared, out of order, or one the player would
  be refused entry to.
- Save v8 stores the cleared gates, and the tier is rebuilt from them on load.
- `proj.economy.test` has **52 checks** (was 31). The key one: *"WINNING GATE2 STOCKS TIER 2 - tier 2,
  ceiling 64"*, in a section with no `UnlockTier` call.
- Across processes: run A cleared Gate1 and Gate2 → `TIER 2 UNLOCKED`; a fresh run B loaded
  `balance 987599, 5 upgrade(s), power 40, tier 2, 2 gate(s) cleared`.
- ⚠️ Nothing calls `CompleteGate` in play yet. The gates have no races (M3/M4).
- Evidence: `tiers_2026-09-12\`.

**2. Found and fixed: the nightly was writing to your save.** The economy and challenge self-tests
wrote to the ACTIVE profile **37 + 8 times a night**, while the script's comment said they "never save".
- Only test profiles exist on disk, so nothing real was lost. It had left `proj_sprint_test` at tier 3.
- A guard now refuses those writes at the point of saving.
- The tests assert the exact refused count (55 / 8) and an identical save afterwards.
- The nightly now asserts **0** save writes and the exact check counts (52 / 21).

## Not done, and why

**Item 2 (the suit changes how it feels): the seam is not proven, so nothing is built yet.**
Skill_Run top speed: baseline 4240.1 · with `MaxWalkSpeed` set to 300 → 2166.2 · with 1800 → 2146.9.
300 and 1800 giving the same number means the engine's `set` command disturbed something without
showing what, and `displayall` wrote no readback.

In the code, traversal caps its own velocity through a vendor script setting (`MaxSpeed`, rule 9), while
the boost borrows `MaxWalkSpeed`. So a top-speed upgrade that writes `MaxWalkSpeed` may never reach what
the player feels. **Next:** a `proj.*` command that sets and logs the pawn's own value, then re-run the
three. Evidence: `suitstats_seam_2026-09-12\SEAM.md`.

Item 3 (the last five challenges) was not reached.

## Decisions — one word each (my recommendation first)

1. **Gates must be won in order** (Gate2 refused before Gate1)? — **ladder** / free
2. **Tier handover at Gate2 → T2 and Gate4 → T3**? — **yes** / other
3. **No upgrading before the suit-up** (a "tier 0", bible beat 3)? — **yes, when the suit-up exists** / no
4. **If traversal's own cap is what governs top speed**, may I patch the vendor to scale it (rule 9)? —
   **not yet, probe first** / yes / never
5. C.1 — no flight in game one — **no**
6. A.12 — power level from upgrades only — **upgrades**
7. A.20 — night only — **night**
8. A.1 — the reference game structure, runner not car — **structure**
9. F.2 — the core is proven — **yes**
10. DISTRICT COUNT (blocks M3) · currency name · city name — your words
11. Private GitHub repo with paid LFS, about $5/mo (money + publishing) — yes / **not yet**
12. the reference game capture for `Videos\Captures` — still missing, so no Heat specifics were written

## Might disagree with

- #1: I made the gates a strict ladder. Otherwise Gate2 then Gate4 would skip a story race and still
  hand over tier 3.
- The self-tests end by reloading the economy from disk. Run by hand in the middle of play, that throws
  away money earned since the last purchase, because earning does not save until something is bought.
  Correct for the nightly, a trap for a human with a console.

## Next

The probe command for item 2 → re-run the seam → then `UProjSuitStats` with top speed only, plus a table
of proposed magnitudes for you.

---

# Addendum — "do everything you recommended"

**Nightly on `4c100dd4`: GREEN — 14 checks passed, 0 failed.** Build · strike 4/4 · throw 3/3 ·
economy 52 checks · 0 profile writes · challenges 21 checks · 0 profile writes · log health ×4 ·
suite run 6/6 · 6 stills · git clean. No locks held — the editor is free for the vendor packs import.

## Done

- **Decisions recorded as yours.** A.1, A.12, A.20, C.1 and F.2 are now marked in the bible as your
  canon, not delegation. The four new ones are in DECISIONS.md as Battery G: the ladder, Gate2→T2 and
  Gate4→T3, no upgrading before the suit-up, and probe before any vendor patch. Also recorded: the paid
  repo is *not yet*.
- **The probe ran, with a real instrument this time.** `proj.move.walkspeed` sets and reads back the
  player's own `MaxWalkSpeed`:

| Cap | Read back mid-run | Speed mid-run | Run-window peak |
|---|---|---|---|
| 600 (default) | 600 | **1200.0** | 3988.4 |
| 300 | 300 | **1200.0** | 3763.2 |
| 1800 | 1800 | **1200.0** | 4065.5 |
| 6000 | 6000 | **1200.0** | 3533.6 |

**`MaxWalkSpeed` does not govern traversal speed.** The value held exactly, and the runner still ran
exactly 1200 uu/s across a 20× range. traversal's 5000 cap isn't binding either. The 1200 is traversal's
own run speed, and it is set in its content, not in any C++. Per your G.4, no vendor patch. The next
probe is read-only: find that setting.

**The run challenge's peak number can't prove a speed upgrade.** Identical input gave 3534–4066. A
sustained-speed measure comes first.

## Still needs your words

City name · currency name · district count (blocks M3) · an the reference game capture.
