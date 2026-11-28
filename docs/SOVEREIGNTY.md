# SANTO — Sovereignty inventory (v0, 2026-11-21)
Policy: prefer American-owned/controlled, independently maintainable software; no new dependency on Israel-linked vendors without the Director's written approval; every external service behind a replaceable adapter. Same scrutiny for all vendors. Status: **initial; ownership claims below are from common knowledge and are NOT yet verified against current corporate filings.**

## Approved / in use
| Item | Use | Publisher / jurisdiction (to verify) | License | Replacement |
|---|---|---|---|---|
| Node.js 24 | SANTO runtime | OpenJS Foundation (US) | MIT | Deno/Bun adapter not needed; plain Node API |
| typescript 5.9.3 (dev) | typecheck | Microsoft (US) | Apache-2.0 | none needed (dev only) |
| @types/node, undici-types (dev) | typings | DefinitelyTyped / Node (US) | MIT | dev only |

## Pending review
| Item | Use | Open question |
|---|---|---|
| Python 3.13 + mss, numpy, Pillow, winrt, tkinter | ANA | pin versions; transitive and ownership check |
| Windows OCR (winrt) | ANA sensor | OS component (Microsoft, US); local, no network — confirm no telemetry |
| LM Studio | local model runtime | Vendor ownership, telemetry/auto-update behavior unverified. Alternative to evaluate: llama.cpp / Ollama |
| qwen3-coder-30b | local model | Publisher is Alibaba Cloud (China). Same-scrutiny rule applies; benchmark American-origin or auditable-provenance alternatives on SANTO's real tasks. **Director decision.** |
| Claude Code (`claude -p`) | ANA escalation / VERDE | Anthropic (US). Hosted; data leaves machine; must stay opt-in, redacted, and CELIA-gated |

## Model inventory (required fields — fill before ship)
| Model | Publisher | License | Weights source + SHA-256 | Runs on | Data it sees |
|---|---|---|---|---|---|
| qwen3-coder-30b | Alibaba Cloud | TBD | TBD | VERDE (LM Studio); LABASE TBD | redacted screen text (ANA); build prompts (POWER) |

## Prohibited / needs written approval
- Any new dependency, hosting, AI, telemetry, auth, or analytics service headquartered, incorporated, controlled, or under operational jurisdiction in Israel.
- Any hidden telemetry or phone-home.

## Exceptions
None recorded.
