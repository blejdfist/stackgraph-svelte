import { cubicInOut } from 'svelte/easing';
import { prefersReducedMotion } from 'svelte/motion';

export const MOTION_MS = 450;

// Shared tween and fade options. `duration` is a getter, so every new animation re-reads
// the user's reduced-motion preference.
export const motion = {
  get duration(): number {
    return prefersReducedMotion.current ? 0 : MOTION_MS;
  },
  easing: cubicInOut
};
