# BACKLOG.md — what to work on, in order

> The Director reorders this file; agents pull from the top. Anything in **P0** is taken before
> anything in **P1**. Within a band, take the top item you can finish *and prove* in the time available.
> Add what you discover. Tick items off with the proof line. The loop is in `00_RULES.md`.
> `[DIRECTOR]` = needs a Director decision before it can be done — skip it, ask in the report.
>
> **2026-09-12: the campaign phase is open.** `00_BIBLE.md` supersedes `00_STORY.md` and declares old
> §18's "build campaign infrastructure only when the core is proven" gate PASSED — suite run 6/6, strike
> and throw at exact 5.3 parity, five consecutive five-minute soaks at 14/14, and the DIRECTOR has played it.
> **M1–M5 below are game one**, in the build order the bible's §F.3 settles. They are the work now; the
> P-bands beneath them are the leftovers of the port and stay in priority order under the milestones.

---

## M1 — the economy, headless *(the bible §5)* — **DONE except the headroom rule**
*`proj.economy.test` SELFTEST PASS, 52 checks (exact count asserted), in the nightly. 2026-09-12.*

- [x] **Currency and the wallet.** `UProjEconomySubsystem`, a GameInstance subsystem so it survives level
      travel. **Persistence proven across processes**: run A earned 9000, bought two, saved; a fresh
      run B read back balance 6200, 2 upgrades, power 16. Purchases write through immediately.
- [x] **The 12-upgrade catalogue**, 4 per category, config-overridable from `DefaultGame.ini` — and a
      PARTIAL config override is refused rather than merged, because a catalogue whose power no longer
      sums to 100 would break every gate and look like a design fault instead of an ini typo.
- [x] **Power level = the sum of owned upgrades**, computed in exactly one place. Buying all twelve gives
      **exactly 100**, and the running total is asserted after every single purchase.
- [x] **The six gates** at 10 / 25 / 45 / 60 / 85 / 100. A walk from 0 → 100 asserts every gate is shut
      below its threshold and open at or above it, and that all six open.
- [x] **The refusal names the shortfall** — *"Power level 0. This event requires 45. You need 6 more
      upgrades (about 13800)."* The UI still of it waits on M3.
- [x] **Part tiers — the story, not money, stocks the shop.** the reference game's rule. Tier 1 ceiling **32**,
      tier 1+2 **64**, all three **100**; two gates per tier. `proj.economy.test` is now **31 checks**,
      and the one worth having is *"gate 3 (45) is REFUSED at tier 1 with 999,999 in the wallet"* —
      with the refusal blaming the **tier**, not the wallet. Closes the hole where a free-roam grind
      could reach power 100 before the first story race. Save version 7. 2026-09-12.
- [x] **Tier unlocks wired to story progress.** `CompleteGate()` records a story race won and hands
      over the tier its gate names: **Gate2 → tier 2, Gate4 → tier 3**. It refuses unknown, repeated,
      out-of-order and not-enterable gates. Save **version 8** stores `ClearedGates`, and the tier is
      derived from them on load (repaired upward, never down). 21 new checks; the one worth having is
      *"WINNING GATE2 STOCKS TIER 2 - tier 2, ceiling 64"* in a section with **no** `UnlockTier` call.
      Across processes: run A cleared Gate1 + Gate2 → `TIER 2 UNLOCKED`; fresh run B loaded
      `power 40, tier 2, 2 gate(s) cleared`. Evidence: `<EVIDENCE_DIR>\tiers_2026-09-12\`.
      2026-09-12.
- [x] **The self-tests no longer write the player's profile.** Found while wiring the above: the
      nightly's comment said the economy test "never saves", but every purchase wrote through —
      **37 profile writes a night**, plus **8** from the challenge test, into whichever profile was
      active (a test profile, luckily; it was left at tier 3). `FProjScopedSaveSuppression` refuses at
      the point of writing; each test asserts the exact refused count (55 / 8) and an identical save
      afterwards; the nightly asserts **0** `[ProjSave] Wrote` lines and the exact check counts. 2026-09-12.
- [ ] **Call `CompleteGate()` from a real story race.** ⚠️ Nothing in play calls it yet — the six gates
      have no races (`[PLACEHOLDER]`, M3/M4). The chain *gate won → tier handed over → saved → loaded*
      is proven; the story race that reports "won" is the missing link. Blocked on the first gate race.
- [ ] **The suit-up should open the shop.** Bible §3 beat 3 says free roam I has *"no upgrading"* and
      §5 says tier 1 unlocks *"after the calibration and suit-up"* — but a fresh profile stocks tier 1
      from its first minute. Needs a pre-suit-up "tier 0" and a beat that hands tier 1 over. Touches
      the fresh-profile checks; blocked on the suit-up set piece existing (M4-ish).
      `[DIRECTOR] ANSWERED 2026-09-12: yes — build it when the suit-up exists.` Also confirmed the same
      night: gates are won in order (the ladder), and the handover is Gate2 → T2, Gate4 → T3.

## M1c — the suit changes how the game FEELS *(the reference game's "upgrade your suit")*
- [ ] **Prove which ceiling governs traversal top speed, before `UProjSuitStats` exists.** Rule 3.
      Seam probe 2026-09-12 (Hub, Ctrl+W, 10 s `Skill_Run` window): baseline **4240.1** uu/s (M2's
      proof was 4259.7), engine `set CharacterMovementComponent MaxWalkSpeed 300` → **2166.2**,
      `... 1800` → **2146.9**. ⚠️ **NOT PROVEN:** 300 and 1800 give the same number, and `displayall`
      wrote no readback to the log, so `set` disturbed something without showing what. Code reading:
      traversal caps its own velocity via `MoveControlSettings.MaxSpeed` per vendor script asset
      (`vendor.cpp:983`, rule 9), while the boost borrows `MaxWalkSpeed`
      (`ProjMovementSubsystem.cpp:312`) — so a stat that writes `MaxWalkSpeed` may never touch what
      the player feels. **Next:** a `proj.*` command that sets `MaxWalkSpeed` on the tracked pawn only
      and logs before / after / at window end, then re-run the three. Magnitudes stay the DIRECTOR's
      (ask-first 1). `[DIRECTOR] ANSWERED 2026-09-12: probe first — no vendor patch until the probe proves
      traversal's own cap is the governor.`
      **v2 PROVEN 2026-09-12 with `proj.move.walkspeed`** (sets and reads back the player's component
      only). With `MaxWalkSpeed` at 300 / 600 / 1800 / 6000, the value held and read back exactly.
      The runner held **exactly 1200.0 uu/s** mid-run in all four runs. **`MaxWalkSpeed` does not govern
      traversal.** traversal's 5000 cap isn't binding either. The 1200 is traversal's own run speed.
      Skill_Run's peak is too noisy to prove a stat (3533.6–4065.5 on identical input).
- [ ] **Find where traversal's 1200 uu/s run speed is set**, and whether PROJECT can scale it without patching
      the vendor (a script-asset property, a brain variable, or a runtime parameter it exposes). Read-only
      first; decision G.4 forbids a vendor patch until this is proven.
      **Narrowed 2026-09-12, not proven:**
      - No C++ sets a 1200 run speed.
      - A byte scan of the traversal `.asset`s finds 1200.0 only in `ABP_PA_FM_Demo`, an **animation**
        Blueprint. No script or brain asset has it.
      - Hypothesis: the run speed comes from root motion, because Codex §54 says traversal's traversal
        montages keep theirs.
      - `AnimPlayRateAdjust` is not a lever: it derives the play rate *from* speed
        (`vendor.cpp:2175`).

      **Next probe (engine API, no vendor patch):** wrap `ACharacter::SetAnimRootMotionTranslationScale`
      in a `proj.*` command, then run the same input at scales 0.5 / 1.0 / 1.5.
      - Speed moves to about 600 / 1200 / 1800: root motion is the lever for suit top speed.
      - Speed stays at 1200: the source is traversal's own RootMotionSources
        (`vendor.cpp:1641`), which that scale does not touch.

      Evidence: `suitstats_seam_2026-09-12\SEAM.md`.
- [ ] **Add a SUSTAINED-speed measure** (median speed over the window) to the Run challenge harness, so
      a top-speed stat can be proven against something steadier than the 530 uu/s noise of a peak. Evidence: `<EVIDENCE_DIR>\suitstats_seam_2026-09-12\SEAM.md`.
- [ ] **The 1.6× headroom rule** (bible §5). ⚠️ **Deliberately NOT claimed.** The self-test computes a
      ratio, but its "earnable" is the catalogue cost rather than the world's payout, so it is 1.00 by
      construction and proves nothing. The test SAYS so rather than passing quietly. **This becomes a
      real test when M3 gives the world something to pay** — and until then, "you never have to race
      everything" is a design intention, not a measured guarantee.
      Evidence: `<EVIDENCE_DIR>\economy_2026-09-12\`.

## M2 — the challenges and the track gate *(the bible §6)* — **DONE**
*`proj.challenge.test` SELFTEST PASS, 21 checks (exact count asserted), in the nightly. 2026-09-12.*

- [x] **Ten core-skill challenges**, bronze/silver/gold, acts holding 3/3/3/1. The ladder is asserted in
      **both directions** at the boundary — exactly-gold, one-off-gold, below-bronze — because nine
      challenges are higher-is-better and `Skill_Line` is a time, and a shared threshold struct would
      have inverted it and handed **gold to the worst run**.
- [x] **Race tracks unlock only when the act's challenges are all gold.** The gate opens on the LAST
      gold and not one attempt before, and **all-silver does not open it**. The refusal names exactly
      which challenges still need gold.
- [x] **The live seam is proven** (rule 3). `Skill_Run` and `Skill_WallRun` measure the real pawn through
      a ticker: in the Hub, real Ctrl+W gave **4259.7 uu/s → GOLD**, and a real jump-then-Ctrl gave
      **337.1 uu climbed → SILVER**. The silver is the evidence: a fake measurement returns 0 or lands
      exactly on a threshold, and a real one falls awkwardly between two medals. The act-1 gate then
      correctly stayed shut because of it.
- [x] **Strike, Throw and Recall wired to live counters** — five of ten challenges now measure the game.
      A window snapshots the subsystem's counter at the start and scores the **delta across its own
      span**, so a challenge measures what happened during it rather than everything since map load.
      Measured: 3 swings produced **7 real hits** (the multi-window flurries of Codex §54) → BRONZE,
      and a throw scored 1 → BRONZE. ⚠️ A counter that cannot be read **refuses to open the window**
      rather than scoring 0, because "no subsystem" and "a real zero" would otherwise be the same
      medal.
- [ ] **Wire the last five: Boost, Ledge, Dash, Dodge, Line.** They still take a handed-in score and
      `proj.challenge.status` labels them `handed in` rather than pretending. Each needs a counter that
      does not exist yet (boosts spent, ledges grabbed, dashes, hazards dodged, route time).
      Evidence: `<EVIDENCE_DIR>\challenges_2026-09-12\`.

## M3 — the world *(the bible §4)*
- [ ] **The airport district**, and the opening free roam. `[DIRECTOR]` — needs `[PLACEHOLDER: DISTRICT COUNT]`.
- [ ] **Map screen, fast travel to visited landmarks, ambient events** (outruns, time trials, hazard runs).
- [ ] **The five existing courses placed as destinations** in the world. Nothing rebuilt.

## M4 — the cinematic stand-ins *(the bible §13)*
- [ ] **Eight movie slots** — intro, six gates, finale — filled with slides-and-VO stand-ins so the whole
      loop can be walked end to end long before a frame of film exists. Proof: the loop test passes
      through all eight.

## M5 — the finale *(the bible §12)*
- [ ] **The interruption.** At power level 100, the finale fires its cutscene at a scripted beat and the
      race **never registers a FINISH**. Proof: a self-test asserting no FINISH line is ever logged and
      the cutscene trigger fired.

---

## P0 — closed. Every port unknown is proven.

## P1 — visible quality
- [ ] **"Sprint Test" label overlaps the music card** on the front-end menu (bottom-left). Cosmetic,
      seen in `stills_2026-09-11_58PORT\garage58_Menu00000.png`.
- [ ] **the hero stands in bind pose in the garage.** the base template's `MM_Unarmed_Idle_Ready` is built for
      `SK_Mannequin` (161 bones); the hero has its own 28-bone skeleton, so the stage correctly refuses to
      play it. Needs either an idle authored/retargeted onto the hero's skeleton, or a deliberate pose.
      Codex §52. `[DIRECTOR] ANSWERED 2026-09-12 (delegated): retarget an idle; the static pose ships as
      the stand-in if retargeting slips. Bible §7, DECISIONS E.8.
- [ ] **Re-import the suit textures from the de-branded sheet.** `[DIRECTOR] ANSWERED 2026-09-12: re-import,
      do not delete — nothing gets deleted, and game one is primarily about the suits.*
      `/Game/UI/Suits` (~2.5 MB) still holds the branded originals with real F1 liveries, which is the
      actual shipping blocker (Codex §51). The clean replacement already exists and is unused:
      `Tools/SuitArt/suitLineup_FICTIONAL.png`, every team and sponsor mark invented
      (SCUDERIA CREMISI, IRONHAUS, HARRIER, ARGENT, NOCTURNE). Re-crop and re-import from it via
      `Tools/proj_import_suits.py`, then confirm the five crops and the backdrop still read at panel
      size. ASSET lock + editor. Proof: the imported textures carry no real-world mark, and the event
      panels still render.
- [ ] **`Sword` strike style is UNAVAILABLE** — no sword mesh and no slash animation exist.
      `[DIRECTOR] ANSWERED 2026-09-12 (delegated): DORMANT in game one; it lives in the bible's absurd
      layer. No work needed — this item stays only so nobody re-discovers it as a bug.
      Bible §10, DECISIONS E.9.

## P2 — engineering debt
- [ ] **Rare engine crash at startup killed one nightly self-test.** 2026-09-12 nightly `_1544`:
      `throw.log` died at frame 0 with `Array index out of bounds: 7 into an array of size 0`,
      stack entirely engine (`Projects` → `Niagara` → `NiagaraEditor` → `SlateRHIRenderer` →
      `SlateCore`), right after `ToolMenus` loaded and **before `ProjRaceRuntime` loaded** — no project
      code ran. The identical command re-run passed `CYCLETEST PASS | 3 cycles`. The previous three
      nightlies had 0. If it recurs, give `run_game` in `otto_verify.sh` one retry on a log that
      never reached `ProjRaceRuntime`, and count the retries in the report so a flake stays visible.
- [ ] **107 Blueprint compile errors in vendor demo content**, surfaced by loading every Blueprint
      during the enum audit (2026-09-12). Eight assets: `BP_FMDemoBrain`, `BP_BTCharacter`,
      `BP_traversalScript_AttributeUI`, `ABP_UE5ToGenie`, `vendor`,
      `vendor`, `vendor`, `vendor`. Three kinds: legacy
      `InputAxis` events (the demo predates Enhanced Input), deprecated `Get SkeletalMesh`, and
      `Get Attribute` / `Break <unknown struct>` nodes whose pins no longer exist.
      **Not a port regression** — the same error class is in the UE **5.3.2** log of 2026-09-09
      (`APP_BACKUPS/verify_import.log`, on `AB_Bow`), and everything works: the brain drives
      traversal at 2,700+ uu/s through hundreds of traversals. Vendor demo content, so rule 9 applies.
      Evidence: `enum_port_audit_2026-09-12/blueprint_compile_errors.txt`.
- [ ] **Vendor deprecation warnings (10, all C4996).** `USkinnedMeshComponent::SkeletalMesh` ->
      `GetSkeletalMeshAsset()`, `SetMasterPoseComponent` -> `SetLeaderPoseComponent`,
      `UClass::ClassDefaultObject` "private in the next release". Harmless on 5.8, will break on 5.9+.
- [ ] **Vendor uninitialised-property errors (29 lines).** All `vendor` raw `ObjectProperty`
      members. Non-fatal, noisy in every log.
- [ ] **Backups include `.git`** (6 GB instead of 3.4 GB). Exclude it — git already keeps that history.
- [ ] **Off-machine backup.** `[DIRECTOR] ANSWERED 2026-09-12: not yet` — no paid GitHub/LFS repo for now; git
      history on C: plus the evidence zips on Z: remain the record. Ask again before anything irreplaceable
      exists only on this machine.

## P3 — nice to have
- [ ] A `proj.*` command to dump the current parity status in one line, for the nightly report.
- [ ] Trim `VIBE_CODEX.md` (~3,000 lines): move post-mortems older than the port to `VIBE_ARCHIVE.md`.

---

## Done
- [x] **The editor without a human — `Tools/otto_editor.sh` + App MCP.** 's in-editor MCP server
      (Epic, Experimental) enabled with AllToolsets (4eb712a5), localhost-only at `http://localhost:8000/mcp`,
      registered in Claude Code as `app`. The DIRECTOR accepted the UE EULA note on LLM data. The script opens and
      closes the editor unattended, around the builds and nightlies that need it closed.
      **Proven twice, unattended:**
      - MCP up after **24 s** and **23 s**.
      - `probe` PASS both times: **52 toolsets**.
      - `call EditorToolset.LogsToolset GetLogEntries` returned the editor's own
        `Starting MCP server on port 8000` line.
      - `stop` graceful in **7 s** both times, not forced, 0 lingering processes, lock released.
      - A **the base templateEditor build right after `stop`: Succeeded**. Earlier the same night, a hand-opened editor's
        Live Coding had refused a build.

      **Also:** `bAutoStartServer=True` in `DefaultEditorPerProjectUserSettings.ini`, so a hand-opened editor
      serves MCP too.

      ⚠️ **Not yet proven:** `watch --restart` against a real crash, and whether an unsaved MCP change survives
      `stop`. 2026-09-13.
- [x] **Renderer stills vs 5.3 references — PARITY GREEN.** `Tools/proj_parity_stills.sh` re-runs the
      5.3 capture timeline unchanged on 5.8. Rendering config is **identical** to the 5.3 baseline
      (`MotionBlur=True`, `AntiAliasingMethod=4`, RT off). Sky within **4/255**, floor within **7/255**.
      Trail orange ✓, swing arcs ✓, hatchet on `weapon_l` in both sheets ✓, 0 teleports, 0 BP errors,
      0 refused swings. The 5.3 sheet's heavier motion blur is the SHOT MOMENT, not the renderer —
      `proj.after` is wall-clock from engine init and 5.8 loads at a different rate, so a pixel-identical
      sheet is not achievable and is not the test. Side-by-side: `PARITY_53_vs_58.png`.
      Evidence: `<EVIDENCE_DIR>\parity_stills\2026-09-12_0329\`. 2026-09-12.
- [x] **The TEnumAsByte content risk — there is no risk.** `Tools/proj_enum_port_audit.py`, **GREEN 9/9**.
      The type change is real (the `.gen.cpp` now emits `FEnumPropertyParams` where 5.3's `TEnumAsByte`
      emitted `FBytePropertyParams`), but **nothing on disk carries a value to lose**: 4,590 `.asset`
      files byte-scanned, **0** contain `LocationAttachmentRule` / `RotationAttachmentRule` /
      `ScaleAttachmentRule` — `Fvendor` is never a UPROPERTY member, only a function parameter,
      so the only possible storage is a Blueprint pin default, whose name would appear verbatim. And
      `OwnerActorNetType` is `BlueprintReadOnly` with no `EditAnywhere` (so unauthorable in a defaults
      panel), assigned at spawn by `vendor.cpp:179`; 0 Blueprint subclasses of
      `vendor` exist. A non-default round trip (`SnapToTarget`) also passes set/read-back
      and text export, so a value **would** survive if one were ever authored.
      Evidence: `<EVIDENCE_DIR>\enum_port_audit_2026-09-12\`. 2026-09-12.
- [x] **Vendor ensure in long sessions.** `FM_GettraversalComponent` called `GetComponentByClass`, which
      ranged-for's the pawn's `OwnedComponents` while traversal's own brain spawns a dash-trail
      NiagaraComponent on `Move.Start.Run` and ABP_MOVEMENT evaluates the function on a BlendListByBool
      exposed input. `PROJECT PATCH 2026-09-12` iterates a copy. **Before: 2 of 4 five-minute soaks hit it.
      After: 0 of 5.** Codex §54. 2026-09-12.
- [x] **Wall-run driven and asserted.** Jump then Left Ctrl (the DIRECTOR's input grammar). `otto_soak.sh`
      GREEN 14/14 five times running; climbs measured at 302, 340, 342 and **1846 uu** (Z 67 -> 1913).
      2026-09-12.
- [x] **Five-minute Hub soak.** `Tools/otto_soak.sh` — **GREEN 13/13**: survived the full 5 min to
      its scheduled quit, 96 traversals, top 2752 uu/s, 93% of the run traversing, 35 swings / 0 refused
      / 57 hits / 1654 damage, 10 kills and 10 respawns, and 0 crashes, 0 ensures, 0 teleports, 0 BP
      errors, 0 skeletal-mesh DI warnings. It took three fixes to become a real measurement: the flow
      probe's elapsed time (194 days), the TELEPORT? false alarm on wall-running, and the soak's own
      design — holding W for 5 min left the runner 28,402 uu from the nearest dummy, swinging at
      nothing while every error count stayed clean.
      Evidence: `<EVIDENCE_DIR>\hub_soak\2026-09-11_2313\`. 2026-09-11.
- [x] **Traversal with combat.** `Tools/proj_traversal_combat.sh` — Ctrl+W held, 4 swings and a throw
      mid-traversal, 12 assertions, **GREEN 12/12** on `L_BoxArena`: 42 traversals, top 2627 uu/s,
      peak pawn velocity 2264 uu/s under the keys, 4 swings / 0 refused / 3 hits / 135 damage, 1 throw /
      0 refused, and 0 teleports, 0 skeletal-mesh DI warnings, 0 BP errors, 0 ensures, 0 fatals.
      **It found a port regression first:** `proj.input.key` built its simulated key with
      `INPUTDEVICEID_NONE`, which resolves to no platform user, so every injected key reached nobody
      and the "run" never moved (0 traversals, 0 uu/s). Fixed in `ae9386a9`; nightly GREEN 8/8 after.
      Evidence: `<EVIDENCE_DIR>\traversal_combat\2026-09-11_2237\`. 2026-09-11.
- [x] **traversal manifest diff.** Re-ran `Tools/proj_traversal_manifest.py` (byte-identical to the 5.3 copy of
      the script) on 5.8. The manifest is **byte-identical** to the 5.3 output, sha256
      `fd16340bf54f9f9ca4bb21376fcc17d7449132f1e1c3486315e4b452db4a04d8`: same pawn chain
      (`B_ProjRace_Experience -> HeroData_ShooterGame -> B_Hero_ShooterMannequin_C`), same **1** overridden
      property `flow_move_brain -> BP_FMDemoBrain_C_0` with 22 at the vendor default, same 3 demo assets,
      10 script/target/notify assets and 91 + 116 animations. Evidence:
      `<EVIDENCE_DIR>\traversal_manifest_58_2026-09-11\`. 2026-09-11.
- [x] **the engine -> 5.8 port.** Builds clean (584/584, 0 errors), suite run GREEN 6/6, strike and throw at
      exact 5.3 parity, hub resume/nav/sprint all PASS, the hero in the garage, played by the DIRECTOR. 2026-09-11.
- [x] **Source of truth + git.** `PROJECT` on C:, git with LFS, other three copies frozen. 2026-09-11.
- [x] **Agent concurrency system.** `00_AGENT_BIBLE.md` + per-path checkouts. 2026-09-11.
