// One motion language for the Agents view. Every spring, displacement and depth value lives here so the
// DOM (motion/react) and the WebGL orrery (orrery.ts) move with the same weight.

export const SPRING = {
  /** small UI parts: rail marker, button press */
  snappy: { type: 'spring', stiffness: 520, damping: 34, mass: 0.7 },
  /** the focus plate recomposing around a new agent: visible overshoot, then settles */
  settle: { type: 'spring', stiffness: 210, damping: 22, mass: 1 },
  /** big, slow objects: stage camera, section reveals */
  heavy: { type: 'spring', stiffness: 120, damping: 20, mass: 1.4 },
} as const;

/** The same springs for the hand-rolled integrator in the WebGL scene (per second units). */
export const SCENE_SPRING = { stiffness: 38, damping: 9.5 } as const;

export const DEPTH = {
  perspective: 1100, // px, for CSS 3D on the focus plate
  tiltMaxDeg: 3.2, // pointer tilt on tactile surfaces
  hoverShiftPx: 3, // translation toward the cursor
  pressScale: 0.965, // buttons compress before springing back
} as const;

export const TIMING = {
  /** stagger between successive reveals, seconds */
  stagger: 0.035,
  /** a session that wrote within this window is "working" */
  workingMs: 3 * 60_000,
} as const;

/** Directional slide for content that replaces content (focus title, numerals). */
export const swap = {
  enter: (dir: number) => ({ y: dir * 26, opacity: 0, filter: 'blur(3px)' }),
  center: { y: 0, opacity: 1, filter: 'blur(0px)' },
  exit: (dir: number) => ({ y: dir * -18, opacity: 0, filter: 'blur(2px)' }),
};
