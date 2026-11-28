import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

export interface HeroFrame { id: string; src: string; title: string; folder: string; at: number }

/**
 * The cinematic hero stage: a full-viewport section whose background is our own captures, cycled
 * systematically rather than a background video. Every frame gets the same dwell, the rotation runs in a
 * fixed order and wraps, and the rail underneath shows where in the rotation you are — so the images
 * change often and you can always tell which one you are looking at.
 *
 * Images are preloaded one ahead so a switch never shows an empty frame, and the cycle pauses while the
 * tab is hidden (a backgrounded tab would otherwise burn through the whole rotation unseen) and while the
 * pointer is over the stage, so a capture you are reading stays put.
 */
export function Hero({ frames, dwellMs = 5000, eyebrow, title, lead, actions, top }: {
  frames: HeroFrame[];
  dwellMs?: number;
  eyebrow?: ReactNode;
  title: ReactNode;
  lead: ReactNode;
  actions: ReactNode;
  /** a band that sits on the stage above the copy: the first thing read on the page */
  top?: ReactNode;
}) {
  const [i, setI] = useState(0);
  const [progress, setProgress] = useState(0);
  const [held, setHeld] = useState(false);
  const n = frames.length;

  const go = useCallback((next: number) => { if (n) { setI(((next % n) + n) % n); setProgress(0); } }, [n]);

  // one rAF loop drives both the dwell and the progress bar, so the bar can never disagree with the switch
  const startedAt = useRef(performance.now());
  useEffect(() => { startedAt.current = performance.now(); }, [i]);
  useEffect(() => {
    if (n < 2) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const paused = held || document.visibilityState === 'hidden';
      if (paused) { startedAt.current = performance.now() - progress * dwellMs; return; }
      const p = (performance.now() - startedAt.current) / dwellMs;
      if (p >= 1) { setI((c) => (c + 1) % n); setProgress(0); startedAt.current = performance.now(); }
      else setProgress(p);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [n, dwellMs, held, progress]);

  // keep the next frame warm so the crossfade has something to fade to
  useEffect(() => {
    if (n < 2) return;
    const img = new Image();
    img.src = frames[(i + 1) % n].src;
  }, [i, n, frames]);

  const current = frames[i];
  return (
    <section className={top ? 'hero has-top' : 'hero'} aria-label="Mission Control">
      <div className="hero-stage" aria-hidden
        onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
        {frames.map((f, k) => (
          <div key={f.id} className={`hero-frame${k === i ? ' is-on' : ''}`} style={{ backgroundImage: `url(${f.src})` }} />
        ))}
      </div>
      <div className="hero-fade" aria-hidden />
      <div className="hero-vignette" aria-hidden />
      <div className="hero-glow" aria-hidden />
      <div className="hero-dots" aria-hidden><i /><i /><i /><i /><i /><i /></div>

      {current && (
        <div className="hero-meta">
          <span><strong>{String(i + 1).padStart(2, '0')}</strong> / {String(n).padStart(2, '0')}</span>
          <span className="hero-meta-name">{current.folder}</span>
        </div>
      )}

      {top && <div className="hero-top">{top}</div>}

      <div className="hero-body">
        <div className="hero-orn" aria-hidden><span>✦</span></div>
        {eyebrow && <div className="hero-eyebrow">{eyebrow}</div>}
        <h1 className="hero-h1">{title}</h1>
        <p className="hero-lead">{lead}</p>
        <div className="hero-cta">{actions}</div>
      </div>

      {n > 1 && (
        <nav className="hero-rail" aria-label="Captures in the rotation">
          {frames.map((f, k) => (
            <button key={f.id} type="button" onClick={() => go(k)} aria-current={k === i}
              title={`${f.title} — ${new Date(f.at).toLocaleDateString()}`}>
              <span className="hero-rail-bar" aria-hidden><span style={{ width: k < i ? '100%' : k === i ? `${Math.round(progress * 100)}%` : 0 }} /></span>
              <span className="hero-rail-name">{f.title}</span>
            </button>
          ))}
        </nav>
      )}
    </section>
  );
}

/** The arrow that follows the primary call to action. */
export function HeroArrow() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 12h15" /><path d="M13.5 5.5 20 12l-6.5 6.5" />
    </svg>
  );
}
