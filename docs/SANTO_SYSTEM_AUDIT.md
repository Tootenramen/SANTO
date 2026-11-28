# SANTO — System Audit (initial reconnaissance)
Date: 2026-11-21. Scope: read-only recon. No source files were modified. Evidence below is from commands run this session.

## 1. Locations (verified on disk)
| Project | Path | Git | Notes |
|---|---|---|---|
| SANTO (umbrella) | `C:\Users\gusta\Desktop\SANTO` | yes, `main`, head `e2148fe` (2026-11-18 22:52), remote `github.com/Tootenramen/SANTO` | 1017 tracked files: 717 `hyperflow/`, 282 `otto/`, 10 `mockups/`, 6 `docs/`. Working tree clean. |
| HYPERFLOW (original) | `C:\Users\gusta\Desktop\HYPERFLOW` | yes, `main`, head `29a833e` (2026-11-18 22:28), 0 uncommitted | **Duplicate** of `SANTO\hyperflow` (key files hash-identical: package.json, BACKLOG.md, server/main.ts, 00_BIBLE.md). Has `node_modules`; the SANTO copy does not. |
| OTTO | `C:\Users\gusta\Desktop\OTTO` | **no git** | Copy also exists at `SANTO\otto` (282 tracked files). Not yet diffed. |
| ANA | `C:\Users\gusta\Desktop\ANA` | **no git** | Spec at `Desktop\ANA_SPEC.md`. No recovery point exists. |
| Other | `Desktop\FR33_Mockups`, `Documents\OTTO-public` | not inspected | `FR33_Mockups` likely the source of `SANTO\mockups`. |

**Finding A1 (decision needed):** Hyperflow exists in two places at the same commit. Pick one source of truth (recommend `SANTO\hyperflow`, since SANTO is the umbrella) and archive the other; do not edit both.
**Finding A2:** ANA has no version control. Highest-risk gap for "never lose work".

## 2. Governing docs read
`SANTO\CLAUDE.md` (Rule Zero), `SANTO\docs\DIRECTIVES.md` (topology, standing rules, next-work order). Not yet read in full: `SANTO_LORE.md`, `fr33-handoff-prompt.md`, `fr33-full-context-pack.md` (145 KB), `FR33_BIBLE.md`, `ANA_SPEC.md`. DIRECTIVES.md "Next work" order: F19 case queue/F16 scheduling/F22 roles → LABASE router → F12 hardening → F20/21/23 + FAST → F7/F8 signed export. DIRECTIVES.md open unknowns (do not guess): LABASE host/port/runtime/model, VERDE local model.

## 3. Verified results
### Hyperflow (`SANTO\hyperflow`, Node v24.19.0, offline)
Command: `node --test --test-concurrency=4 tests/*.test.ts templates/*.test.ts packs/**/*.test.ts server/**/*.test.ts docs/**/*.test.ts` (133 s).
**544 tests: 541 pass, 2 fail, 1 skipped.** Status: **PARTIALLY VERIFIED** (automated tests pass; real-integration behavior not exercised).
Both failures are environmental, not logic regressions:
1. `typecheck.test.ts` — `typescript` is not installed in the SANTO copy (no `node_modules`). Running `tsc -p tsconfig.json --noEmit` in `Desktop\HYPERFLOW` (which has it) exits **0**, so the code type-checks clean.
2. `CHANGELOG.md names only commits that exist` — 11 commit hashes (e.g. `4fb84e0`, `3dc3de9`) exist in the original Hyperflow history but not in SANTO's git (history was imported as a snapshot). Decide: import history, or relax the test for imported trees.

### ANA v0 (`Desktop\ANA`)
- `python3.13 tests/test_redact.py`: **14/14 PASS, 0 failures.** Covers password, Anthropic key, GitHub token, card, OTP, SSN, bearer, AWS key, private key, JWT, plus 4 negative cases. Status of redaction: **PARTIALLY VERIFIED** (tests are small and synthetic; one cosmetic issue: card redaction swallows the following space, `"[REDACTED:CARD]exp"`).
- Not run (needs a live screen/GUI/model): sensor, OCR, UI, brain. README measured figures (OCR ~190 ms/frame, ~21 s/hint) are **unverified here**.
- Python imports seen: argparse, asyncio, ctypes, json, mss, numpy, PIL, re, sys, threading, tkinter, winrt. **No `requirements.txt`** (dependencies undeclared).

### OTTO
2 test files present; not run this session. Status: **UNVERIFIED**.

## 4. Security findings
| ID | Severity | Finding | Evidence |
|---|---|---|---|
| S1 | **High** | ANA can already hand off to Claude Code with an **"Allow changes"** mode that grants `Edit`, `Write`, `Bash`, `NotebookEdit` and `acceptEdits`. No CELIA gate, no per-action confirmation, no audit record. Gated only by a UI checkbox. **Mitigation verified:** the toggle defaults OFF (`tk.IntVar(value=0)`, `ui.py:75`). Once on, everything Claude Code can do runs without per-action approval — the "AI acts without a deterministic gate" pattern Rule Zero forbids. | `ANA\ana\claude_brain.py` lines 9–25; `ANA\ana\ui.py:75, 248, 272` |
| S2 | Medium | ANA's README says "Claude escalation: NOT yet", but `claude_brain.py` exists and shells out to `claude -p`. Doc is out of date vs code; external escalation is wired. Only redacted *text* is described as sent — untested. | README vs `claude_brain.py` |
| S3 | Medium | ANA working directory defaults to the user's Desktop (`cwd or ~/Desktop`), so write-mode can touch anything there. | `claude_brain.py:30` |
| S4 | Medium | ANA and OTTO have no git history / recovery point. | `Test-Path .git` |
| S5 | Low | Redaction test set is small; no test for secrets split across OCR lines or non-ASCII/obfuscated tokens. | `tests/test_redact.py` |
| S6 | Low | The SANTO repo has an empty `.gitignore`. Risk of committing secrets/data. | `SANTO\.gitignore` |

## 5. Dependency inventory (initial)
- **npm (Hyperflow):** zero runtime dependencies. Dev only: `typescript 5.9.3` (Apache-2.0), `@types/node 24.19.2` (MIT), `undici-types 7.24.6` (MIT, transitive). Tiny, auditable tree — consistent with the sovereignty policy.
- **Python (ANA):** see imports above; versions unpinned; `winrt` (Microsoft), `mss`, `numpy`, `Pillow`. Ownership/jurisdiction review pending.
- **Models:** `qwen3-coder-30b` via LM Studio (DIRECTIVES.md). Publisher and runtime ownership review pending — see `SOVEREIGNTY.md`.
- Israel-linked dependencies: **none found in the above**; full transitive check of ANA's Python packages is still pending.

## 6. Architecture reality
- Hyperflow = Node/TypeScript server + web UI + packs/agents/evals; has a threat model (42 KB), security model guide, and a hash-chained audit design in docs. **Whether the chain is actually enforced in code is not yet verified here.**
- OTTO = engine-neutral unattended-session suite (PowerShell + dashboard).
- ANA = Python/tkinter overlay, local OCR, local model, now with Claude escalation.
- **No CELIA exists yet** as code. Policy enforcement today is scattered (Hyperflow validator, ANA toggles).
- There is no shared identity/permission layer between ANA, Hyperflow and OTTO.

## 7. Recommended integration boundary
1. Single `santo/` monorepo (already started). Hyperflow stays the execution engine and system of record for cases/audit.
2. **CELIA as a small standalone, dependency-free policy service/library** that every action request passes through: ANA → CELIA → (Hyperflow | OTTO | local tools). Deterministic, default-deny, fail-closed, hash-chained audit.
3. ANA talks to CELIA over a local authenticated channel; ANA holds no direct write/exec capability.

## 8. Immediate priorities (Phase 1)
1. Create recovery points: `git init` + commit ANA and OTTO (local only, no push) — needs no deploy, no data leaves the machine.
2. Resolve A1 (single Hyperflow source of truth) — **Director decision**.
3. Close **S1**: ANA's write-mode must go through a deterministic gate (CELIA v0) with per-action confirmation and audit. Interim: disable "Allow changes" by default and require explicit per-session enable.
4. Fix the two environmental test failures (install TypeScript from a reviewed source; decide on CHANGELOG history).
5. Add a real `.gitignore` to SANTO; add `requirements.txt` with pinned versions to ANA.
6. Read the remaining governing docs; reconcile with this audit.

## 9. Not verified (explicit)
Hyperflow's real-API behavior and live audit-chain enforcement · OTTO behavior · ANA sensor/OCR/UI/model latency · ANA's actual outbound payload content · LABASE reachability · GPU swap outcome (DIRECTIVES.md §3).
