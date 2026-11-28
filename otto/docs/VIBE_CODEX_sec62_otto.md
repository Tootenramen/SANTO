## 62 · THE SUPERVISED OPERATION — ONE SWITCH, ONE SUPERVISOR, ENFORCED LANES

Built 2026-09-28 by the orchestrator session (agent name `otto-mc`) on top of sec60 and sec61, which stay
true. Sec61 gave five workers and told each one its lane in a prompt. This section is what makes the operation
something a person can leave: a supervisor that brings back a driver that died, a single off switch that
outranks everything, lanes that are enforced instead of requested, and a status file that says what is true.

**State when this was written: the machine is BUILT and OFF.** `Tools/OTTO_STOP` is present and no worker
has been launched. The DIRECTOR's instruction on 2026-09-28 was to construct the machine, not to turn it on.

### 62.1 · Who decides what

```
DIRECTOR -> interactive Claude Code session -> BACKLOG.md + Tools/otto/<id>/NEXT_SESSION_PROMPT.md
   -> orchestrator (otto-mc) -> five category drivers -> their sessions -> bounded subagents
```

| Decision | Owner | Never done by |
|---|---|---|
| What is approved work | the DIRECTOR, recorded in `BACKLOG.md` and the category prompts | a worker, a subagent, the supervisor |
| Turning the machine on | the DIRECTOR (`Tools\otto_ctl.ps1 on`) | anything automatic |
| A category's next session, handoff retry, failure backoff, usage-limit wait, idle rest | that category's **driver** | the supervisor |
| Bringing back a driver process that is gone | the **supervisor** | a driver, a worker |
| Killing a process | a person, or `otto_ctl.ps1 off -Now` | the supervisor. It never kills. |
| Breaking a lock | a person or a session that has proved the holder dead | the supervisor. It reports. |

### 62.2 · The files

| File | Role |
|---|---|
| `Tools/otto_ctl.ps1` | **The one control.** `status`, `on`, `off`, `off -Category <id>`, `off -Now`, `unquarantine <id>`, `supervisor-start`, `supervisor-stop`, `install-autostart`, `uninstall-autostart`. |
| `Tools/otto_supervisor.ps1` | **The outer supervisor.** Every 30 s: for each category in the registry, is its driver alive? If not, and no stop marker or quarantine forbids it, relaunch it with backoff. Writes the status files. Launches nothing while `Tools/OTTO_STOP` exists. |
| `Tools/otto_loop.ps1` | **The driver** (sec60, sec61), now with a single-instance mutex, `driver_state.json`, bounded failure backoff, a usage-limit wait and the idle-queue rest. |
| `Tools/otto_guard_hook.py` | **The lane enforcer**, a `PreToolUse` hook on the tools that can change something (`Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit|Agent|Task`). About 160 ms a call, so reads are not routed through it. See 62.5. |
| `Tools/otto_subagent_hook.py` | **The delegation log**, on `SubagentStart` / `SubagentStop`. Never blocks. |
| `Tools/otto_stop_hook.py` | Sec60's pacing hook, plus the idle exit (62.6). |
| `Tools/otto_pretool_hook.py` | Sec60's 80% gate, narrowed so that naming a gated script is not running it (62.7). |
| `.claude/agents/otto-scout.md`, `otto-impl.md` | The only two subagent types a worker may start. |
| `Tools/otto_categories.json` | The registry. New keys: `orchestrator` (the control plane), `shared`, `paused_paths`, `delegation`. |
| `Tools/otto_selfcheck.py` | 359 decision tests of the four hooks, run against the real hook files. Every bypass and false refusal the 2026-09-28 review reproduced is one of them. |
| `Tools/otto_supervisor_test.ps1` | 53 recovery tests of the real driver, supervisor and control script in a throwaway root with a stub CLI. Run it alone: it is timing sensitive under load. |
| `Saved/otto_orchestrator/switch.json` | What the operator last asked for, on or off, globally and per category, and when. Written by `otto_ctl.ps1`. |
| `Saved/otto_orchestrator/handoff/<id>.sha256` | The handoff's hash before each session. "Rewritten" means the words changed. |
| `Saved/otto_orchestrator_status.md` | **The digest.** What a person reads. Rewritten on every change and at least every 5 min. |
| `Saved/otto_orchestrator/status.json` | The same facts for Mission Control. |
| `Saved/otto_orchestrator/history/<date>.md` | One line per transition: launches, deaths, quarantines, stop markers appearing and going, on and off. |
| `Saved/otto_orchestrator/incidents/<stamp>_<id>/` | Evidence kept when a driver is found dead: its state file, hook state, cycles, the tail of its feed and log. |
| `Saved/otto_orchestrator/notes.md` | Free text from the orchestrator session, included in the digest verbatim. |
| `Saved/otto_sessions/<id>/driver_state.json` | Written by the driver at every transition. |
| `Saved/otto_sessions/<id>/GUARD.md`, `SUBAGENTS.md`, `QUEUE_IDLE.json` | Guard refusals, delegations, the idle declaration. |

### 62.3 · Start, stop, recover — the real procedures

**See what is happening**
```
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 status
```
or read `Saved\otto_orchestrator_status.md`, or open `http://127.0.0.1:4719`: the home page opens with the
machine, and the Otto tab shows who is doing what (sec62.10).

**Turn the machine on** (the DIRECTOR's decision; the only thing that removes the stop marker)
```
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 on
```
It checks every category has a prompt and the `claude` CLI is on PATH, records the decision in `switch.json`,
removes `Tools\OTTO_STOP`, and makes sure the supervisor is running. **Deleting the marker file by hand does not
turn the machine on.** The supervisor puts back, within one pass, any stop marker that disappeared without an `on`
on record, because nothing can tell a person's delete from a worker's. `on combat` and `on -Category combat` both
mean that one category. The supervisor then launches one driver per category, all with
`-NoMissionControl`: recovery never opens a window. (Sec61 had four drivers pass that flag and a fifth open the
terminal dashboard. `otto_mc.ps1` only ever showed the default loop, so the web tab is the dashboard now.)

**Stop everything, gracefully**
```
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 off
```
Creates `Tools\OTTO_STOP`. The stop hook then lets each session end its turn, each driver exits after its
current session, and the supervisor launches nothing. No process is killed and no lock is orphaned. Creating the
file by hand does exactly the same thing: a stop is always honoured, whoever makes it. **A session in the middle of a long turn finishes that turn first**, which can
take minutes.

**Stop everything now**
```
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 off -Now
```
Creates the marker and ends the processes, and only those it can prove are its own: the driver by the pid in its
own state file, with a live mutex and a matching command line, then that driver's own children (the session by
`--name <id>`, the tailer by `otto_live.py`), and a session that outlived its driver, proved by the session id
the driver pinned. Never by executable name. It records `operator-ended` in the driver's state file, so the
supervisor does not count the stop as a crash. A build a session had started is left to finish. Locks the ended category still holds are LISTED; check nothing is running, then
`bash Tools/otto_lock.sh break <name-or-path> "ended by off -Now"`.

**Stop or resume one category**: `otto_ctl.ps1 off -Category combat`, `otto_ctl.ps1 on -Category combat`.

**Stop the supervisor itself**: `otto_ctl.ps1 supervisor-stop` creates `Tools\OTTO_SUPERVISOR_STOP`. The
supervisor exits on its next pass and STAYS stopped, including against the logon task, until
`supervisor-start` or `on`. Drivers are not affected. A worker cannot do this, nor `off -Now`: `otto_ctl.ps1`
recognises a worker by the process it descends from, not only by `OTTO_LOOP`, which a shell can clear.

**A category was quarantined**: read `Saved\otto_orchestrator\incidents\` and the category's `CYCLES.md` and
last `.log`, fix the cause, then `otto_ctl.ps1 unquarantine <id>`.

**After a reboot**: see 62.8.

### 62.4 · What the supervisor tells apart

| It sees | It concludes | It does |
|---|---|---|
| `Tools\OTTO_STOP` | intentional stop, everything | nothing. State `stopped-global`. |
| `Tools\OTTO_STOP_<id>` | intentional stop, one category | nothing for it. `stopped-category`. |
| driver mutex present, state `session-running` | productive execution | reports context % and the session id |
| driver present, `between-sessions` / `starting` | normal session transition | nothing |
| driver present, `handoff-retry-wait` / `failure-backoff` / `usage-limit-wait` | the driver is handling it | nothing |
| driver present, `idle-queue` | approved queue exhausted | nothing. No Claude session runs. |
| driver present, session transcript silent 45 min | possibly a lock wait, a long build, or a stall | REPORTS it, names any lock another agent holds. Kills nothing. |
| driver gone, state file says `exited` by a stop marker, by the operator (`off -Now`) or by Ctrl+C | normal exit | relaunches once no marker forbids it |
| driver ended by anything while a stop marker was present | the operator's doing | not counted as a death |
| a stop marker gone with no `on` on record | not the operator | PUTS IT BACK, launches nothing, says so in the digest for 24 h |
| `OTTO_HOOK_OFF` or a threshold override in the user or machine environment | every session would inherit it | reports it. The driver removes `OTTO_HOOK_OFF` and `OTTO_GUARD_ROOT` from its own environment. |
| driver gone, state file describes work in progress | process failure | keeps the evidence, counts a death, relaunches after 60 s, 120 s, 240 s (cap 15 min) |
| launched, and 20 s later no driver | died at startup | counts a death |
| 3 deaths inside 30 min, or the driver gave up after 5 failed sessions | repeated failure | **quarantine**: no more launches for that category, the other four carry on |
| a `claude -p --name <id>` with no driver | orphaned session | waits for it to end rather than starting a second session in the same lane |
| prompt file missing | configuration error | `blocked-config`, no launch |

A driver is known to be alive by its **named mutex** (`Global\OTTO-Driver-<root hash>-<id>`), not by
matching a command line. The mutex is atomic and the operating system releases it when the process dies, however
it dies. The same mechanism makes a second supervisor, or a second driver for a category, exit at once: whoever
launches it, a person, the supervisor or the logon task.

### 62.5 · Lanes are enforced (`otto_guard_hook.py`)

Active only for a category worker (`OTTO_LOOP=1` and `OTTO_CATEGORY` set). Interactive sessions and the
orchestrator are never guarded. Unlike the pacing hooks it stays active while a stop marker exists.

- **Writes** (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`) are refused for: the control plane (`Tools/otto_*`,
  `Tools/OTTO_*`, `Tools/otto_lock.sh`, `.claude/**`), `.otto_locks`, `.git`, another category's owned file,
  another category's prompt or log directory, the orchestrator's state, a paused scope, a path someone else has
  checked out, and **any project path the worker has not checked out itself**. `Saved/` and the worker's own
  prompt and log directories need no checkout.
- **Ownership** comes from the registry. A glob names FILES: `*` stays inside one path component, so `Race*`
  matches `RaceTypes.h` and not the module directory `RaceRuntime`. Where two globs match one file the
  more specific one owns it: `RaceHUD*` (frontend_ui) outranks `Race*`, `HazardHitWidget*`
  (frontend_ui) outranks `Hazard*`. Files nobody owns and the `shared` list are first-checkout-wins.
- **Shell commands are judged as commands, not as text.** The line is split into its simple commands: quotes
  removed, heredoc bodies dropped unless they feed an interpreter, substitutions, pipes, parentheses, script blocks
  and nested shells (`bash -c`, `powershell -Command`, `cmd /c`) each judged as the command it is. So a commit
  message that says "never run git push" is prose, and `git.exe -P "push"` is a push. Refused: anything but reading
  or creating a stop marker, by name, glob or a name built in a variable; creating the supervisor's marker;
  `otto_ctl.ps1` with anything but `status` or `off`; starting another `claude`; running the driver or
  supervisor; assigning the hook environment (`setx`, `export`, `$env:`, `Set-Item env:`); an encoded command; a
  command that can write and names the control plane, lock state, `.claude`, `.git`, the orchestrator's state,
  another category's directory or a state file, and any redirect into them; git that discards, publishes or moves
  the shared tree; sweeping stages; staging a path the worker has not checked out; `git add`/`commit` without the
  `git` lock; a build or batch job without the `build` or `editor` lock **or while another agent holds either**;
  taking or releasing a lock under another name; breaking a lock that is held and under 90 minutes old. A command
  that takes the lock itself is accepted only when the take is a real command earlier in the same line and every
  join from it to the guarded step is `&&`. Windows PowerShell 5.1 has no `&&`: from the PowerShell tool the lock
  is taken in its own command first.
- **Paths are resolved before they are judged.** An 8.3 short name, a `\\?\` prefix, a `\\localhost\C$` share, a
  `/cygdrive` spelling or a trailing dot that leads to a project file is that project file. A network path is
  refused, since it cannot be proved to lie outside the project.
- **The state the hooks keep is not the worker's to write**: `hook_state.json`, `subagents.json`,
  `driver_state.json`, `GUARD.md`, `SUBAGENTS.md`, `CYCLES.md`. The delegation limit is reserved in
  `Saved/otto_orchestrator/delegation/`, so four `Agent` calls in one message still yield two.
- **Delegation**: only `otto-scout` (Read, Grep, Glob) and `otto-impl` (plus Edit, Write, MultiEdit), at
  most 2 at once, one level deep. A subagent gets no shell, so builds, git, locks and launches stay with the
  parent. A `otto-impl` write can only land where the PARENT already holds a checkout: not under `Saved/`, not
  in the parent's handoff, not outside the project. `delegation.enabled: false` in the registry switches it off.

**Known limits, not closed holes.** The guard judges the command a worker types. It cannot see what a script does
once it runs, or a name assembled at run time from variables. A shell write into ANOTHER CATEGORY'S source file
(`printf x >> MenuScreen.cpp`) is still not refused: ownership of source files is enforced for the file tools,
and for the shell only where the target is control plane, lock state or hook state. Closing the rest needs the
control plane to be read-only to the account the workers run under, which is an operating-system change. The
supervisor's marker ledger (62.3) is the backstop for the one thing that must not fail: a worker cannot turn the
machine on by removing the stop marker, whatever command it used. The guard fails OPEN on its own errors and
records them in `Saved/otto_orchestrator/guard_errors.log`, which the digest reports.

**What was verified about subagents, on CLI 2.1.283, 2026-09-28** (evidence:
`Saved/otto_orchestrator/evidence/subagent_probe_1`, `subagent_probe_2_live`):

| Question | Answer |
|---|---|
| Do `PreToolUse` hooks fire for a subagent's tool calls? | Yes. The payload carries `agent_id` and `agent_type`. |
| Which transcript does the hook measure for a subagent's call? | The PARENT's (`transcript_path`). The 80% gate therefore keeps its documented meaning: it governs the worker session, and a subagent is gated exactly as its parent is. |
| Do hook processes for subagent calls see `OTTO_LOOP` / `OTTO_CATEGORY`? | Yes, inherited. |
| What fires when a subagent finishes? | `SubagentStop`, never `Stop`. The 80% stop rule is registered under `Stop` only, so it does not hold a subagent open. That is deliberate: the rule measures the parent's window. |
| Can a subagent start a subagent? | By default YES (observed). Now refused twice over: the driver sets `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1` so the runtime withholds the tool, and the guard refuses the call. |
| Are a custom agent's tool lists enforced? | Yes. `otto-scout` reported Read, Grep, Glob and nothing else; `otto-impl` had no shell and no Agent tool. |
| Where do subagent transcripts go? | `<session>/subagents/agent-<id>.jsonl`, separate files. They do not count toward the parent's context %. |

### 62.6 · An exhausted queue is a valid state

Sec60's stop hook had one answer below 80%: keep working. A worker whose every approved item is done, decided
or waiting on the DIRECTOR was therefore forced to invent work. Now a category worker may end below 80% when it has,
during that session, written `Saved/otto_sessions/<id>/QUEUE_IDLE.json` (valid JSON, a non-empty `examined`
list, every entry an `item` of at least 3 characters and a `why_not_actionable` sentence of at least 12, both
text) AND rewritten its handoff, judged by its hash and not by its timestamp. When the declaration is refused the
hook says exactly why. The driver applies the same test before it rests. It then
rests in `idle-queue` and starts no session until the prompt file changes, `Tools/otto/<id>/WAKE` appears, or
6 hours pass. A worker cannot create its own WAKE file. Nothing else about pacing changed.

### 62.7 · The 80% gate reads commands

`otto_pretool_hook.py` matched command text, so it refused `bash Tools/otto_lock.sh checkout
Tools/otto_verify.sh ...`, `git add Tools/otto_verify.sh` and `grep x Tools/otto_soak.sh`, and let
`bash tools/OTTO_VERIFY.SH` and `apprunner.exe ... -GAME` through. It now uses the guard's parser. A command
that names a gated script or asks for a game launch is refused unless it, everything piped to or from it and
everything it is nested in can only read, lock or commit. Matching ignores case, a glob or a variable inside a
`app_` script name is refused, and `-EncodedCommand` is refused. `Build.bat ... -game` is a build switch and is
let through. A batch job that runs a `otto_selftest` script is a test and stays gated.
**Changed 2026-09-28: a stop marker no longer opens the gate.** It used to, and a worker can create its own
marker, so stopping was a way to launch the game below 80%. The stop hook still relaxes on a marker, so a
stopping session can end its turn.

### 62.8 · Reboot recovery, and exactly how far it has been proven

`Tools\otto_ctl.ps1 install-autostart` registers the scheduled task **OTTO Supervisor** for the
current user, no admin: at logon, and every 10 minutes as a watchdog for the supervisor itself (a second copy
meets the mutex and exits). It follows the `PROJECT Mission Control` task's conventions. It runs only while the user
is logged on: `claude` authenticates from the user's own profile, so nothing runs at boot before a logon.

At logon the supervisor starts. If `Tools\OTTO_STOP` exists it launches nothing. If
`Tools\OTTO_SUPERVISOR_STOP` exists it exits at once. Otherwise it finds five categories with no driver and
launches them; each starts from its own handoff file, which is the loop's memory (sec60.2).

Three different claims, never to be confused:

1. **Persistence is configured**: the task exists.
2. **A controlled launch through that mechanism succeeded**: `Start-ScheduledTask` brought the supervisor up.
3. **Recovery after a real reboot was observed.**

The level reached is recorded in `Saved/otto_orchestrator/notes.md` and in the digest. Do not raise it
without the evidence.

### 62.9 · Rollback

Tag `otto-mc-rollback-2026-09-28` marks the tree before any of this (ff9f71e9), in this repo and in
`OTTO_MissionControl`. A copy of every orchestration file, the prompts, `.otto_locks` and Mission Control's
then-uncommitted work is in `Saved/otto_orchestrator/rollback/2026-09-28_0045/` (not in git). To put the
orchestration back as it was, with the machine off:

```
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 off
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 supervisor-stop
powershell -ExecutionPolicy Bypass -File Tools\otto_ctl.ps1 uninstall-autostart
git checkout otto-mc-rollback-2026-09-28 -- Tools/otto_loop.ps1 Tools/otto_stop_hook.py Tools/otto_pretool_hook.py Tools/otto_categories.json Tools/otto_lock.sh Tools/otto .claude/settings.json
```
and commit. The new files (`otto_supervisor.ps1`, `otto_ctl.ps1`, `otto_guard_hook.py`, ...) are then
inert: nothing references them.

### 62.10 · Seeing it: the Otto view on Mission Control

`http://127.0.0.1:4719`, home page and the **Otto** tab (`#/otto`). Built 2026-09-28 by otto-mc because
the DIRECTOR could not see any of sec62 on the site (the why is in sec60.4). Mission Control repo, after the tag
`otto-visible-before-2026-09-28`. It reads; it never writes into the project, a worker's folder or `~/.claude`,
and it has no button that starts or stops anything. The switch stays `Tools\otto_ctl.ps1`.

**The cast, and what is NOT in it.** One node per agent, in three tiers: the DIRECTOR; the orchestrator chats, each with
the subagents it started; the five category workers, each with theirs. Probes and tests are listed apart and
folded shut, because they are not workers. Automated tests are not agents at all and appear only under Proof.

| On the page | What it reads |
|---|---|
| Machine ON or OFF | whether `Tools\OTTO_STOP` exists, checked by Mission Control itself |
| Supervisor running, age of its last status | `Saved\otto_orchestrator\status.json`. A status older than three of the supervisor's own passes plus 10 s (100 s at the default 30 s, never more than 150 s) means it has stopped |
| A worker's state and sentence | `status.json`, its `driver_state.json`, the tail of its `LIVE.md`, `QUEUE_IDLE.json` |
| A worker's context % | size of the transcript its driver pinned, 647,000 bytes = 1%, the stop hook's own rule |
| Orchestrator chats | `~/.claude/projects/<folder>/<session>.jsonl` whose first prompt begins "You are Otto MC" |
| Subagents | `<session>\subagents\**\agent-*.jsonl` and the `.meta.json` beside each |
| Workflow runs | `<session>\subagents\workflows\wf_*\journal.jsonl` and `<session>\workflows\wf_*.json` |
| A worker's subagents | the same folder under the session its driver pinned, plus its `SUBAGENTS.md` |
| Probes | any session whose working folder is under `%TEMP%` |
| Locks and checkouts a node holds | `.otto_locks`, matched by holder name (`otto-combat`, `otto-mc`, ...) |
| A worker's last commit | `lastCommitInOwnedPaths` in `status.json` |
| A chat's last commit | its own `git commit` commands, matched by time to a commit in the project |
| What happened | `history\<date>.md` (not the `*_digest.md` files), every `CYCLES.md`, the last 60 commits |
| The switch | `switch.json`: global, per category, and `restored` |
| Trouble | `status.json` problems, `quarantine\*.json`, `incidents\*\WHY.txt`, each `GUARD.md`, `guard_errors.log` |
| Waiting on you | the `FOR THE DIRECTOR` section of `BACKLOG.md`, each item with its "Your call" and "Recommendation" |
| Proof | the newest `hook_selfcheck_*.txt`, `supervisor_test_*.txt` and `persistence_test_*.txt` in `evidence\` |

**Shape, mark, word.** The outline says what a node is (circle = the DIRECTOR, rounded square = a chat, hexagon = a
worker, diamond = a subagent, triangle = a probe). The mark inside says its state (triangle = working, ring =
open but quiet, tick = finished, bars = resting, clock = waiting, square = off, dash = closed, exclamation = held
back). The word beside it says both again. Colour only repeats them.

**What the numbers can and cannot claim.**
- "Working" counts sessions doing something now. A worker that rests or waits has a driver up and is not counted.
- A chat's context is the token count sent with its most recent message. The transcript does not record the
  window size, so a percentage is given only when the count is over 200,000, which can only be the
  1,000,000-token window. Below that the page gives tokens and no percentage.
- A chat's last commit is matched by time (a commit within three minutes after one of its `git commit`
  commands). Commits to other repositories, such as Mission Control's own, are not in the project's history, and
  the page says so instead of guessing.
- "It made 18 edits with the edit tools, none of them inside the project" counts uses of the edit tools and where
  each file was. It cannot see what a shell command wrote.
- A subagent is "finished" when its workflow journal has a result for it, when its last record ends a turn, when
  the session that started it is gone, or after 30 minutes of silence. Only the first two are direct evidence.
- Transcripts are read as `server/sources/claude.ts` reads them: tool names, file names, short redacted excerpts.
  Never a tool result, never hidden reasoning.
- Persistence is stated as level 2 until someone restarts the computer and watches the supervisor come back.
- Just after Mission Control starts, the home page says it is still reading the machine's state (about 20 s).

**Files (Mission Control repo).** `server/sources/operation.ts` (every parser is a pure function, plus
`buildOperation`), routes `/api/operation` and `/api/operation/summary` in `server/http/api-core.ts`,
`web/src/views/OttoLoop.tsx`, `web/src/views/operation/*`, the `op-*` block at the end of
`web/src/styles.css`. Refresh rides the SSE channel `otto`. Tests: `test/operation.test.ts` and
`test/otto.test.ts`; `npm test` runs 44 (31 before this work, 12 for the operation reader, 1 for the
staleness rule).

**To watch it move without turning the machine on.** Run `Tools\otto_supervisor_test.ps1 -Keep`, which leaves a
throwaway root under `%TEMP%` with a stand-in for the claude CLI. Start a second Mission Control with
`MC_DATA_DIR` set to a temp folder whose `config.json` gives another port, that root as `project.root`, an
empty folder as `claude.home`, and `disabledSources` of everything except `locks` and `otto`. Then run THAT
root's own `Tools\otto_ctl.ps1 on`. Its mutexes are keyed on its own path, so it cannot see the real
operation and the real stop marker is never touched. End it with that root's `otto_ctl.ps1 off -Now` and
`supervisor-stop`, then stop the second Mission Control. Done once on 2026-09-28: the screenshots and the
throwaway root's own history are in `Saved\otto_orchestrator\evidence\mission_control_visible_2026-09-28\`.

**Traps this cost.** Mission Control scrolls inside `#main`, so a full-page screenshot sees one screen: grow the
window to the page's height instead. PowerShell reads the typographic quotes “ and ” as string delimiters, so a
scripted replace that contains them cuts the text in half without an error: use an editor for such lines.

---

