import { useEffect, useRef, useState } from 'react';
import type { Agent } from './model';
import { Orrery, type Palette } from './orrery';
import { isLowPower, useReducedMotion } from './useReducedMotion';

// React shell around the orrery: canvas lifecycle, visibility pausing, theme palette, pointer and swipe.
// Loaded lazily so three.js stays out of the Agents chunk until the stage is on screen.

function readPalette(): Palette {
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
  const light = document.documentElement.dataset.theme === 'light';
  // light theme: porcelain bodies (a dark --fg ink reads as holes in the paper)
  return { ink: light ? '#c3cad6' : v('--fg', '#e9ecf3'), dim: light ? '#8a93a3' : v('--fg-subtle', '#828ba0'), line: light ? 'rgb(120,130,150)' : 'rgb(110,120,140)', accent: v('--accent', '#ff8a4c'), err: v('--err', '#ff7a7a') };
}

export default function AgentsScene({ agents, focusId, onSelect, onStep }: { agents: Agent[]; focusId: string | null; onSelect: (id: string) => void; onStep: (dir: 1 | -1) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const orrery = useRef<Orrery | null>(null);
  const reduced = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const [label, setLabel] = useState<{ id: string; x: number; y: number } | null>(null);
  const cb = useRef({ onSelect, onStep });
  cb.current = { onSelect, onStep };

  useEffect(() => {
    const el = wrap.current, cv = canvas.current;
    if (!el || !cv) return;
    let o: Orrery;
    try { o = new Orrery(cv, readPalette(), { lowPower: isLowPower(), reduced, onHover: (id, x, y) => setLabel(id ? { id, x, y } : null) }); }
    catch { setFailed(true); return; }
    orrery.current = o;

    const ro = new ResizeObserver(([e]) => o.resize(e.contentRect.width, e.contentRect.height));
    ro.observe(el);
    let onScreen = true;
    const sync = () => (onScreen && document.visibilityState === 'visible' ? o.start() : o.stop());
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; sync(); }, { threshold: 0.02 });
    io.observe(el);
    document.addEventListener('visibilitychange', sync);
    const theme = new MutationObserver(() => o.setPalette(readPalette()));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-skin'] });
    const main = document.getElementById('main');
    const scroll = () => { const r = el.getBoundingClientRect(); o.setScroll(Math.max(0, Math.min(1, -r.top / Math.max(1, r.height)))); };
    main?.addEventListener('scroll', scroll, { passive: true });

    return () => { ro.disconnect(); io.disconnect(); theme.disconnect(); document.removeEventListener('visibilitychange', sync); main?.removeEventListener('scroll', scroll); o.dispose(); orrery.current = null; };
    // the scene is created once; data flows in through the effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { orrery.current?.setAgents(agents); }, [agents]);
  useEffect(() => { orrery.current?.setFocus(focusId); }, [focusId, agents]);
  useEffect(() => { orrery.current?.setReduced(reduced); }, [reduced]);

  // pointer: hover pressure, click to focus, horizontal swipe (touch) to step
  const down = useRef<{ x: number; y: number; t: number } | null>(null);
  const toNdc = (e: React.PointerEvent) => { const r = wrap.current!.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1)] as const; };

  if (failed) return <SceneFallback agents={agents} focusId={focusId} onSelect={onSelect} />;
  const hovered = label ? agents.find((a) => a.id === label.id) : null;
  return (
    <div ref={wrap} className="absolute inset-0 touch-pan-y"
      onPointerMove={(e) => { if (e.pointerType === 'mouse') { const [x, y] = toNdc(e); orrery.current?.setPointer(x, y); } }}
      onPointerLeave={() => orrery.current?.clearPointer()}
      onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY, t: performance.now() }; if (e.pointerType !== 'mouse') { const [x, y] = toNdc(e); orrery.current?.setPointer(x, y); } }}
      onPointerUp={(e) => {
        const d = down.current; down.current = null;
        if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y, dt = performance.now() - d.t;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 600) { cb.current.onStep(dx < 0 ? 1 : -1); return; }
        if (Math.hypot(dx, dy) < 6) { const id = orrery.current?.hit(); if (id) cb.current.onSelect(id); }
        if (e.pointerType !== 'mouse') orrery.current?.clearPointer();
      }}
      style={{ cursor: hovered ? 'pointer' : undefined }}>
      <canvas ref={canvas} className="block size-full" aria-hidden />
      {hovered && hovered.id !== focusId && (
        <div className="ag-probe" style={{ transform: `translate(${label!.x}px, ${label!.y}px)` }} aria-hidden>
          <span className="mono">{hovered.name}</span><span className="ag-probe-t">{hovered.title}</span>
        </div>
      )}
    </div>
  );
}

/** No WebGL: the same orbit drawn once in SVG, still clickable. */
function SceneFallback({ agents, focusId, onSelect }: { agents: Agent[]; focusId: string | null; onSelect: (id: string) => void }) {
  const others = agents.filter((a) => a.id !== focusId);
  return (
    <svg viewBox="-60 -34 120 68" className="absolute inset-0 size-full" role="img" aria-label="Agent orbit (WebGL unavailable)">
      <ellipse cx="0" cy="4" rx="44" ry="15" fill="none" stroke="var(--border-strong)" strokeWidth="0.25" />
      <circle cx="0" cy="2" r="9" fill="none" stroke="var(--fg)" strokeWidth="0.5" />
      {others.map((a, i) => { const t = (i / Math.max(1, others.length)) * Math.PI * 2 + Math.PI / 2; return (
        <circle key={a.id} cx={Math.cos(t) * 44} cy={4 + Math.sin(t) * 15} r={2 + a.mass * 2} className="cursor-pointer" onClick={() => onSelect(a.id)}
          fill={a.state === 'ended' ? 'none' : 'var(--fg-muted)'} stroke="var(--fg-subtle)" strokeWidth="0.3"><title>{a.name}</title></circle>
      ); })}
    </svg>
  );
}
