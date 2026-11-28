import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { gsap } from 'gsap';
import { cn } from '@/lib/utils';

/**
 * Lumina interactive list - adapted from the 21st.dev component for Mission Control:
 *  - three.js + GSAP are bundled from npm (the app's CSP forbids CDN scripts and it must work offline)
 *  - slides are props (real captured stills), titles are React-rendered text: no innerHTML, no global IDs
 *  - the canvas follows its container (ResizeObserver), and everything is disposed on unmount
 *  - buttons are real <button>s with aria-current; arrow keys navigate; auto-advance pauses on hover/focus
 *    and when the tab is hidden; prefers-reduced-motion switches to a static crossfade with no auto-advance
 * The glass-refraction transition shader is kept from the original.
 */

export interface LuminaSlide { id: string; title: string; description: ReactNode; media: string; eyebrow?: string }

const VERTEX = `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FRAGMENT = `
  uniform sampler2D uTexture1, uTexture2;
  uniform float uProgress;
  uniform vec2 uResolution, uTexture1Size, uTexture2Size;
  uniform float uGlobalIntensity, uSpeedMultiplier, uDistortionStrength;
  uniform float uGlassRefractionStrength, uGlassChromaticAberration, uGlassBubbleClarity, uGlassEdgeGlow, uGlassLiquidFlow;
  varying vec2 vUv;
  vec2 getCoverUV(vec2 uv, vec2 textureSize) {
    vec2 s = uResolution / textureSize;
    float scale = max(s.x, s.y);
    vec2 scaledSize = textureSize * scale;
    vec2 offset = (uResolution - scaledSize) * 0.5;
    return (uv * uResolution - offset) / scaledSize;
  }
  vec4 glassEffect(vec2 uv, float progress) {
    float time = progress * 5.0 * uSpeedMultiplier;
    vec2 uv1 = getCoverUV(uv, uTexture1Size); vec2 uv2 = getCoverUV(uv, uTexture2Size);
    float maxR = length(uResolution) * 0.85; float br = progress * maxR;
    vec2 p = uv * uResolution; vec2 c = uResolution * 0.5;
    float d = length(p - c); float nd = d / max(br, 0.001);
    float param = smoothstep(br + 3.0, br - 3.0, d);
    vec4 img;
    if (param > 0.0) {
      float ro = 0.08 * uGlassRefractionStrength * uDistortionStrength * uGlobalIntensity * pow(smoothstep(0.3 * uGlassBubbleClarity, 1.0, nd), 1.5);
      vec2 dir = (d > 0.0) ? (p - c) / d : vec2(0.0);
      vec2 distUV = uv2 - dir * ro;
      distUV += vec2(sin(time + nd * 10.0), cos(time * 0.8 + nd * 8.0)) * 0.015 * uGlassLiquidFlow * uSpeedMultiplier * nd * param;
      float ca = 0.02 * uGlassChromaticAberration * uGlobalIntensity * pow(smoothstep(0.3, 1.0, nd), 1.2);
      img = vec4(texture2D(uTexture2, distUV + dir * ca * 1.2).r, texture2D(uTexture2, distUV + dir * ca * 0.2).g, texture2D(uTexture2, distUV - dir * ca * 0.8).b, 1.0);
      if (uGlassEdgeGlow > 0.0) {
        float rim = smoothstep(0.95, 1.0, nd) * (1.0 - smoothstep(1.0, 1.01, nd));
        img.rgb += rim * 0.08 * uGlassEdgeGlow * uGlobalIntensity;
      }
    } else { img = texture2D(uTexture2, uv2); }
    vec4 oldImg = texture2D(uTexture1, uv1);
    if (progress > 0.95) img = mix(img, texture2D(uTexture2, uv2), (progress - 0.95) / 0.05);
    return mix(oldImg, img, param);
  }
  void main() { gl_FragColor = glassEffect(vUv, uProgress); }
`;

type TextAnim = (chars: Element[], desc: Element | null) => void;
// The original's six per-slide title animations, kept.
const ANIMS: TextAnim[] = [
  (c, d) => { gsap.set(c, { y: 20 }); gsap.to(c, { y: 0, opacity: 1, duration: 0.8, stagger: 0.03, ease: 'power3.out' }); gsap.to(d, { y: 0, opacity: 1, duration: 0.8, delay: 0.2, ease: 'power3.out' }); },
  (c, d) => { gsap.set(c, { y: -20 }); gsap.to(c, { y: 0, opacity: 1, duration: 0.8, stagger: 0.03, ease: 'back.out(1.7)' }); gsap.to(d, { y: 0, opacity: 1, duration: 0.8, delay: 0.2, ease: 'power3.out' }); },
  (c, d) => { gsap.set(c, { filter: 'blur(10px)', scale: 1.5, y: 0 }); gsap.to(c, { filter: 'blur(0px)', scale: 1, opacity: 1, duration: 1, stagger: { amount: 0.5, from: 'random' }, ease: 'power2.out' }); gsap.to(d, { y: 0, opacity: 1, duration: 1, delay: 0.3, ease: 'power2.out' }); },
  (c, d) => { gsap.set(c, { scale: 0, y: 0 }); gsap.to(c, { scale: 1, opacity: 1, duration: 0.6, stagger: 0.05, ease: 'back.out(1.5)' }); gsap.to(d, { y: 0, opacity: 1, duration: 0.8, delay: 0.2, ease: 'power3.out' }); },
  (c, d) => { gsap.set(c, { rotationX: 90, y: 0, transformOrigin: '50% 50%' }); gsap.to(c, { rotationX: 0, opacity: 1, duration: 0.8, stagger: 0.04, ease: 'power2.out' }); gsap.to(d, { y: 0, opacity: 1, duration: 0.8, delay: 0.2, ease: 'power2.out' }); },
  (c, d) => { gsap.set(c, { x: 30, y: 0 }); gsap.to(c, { x: 0, opacity: 1, duration: 0.8, stagger: 0.03, ease: 'power3.out' }); gsap.to(d, { y: 0, opacity: 1, duration: 0.8, delay: 0.2, ease: 'power3.out' }); },
];

export function Component({ slides, autoSlideMs = 6000, transitionS = 2.2, height = 460, className, label = 'Interactive image list' }: { slides: LuminaSlide[]; autoSlideMs?: number; transitionS?: number; height?: number | string; className?: string; label?: string }) {
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const descRef = useRef<HTMLDivElement>(null);
  const progressRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState(0); // the slide whose text is rendered (switches mid-transition)
  const [loaded, setLoaded] = useState(false);
  const [webgl, setWebgl] = useState(true);
  const reduced = useMemo(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const state = useRef({ transitioning: false, paused: false, index: 0, textures: [] as THREE.Texture[], material: null as THREE.ShaderMaterial | null, renderer: null as THREE.WebGLRenderer | null, raf: 0, progress: 0, timer: 0 as unknown as ReturnType<typeof setInterval> });

  // ---- WebGL setup / teardown
  useEffect(() => {
    const canvas = canvasRef.current!;
    const root = rootRef.current!;
    let disposed = false;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' }); }
    catch { setWebgl(false); return; }
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTexture1: { value: null }, uTexture2: { value: null }, uProgress: { value: 0 },
        uResolution: { value: new THREE.Vector2(1, 1) }, uTexture1Size: { value: new THREE.Vector2(1, 1) }, uTexture2Size: { value: new THREE.Vector2(1, 1) },
        uGlobalIntensity: { value: 1 }, uSpeedMultiplier: { value: 1 }, uDistortionStrength: { value: 1 },
        uGlassRefractionStrength: { value: 1 }, uGlassChromaticAberration: { value: 1 }, uGlassBubbleClarity: { value: 1 }, uGlassEdgeGlow: { value: 1 }, uGlassLiquidFlow: { value: 1 },
      },
      vertexShader: VERTEX, fragmentShader: FRAGMENT,
    });
    const geometry = new THREE.PlaneGeometry(2, 2);
    scene.add(new THREE.Mesh(geometry, material));
    const resize = () => {
      const w = root.clientWidth; const h = root.clientHeight;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(w, h, false);
      material.uniforms.uResolution.value.set(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(root);
    resize();
    state.current.renderer = renderer;
    state.current.material = material;
    const loader = new THREE.TextureLoader();
    Promise.all(slides.map((s) => new Promise<THREE.Texture | null>((res) => loader.load(s.media, (t) => { t.minFilter = t.magFilter = THREE.LinearFilter; t.userData = { size: new THREE.Vector2(t.image.width, t.image.height) }; res(t); }, undefined, () => res(null)))))
      .then((ts) => {
        if (disposed) { ts.forEach((t) => t?.dispose()); return; }
        state.current.textures = ts.filter((t): t is THREE.Texture => !!t);
        if (!state.current.textures.length) { setWebgl(false); return; }
        const first = state.current.textures[0];
        material.uniforms.uTexture1.value = first; material.uniforms.uTexture2.value = state.current.textures[1] ?? first;
        material.uniforms.uTexture1Size.value = first.userData.size; material.uniforms.uTexture2Size.value = (state.current.textures[1] ?? first).userData.size;
        setLoaded(true);
      });
    const render = () => { state.current.raf = requestAnimationFrame(render); renderer.render(scene, camera); };
    render();
    return () => {
      disposed = true;
      cancelAnimationFrame(state.current.raf);
      ro.disconnect();
      gsap.killTweensOf(material.uniforms.uProgress);
      state.current.textures.forEach((t) => t.dispose());
      state.current.textures = [];
      geometry.dispose(); material.dispose(); renderer.dispose();
      state.current.renderer = null; state.current.material = null;
    };
  }, [slides]);

  // ---- text in/out
  const animateTextIn = useCallback((i: number) => {
    const chars = titleRef.current ? Array.from(titleRef.current.children) : [];
    gsap.set(chars, { opacity: 0 }); gsap.set(descRef.current, { y: 20, opacity: 0 });
    if (reduced) { gsap.set(chars, { opacity: 1, x: 0, y: 0, scale: 1, rotationX: 0, filter: 'none' }); gsap.set(descRef.current, { opacity: 1, y: 0 }); return; }
    ANIMS[i % ANIMS.length](chars, descRef.current);
  }, [reduced]);
  useEffect(() => { animateTextIn(shown); }, [shown, animateTextIn]);

  const go = useCallback((target: number) => {
    const s = state.current;
    const n = slides.length;
    if (!n || s.transitioning || target === s.index) return;
    const t = ((target % n) + n) % n;
    const mat = s.material;
    const from = s.textures[s.index];
    const to = s.textures[t];
    s.progress = 0;
    progressRefs.current.forEach((el) => { if (el) el.style.width = '0%'; });
    if (!reduced) {
      const chars = titleRef.current ? Array.from(titleRef.current.children) : [];
      gsap.to(chars, { y: -20, opacity: 0, duration: 0.45, stagger: 0.015, ease: 'power2.in' });
      gsap.to(descRef.current, { y: -10, opacity: 0, duration: 0.4, ease: 'power2.in' });
    }
    s.index = t;
    setIndex(t);
    setTimeout(() => setShown(t), reduced ? 0 : 480);
    if (!mat || !from || !to) return;
    s.transitioning = true;
    mat.uniforms.uTexture1.value = from; mat.uniforms.uTexture2.value = to;
    mat.uniforms.uTexture1Size.value = from.userData.size; mat.uniforms.uTexture2Size.value = to.userData.size;
    gsap.fromTo(mat.uniforms.uProgress, { value: 0 }, {
      value: 1, duration: reduced ? 0.35 : transitionS, ease: 'power2.inOut',
      onComplete: () => { mat.uniforms.uProgress.value = 0; mat.uniforms.uTexture1.value = to; mat.uniforms.uTexture1Size.value = to.userData.size; s.transitioning = false; },
    });
  }, [slides.length, transitionS, reduced]);

  // ---- auto-advance with a progress line (paused on hover/focus/hidden tab, off for reduced motion)
  useEffect(() => {
    if (reduced || slides.length < 2 || !loaded) return;
    const step = 50;
    const tick = setInterval(() => {
      const s = state.current;
      if (s.paused || s.transitioning || document.hidden) return;
      s.progress += (100 / autoSlideMs) * step;
      const el = progressRefs.current[s.index];
      if (el) el.style.width = `${Math.min(100, s.progress)}%`;
      if (s.progress >= 100) go(s.index + 1);
    }, step);
    return () => clearInterval(tick);
  }, [reduced, slides.length, loaded, autoSlideMs, go]);

  if (!slides.length) return null;
  const cur = slides[shown] ?? slides[0];
  return (
    <section ref={rootRef} aria-roledescription="carousel" aria-label={label} tabIndex={0}
      className={cn('lumina', loaded && 'loaded', className)} style={{ height }}
      onMouseEnter={() => { state.current.paused = true; }} onMouseLeave={() => { state.current.paused = false; }}
      onFocus={() => { state.current.paused = true; }} onBlur={() => { state.current.paused = false; }}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); go(state.current.index + 1); } if (e.key === 'ArrowLeft') { e.preventDefault(); go(state.current.index - 1); } }}>
      <canvas ref={canvasRef} className="webgl-canvas" aria-hidden />
      {!webgl && slides.map((s, i) => <div key={s.id} className="lm-fallback" style={{ backgroundImage: `url("${s.media}")`, opacity: i === index ? 1 : 0 }} aria-hidden />)}
      <span className="lm-counter left" aria-hidden><strong>{String(index + 1).padStart(2, '0')}</strong></span>
      <span className="lm-counter right" aria-hidden>{String(slides.length).padStart(2, '0')}</span>
      <div className="lm-content" aria-live="polite">
        {cur.eyebrow && <div className="lm-eyebrow">{cur.eyebrow}</div>}
        <h2 ref={titleRef} className="lm-title" aria-label={cur.title}>
          {Array.from(cur.title).map((ch, i) => <span key={`${shown}-${i}`} aria-hidden style={{ opacity: 0 }}>{ch === ' ' ? ' ' : ch}</span>)}
        </h2>
        <div ref={descRef} className="lm-desc" style={{ opacity: 0 }}>{cur.description}</div>
      </div>
      <nav className="lm-nav" aria-label={`${label} slides`}>
        {slides.map((s, i) => (
          <button key={s.id} type="button" className="lm-nav-item" aria-current={i === index} aria-label={`Show ${s.title}`} onClick={(e) => { e.stopPropagation(); go(i); }}>
            <span className="lm-progress"><span ref={(el) => { progressRefs.current[i] = el; }} /></span>
            <span className="lm-nav-title">{s.title}</span>
          </button>
        ))}
      </nav>
    </section>
  );
}

export default Component;
