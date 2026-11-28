import { useId } from 'react';

// The roster's characters: a soft shape, a dark visor and eyes. The mood is the worker's state, so the board reads at
// a glance: awake and bobbing, asleep, or X-eyed when something is wrong. The director is the black round one.

const SHAPES = [
  'M24 4c11 0 20 9 20 20s-9 20-20 20S4 35 4 24 13 4 24 4z',                                              // round
  'M13 11h22c6 0 10 4 10 10v8c0 6-4 10-10 10H13C7 39 3 35 3 29v-8c0-6 4-10 10-10z',                    // pill
  'M24 2C34 15 42 22 42 31c0 9-8 14-18 14S6 40 6 31C6 22 14 15 24 2z',                                  // drop
  'M24 5c4 0 6 3 9 9l9 18c3 6 0 12-7 12H13c-7 0-10-6-7-12l9-18c3-6 5-9 9-9z',                           // soft triangle
  'M15 6h18l11 18-11 18H15L4 24z',                                                                       // hex
  'M12 6h24c4 0 6 2 6 6v24c0 4-2 6-6 6H12c-4 0-6-2-6-6V12c0-4 2-6 6-6z',                                // tile
  'M24 2c3 8 14 12 14 26 0 9-6 16-14 16S10 37 10 28c0-6 3-9 6-12 0 5 3 7 5 6-2-8 0-15 3-20z',          // flame
  'M24 6c9 0 16 4 18 12 2 10 0 22-9 24-6 1-12 1-18 0C6 40 4 28 6 18 8 10 15 6 24 6z',                  // pebble
];
export const LANE_COLORS = ['#8b5cf6', '#3b82f6', '#38bdf8', '#ec4899', '#f59e0b', '#22c55e', '#f97316', '#14b8a6'];

export type Mood = 'awake' | 'sleep' | 'dead';

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const t = amt < 0 ? 0 : 255, p = Math.abs(amt);
  r = Math.round((t - r) * p + r); g = Math.round((t - g) * p + g); b = Math.round((t - b) * p + b);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
}

export function Mascot({ shape, color, mood = 'awake', director = false, className }: { shape?: number; color?: string; mood?: Mood; director?: boolean; className?: string }) {
  const gid = useId().replace(/:/g, '');
  if (director) {
    return (
      <svg viewBox="0 0 48 50" className={className} aria-hidden>
        <circle cx="24" cy="24" r="21" fill="#0b0f19" />
        <path d="M8 22a16 16 0 0 1 32 0" fill="none" stroke="#6b7280" strokeWidth="2.2" strokeLinecap="round" />
        {[16, 32].map((x) => <g key={x}><circle cx={x} cy="25" r="7.2" fill="#fff" /><circle cx={x + 1.2} cy="26" r="3.4" fill="#0b0f19" /></g>)}
        <path d="M19 36q5 3.5 10 0" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  const c = color ?? '#8b5cf6';
  const eye = (x: number) => mood === 'sleep'
    ? <path key={x} d={`M${x - 4} 26q4 3 8 0`} fill="none" stroke="#e2e8f0" strokeWidth="2" strokeLinecap="round" />
    : mood === 'dead'
      ? <path key={x} d={`M${x - 3} 22.5l6 6M${x + 3} 22.5l-6 6`} stroke="#fca5a5" strokeWidth="2.2" strokeLinecap="round" />
      : <g key={x}><ellipse cx={x} cy="25.5" rx="3.6" ry="4.4" fill="#fff" /><circle cx={x + 0.8} cy="26" r="1.9" fill="#0b0f19" /></g>;
  return (
    <svg viewBox="0 0 48 50" className={className} aria-hidden>
      <defs>
        <radialGradient id={gid} cx=".35" cy=".28" r=".85">
          <stop offset="0" stopColor={shade(c, 0.5)} /><stop offset=".55" stopColor={c} /><stop offset="1" stopColor={shade(c, -0.22)} />
        </radialGradient>
      </defs>
      <ellipse cx="24" cy="46" rx="12" ry="2.2" fill="#0f172a" opacity=".12" />
      <path d={SHAPES[(shape ?? 0) % SHAPES.length]} fill={`url(#${gid})`} />
      <ellipse cx="17" cy="13" rx="6" ry="2.8" fill="#fff" opacity=".32" />
      <rect x="9" y="19" width="30" height="13" rx="6.5" fill="#0b0f19" opacity=".88" />
      {eye(18)}{eye(30)}
    </svg>
  );
}
