# OTTO dashboard (lite)

The zero-dependency companion to Mission Control (`../dashboard`): one Node file and one HTML page, nothing to install.
Use it on a machine with only Node, or as a quick look; Mission Control is the full app with the journal, decisions,
board, git, verification, agents and the assistant.

The factory view: is the machine on, what each worker is doing, what is waiting on the director, which locks are
held, what the cycles cost. One Node file and one HTML page. No dependencies, no build step.

```
node Tools/otto_dashboard_lite/otto_dashboard.mjs --root <project root> [--port 4720]
```
Then open http://127.0.0.1:4720/. Node 18 or newer.

## What you see the moment you land

The board always opens in the light theme (a DARK button in the header switches it and remembers the choice), and it is
complete before anything has run:

- the header, the four tiles at zero, and one character card per lane registered in `Tools/otto_categories.json`,
  each marked **queued**, plus the director card;
- the terminal panel shows one empty strip per lane (`0 EVENTS`) and a single hint line. **No line items are
  pre-filled**: rows appear only as real cycles, locks and claims exist.

As workers start, their cards wake up, the counters count up, and rows fill in below the lane they belong to.

## What it reads (all files OTTO already writes)

| Shows | From |
|---|---|
| Machine ON / OFF, supervisor age | `Saved/otto_orchestrator/status.json`, `Tools/OTTO_STOP` |
| Workers: state, context %, cycle, deaths, guard refusals, last session | `status.json` -> `workers[]` |
| Problems | `status.json` -> `problems[]`, `Saved/otto_orchestrator/guard_errors.log` |
| Waiting on the director | the `FOR THE DIRECTOR` section of `BACKLOG.md` |
| Locks and checkouts | `status.json` -> `locks[]`, `checkouts[]` |
| Cost | `Saved/otto_cost.csv` (written by `Tools/otto_cost.py` after each cycle) |
| Recent cycles | `Saved/otto_sessions/CYCLES.md` |
| Recent commits | `git log` in the root |
| Gate profile | `Tools/otto_profile.json` |

## Safety

- **Read-only.** Every method except GET returns 405. There is no endpoint that starts, stops or changes anything.
- **Localhost-only.** It refuses to bind another host unless you pass `--allow-remote`.
- **No request input becomes a path.** The set of files it can read is fixed in the source.
- Every string it shows is set with `textContent`, never `innerHTML`.

## Status

Verified: the API against a fixture built from a real supervisor digest, the page rendered in a browser with no
console errors, POST refused (405), a path-traversal URL refused (404). Not verified: behaviour across a week of
live data; the `--allow-remote` path.

## Extending it

Add a field to `buildState()` in `otto_dashboard.mjs` and a block to `render()` in `index.html`. Keep it read-only.
