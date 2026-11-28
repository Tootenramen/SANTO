// Locale-ready formatting in the DIRECTOR's chosen timezone. UTC is always available on hover.

let TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
export function setTimezone(tz: string) { TZ = tz; }
export function timezone() { return TZ; }
const locale = () => navigator.language || 'en-US';

export function fmtDateTime(iso: string | null | undefined, opts: { seconds?: boolean; date?: boolean } = {}): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()) === new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
  return new Intl.DateTimeFormat(locale(), {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', ...(opts.seconds ? { second: '2-digit' } : {}),
    ...(opts.date !== false && !today ? { month: 'short', day: 'numeric' } : {}), ...(opts.date === true ? { month: 'short', day: 'numeric', year: 'numeric' } : {}),
  }).format(d);
}
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(locale(), { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
}
export function utcTitle(iso: string | null | undefined): string {
  if (!iso) return '';
  return `${new Date(iso).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')} · shown in ${TZ}`;
}
export function localDay(iso: string): string { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso)); }

export function relTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const s = Math.round((now - Date.parse(iso)) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto', style: 'short' });
  const a = Math.abs(s);
  if (a < 45) return rtf.format(-s, 'second');
  if (a < 2700) return rtf.format(-Math.round(s / 60), 'minute');
  if (a < 79200) return rtf.format(-Math.round(s / 3600), 'hour');
  if (a < 2592000) return rtf.format(-Math.round(s / 86400), 'day');
  return fmtDate(iso);
}
export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat(locale(), { maximumFractionDigits: v < 10 && i > 0 ? 1 : 0 }).format(v)} ${u[i]}`;
}
export function fmtNum(n: number | null | undefined): string { return n === null || n === undefined ? '—' : new Intl.NumberFormat(locale()).format(n); }
export function short(hash: string | null | undefined): string { return hash ? hash.slice(0, 8) : '—'; }
export function plural(n: number, one: string, many = `${one}s`): string { return `${fmtNum(n)} ${n === 1 ? one : many}`; }
