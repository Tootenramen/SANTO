import { useEffect, useRef } from 'react';
import { useMotionValue, useSpring, useTransform, type MotionValue } from 'motion/react';
import { DEPTH, SPRING } from './motion';
import { isCoarsePointer, useReducedMotion } from './useReducedMotion';

/**
 * Tactile surface: a slight perspective tilt and a few pixels of travel toward the pointer, plus a
 * directional highlight position (--hx / --hy) the CSS can use. Motion values only - no React rerenders.
 */
export function usePointerTilt<T extends HTMLElement>(strength = 1): { ref: React.RefObject<T | null>; style: { rotateX: MotionValue<number>; rotateY: MotionValue<number>; x: MotionValue<number>; y: MotionValue<number> } } {
  const ref = useRef<T | null>(null);
  const reduced = useReducedMotion();
  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const sx = useSpring(px, SPRING.heavy);
  const sy = useSpring(py, SPRING.heavy);
  const rotateX = useTransform(sy, (v) => -v * DEPTH.tiltMaxDeg * strength);
  const rotateY = useTransform(sx, (v) => v * DEPTH.tiltMaxDeg * strength);
  const x = useTransform(sx, (v) => v * DEPTH.hoverShiftPx * strength);
  const y = useTransform(sy, (v) => v * DEPTH.hoverShiftPx * strength);

  useEffect(() => {
    const el = ref.current;
    if (!el || reduced || isCoarsePointer()) return;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
      const ny = ((e.clientY - r.top) / r.height) * 2 - 1;
      px.set(Math.max(-1, Math.min(1, nx)));
      py.set(Math.max(-1, Math.min(1, ny)));
      el.style.setProperty('--hx', `${((nx + 1) / 2) * 100}%`);
      el.style.setProperty('--hy', `${((ny + 1) / 2) * 100}%`);
    };
    const leave = () => { px.set(0); py.set(0); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    return () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); };
  }, [reduced, px, py]);

  return { ref, style: { rotateX, rotateY, x, y } };
}
