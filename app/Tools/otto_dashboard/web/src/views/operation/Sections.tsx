import { useState, type ReactNode } from 'react';
import { Badge, Button, Panel, Time, cx } from '../../components/ui';
import { fmtNum, short } from '../../lib/format';
import { Glyph } from './Glyph';
import { STATE_TONE } from './NodeDetail';
import { span, type CdItem, type ChatGroup, type OperationView, type TimelineEntry } from './types';

// The rest of the full view, one panel per question the DIRECTOR asked. Nothing here is a control: the page only reads.

function Path({ children }: { children: ReactNode }) { return <code className="op-path">{children}</code>; }

// ------------------------------------------------------------------------------------------------ chats
function Chat({ g, onSelect, selected }: { g: ChatGroup; onSelect: (id: string) => void; selected: string | null }) {
  const working = g.subagents.filter((s) => s.state === 'working').length;
  return (
    <li className="op-chat">
      <button type="button" className={cx('op-chat-head', selected === g.node.id && 'is-selected')} aria-pressed={selected === g.node.id} onClick={() => onSelect(g.node.id)}>
        <Glyph kind={g.node.kind} state={g.node.state} size={28} />
        <span className="min-w-0">
          <span className="op-chat-name">{g.node.name}</span>
          <span className="op-chat-doing">{g.node.doing}</span>
        </span>
        <Badge tone={STATE_TONE[g.node.state]}>{g.node.stateLabel}</Badge>
      </button>
      {g.workflows.map((w) => (
        <p key={w.id} className="op-run">
          <b>Run “{w.name ?? w.id}”</b>: a group of {w.started} subagents started together by one script{w.status ? `, ${w.status}` : ''}. {w.finished} of {w.started} handed back a result
          {w.durationMs != null ? `, in ${span(w.durationMs / 1000)}` : ''}{w.totalToolCalls != null ? `, using ${fmtNum(w.totalToolCalls)} tool calls` : ''}{w.totalTokens != null ? ` and ${fmtNum(w.totalTokens)} tokens in all` : ''}.
          {w.summary ? ` What it was for: ${w.summary}.` : ''}
        </p>
      ))}
      {g.subagents.length === 0
        ? <p className="op-subs-none">It started no subagent.</p>
        : <>
            <p className="op-run">{g.subagents.length} subagent{g.subagents.length === 1 ? '' : 's'}: {working === 0 ? 'all finished' : `${working} still working`}.</p>
            <ul className="op-sublist">
              {g.subagents.map((s) => (
                <li key={s.id}>
                  <button type="button" className={cx('op-subrow', selected === s.id && 'is-selected')} aria-pressed={selected === s.id} onClick={() => onSelect(s.id)}>
                    <Glyph kind="subagent" state={s.state} size={20} />
                    <span className="op-subrow-name">{s.name}</span>
                    <span className="op-subrow-doing">{s.doing}</span>
                    <span className="op-subrow-state">{s.stateLabel}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>}
    </li>
  );
}

export function Chats({ view, onSelect, selected }: { view: OperationView; onSelect: (id: string) => void; selected: string | null }) {
  const c = view.cast;
  return (
    <Panel id="chats" title="Orchestrator chats and their subagents"
      subtitle={<>Read from the transcripts Claude keeps under <Path>%USERPROFILE%\.claude\projects</Path>. Only tool names, file names and short excerpts are read; never what a tool returned.</>}>
      {c.orchestrators.length === 0 ? <p className="text-muted">No orchestrator chat was found.</p> : <ul className="op-chats">{c.orchestrators.map((g) => <Chat key={g.node.id} g={g} onSelect={onSelect} selected={selected} />)}</ul>}

      <details className="op-fold">
        <summary><Glyph kind="probe" state="closed" size={20} /> Probes and tests <span>{c.probes.length} session{c.probes.length === 1 ? '' : 's'}. These are not workers.</span></summary>
        <p className="op-run">A probe is a short session run in a throwaway folder under the Windows temp directory, to check that the machine’s rules hold: for example that a worker is refused when it tries to edit another category’s file. It never touches the project.</p>
        {c.probes.length === 0 ? <p className="text-muted">None found.</p> : <ul className="op-chats">{c.probes.map((g) => <Chat key={g.node.id} g={g} onSelect={onSelect} selected={selected} />)}</ul>}
      </details>

      <details className="op-fold">
        <summary><Glyph kind="chat" state="closed" size={20} /> Other chats that used subagents <span>{c.others.length} in the last 14 days. They are not part of the operation.</span></summary>
        {c.others.length === 0 ? <p className="text-muted">None found.</p> : <ul className="op-chats">{c.others.map((g) => <Chat key={g.node.id} g={g} onSelect={onSelect} selected={selected} />)}</ul>}
      </details>
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ timeline
const FILTERS: Array<{ id: string; label: string; test: (e: TimelineEntry) => boolean }> = [
  { id: 'all', label: 'Everything', test: () => true },
  { id: 'switch', label: 'On and off', test: (e) => e.kind === 'switch' },
  { id: 'supervisor', label: 'Supervisor', test: (e) => e.kind === 'supervisor' || e.kind === 'autostart' },
  { id: 'workers', label: 'Workers', test: (e) => ['launch', 'death', 'quarantine', 'state', 'ended'].includes(e.kind) || e.source === 'cycle' },
  { id: 'commits', label: 'Commits', test: (e) => e.source === 'commit' },
];
const SOURCE_WORD: Record<TimelineEntry['source'], string> = { history: 'operation log', cycle: 'session ended', commit: 'commit' };

export function Timeline({ view }: { view: OperationView }) {
  const [filter, setFilter] = useState('all');
  const [shown, setShown] = useState(30);
  const f = FILTERS.find((x) => x.id === filter) ?? FILTERS[0];
  const list = view.timeline.filter(f.test);
  return (
    <Panel id="timeline" title="What happened, newest first"
      subtitle={<>Three records in one list: the operation’s own log (<Path>Saved\otto_orchestrator\history\</Path>), each category’s list of finished sessions (<Path>CYCLES.md</Path>), and commits to the project. {view.timeline.length} entries.</>}>
      <div className="op-filters" role="group" aria-label="Show which entries">
        {FILTERS.map((x) => <button key={x.id} type="button" className={cx('op-filter', filter === x.id && 'is-on')} aria-pressed={filter === x.id} onClick={() => { setFilter(x.id); setShown(30); }}>{x.label} <span className="tnum">{view.timeline.filter(x.test).length}</span></button>)}
      </div>
      {list.length === 0 ? <p className="text-muted">Nothing of this kind has been written down yet.</p> : (
        <ol className="op-timeline">
          {list.slice(0, shown).map((e, i) => (
            <li key={`${e.at}-${i}`} className={`is-${e.source}`}>
              <Time iso={e.at} className="op-tl-time" />
              <span className="op-tl-src">{SOURCE_WORD[e.source]}{e.category ? ` · ${e.category}` : ''}</span>
              <span className="op-tl-text">{e.source === 'commit' && e.ref ? <><a className="mc-link mono" href={`#/git?commit=${e.ref}`}>{short(e.ref)}</a> {e.text.replace(/^\S+\s/, '')}</> : e.text}</span>
              {e.meaning && <span className="op-tl-meaning">{e.meaning}</span>}
            </li>
          ))}
        </ol>
      )}
      {list.length > shown && <div className="mt-4"><Button variant="secondary" size="sm" onClick={() => setShown(shown + 60)}>Show {Math.min(60, list.length - shown)} older entries</Button></div>}
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ switch
export function Switch({ view }: { view: OperationView }) {
  const r = view.switch.record;
  const m = view.machine;
  return (
    <Panel id="switch" title="The switch" subtitle={<>The machine is on or off depending on one file, the stop marker <Path>{m.markerPath}</Path>. Every flip is written to <Path>{view.switch.file}</Path>.</>}>
      <dl className="op-facts">
        <dt>Right now</dt>
        <dd><b>{m.on ? 'ON' : 'OFF'}</b>. The stop marker file {m.markerPresent ? 'exists' : 'does not exist'}. Checked by Mission Control itself, a moment ago.</dd>
        <dt>Last recorded flip</dt>
        <dd>{r?.global ? <>Turned <b>{r.global.state}</b> {r.global.at ? <><Time iso={r.global.at} rel /> (<Time iso={r.global.at} />)</> : 'at a time that was not recorded'}. Recorded as: “{r.global.by ?? 'nobody'}”. {view.switch.explain.global}</> : 'No switch record exists yet.'}</dd>
        <dt>Each category’s own switch</dt>
        <dd>
          {r?.categories.length ? (
            <ul className="op-held">
              {r.categories.map((c) => <li key={c.id}><b>{c.id}</b>: {c.state}{c.at ? <>, since <Time iso={c.at} /></> : ''}. Recorded as “{c.by ?? 'nobody'}”.</li>)}
            </ul>
          ) : 'None recorded.'}
          <div className="op-basis">A category that is “on” here still does nothing while the whole machine is off. Its own switch only matters once the machine is on.</div>
        </dd>
        <dt>Markers that were put back</dt>
        <dd>
          {r?.restored.length
            ? <ul className="op-held">{r.restored.map((x, i) => <li key={i}><Path>{x.what}</Path> was put back {x.at ? <Time iso={x.at} /> : 'at an unrecorded time'}.</li>)}</ul>
            : 'None. No stop marker has disappeared by itself.'}
          <div className="op-basis">If a stop marker is deleted by hand, or by a worker, the supervisor puts it back within one pass{m.supervisor.intervalSec != null ? ` (${m.supervisor.intervalSec} seconds)` : ''}. Only <Path>otto_ctl.ps1 on</Path> turns the machine on.</div>
        </dd>
      </dl>
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ trouble
export function Trouble({ view }: { view: OperationView }) {
  const t = view.trouble;
  const refusals = t.guard.reduce((a, g) => a + g.total, 0);
  return (
    <Panel id="trouble" title="Trouble" subtitle={t.count === 0 ? 'Nothing is wrong that the operation knows about. Each line below says where it looked.' : `${t.count} thing${t.count === 1 ? '' : 's'} to look at.`}>
      <dl className="op-facts">
        <dt>Problems the supervisor reports</dt>
        <dd>{t.problems.length ? <ul className="op-held">{t.problems.map((p, i) => <li key={i} className="text-warn">{p}</li>)}</ul> : <>None. <span className="op-basis">From the problems list in <Path>Saved\otto_orchestrator\status.json</Path>.</span></>}</dd>

        <dt>Categories held back (quarantined)</dt>
        <dd>
          {t.quarantines.length ? <ul className="op-held">{t.quarantines.map((q) => <li key={q.category}><Badge tone="crit">held back</Badge> <b>{q.category}</b>{q.at ? <>, since <Time iso={q.at} /></> : ''}: {q.reason}. Release it with <Path>otto_ctl.ps1 unquarantine {q.category}</Path>.</li>)}</ul> : 'None.'}
          <div className="op-basis">A category is held back when its driver dies 3 times inside 30 minutes, or when its driver gives up because its sessions fail one after another. The supervisor then stops relaunching it, so one broken category cannot restart forever. The others carry on.</div>
        </dd>

        <dt>Dead drivers, with the evidence kept</dt>
        <dd>
          {t.incidents.length ? <ul className="op-held">{t.incidents.map((x) => <li key={x.folder}><b>{x.category ?? 'unknown'}</b>{x.at ? <>, found <Time iso={x.at} /></> : ''}: {x.why ?? 'no reason recorded'}. Kept in <Path>{x.folder}</Path> ({x.files.length} files).</li>)}</ul> : 'None.'}
          <div className="op-basis">A driver is the loop that runs one category’s sessions one after another. When the supervisor finds one dead it copies that category’s state into <Path>Saved\otto_orchestrator\incidents\</Path> before relaunching.</div>
        </dd>

        <dt>Commands the guard refused</dt>
        <dd>
          {refusals === 0 ? 'None on record.' : (
            <>
              <div>{refusals} in all. A refusal is the guard doing its job, not a fault.</div>
              {t.guard.map((g) => (
                <details key={g.category} className="op-fold op-fold-tight">
                  <summary><b>{g.category}</b> <span>{g.total} refused, {g.bySubagents} of them asked by a subagent</span></summary>
                  <ul className="op-held">{g.recent.map((r, i) => <li key={i}><Time iso={r.at} /> · {r.bySubagent ? `a subagent (${r.who.replace(/^subagent:/, '')})` : 'the worker'} tried <b>{r.tool}</b>: {r.reason}</li>)}</ul>
                  <div className="op-basis">From <Path>{g.file}</Path>, newest first.</div>
                </details>
              ))}
            </>
          )}
          <div className="op-basis">The guard is the rule-checker that reads every command a worker is about to run, and refuses the ones that would leave its own lane: editing another category’s file, removing a stop marker, pushing to the internet.</div>
        </dd>

        <dt>Times the guard itself failed</dt>
        <dd>
          {t.guardErrors.total === 0 ? 'None.' : <><span className="text-warn">{t.guardErrors.total}.</span><ul className="op-held">{t.guardErrors.recent.map((e, i) => <li key={i}><Time iso={e.at} /> · {e.category}: <span className="mono break-all">{e.error}</span></li>)}</ul></>}
          <div className="op-basis">If the guard crashes it lets the command through, so that a bug in the guard cannot freeze five workers, and it writes the crash to <Path>{t.guardErrors.file}</Path>. Any line here means a command ran unchecked.</div>
        </dd>
      </dl>
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ waiting on the DIRECTOR
function Item({ it }: { it: CdItem }) {
  return (
    <li className={cx('op-item', it.closed && 'is-closed')}>
      <details open={it.aboutTheMachine && !it.closed}>
        <summary><span className="op-item-id">{it.id}</span><span className="op-item-title">{it.title}</span>{it.closed && <Badge>closed</Badge>}</summary>
        {it.yourCall && <p><b>Your call:</b> {it.yourCall}.</p>}
        <p><b>Recommendation:</b> {it.recommendation ?? 'None was written for this one.'}</p>
        {it.body && <p className="op-item-body">{it.body}</p>}
        <p className="op-basis">BACKLOG.md, line {it.line}. <a className="mc-link" href="#/decisions">Answer it on the Decisions page</a></p>
      </details>
    </li>
  );
}

export function Waiting({ view }: { view: OperationView }) {
  const w = view.waiting;
  const open = w.items.filter((x) => !x.closed);
  const machine = open.filter((x) => x.aboutTheMachine);
  const groups = new Map<string, CdItem[]>();
  for (const it of open.filter((x) => !x.aboutTheMachine)) { const k = it.group ?? 'Other'; groups.set(k, [...(groups.get(k) ?? []), it]); }
  const closed = w.items.filter((x) => x.closed);
  return (
    <Panel id="waiting" title="Waiting on you"
      subtitle={<>{w.open} open item{w.open === 1 ? '' : 's'} in the “FOR THE DIRECTOR” section of <Path>BACKLOG.md</Path>: {w.aboutTheMachine} about the machine, {w.others} about the game. {w.closed} more are already marked closed. None of them is decided for you.</>}>
      <h3 className="op-h3">About the machine</h3>
      {machine.length === 0 ? <p className="text-muted">Nothing about the machine is waiting.</p> : <ul className="op-items">{machine.map((it) => <Item key={`${it.id}-${it.line}`} it={it} />)}</ul>}
      {[...groups.entries()].map(([g, list]) => (
        <details key={g} className="op-fold">
          <summary>{g} <span>{list.length} item{list.length === 1 ? '' : 's'}</span></summary>
          <ul className="op-items">{list.map((it) => <Item key={`${it.id}-${it.line}`} it={it} />)}</ul>
        </details>
      ))}
      {closed.length > 0 && (
        <details className="op-fold">
          <summary>Already closed <span>{closed.length} item{closed.length === 1 ? '' : 's'} marked resolved, stale or superseded in the file</span></summary>
          <ul className="op-items">{closed.map((it) => <Item key={`${it.id}-${it.line}`} it={it} />)}</ul>
        </details>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ proof
export function Proof({ view }: { view: OperationView }) {
  const p = view.proof;
  const file = (x: OperationView['proof']['selfcheck'], what: string, counts: string) => (
    x ? (
      <>
        <div><Badge tone={x.failed === 0 ? 'ok' : 'crit'}>{x.failed === 0 ? 'all passed' : `${x.failed} failed`}</Badge> <b className="tnum">{x.passed}</b> of <span className="tnum">{x.passed + x.failed}</span> {counts} passed{x.at ? <>, run <Time iso={x.at} rel /> (<Time iso={x.at} />)</> : ''}.</div>
        {x.failing.length > 0 && <ul className="op-held">{x.failing.map((f, i) => <li key={i} className="text-err">{f}</li>)}</ul>}
        <div className="op-basis">{what} Newest result file: <Path>{x.file}</Path>.</div>
      </>
    ) : <>No result file was found in <Path>{p.dir}</Path>.</>
  );
  return (
    <Panel id="proof" title="Proof" subtitle="What has been shown to work, and how far. These are tests of the machine’s rules. They are not agents, and none of them starts a worker, the app or a build.">
      <dl className="op-facts">
        <dt>The guard’s decisions</dt>
        <dd>{file(p.selfcheck, 'Each one is a command handed to the guard with a known right answer: allow it, or refuse it. Run with: python Tools\\otto_selfcheck.py.', 'guard decisions')}</dd>
        <dt>Recovery</dt>
        <dd>{file(p.supervisorTest, 'Each one is a check that the supervisor does the right thing in a throwaway folder with a stand-in for Claude: starts what is missing, restarts what died, never runs two, stops when told. Run with: Tools\\otto_supervisor_test.ps1.', 'recovery checks')}</dd>
        <dt>Coming back after a restart of the computer</dt>
        <dd>
          <div><Badge tone={p.persistence.rebootObserved ? 'ok' : 'warn'}>level {p.persistence.level} of 3</Badge> {p.persistence.statement}</div>
          <ol className="op-levels">
            {p.persistence.levels.map((l) => <li key={l.level} className={l.proven ? 'is-proven' : ''}><b>Level {l.level}</b>: {l.what}. <span>{l.proven ? 'Proven.' : l.result}</span></li>)}
          </ol>
          <div className="op-basis">{p.persistence.file ? <>From <Path>{p.persistence.file}</Path>.</> : 'No persistence test result was found.'} This stays at level 2 until someone restarts the computer and watches the supervisor come back.</div>
        </dd>
        <dt>What none of this proves</dt>
        <dd>Five real workers running for hours. That has never been observed, because the machine has never been turned on.</dd>
      </dl>
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ plain words
const WORDS: Array<[string, string]> = [
  ['The machine', 'The whole arrangement: five workers, the supervisor that keeps them running, and the rules that keep each in its own files. It is on or off as one thing.'],
  ['Orchestrator chat', 'A conversation between you and Otto MC, the agent that builds and looks after the machine. There can be more than one. It is not a worker.'],
  ['Category worker', 'One of five agents, each with its own part of the game: combat, economy and progression, race and traversal, front end and HUD, tooling and verification.'],
  ['Subagent', 'A helper that an agent starts for one task. It has its own separate context, reports back, and ends.'],
  ['Session', 'One run of Claude from start to finish. A worker works in sessions, one after another.'],
  ['Driver', 'The small loop that starts a worker’s next session when the last one ends.'],
  ['Supervisor', 'The watcher above the drivers. If a driver’s process dies, it starts it again. It never ends anything and never turns the machine on.'],
  ['Stop marker', 'A file named OTTO_STOP. While it exists, the machine is off.'],
  ['Context', 'Everything an agent is holding in mind at once, counted in tokens. When it fills up the agent has to hand off to a fresh session.'],
  ['Handoff', 'The note a session writes for the session that comes after it.'],
  ['Lock', 'A claim on something only one agent may use at a time: the editor, the build, git.'],
  ['Checkout', 'A claim on a file or folder an agent is editing, so that two agents never edit the same file.'],
  ['Guard', 'The rule-checker that reads each command a worker is about to run and refuses the ones that leave its lane.'],
  ['Quarantine', 'Holding one category back after it failed repeatedly, so it cannot restart forever.'],
  ['Probe', 'A short test session in a throwaway folder. Not a worker.'],
  ['Automated test', 'A check of code, run by a script, that passes or fails. A line such as “31 passed” counts checks. It does not count agents.'],
];

export function Words() {
  return (
    <Panel id="words" title="Words used on this page">
      <dl className="op-words">{WORDS.map(([w, d]) => <div key={w}><dt>{w}</dt><dd>{d}</dd></div>)}</dl>
    </Panel>
  );
}
