import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Table2, BarChart3 } from 'lucide-react';
import { cx } from './ui';

// Small, dependency-free SVG charts following the dataviz method, drawn in the Luro reporting style the DIRECTOR
// asked for: violet gradient marks with an inner highlight and a soft glow, rounded data-ends, recessive grid.
// Single hue per chart (no categorical palette); status is glyph + label, never red/green alone;
// every chart has a table view; text always wears text tokens, never the mark colour.

export function ChartFrame({ title, subtitle, table, children, legend }: { title: string; subtitle?: ReactNode; table: ReactNode; children: ReactNode; legend?: ReactNode }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <figure className="min-w-0">
      <figcaption className="flex items-start gap-2 mb-2">
        <div className="min-w-0 flex-1"><div className="text-[13px] font-medium">{title}</div>{subtitle && <div className="text-[11.5px] text-subtle">{subtitle}</div>}</div>
        <button type="button" onClick={() => setShowTable(!showTable)} aria-pressed={showTable} className="inline-flex items-center gap-1 h-6 px-2 rounded text-[11.5px] text-muted hover:text-fg hover:bg-hover cursor-pointer">
          {showTable ? <><BarChart3 className="size-3" aria-hidden />Chart</> : <><Table2 className="size-3" aria-hidden />Table</>}
        </button>
      </figcaption>
      {legend && !showTable && <div className="flex flex-wrap gap-3 mb-1.5 text-[11.5px] text-muted">{legend}</div>}
      {showTable ? <div className="overflow-x-auto scroll-thin max-h-72">{table}</div> : children}
    </figure>
  );
}

function Tooltip({ x, y, children, width }: { x: number; y: number; children: ReactNode; width: number }) {
  const left = Math.min(Math.max(x + 12, 4), width - 180);
  return <div role="status" className="pointer-events-none absolute z-10 min-w-[140px] border-t-2 border-fg bg-bg-elev px-2.5 py-1.5 text-[12px] shadow-float" style={{ left, top: Math.max(0, y - 10) }}>{children}</div>;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Shared <defs>: vertical violet gradient + a soft glow filter. */
function ChartDefs({ id }: { id: string }) {
  return (
    <defs>
      {/* flat marks: the "gradient" is one colour and the glow filter passes the source through untouched */}
      <linearGradient id={`${id}-v`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="var(--chart)" />
        <stop offset="1" stopColor="var(--chart)" />
      </linearGradient>
      <linearGradient id={`${id}-wash`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="var(--chart)" stopOpacity="0.14" />
        <stop offset="1" stopColor="var(--chart)" stopOpacity="0" />
      </linearGradient>
      <filter id={`${id}-glow`}>
        <feMerge><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
    </defs>
  );
}

export interface VerdictDatum { id: string; label: string; passed: number; failed: number; verdict: string | null; href?: string }

/** One column per run: passed checks as a glowing violet gradient; failed checks stacked above with a 2px surface gap; RED runs carry a ✕ glyph and label. */
export function VerdictColumns({ data, height = 180 }: { data: VerdictDatum[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const gid = useId().replace(/:/g, '');
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const pad = { l: 28, r: 8, t: 20, b: 22 };
  const slot = 34;
  const width = Math.max(320, pad.l + pad.r + data.length * slot);
  const max = niceMax(Math.max(1, ...data.map((d) => d.passed + d.failed)));
  const y = (v: number) => pad.t + (height - pad.t - pad.b) * (1 - v / max);
  const bw = Math.min(20, slot - 12);
  const ticks = [0, max / 2, max];
  const r = 1;
  const roundTop = (x: number, top: number, bottom: number) => bottom - top <= r ? `M${x},${bottom}V${top}H${x + bw}V${bottom}Z` : `M${x},${bottom}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${bottom}Z`;
  return (
    <div ref={ref} className="relative overflow-x-auto scroll-thin">
      <svg width={width} height={height} role="group" aria-label={`Nightly verdicts: ${data.filter((d) => d.verdict === 'RED').length} red of ${data.length}`}>
        <ChartDefs id={gid} />
        {ticks.map((t) => <g key={t}><line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} /><text x={pad.l - 6} y={y(t) + 3.5} textAnchor="end" fontSize={10} fill="var(--fg-subtle)">{t}</text></g>)}
        {data.map((d, i) => {
          const cx0 = pad.l + i * slot + (slot - bw) / 2;
          const passTop = y(d.passed);
          const failTop = y(d.passed + d.failed);
          const base = y(0);
          const red = d.verdict === 'RED';
          const dim = hover && hover.i !== i ? 0.45 : 1;
          return (
            <g key={d.id} tabIndex={0} role="button" aria-label={`${d.label}: ${d.verdict ?? 'no verdict'}, ${d.passed} passed, ${d.failed} failed`}
              onMouseMove={(e) => { const b = ref.current!.getBoundingClientRect(); setHover({ i, x: e.clientX - b.left + ref.current!.scrollLeft, y: e.clientY - b.top }); }}
              onMouseLeave={() => setHover(null)} onFocus={() => setHover({ i, x: cx0, y: failTop })} onBlur={() => setHover(null)}
              onClick={() => d.href && (window.location.hash = d.href)} onKeyDown={(e) => { if (e.key === 'Enter' && d.href) window.location.hash = d.href; }} className="cursor-pointer outline-none">
              <rect x={pad.l + i * slot} y={pad.t} width={slot} height={height - pad.t - pad.b} fill={hover?.i === i ? 'var(--chart-wash)' : 'transparent'} />
              <rect x={cx0} y={pad.t} width={bw} height={base - pad.t} rx={r} fill="var(--surface-2)" opacity={0.6} />
              {d.passed > 0 && <path d={d.failed > 0 ? `M${cx0},${base}V${passTop}H${cx0 + bw}V${base}Z` : roundTop(cx0, passTop, base)} fill={`url(#${gid}-v)`} filter={`url(#${gid}-glow)`} opacity={dim} />}
              {d.passed > 0 && d.failed === 0 && <line x1={cx0 + r} x2={cx0 + bw - r} y1={passTop + 1} y2={passTop + 1} stroke="var(--bg)" strokeOpacity={0} strokeWidth={1} opacity={dim} />}
              {d.failed > 0 && <path d={roundTop(cx0, failTop, passTop - 2)} fill="var(--err)" opacity={dim} />}
              {red && <text x={cx0 + bw / 2} y={failTop - 6} textAnchor="middle" fontSize={11} fontWeight={700} fill="var(--fg)">✕</text>}
              {(i === 0 || i === data.length - 1 || red) && <text x={cx0 + bw / 2} y={height - 7} textAnchor="middle" fontSize={9.5} fill={red ? 'var(--fg)' : 'var(--fg-subtle)'}>{red ? 'RED' : d.label.slice(5, 10)}</text>}
            </g>
          );
        })}
      </svg>
      {hover && data[hover.i] && (
        <Tooltip x={hover.x} y={hover.y} width={width}>
          <div className="font-semibold tnum">{data[hover.i].passed} passed · {data[hover.i].failed} failed</div>
          <div className="text-muted">{data[hover.i].verdict === 'RED' ? '✕ RED' : data[hover.i].verdict === 'GREEN' ? '✓ GREEN' : 'no verdict'} · {data[hover.i].label}</div>
        </Tooltip>
      )}
    </div>
  );
}

export interface Point { x: string; y: number | null; label?: string }

/** Step line (with a soft gradient wash) for a count that changes by deliberate edits, with an optional reference line. */
export function StepLine({ points, height = 120, reference, referenceLabel, yLabel }: { points: Point[]; height?: number; reference?: number; referenceLabel?: string; yLabel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(360);
  const [hover, setHover] = useState<number | null>(null);
  const gid = useId().replace(/:/g, '');
  const pad = { l: 28, r: 48, t: 14, b: 20 };
  const vals = points.map((p) => p.y).filter((v): v is number => v !== null);
  const max = niceMax(Math.max(reference ?? 0, ...vals, 1));
  const xs = (i: number) => pad.l + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (w - pad.l - pad.r));
  const ys = (v: number) => pad.t + (height - pad.t - pad.b) * (1 - v / max);
  const { line, area } = useMemo(() => {
    let d = '';
    let first: number | null = null;
    let lastI = 0;
    let prev: number | null = null;
    points.forEach((p, i) => {
      if (p.y === null) { prev = null; return; }
      if (prev === null) { d += `M${xs(i)},${ys(p.y)}`; if (first === null) first = i; } else d += `H${xs(i)}V${ys(p.y)}`;
      prev = p.y; lastI = i;
    });
    const a = d && first !== null ? `${d}V${ys(0)}H${xs(first)}Z` : '';
    return { line: d, area: a, lastI };
  }, [points, w, max]);
  const last = [...points].reverse().find((p) => p.y !== null);
  const lastIdx = last ? points.lastIndexOf(last) : -1;
  return (
    <div ref={(el) => { (ref as React.MutableRefObject<HTMLDivElement | null>).current = el; if (el && el.clientWidth && Math.abs(el.clientWidth - w) > 4) setW(el.clientWidth); }} className="relative w-full"
      onMouseMove={(e) => { const b = ref.current!.getBoundingClientRect(); const rel = (e.clientX - b.left - pad.l) / (w - pad.l - pad.r); setHover(Math.max(0, Math.min(points.length - 1, Math.round(rel * (points.length - 1))))); }} onMouseLeave={() => setHover(null)}
      tabIndex={0} role="img" aria-label={`${yLabel}: latest ${last?.y ?? 'none'}${reference !== undefined ? `, reference ${reference}` : ''}`}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') setHover((h) => Math.min(points.length - 1, (h ?? -1) + 1)); if (e.key === 'ArrowLeft') setHover((h) => Math.max(0, (h ?? points.length) - 1)); }}>
      <svg width={w} height={height}>
        <ChartDefs id={gid} />
        {[0, max].map((t) => <g key={t}><line x1={pad.l} x2={w - pad.r} y1={ys(t)} y2={ys(t)} stroke="var(--border)" /><text x={pad.l - 6} y={ys(t) + 3.5} textAnchor="end" fontSize={10} fill="var(--fg-subtle)">{t}</text></g>)}
        {reference !== undefined && <g><line x1={pad.l} x2={w - pad.r} y1={ys(reference)} y2={ys(reference)} stroke="var(--fg-subtle)" strokeWidth={1} /><text x={w - pad.r + 4} y={ys(reference) + 3.5} fontSize={10} fill="var(--fg-muted)">{referenceLabel ?? reference}</text></g>}
        {area && <path d={area} fill={`url(#${gid}-wash)`} />}
        <path d={line} fill="none" stroke="var(--chart)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" filter={`url(#${gid}-glow)`} />
        {points.map((p, i) => p.y !== null && (i === lastIdx || hover === i) && <circle key={i} cx={xs(i)} cy={ys(p.y)} r={4.5} fill="var(--chart)" stroke="var(--surface)" strokeWidth={2} />)}
        {last && last.y !== null && <text x={xs(lastIdx) + 8} y={ys(last.y) - 7} fontSize={11} fontWeight={600} fill="var(--fg)">{last.y}</text>}
        {hover !== null && <line x1={xs(hover)} x2={xs(hover)} y1={pad.t} y2={height - pad.b} stroke="var(--border-strong)" />}
        {points.length > 0 && <><text x={pad.l} y={height - 5} fontSize={9.5} fill="var(--fg-subtle)">{points[0].x}</text><text x={w - pad.r} y={height - 5} fontSize={9.5} textAnchor="end" fill="var(--fg-subtle)">{points[points.length - 1].x}</text></>}
      </svg>
      {hover !== null && points[hover] && <Tooltip x={xs(hover)} y={20} width={w}><div className="font-semibold tnum">{points[hover].y ?? 'not reported'}</div><div className="text-muted">{points[hover].label ?? points[hover].x}</div></Tooltip>}
    </div>
  );
}

/** Horizontal progress bars: gradient fill with glow; value at the tip in text ink. */
export function ProgressBars({ rows }: { rows: Array<{ key: string; label: ReactNode; done: number; total: number; note?: string; href?: string }> }) {
  return (
    <ul className="space-y-3">
      {rows.map((r) => {
        const pct = r.total ? r.done / r.total : 0;
        return (
          <li key={r.key}>
            <a href={r.href} className={cx('grid grid-cols-[minmax(120px,220px)_1fr_64px] items-center gap-3 group', !r.href && 'pointer-events-none')}>
              <span className="text-[12.5px] truncate">{r.label}</span>
              <span className="relative h-[5px] bar-track overflow-hidden" role="meter" aria-valuemin={0} aria-valuemax={r.total} aria-valuenow={r.done} aria-label={`${r.key}: ${r.done} of ${r.total}`}>
                {pct > 0 && <span className="absolute inset-y-0 left-0 bar-fill mc-grow group-hover:bg-accent" style={{ width: `${Math.max(pct * 100, 3)}%` }} />}
              </span>
              <span className="text-[12px] tnum text-right">{r.done}/{r.total}</span>
            </a>
            {r.note && <div className="text-[11px] text-subtle ml-0 sm:ml-[232px]">{r.note}</div>}
          </li>
        );
      })}
    </ul>
  );
}

/** Luro-style metric tile: label, large value, optional detail and a thin gradient meter. */
export function MetricCard({ label, value, detail, meter, icon, href }: { label: string; value: ReactNode; detail?: ReactNode; meter?: { value: number; max: number }; icon?: ReactNode; href?: string }) {
  const body = (
    <div className="report-card p-5 h-full">
      <div className="flex items-center gap-2 text-[12px] text-muted pl-2">{icon}{label}</div>
      <div className="metric-value mt-3 pl-2">{value}</div>
      {detail && <div className="text-[12px] text-subtle mt-2 pl-2">{detail}</div>}
      {meter && <div className="mt-4 h-[3px] bar-track overflow-hidden" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={meter.max} aria-valuenow={meter.value}><div className="h-full bar-fill mc-grow" style={{ width: `${meter.max ? (meter.value / meter.max) * 100 : 0}%` }} /></div>}
    </div>
  );
  return href ? <a href={href} className="block h-full">{body}</a> : body;
}

export function DataTable({ head, rows }: { head: string[]; rows: Array<Array<ReactNode>> }) {
  return (
    <table className="w-full text-[12px]">
      <thead><tr className="text-left text-subtle border-b hairline">{head.map((h) => <th key={h} className="px-2 py-1 font-medium">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i} className="border-b hairline last:border-0">{r.map((c, k) => <td key={k} className="px-2 py-1 tnum">{c}</td>)}</tr>)}</tbody>
    </table>
  );
}
