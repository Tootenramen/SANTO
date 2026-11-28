import { useApi } from '../../lib/hooks';
import { relTime } from '../../lib/format';
import { HeroArrow } from '../../components/hero';
import { Glyph } from './Glyph';
import { span, type OperationSummary } from './types';

// THE FIRST THING ON THE HOME PAGE. Is the machine on, is the supervisor there, what is each of the five categories
// doing in one plain sentence, and how many decisions wait on the DIRECTOR. It sits on the hero photograph, so its colours
// are fixed light-on-dark like the rest of the hero, whatever theme the site is in.

export function HomeBand() {
  const { data } = useApi<OperationSummary>('/api/operation/summary', { refreshOn: ['otto'], debounceMs: 1200, intervalMs: 20_000 });
  if (!data) return <section className="op-home is-loading" aria-label="The Otto machine" aria-busy="true"><p>Reading the machine’s state…</p></section>;
  if (!data.configured) return null;
  if (data.warming) return <section className="op-home is-loading" aria-label="The Otto machine" aria-busy="true"><p>Mission Control has just started and is still reading the machine’s state. The machine is <b>{data.machine.on ? 'ON' : 'OFF'}</b>.</p></section>;
  const m = data.machine;
  const sup = m.supervisor;
  const c = data.cast;
  return (
    <section className="op-home" aria-label="The Otto machine">
      <div className="op-home-state">
        <span className="op-home-eyebrow">The Otto machine is</span>
        <strong className={`op-home-big ${m.on ? 'is-on' : 'is-off'}`}>{m.on ? 'ON' : 'OFF'}</strong>
        <p>
          {!sup.known
            ? 'The supervisor has never written a status, so nothing restarts a worker that dies.'
            : sup.running
              ? <>The supervisor is <b>running</b>. Its last status is {span(sup.ageSec)} old.</>
              : <>The supervisor is <b>not running</b>. Its last status is {span(sup.ageSec)} old.</>}
        </p>
        <p className="op-home-fine">
          {m.on ? 'It may start one worker per category.' : 'No worker is started while it is off.'} {c.workersWorking} of {c.workers} workers working
          {c.subagentsWorking > 0 ? `, ${c.subagentsWorking} subagent${c.subagentsWorking === 1 ? '' : 's'} working` : ''}.
        </p>
      </div>

      <ul className="op-home-cats" aria-label="The five categories">
        {data.categories.map((k) => (
          <li key={k.id}>
            <a href={`#/otto?node=${encodeURIComponent(k.nodeId)}`}>
              <Glyph kind="worker" state={k.state} size={26} />
              <span className="op-home-cat">
                <b>{k.label}</b> <i>{k.stateLabel}</i>
                <span>{k.sentence}{k.lastActivityAt ? ` It last did something ${relTime(k.lastActivityAt)}.` : ' It has never run.'}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>

      <div className="op-home-wait">
        <strong className="tnum">{data.waiting.open}</strong>
        <p>decision{data.waiting.open === 1 ? '' : 's'} wait on you</p>
        <p className="op-home-fine">{data.waiting.aboutTheMachine} about the machine, {data.waiting.others} about the game{data.trouble > 0 ? `. ${data.trouble} sign${data.trouble === 1 ? '' : 's'} of trouble` : ''}.</p>
        <a className="hero-btn op-home-go" href="#/otto">Who is doing what<HeroArrow /></a>
      </div>
    </section>
  );
}
