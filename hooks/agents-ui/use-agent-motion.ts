import { useContext, useSyncExternalStore } from 'react';
import { MotionConfigContext, type ValueAnimationTransition } from 'motion/react';

/**
 * How much an agent visualizer may move.
 * - `full`: the full animation.
 * - `calm`: still shows the agent state and reacts to the voice, with slow, small motion.
 * - `still`: no ongoing motion; each state has a steady look.
 */
export type AgentMotion = 'full' | 'calm' | 'still';

/**
 * `auto` follows the user's `prefers-reduced-motion` setting (`calm` when set, else `full`),
 * and `<MotionConfig reducedMotion="always">` from `motion/react`.
 */
export type AgentMotionPreference = AgentMotion | 'auto';

/** Share of the voice-driven motion kept in calm mode. */
export const CALM_VOICE_SHARE = 0.3;
/** Share of the ambient flow speed kept in calm mode. */
export const CALM_SPEED_SHARE = 0.05;
/** How many times slower state patterns step in calm mode. */
export const CALM_STEP_FACTOR = 3;

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const subscribe = (onChange: () => void) => {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const media = window.matchMedia(REDUCED_MOTION_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia &&
  window.matchMedia(REDUCED_MOTION_QUERY).matches;

/**
 * Resolves a motion preference. `auto` uses `calm` when the OS asks for reduced motion or the app
 * sets `<MotionConfig reducedMotion="always">`. `reducedMotion="never"` is Motion's default
 * (no `MotionConfig` at all reads as `never`), so it can't turn the OS setting off; pass
 * `motion="full"` for that.
 */
export function useAgentMotion(preference: AgentMotionPreference = 'auto'): AgentMotion {
  // Subscribe here rather than use Motion's useReducedMotion, which reads the OS setting once
  // (no server value, no live updates). This also covers <MotionConfig reducedMotion="user">.
  const reduced = useSyncExternalStore(subscribe, prefersReducedMotion, () => false);
  const { reducedMotion } = useContext(MotionConfigContext);
  if (preference !== 'auto') return preference;
  return reduced || reducedMotion === 'always' ? 'calm' : 'full';
}

/** Interval between steps of a state pattern, or `null` when the pattern holds its first frame. */
export function stepIntervalForMotion(interval: number, motion: AgentMotion): number | null {
  if (motion === 'still') return null;
  return motion === 'calm' ? interval * CALM_STEP_FACTOR : interval;
}

/** Ambient flow speed: calm drifts slowly, still stops the flow. */
export function speedForMotion(speed: number, motion: AgentMotion): number {
  if (motion === 'still') return 0;
  return motion === 'calm' ? speed * CALM_SPEED_SHARE : speed;
}

/** Scales the voice-driven part of a value around its resting value. */
export function voiceForMotion(rest: number, value: number, motion: AgentMotion): number {
  if (motion === 'still') return rest;
  return motion === 'calm' ? rest + (value - rest) * CALM_VOICE_SHARE : value;
}

/** Per-band heights: calm keeps a small share of the voice, still keeps none. */
export function bandsForMotion(bands: number[], motion: AgentMotion, rest = 0.2): number[] {
  if (motion === 'full') return bands;
  return bands.map((band) => voiceForMotion(rest, band, motion));
}

/**
 * A repeating pulse between `from` and `to`: calm makes it slow and shallow, still holds the
 * midpoint. Returns the animation target and transition.
 */
export function pulseForMotion(
  from: number,
  to: number,
  transition: ValueAnimationTransition,
  motion: AgentMotion
): { target: number | number[]; transition: ValueAnimationTransition } {
  const mid = (from + to) / 2;
  if (motion === 'still') {
    return { target: mid, transition: { duration: 0.5, ease: 'easeOut' } };
  }
  if (motion === 'calm') {
    const half = ((to - from) / 2) * CALM_VOICE_SHARE;
    const duration = (typeof transition.duration === 'number' ? transition.duration : 0.5) * 4;
    return {
      target: [mid - half, mid + half],
      transition: { ...transition, duration, ease: 'easeInOut' },
    };
  }
  return { target: [from, to], transition };
}
