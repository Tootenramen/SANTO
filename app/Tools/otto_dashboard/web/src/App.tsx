import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import * as Popover from '@radix-ui/react-popover';
import { Search, PenLine, Bell, Moon, Sun, Monitor, Menu, PauseCircle, FlaskConical, X } from 'lucide-react';
import { api, connectLive, onLive, setCsrf } from './lib/api';
import { useApi, useHotkey, useLiveState, useLocalStorage, useRoute, navigate, setParam, useNow } from './lib/hooks';
import { setTimezone, relTime } from './lib/format';
import { NAV, GROUP_LABEL, type NavItem } from './nav';
import { Badge, Button, Drawer, ErrorState, IconButton, Kbd, Skeleton, Time, ToastProvider, cx, Tip } from './components/ui';
import { CommandPalette } from './components/palette';
import { QuickCapture } from './components/capture';
import { EventInspector } from './components/events';
import { ViewBoundary } from './components/boundary';
import { FirstRun } from './components/firstrun';

const Overview = lazy(() => import('./views/Overview'));
const ActivityView = lazy(() => import('./views/Activity'));
const Board = lazy(() => import('./views/Board'));
const Decisions = lazy(() => import('./views/Decisions'));
const Journal = lazy(() => import('./views/Journal'));
const GitView = lazy(() => import('./views/Git'));
const Verification = lazy(() => import('./views/Verification'));
const Agents = lazy(() => import('./views/Agents'));
const OttoLoop = lazy(() => import('./views/OttoLoop'));
const Roadmap = lazy(() => import('./views/Roadmap'));
const Knowledge = lazy(() => import('./views/Knowledge'));
const Artifacts = lazy(() => import('./views/Artifacts'));
const Assistant = lazy(() => import('./views/Assistant'));
const SearchView = lazy(() => import('./views/SearchView'));
const Settings = lazy(() => import('./views/Settings'));
const Requirements = lazy(() => import('./views/Requirements'));
const Report = lazy(() => import('./views/Report'));

const VIEWS: Record<string, React.LazyExoticComponent<() => ReactNode>> = {
  overview: Overview, activity: ActivityView, board: Board, decisions: Decisions, journal: Journal, git: GitView, verification: Verification, agents: Agents, otto: OttoLoop,
  roadmap: Roadmap, knowledge: Knowledge, artifacts: Artifacts, assistant: Assistant, search: SearchView, settings: Settings, requirements: Requirements, report: Report,
};

export interface Boot { csrf: string; version: string; demo: boolean; projectName: string; timezone: string; theme: string; density: string; skin: string; aiProvider: string; notificationsEnabled: boolean; paused: boolean; configErrors: string[]; setupCompleted: boolean; dataDir: string; configPath: string; projectRoot: string; evidenceRoot: string }

type ThemePref = 'dark' | 'light' | 'system';
type NavGroup = { g: NavItem['group']; items: NavItem[] };

export function App() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [bootErr, setBootErr] = useState<Error | null>(null);
  const load = useCallback(() => {
    api.get<Boot>('/api/bootstrap').then((b) => { setCsrf(b.csrf); setTimezone(b.timezone); setBoot(b); connectLive(); }).catch(setBootErr);
  }, []);
  useEffect(load, [load]);
  if (bootErr) return <div className="p-8 max-w-xl mx-auto"><ErrorState error={new Error(`Mission Control service is not reachable: ${bootErr.message}. Start it with "npm start" in the OTTO_MissionControl folder.`)} retry={load} /></div>;
  if (!boot) return <div className="p-8"><Skeleton lines={6} /></div>;
  return (
    <Tooltip.Provider delayDuration={350}>
      <ToastProvider>
        <Shell boot={boot} />
      </ToastProvider>
    </Tooltip.Provider>
  );
}

/** The four-point star mark (Positivus-style logo). */
function BrandMark() {
  return <svg viewBox="0 0 36 36" aria-hidden><path d="M18 0c1.2 9.6 8.4 16.8 18 18-9.6 1.2-16.8 8.4-18 18-1.2-9.6-8.4-16.8-18-18C9.6 16.8 16.8 9.6 18 0Z" fill="currentColor" /></svg>;
}

function Shell({ boot }: { boot: Boot }) {
  const route = useRoute();
  // the Brasil redesign is light-first (white main, green/yellow/blue accents): a new key so every
  // browser starts on the new design once, same pattern as the cinematic redesign before it
  const [theme, setTheme] = useLocalStorage<ThemePref>('ottomc.theme4', 'light');
  const [density, setDensity] = useLocalStorage<'comfortable' | 'compact'>('ottomc.density', (boot.density as 'comfortable') ?? 'comfortable');
  const [skin] = useLocalStorage<string>('ottomc.skin', boot.skin ?? 'none');
  const [motion] = useLocalStorage<string>('ottomc.motion', 'system');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // automated screenshot/a11y runs pass ?nosetup so the wizard does not cover every view
  const [setupDone, setSetupDone] = useState(boot.setupCompleted || new URLSearchParams(window.location.search).has('nosetup'));

  useEffect(() => {
    const root = document.documentElement;
    const apply = () => { const sys = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'; root.dataset.theme = theme === 'system' ? sys : theme; };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => { const r = document.documentElement; if (skin && skin !== 'none') r.dataset.skin = skin; else delete r.dataset.skin; }, [skin]);
  useEffect(() => { const r = document.documentElement; if (motion === 'reduce') r.dataset.motion = 'reduce'; else delete r.dataset.motion; }, [motion]);
  useEffect(() => { document.documentElement.classList.toggle('density-compact', density === 'compact'); }, [density]);

  // "since my last visit": remember when the DIRECTOR last had Mission Control open (updated when the tab is hidden)
  useEffect(() => {
    const save = () => { if (document.visibilityState === 'hidden') void api.put('/api/ui-state/lastVisit', { value: new Date().toISOString() }).catch(() => {}); };
    document.addEventListener('visibilitychange', save);
    window.addEventListener('pagehide', save);
    return () => { document.removeEventListener('visibilitychange', save); window.removeEventListener('pagehide', save); };
  }, []);

  const cycleTheme = () => setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark');
  useHotkey('mod+k', () => setPaletteOpen(true));
  useHotkey('mod+j', () => setCaptureOpen(true));
  useHotkey('/', () => setPaletteOpen(true));
  // g-then-key navigation
  useEffect(() => {
    let armed = 0;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'g') { armed = Date.now(); return; }
      if (armed && Date.now() - armed < 1200) { const n = NAV.find((x) => x.key === e.key); if (n) { e.preventDefault(); navigate(`#/${n.id}`); } armed = 0; }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const View = VIEWS[route.view] ?? Overview;
  const eventId = route.params.get('event');
  const wide = route.view === 'board' || route.view === 'git';
  // a new view starts at the top; param changes inside a view keep their scroll
  useEffect(() => { document.getElementById('main')?.scrollTo({ top: 0 }); setNavOpen(false); }, [route.view]);

  if (route.view === 'report') {
    return <Suspense fallback={<div className="p-8"><Skeleton lines={10} /></div>}><Report /></Suspense>;
  }

  return (
    <div className="h-full flex flex-col">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] bg-lime text-ink px-3 py-1.5 rounded-md">Skip to content</a>
      <main id="main" tabIndex={-1} className="flex-1 min-h-0 overflow-y-auto scroll-thin focus:outline-none" onScroll={(e) => { const s = e.currentTarget.scrollTop > 8; if (s !== scrolled) setScrolled(s); }}>
        <header className={cx('px-header no-print', scrolled && 'is-scrolled')}>
          <div className={cx('px-wrap px-header-inner', wide && 'is-wide')}>
            <div className="px-header-row">
              <a href="#/overview" className="px-brand"><BrandMark /><span>Mission Control</span><small className="hidden xl:inline">{boot.projectName}</small></a>
              {boot.demo && <Badge tone="magenta" icon={<FlaskConical className="size-3" />}>DEMO DATA</Badge>}
              <button type="button" onClick={() => setPaletteOpen(true)} className="px-search hidden md:flex" aria-label="Search everything (Ctrl+K)">
                <Search className="size-4" aria-hidden /><span className="flex-1 text-left">Search everything</span><Kbd>Ctrl K</Kbd>
              </button>
              <IconButton label="Search (Ctrl+K)" icon={<Search className="size-5" />} onClick={() => setPaletteOpen(true)} className="md:hidden" />
              <span className="hidden sm:inline-flex"><Button variant="secondary" icon={<PenLine className="size-4" />} onClick={() => setCaptureOpen(true)} aria-keyshortcuts="Control+J">Capture</Button></span>
              <IconButton label="Capture (Ctrl+J)" icon={<PenLine className="size-5" />} onClick={() => setCaptureOpen(true)} className="sm:hidden" />
              <LiveIndicator />
              <Notifications />
              {/* on phones the theme toggle lives in the command palette and Settings, to keep the header on one line */}
              <span className="hidden sm:inline-flex"><IconButton label={`Theme: ${theme} (click to cycle)`} icon={theme === 'dark' ? <Moon className="size-5" /> : theme === 'light' ? <Sun className="size-5" /> : <Monitor className="size-5" />} onClick={cycleTheme} /></span>
              <IconButton label="Open navigation" icon={<Menu className="size-5" />} onClick={() => setNavOpen(true)} className="lg:hidden" />
            </div>
            <Navigation current={route.view} open={navOpen} onClose={() => setNavOpen(false)} />
          </div>
        </header>
        <PausedBanner />
        <div id="main-content" className={cx('px-wrap pt-8', wide && 'is-wide')}>
          <div key={route.view} className="mc-view">
            <ViewBoundary resetKey={route.view}>
              <Suspense fallback={<Skeleton lines={10} />}>
                <View />
              </Suspense>
            </ViewBoundary>
          </div>
        </div>
        <Footer boot={boot} wide={wide} />
      </main>
      <Drawer open={!!eventId} onOpenChange={(v) => !v && setParam('event', null)} title="Event evidence">
        {eventId && <EventInspector id={eventId} />}
      </Drawer>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} onCapture={() => setCaptureOpen(true)} onToggleTheme={cycleTheme} onToggleDensity={() => setDensity(density === 'compact' ? 'comfortable' : 'compact')} />
      <QuickCapture open={captureOpen} onOpenChange={setCaptureOpen} />
      {!setupDone && <FirstRun boot={boot} onDone={() => setSetupDone(true)} />}
    </div>
  );
}

function Navigation({ current, open, onClose }: { current: string; open: boolean; onClose: () => void }) {
  const { data } = useApi<{ attention: unknown[]; tree: { count: number } | null; nightly: { verdict: string | null } | null }>('/api/overview', { refreshOn: ['decision', 'lock', 'git', 'source'], intervalMs: 60_000, debounceMs: 3000 });
  const { data: dec } = useApi<{ decisions: Array<{ waiting: boolean }> }>('/api/decisions', { refreshOn: ['decision'], debounceMs: 2000 });
  const waiting = dec?.decisions.filter((d) => d.waiting).length ?? 0;
  const { data: op } = useApi<{ configured: boolean; warming: boolean; machine: { on: boolean }; cast: { workersWorking: number } }>('/api/operation/summary', { intervalMs: 20_000 });
  const groups = useMemo<NavGroup[]>(() => (['now', 'plan', 'evidence', 'system'] as const).map((g) => ({ g, items: NAV.filter((n) => n.group === g && !n.hidden) })), []);
  const countFor = (id: string): ReactNode => {
    if (id === 'decisions' && waiting) return <span className="px-count" aria-label={`${waiting} waiting`}>{waiting}</span>;
    if (id === 'overview' && data?.attention.length) return <span className="px-count" aria-label={`${data.attention.length} need attention`}>{data.attention.length}</span>;
    if (id === 'git' && data?.tree?.count) return <span className="px-count" title="uncommitted changes">{data.tree.count}</span>;
    if (id === 'verification' && data?.nightly?.verdict === 'RED') return <span className="px-count is-red">RED</span>;
    if (id === 'otto' && op?.configured && !op.warming) return <span className={cx('px-count', !op.machine.on && 'is-off')} aria-label={op.machine.on ? `the machine is on, ${op.cast.workersWorking} workers working` : 'the machine is off'}>{op.machine.on ? `ON ${op.cast.workersWorking}` : 'OFF'}</span>;
    return null;
  };
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, onClose]);
  return (
    <>
      <PillNav groups={groups} current={current} countFor={countFor} />
      {open && (
        <div className="px-menu lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="flex items-center">
            <a href="#/overview" className="px-brand" onClick={onClose}><BrandMark /><span>Mission Control</span></a>
            <button type="button" onClick={onClose} aria-label="Close navigation" className="size-11 rounded-full bg-lime text-ink flex items-center justify-center"><X className="size-5" /></button>
          </div>
          {groups.map(({ g, items }) => (
            <div key={g} className="px-menu-group">
              <span className="mc-hl text-[15px] font-medium">{GROUP_LABEL[g]}</span>
              <ul>{items.map((it) => <li key={it.id}><a href={`#/${it.id}`} onClick={onClose} aria-current={current === it.id ? 'page' : undefined}>{it.label}{countFor(it.id)}</a></li>)}</ul>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Every page as a pill; one dark marker slides to the current page. */
function PillNav({ groups, current, countFor }: { groups: NavGroup[]; current: string; countFor: (id: string) => ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const b = box.current, m = mark.current;
    if (!b || !m) return;
    const a = b.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!a) { m.style.opacity = '0'; return; }
    m.style.opacity = '1';
    m.style.transform = `translateX(${a.offsetLeft}px)`;
    m.style.width = `${a.offsetWidth}px`;
    if (a.offsetLeft < b.scrollLeft || a.offsetLeft + a.offsetWidth > b.scrollLeft + b.clientWidth) b.scrollLeft = a.offsetLeft - 16;
    const r = requestAnimationFrame(() => { m.dataset.ready = ''; });
    return () => cancelAnimationFrame(r);
  });
  return (
    <nav ref={box} aria-label="Primary" className="px-nav hidden lg:flex">
      <span ref={mark} className="px-nav-mark" aria-hidden />
      {groups.map(({ g, items }, gi) => (
        <span key={g} className="contents">
          {gi > 0 && <span className="px-nav-sep" aria-hidden />}
          {items.map((it) => (
            <a key={it.id} href={`#/${it.id}`} aria-current={current === it.id ? 'page' : undefined}>{it.label}{countFor(it.id)}</a>
          ))}
        </span>
      ))}
    </nav>
  );
}

function Footer({ boot, wide }: { boot: Boot; wide: boolean }) {
  return (
    <footer className={cx('px-wrap px-footer no-print', wide && 'is-wide')}>
      <div className="px-footer-card">
        <div className="px-footer-top">
          <a href="#/overview" className="px-brand"><BrandMark /><span>Mission Control</span></a>
          <nav aria-label="Footer" className="px-footer-links">
            {NAV.filter((n) => ['overview', 'decisions', 'board', 'verification', 'agents', 'artifacts'].includes(n.id)).map((n) => <a key={n.id} href={`#/${n.id}`}>{n.label}</a>)}
          </nav>
        </div>
        <div className="px-footer-grid">
          <div>
            <span className="mc-hl">Keyboard</span>
            <p><Kbd>Ctrl K</Kbd> search everything<br /><Kbd>Ctrl J</Kbd> capture a note<br /><Kbd>g</Kbd> then a letter to jump to a page</p>
          </div>
          <div className="px-footer-box">
            <span>{boot.projectName || 'this project'} · Mission Control {boot.version}. Local-first and read-only by default: every write to the project is a gated action you approve.</span>
          </div>
        </div>
        <div className="px-footer-bottom"><span>Bound to 127.0.0.1</span><span>Proof or it didn't happen.</span></div>
      </div>
    </footer>
  );
}

function LiveIndicator() {
  const s = useLiveState();
  const now = useNow(5000);
  const label = s.state === 'live' ? 'Live' : s.state === 'connecting' ? 'Connecting' : s.state === 'reconnecting' ? 'Reconnecting' : 'Offline';
  return (
    <Tip label={s.lastHeartbeat ? `Stream heartbeat ${relTime(new Date(s.lastHeartbeat).toISOString(), now)}. Live means the service answered within 40 s.` : 'Waiting for the first heartbeat from the service'}>
      <span role="status" aria-live="polite" className="px-live hidden sm:inline-flex">
        <span className={cx('relative size-2 rounded-full', s.state === 'live' ? 'bg-ok live-dot' : s.state === 'offline' ? 'bg-err' : 'bg-warn')} aria-hidden />
        {label}
      </span>
    </Tip>
  );
}

function Notifications() {
  const { data, reload } = useApi<{ items: Array<{ id: string; at: string; kind: string; title: string; body: string; event_id: string | null; read_at: string | null; delivered: string | null }>; unread: number }>('/api/notifications', { refreshOn: ['notification'], debounceMs: 300 });
  useEffect(() => onLive('notification', (n: { title: string; body: string }) => {
    try { if (localStorage.getItem('ottomc.browserNotify') === 'on' && 'Notification' in window && Notification.permission === 'granted' && document.visibilityState === 'hidden') new Notification(n.title, { body: n.body }); } catch { /* ignore */ }
  }), []);
  return (
    <Popover.Root onOpenChange={(o) => { if (!o && data?.unread) void api.post('/api/notifications/read').then(reload); }}>
      <Popover.Trigger asChild>
        <button type="button" aria-label={`Notifications${data?.unread ? `, ${data.unread} unread` : ''}`} className="mc-btn relative inline-flex items-center justify-center size-10 rounded-full text-fg hover:bg-lime hover:text-ink cursor-pointer">
          <Bell className="size-5" aria-hidden />
          {!!data?.unread && <span className="absolute -top-0.5 -right-0.5 min-w-5 h-5 px-1 rounded-full bg-lime border border-ink text-[11px] font-medium text-ink flex items-center justify-center tnum">{data.unread}</span>}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={10} className="mc-modal z-[60] w-[400px] max-w-[calc(100vw-16px)] rounded-[32px] border border-fg bg-bg overflow-hidden animate-pop">
          <div className="px-6 pt-5 pb-3 flex items-center"><span className="panel-title !text-[16px] flex-1">Notifications</span><a href="#/settings?tab=notifications" className="mc-link text-[13px]">Settings</a></div>
          <ul className="max-h-[60vh] overflow-y-auto scroll-thin px-3 pb-3">
            {!data?.items.length && <li className="px-4 py-6 text-center text-[14px] text-muted">Nothing yet. Nightly RED, crashes, decisions, stopped agents, low disk and stale locks appear here.</li>}
            {data?.items.map((n) => (
              <li key={n.id}>
                <a href={n.event_id ? `#/activity?event=${n.event_id}` : '#/overview'} className="block px-3 py-3 rounded-[20px] hover:bg-surface">
                  <div className="flex items-center gap-2">{!n.read_at && <span className="size-2 rounded-full bg-lime border border-ink" aria-label="unread" />}<span className="text-[14px] font-medium flex-1">{n.title}</span><Time iso={n.at} rel className="text-[12px] text-muted" /></div>
                  <div className="text-[13px] text-muted mt-0.5">{n.body}</div>
                  <div className="text-[11.5px] text-subtle mt-0.5">{n.delivered ? `delivered: ${n.delivered}` : 'in-app only (external delivery is off or queued)'}</div>
                </a>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function PausedBanner() {
  const { data, reload } = useApi<{ paused: boolean }>('/api/sources', { refreshOn: ['source'], debounceMs: 1000 });
  if (!data?.paused) return null;
  return (
    <div role="status" className="px-wrap mt-4 no-print">
      <div className="flex items-center gap-3 px-5 py-3 rounded-[20px] border border-fg bg-warn-soft text-fg text-[14px]">
        <PauseCircle className="size-5" aria-hidden />Ingestion is paused. Nothing new is being collected; history is intact.
        <Button size="sm" variant="primary" className="ml-auto" onClick={() => api.post('/api/ingest/resume').then(reload)}>Resume</Button>
      </div>
    </div>
  );
}
