import { useCallback, useEffect, useRef, useState } from 'react';
import { LocalAudioTrack, RemoteAudioTrack } from 'livekit-client';
import {
  type AnimationPlaybackControlsWithThen,
  type ValueAnimationTransition,
  animate,
  useMotionValue,
  useMotionValueEvent,
} from 'motion/react';
import {
  type AgentState,
  type TrackReference,
  type TrackReferenceOrPlaceholder,
  useTrackVolume,
} from '@livekit/components-react';
import {
  type AgentMotionPreference,
  pulseForMotion,
  speedForMotion,
  useAgentMotion,
  voiceForMotion,
} from '@/hooks/agents-ui/use-agent-motion';

const DEFAULT_SPEED = 5;
const DEFAULT_AMPLITUDE = 0.025;
const DEFAULT_FREQUENCY = 10;
const DEFAULT_TRANSITION: ValueAnimationTransition = { duration: 0.2, ease: 'easeOut' };

function useAnimatedValue<T>(initialValue: T) {
  const [value, setValue] = useState(initialValue);
  const motionValue = useMotionValue(initialValue);
  const controlsRef = useRef<AnimationPlaybackControlsWithThen | null>(null);
  useMotionValueEvent(motionValue, 'change', (value) => setValue(value as T));

  const animateFn = useCallback(
    (targetValue: T | T[], transition: ValueAnimationTransition) => {
      controlsRef.current = animate(motionValue, targetValue, transition);
    },
    [motionValue]
  );

  return { value, controls: controlsRef, animate: animateFn };
}

interface UseAgentAudioVisualizerWaveAnimatorArgs {
  state?: AgentState;
  audioTrack?: LocalAudioTrack | RemoteAudioTrack | TrackReferenceOrPlaceholder;
  volume?: number;
  /** How much the wave may move; `auto` (the default) follows reduced-motion settings. */
  motion?: AgentMotionPreference;
}

export function useAgentAudioVisualizerWave({
  state,
  audioTrack,
  volume: volumeProp,
  motion: motionPreference = 'auto',
}: UseAgentAudioVisualizerWaveAnimatorArgs) {
  const motion = useAgentMotion(motionPreference);
  const [speed, setSpeed] = useState(DEFAULT_SPEED);
  const { value: amplitude, animate: animateAmplitude } = useAnimatedValue(DEFAULT_AMPLITUDE);
  const { value: frequency, animate: animateFrequency } = useAnimatedValue(DEFAULT_FREQUENCY);
  const { value: opacity, animate: animateOpacity } = useAnimatedValue(1.0);
  // The opacity pulse: calm makes it slow and shallow, still holds the middle
  const pulseOpacity = useCallback(
    (duration: number) => {
      const { target, transition } = pulseForMotion(
        1.0,
        0.3,
        { duration, repeat: Infinity, repeatType: 'mirror' },
        motion
      );
      animateOpacity(target, transition);
    },
    [motion, animateOpacity]
  );

  const trackVolume = useTrackVolume(audioTrack as TrackReference, {
    fftSize: 512,
    smoothingTimeConstant: 0.55,
  });
  const volume = volumeProp ?? trackVolume;

  useEffect(() => {
    switch (state) {
      case 'disconnected':
        setSpeed(speedForMotion(DEFAULT_SPEED, motion));
        animateAmplitude(0, DEFAULT_TRANSITION);
        animateFrequency(0, DEFAULT_TRANSITION);
        animateOpacity(1.0, DEFAULT_TRANSITION);
        return;
      case 'listening':
        setSpeed(speedForMotion(DEFAULT_SPEED, motion));
        animateAmplitude(DEFAULT_AMPLITUDE, DEFAULT_TRANSITION);
        animateFrequency(DEFAULT_FREQUENCY, DEFAULT_TRANSITION);
        pulseOpacity(0.75);
        return;
      case 'thinking':
      case 'connecting':
      case 'initializing':
        setSpeed(speedForMotion(DEFAULT_SPEED * 4, motion));
        animateAmplitude(DEFAULT_AMPLITUDE / 4, DEFAULT_TRANSITION);
        animateFrequency(DEFAULT_FREQUENCY * 4, DEFAULT_TRANSITION);
        pulseOpacity(0.4);
        return;
      case 'speaking':
      default:
        setSpeed(speedForMotion(DEFAULT_SPEED * 2, motion));
        animateAmplitude(DEFAULT_AMPLITUDE, DEFAULT_TRANSITION);
        animateFrequency(DEFAULT_FREQUENCY, DEFAULT_TRANSITION);
        animateOpacity(1.0, DEFAULT_TRANSITION);
        return;
    }
  }, [state, motion, pulseOpacity, setSpeed, animateAmplitude, animateFrequency, animateOpacity]);

  useEffect(() => {
    if (state === 'speaking') {
      // The wave follows the voice; calm keeps a small share of it, still holds the resting wave
      animateAmplitude(voiceForMotion(0.015, 0.015 + 0.4 * volume, motion), { duration: 0 });
      animateFrequency(voiceForMotion(20, 20 + 60 * volume, motion), { duration: 0 });
    }
  }, [state, volume, motion, animateAmplitude, animateFrequency]);

  return {
    speed,
    amplitude,
    frequency,
    opacity,
  };
}
