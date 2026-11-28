import * as THREE from 'three';
import { hash01, type Agent } from './model';
import { SCENE_SPRING } from './motion';

// The orrery: one WebGL system for the whole view. The focused agent sits at the centre; every other live
// agent rides one tilted orbit around it. A body's geometry comes from its session id (identity), its size
// from output tokens (mass), faceted red faces from its tool-error share (fault), its spin and satellite
// from its state. Imperative on purpose: React hands it data, it never re-mounts on refresh.

export interface Palette { ink: string; dim: string; line: string; accent: string; err: string }
interface Opts { lowPower: boolean; reduced: boolean; onHover: (id: string | null, x: number, y: number) => void }

class Spring3 {
  p = new THREE.Vector3(); v = new THREE.Vector3(); t = new THREE.Vector3();
  step(dt: number) {
    const ax = (this.t.x - this.p.x) * SCENE_SPRING.stiffness - this.v.x * SCENE_SPRING.damping;
    const ay = (this.t.y - this.p.y) * SCENE_SPRING.stiffness - this.v.y * SCENE_SPRING.damping;
    const az = (this.t.z - this.p.z) * SCENE_SPRING.stiffness - this.v.z * SCENE_SPRING.damping;
    this.v.x += ax * dt; this.v.y += ay * dt; this.v.z += az * dt;
    this.p.addScaledVector(this.v, dt);
    return this.v.lengthSq() > 1e-6 || this.p.distanceToSquared(this.t) > 1e-6;
  }
  snap() { this.p.copy(this.t); this.v.set(0, 0, 0); }
}

interface Body {
  agent: Agent;
  group: THREE.Group;
  core: THREE.Mesh;
  ring: THREE.LineLoop;
  moon: THREE.Mesh | null;
  pos: Spring3;
  scale: Spring3; // x only
  spin: number;
}

const ORBIT = { rx: 3.7, rz: 1.9, tilt: 0.2 };

export class Orrery {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  private key = new THREE.DirectionalLight(0xffffff, 2.2);
  private rim = new THREE.DirectionalLight(0xffffff, 0.9);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 0.35);
  private orbitLine: THREE.LineLoop;
  private bodies = new Map<string, Body>();
  private focus: string | null = null;
  private hovered: string | null = null;
  private pointer = new THREE.Vector2(0, 0);
  private cam = new Spring3();
  private scroll = 0;
  private drift = 0;
  private raf = 0;
  private last = 0;
  private running = false;
  private dirty = true;
  private ray = new THREE.Raycaster();
  private palette: Palette;
  private w = 1; private h = 1; private narrow = false;

  constructor(private canvas: HTMLCanvasElement, palette: Palette, private opts: Opts) {
    this.palette = palette;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !opts.lowPower, alpha: true, powerPreference: opts.lowPower ? 'low-power' : 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.rim.position.set(-4, -2, -5);
    this.scene.add(this.key, this.rim, this.hemi);
    const pts = Array.from({ length: 160 }, (_, i) => { const a = (i / 160) * Math.PI * 2; return new THREE.Vector3(Math.cos(a) * ORBIT.rx, 0, Math.sin(a) * ORBIT.rz); });
    this.orbitLine = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ transparent: true, opacity: 0.5 }));
    this.orbitLine.rotation.x = ORBIT.tilt;
    this.scene.add(this.orbitLine);
    this.cam.t.set(0, 2.3, 12.5); this.cam.snap();
    this.setPalette(palette);
  }

  // ------------------------------------------------------------------ data in
  setPalette(p: Palette) {
    this.palette = p;
    (this.orbitLine.material as THREE.LineBasicMaterial).color.set(p.line);
    for (const b of this.bodies.values()) this.paint(b);
    this.dirty = true;
  }

  setAgents(agents: Agent[]) {
    const first = this.bodies.size === 0;
    const keep = new Set(agents.map((a) => a.id));
    for (const [id, b] of this.bodies) if (!keep.has(id)) { this.scene.remove(b.group); this.disposeBody(b); this.bodies.delete(id); }
    for (const a of agents) {
      const existing = this.bodies.get(a.id);
      if (existing) {
        const rebuild = existing.agent.state !== a.state || Math.abs(existing.agent.fault - a.fault) > 0.05;
        existing.agent = a;
        if (rebuild) { this.scene.remove(existing.group); this.disposeBody(existing); const nb = this.makeBody(a); nb.pos = existing.pos; nb.scale = existing.scale; this.bodies.set(a.id, nb); }
      } else {
        const b = this.makeBody(a);
        // new bodies arrive from far out on the orbit plane rather than popping in
        b.pos.p.set(ORBIT.rx * 2.2 * (a.seed - 0.5), -1.5, -6); b.scale.p.x = 0.01;
        this.bodies.set(a.id, b);
      }
    }
    this.layout();
    // the first composition is painted settled; only agents that appear later fly in
    if (first) { for (const b of this.bodies.values()) { b.pos.snap(); b.scale.snap(); } this.cam.snap(); this.frame(performance.now()); }
  }

  setFocus(id: string | null) { this.focus = id; this.layout(); }
  setPointer(nx: number, ny: number) { this.pointer.set(nx, ny); this.pick(); this.layout(); }
  clearPointer() { this.pointer.set(0, 0); if (this.hovered) { this.hovered = null; this.opts.onHover(null, 0, 0); } this.layout(); }
  setScroll(v: number) { this.scroll = v; this.layout(); }
  setReduced(r: boolean) { this.opts.reduced = r; this.layout(); }

  /** id under the pointer, for click-to-focus */
  hit(): string | null { return this.hovered; }

  resize(w: number, h: number) {
    this.w = w; this.h = h; this.narrow = w < 640;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.opts.lowPower ? 1 : 1.75));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    // narrow stages pull the camera back so the orbit still fits
    this.camera.fov = w < 640 ? 46 : 34;
    // shift the projection centre so the system sits up (and, on wide stages, right) of the identity plate
    const wide = w >= 900;
    this.camera.setViewOffset(w, h, wide ? -w * 0.14 : 0, h * (wide ? 0.13 : 0.24), w, h);
    this.camera.updateProjectionMatrix();
    this.layout();
    this.dirty = true;
    if (!this.running) this.frame(performance.now());
  }

  start() { if (this.running) return; this.running = true; this.last = performance.now(); this.raf = requestAnimationFrame(this.loop); }
  stop() { this.running = false; cancelAnimationFrame(this.raf); }

  dispose() {
    this.stop();
    for (const b of this.bodies.values()) this.disposeBody(b);
    this.orbitLine.geometry.dispose(); (this.orbitLine.material as THREE.Material).dispose();
    this.renderer.dispose();
  }

  // ------------------------------------------------------------------ bodies
  private makeBody(a: Agent): Body {
    const s = a.seed, lp = this.opts.lowPower;
    const detail = lp ? 1 : 1 + Math.floor(hash01(a.id, 3) * 2);
    const geo = new THREE.IcosahedronGeometry(1, detail);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const amp = 0.08 + hash01(a.id, 5) * 0.22;
    const f = [2 + Math.floor(s * 4), 2 + Math.floor(hash01(a.id, 11) * 4), 2 + Math.floor(hash01(a.id, 13) * 4)];
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).normalize();
      const d = 1 + amp * Math.sin(f[0] * v.x + s * 6.283) * Math.sin(f[1] * v.y + s * 3.1) * Math.sin(f[2] * v.z + 1.7);
      pos.setXYZ(i, v.x * d, v.y * d, v.z * d);
    }
    geo.computeVertexNormals();
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));

    const ended = a.state === 'ended';
    const mat = ended
      ? new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, opacity: 0.32, vertexColors: true })
      : new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.48, metalness: 0.35, emissive: new THREE.Color(0x000000) });
    const core = new THREE.Mesh(geo, mat);
    core.userData.id = a.id;

    const rr = 1.45 + hash01(a.id, 17) * 0.35;
    const ringPts = Array.from({ length: 96 }, (_, i) => { const t = (i / 96) * Math.PI * 2; return new THREE.Vector3(Math.cos(t) * rr, 0, Math.sin(t) * rr); });
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ringPts), new THREE.LineBasicMaterial({ transparent: true, opacity: ended ? 0.12 : 0.35 }));
    ring.rotation.set(0.35 + hash01(a.id, 19) * 0.9, 0, hash01(a.id, 23) * 1.2 - 0.6);

    let moon: THREE.Mesh | null = null;
    if (a.state === 'working' || a.state === 'idle') {
      moon = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshBasicMaterial());
      moon.userData.r = rr;
      ring.add(moon);
    }
    const group = new THREE.Group();
    group.add(core, ring);
    this.scene.add(group);
    const body: Body = { agent: a, group, core, ring, moon, pos: new Spring3(), scale: new Spring3(), spin: hash01(a.id, 29) * 6 };
    this.paint(body);
    return body;
  }

  private paint(b: Body) {
    const p = this.palette, a = b.agent;
    const ink = new THREE.Color(a.state === 'ended' ? p.dim : p.ink), err = new THREE.Color(p.err);
    const col = b.core.geometry.attributes.color as THREE.BufferAttribute;
    for (let face = 0; face < col.count / 3; face++) {
      const c = hash01(a.id, 100 + face) < a.fault * 0.3 ? err : ink;
      for (let k = 0; k < 3; k++) col.setXYZ(face * 3 + k, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
    (b.ring.material as THREE.LineBasicMaterial).color.set(p.line);
    if (b.moon) (b.moon.material as THREE.MeshBasicMaterial).color.set(a.state === 'working' ? p.accent : p.dim);
    if (b.core.material instanceof THREE.MeshStandardMaterial) b.core.material.emissive.set(p.accent);
    this.key.color.set(0xffffff);
    this.dirty = true;
  }

  private disposeBody(b: Body) {
    b.core.geometry.dispose(); (b.core.material as THREE.Material).dispose();
    b.ring.geometry.dispose(); (b.ring.material as THREE.Material).dispose();
    if (b.moon) { b.moon.geometry.dispose(); (b.moon.material as THREE.Material).dispose(); }
  }

  // ------------------------------------------------------------------ layout + physics
  private layout() {
    const list = [...this.bodies.values()];
    const others = list.filter((b) => b.agent.id !== this.focus);
    const n = Math.max(1, others.length);
    const hoverIdx = others.findIndex((b) => b.agent.id === this.hovered);
    others.forEach((b, i) => {
      const a = (i / n) * Math.PI * 2 + Math.PI * 0.5 + this.drift;
      let rx = ORBIT.rx, rz = ORBIT.rz;
      // spatial pressure: the hovered body moves out, its neighbours lean away from it
      if (hoverIdx >= 0) {
        const di = Math.min(Math.abs(i - hoverIdx), n - Math.abs(i - hoverIdx));
        const push = i === hoverIdx ? 0.35 : di === 1 ? 0.14 : 0;
        rx += push; rz += push * 0.6;
      }
      const x = Math.cos(a) * rx, z = Math.sin(a) * rz;
      b.pos.t.set(x, z * Math.sin(ORBIT.tilt) * -1, z * Math.cos(ORBIT.tilt));
      b.scale.t.x = (0.2 + b.agent.mass * 0.14) * (b.agent.id === this.hovered ? 1.2 : 1);
    });
    const f = this.focus ? this.bodies.get(this.focus) : null;
    if (f) { f.pos.t.set(0, 0.1, 0); f.scale.t.x = 0.62 + f.agent.mass * 0.22; }
    this.cam.t.set(this.pointer.x * 0.55, 2.3 + this.pointer.y * -0.3 + this.scroll * 1.2, (this.narrow ? 8.6 : 12.5) + this.scroll * 1.5);
    const kx = this.pointer.x * 5, ky = 3 - this.pointer.y * 3;
    this.key.position.set(kx, ky, 6);
    if (this.opts.reduced) { for (const b of list) { b.pos.snap(); b.scale.snap(); } this.cam.snap(); }
    this.dirty = true;
    if (!this.running) this.frame(performance.now());
  }

  private pick() {
    this.ray.setFromCamera(this.pointer, this.camera);
    const hits = this.ray.intersectObjects([...this.bodies.values()].map((b) => b.core), false);
    const id = (hits[0]?.object.userData.id as string | undefined) ?? null;
    if (id !== this.hovered) {
      this.hovered = id;
      const b = id ? this.bodies.get(id) : null;
      if (b) {
        const v = b.pos.t.clone().project(this.camera);
        this.opts.onHover(id, ((v.x + 1) / 2) * this.w, ((1 - v.y) / 2) * this.h);
      } else this.opts.onHover(null, 0, 0);
    }
  }

  private loop = (t: number) => {
    if (!this.running) return;
    this.frame(t);
    this.raf = requestAnimationFrame(this.loop);
  };

  private frame(t: number) {
    const dt = Math.min(0.05, (t - this.last) / 1000 || 0.016);
    this.last = t;
    const reduced = this.opts.reduced;
    let moving = false;
    if (!reduced) { this.drift += dt * 0.018; if (!this.hovered) this.layoutDriftOnly(); }
    for (const b of this.bodies.values()) {
      moving = b.pos.step(dt) || moving;
      moving = b.scale.step(dt) || moving;
      b.group.position.copy(b.pos.p);
      b.group.scale.setScalar(Math.max(0.001, b.scale.p.x));
      const st = b.agent.state;
      if (!reduced) {
        const rate = st === 'working' ? 0.55 : st === 'idle' ? 0.16 : st === 'unobserved' ? 0.08 : 0.03;
        b.spin += dt * rate;
        b.core.rotation.set(b.spin * 0.6, b.spin, 0);
        if (b.moon) { const r = b.moon.userData.r as number, m = b.spin * (st === 'working' ? 4 : 1.2); b.moon.position.set(Math.cos(m) * r, 0, Math.sin(m) * r); }
      }
      if (b.core.material instanceof THREE.MeshStandardMaterial) {
        // working breathes faster and brighter than idle; the focused body carries a little more light
        const breath = st === 'working' ? 0.5 + 0.5 * Math.sin(t / 420) : st === 'idle' ? 0.5 + 0.5 * Math.sin(t / 1600) : 0;
        b.core.material.emissiveIntensity = reduced ? 0.06 : (b.agent.id === this.focus ? 0.05 : 0.02) + breath * (st === 'working' ? 0.16 : 0.05);
      }
    }
    moving = this.cam.step(dt) || moving;
    this.camera.position.copy(this.cam.p);
    this.camera.lookAt(0, this.scroll * 0.6, 0);
    if (moving || this.dirty || !reduced) this.renderer.render(this.scene, this.camera);
    this.dirty = false;
  }

  /** orbit drift without recomputing hover pressure every frame */
  private layoutDriftOnly() {
    const others = [...this.bodies.values()].filter((b) => b.agent.id !== this.focus);
    const n = Math.max(1, others.length);
    others.forEach((b, i) => {
      const a = (i / n) * Math.PI * 2 + Math.PI * 0.5 + this.drift;
      const z = Math.sin(a) * ORBIT.rz;
      b.pos.t.set(Math.cos(a) * ORBIT.rx, -z * Math.sin(ORBIT.tilt), z * Math.cos(ORBIT.tilt));
    });
  }
}
