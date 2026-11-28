import { memo, useState } from 'react';
import { fmtBytes, fmtNum } from '../../lib/format';
import { Segmented, Time, cx } from '../../components/ui';
import type { Session } from './model';

// Every session, not only the live ones. Choosing a row puts that session into the orrery's focus.

export const SessionArchive = memo(function SessionArchive({ sessions, liveIds, focusId, onSelect }: { sessions: Session[]; liveIds: Set<string>; focusId: string | null; onSelect: (id: string) => void }) {
  const [scope, setScope] = useState<'relevant' | 'all'>('relevant');
  const rows = sessions.filter((s) => scope === 'all' || s.relevant);
  return (
    <section aria-label="Session archive" className="ag-section">
      <header className="ag-head">
        <h2 className="ag-label">Archive</h2><span className="ag-rule" aria-hidden />
        <Segmented label="Session scope" value={scope} onChange={setScope} options={[{ value: 'relevant', label: `this project (${sessions.filter((s) => s.relevant).length})` }, { value: 'all', label: `All (${sessions.length})` }]} />
      </header>
      <div className="overflow-x-auto scroll-thin">
        <table className="ag-table">
          <thead><tr><th>Session</th><th>Last observed</th><th className="text-right">Tools</th><th className="text-right">Errors</th><th className="text-right">Output tokens</th><th>Why relevant</th></tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.id} className={cx(focusId === s.id && 'is-on')} onClick={() => onSelect(s.id)}>
              <td className="max-w-[420px]">
                <a href={`#/agents?session=${s.id}`} className="ag-table-title" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onSelect(s.id); }}>{s.title ?? s.first_prompt?.slice(0, 80) ?? s.id}</a>
                <span className="ag-table-sub mono">{s.id.slice(0, 8)} · {s.entrypoint} · {fmtBytes(s.bytes)}{liveIds.has(s.id) ? ' · running' : ''}</span>
              </td>
              <td className="whitespace-nowrap"><Time iso={s.last_at} rel /></td>
              <td className="text-right tnum">{fmtNum(s.tool_calls)}</td>
              <td className={cx('text-right tnum', s.tool_errors > 0 && 'text-warn')}>{fmtNum(s.tool_errors)}</td>
              <td className="text-right tnum">{s.output_tokens ? fmtNum(s.output_tokens) : <span className="ag-na">not recorded</span>}</td>
              <td className="ag-table-why" title={s.relevance}>{s.relevance}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
});
