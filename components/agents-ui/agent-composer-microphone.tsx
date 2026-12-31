'use client';

import { type ComponentProps, useCallback, useEffect, useRef, useState } from 'react';
import { LocalAudioTrack, RemoteTrackPublication, Track } from 'livekit-client';
import { SquareIcon } from 'lucide-react';
import {
  useLocalParticipantPermissions,
  useTrackToggle,
  useVoiceAssistant,
} from '@livekit/components-react';
import { AgentAudioVisualizerBar } from '@/components/agents-ui/agent-audio-visualizer-bar';
import {
  AgentIconToggle,
  type AgentIconToggleProps,
  describeMediaError,
} from '@/components/agents-ui/agent-icon-toggle';
import { useAgentComposerContext } from '@/hooks/agents-ui/use-agent-composer';
import { cn } from '@/lib/shadcn/utils';

/** `TrackSource.MICROPHONE`, spelled out to avoid importing the large protocol package. */
const MICROPHONE_SOURCE = 2;

interface UseSessionMicrophoneProps {
  onListeningChange?: (isListening: boolean) => void;
  onMicrophoneError?: (error: unknown) => void;
}

/** Connects the composer's microphone to the session's. Used by `AgentComposer` without `onSend`. */
export function useSessionMicrophone({
  onListeningChange,
  onMicrophoneError,
}: UseSessionMicrophoneProps) {
  const [microphoneError, setMicrophoneError] = useState<unknown>();
  // `useTrackToggle` keeps its first `onDeviceError`, so read the latest callback from a ref
  const onMicrophoneErrorRef = useRef(onMicrophoneError);
  useEffect(() => {
    onMicrophoneErrorRef.current = onMicrophoneError;
  });
  const handleMicrophoneError = useCallback((error: unknown) => {
    setMicrophoneError(error);
    onMicrophoneErrorRef.current?.(error);
  }, []);
  const microphone = useTrackToggle({
    source: Track.Source.Microphone,
    onDeviceError: handleMicrophoneError,
  });
  // Clear an earlier error once the microphone turns on, whatever turned it on
  useEffect(() => {
    if (microphone.enabled) setMicrophoneError(undefined);
  }, [microphone.enabled]);
  const permissions = useLocalParticipantPermissions();
  // Assume it's allowed until permissions arrive, so the button doesn't pop in
  const canPublishMicrophone =
    !permissions ||
    (permissions.canPublish &&
      (permissions.canPublishSources.length === 0 ||
        permissions.canPublishSources.includes(MICROPHONE_SOURCE)));

  const microphoneTrack = microphone.track?.track;

  return {
    isListening: microphone.enabled,
    canPublishMicrophone,
    // Leaving it out hides the button when the token can't publish audio
    onListeningChange: canPublishMicrophone
      ? (next: boolean) => {
          onListeningChange?.(next);
          setMicrophoneError(undefined);
          microphone.toggle(next).catch(handleMicrophoneError);
        }
      : undefined,
    isMicrophonePending: microphone.pending,
    microphoneError,
    microphoneTrack: microphoneTrack instanceof LocalAudioTrack ? microphoneTrack : undefined,
  };
}

/**
 * Pauses the agent's audio while the microphone is off. A component, so sessions that don't pause
 * don't look for the agent's track.
 */
export function PauseAgentAudio({ isListening }: { isListening: boolean }) {
  // Not `useAgent`, which restarts the session's timer for the agent to join
  const agentAudio = useVoiceAssistant().audioTrack?.publication;
  // Pausing keeps the subscription, so the agent's audio resumes as soon as the microphone is on
  useEffect(() => {
    if (agentAudio instanceof RemoteTrackPublication) agentAudio.setEnabled(isListening);
  }, [agentAudio, isListening]);
  useEffect(() => {
    if (!(agentAudio instanceof RemoteTrackPublication)) return;
    // Leave the agent audible when pausing stops or the composer unmounts
    return () => agentAudio.setEnabled(true);
  }, [agentAudio]);
  return null;
}

/** Bars that follow the microphone, or a stop icon when there's no track to follow. */
function ListeningIcon({
  track,
}: {
  track: ComponentProps<typeof AgentAudioVisualizerBar>['audioTrack'];
}) {
  if (!track) return <SquareIcon className="size-3 fill-current" />;
  return (
    <AgentAudioVisualizerBar
      size="icon"
      state="speaking"
      audioTrack={track}
      aria-hidden
      className="h-5 text-current"
    />
  );
}

/**
 * Props for the AgentComposerMicrophone component.
 */
export type AgentComposerMicrophoneProps = Omit<
  AgentIconToggleProps,
  'pressed' | 'onPressedChange' | 'icon' | 'error' | 'tooltip' | 'pending'
>;

/**
 * Turns the microphone on and off. While listening, bars move with your voice, so you can see the
 * microphone works; without a track, it shows a stop icon. It shows a spinner while starting, and a
 * crossed-out waveform with a badge when the microphone can't start. Its tooltip names it, or says
 * what went wrong and how to fix it, and screen readers announce errors as they happen. `icons` on
 * `AgentComposer` replaces each icon, and children replace them all. Renders nothing without
 * `onListeningChange`.
 *
 * @extends AgentIconToggleProps
 */
export function AgentComposerMicrophone({
  disabled,
  className,
  children,
  'aria-label': ariaLabel,
  ...props
}: AgentComposerMicrophoneProps) {
  const {
    isListening = false,
    onListeningChange,
    isMicrophonePending = false,
    microphoneError,
    microphoneTrack,
    labels,
    icons,
    disabled: composerDisabled,
  } = useAgentComposerContext('AgentComposerMicrophone');
  if (!onListeningChange) return null;

  const error = describeMediaError('Microphone', microphoneError, {
    blocked: labels.microphoneBlocked,
    blockedHint: labels.microphoneBlockedHint,
    notFound: labels.microphoneNotFound,
    notFoundHint: labels.microphoneNotFoundHint,
    unavailable: labels.microphoneUnavailable,
    unavailableHint: labels.microphoneUnavailableHint,
  });

  return (
    <AgentIconToggle
      data-slot="agent-composer-microphone"
      pressed={isListening && !error}
      pending={isMicrophonePending}
      error={error}
      tooltip={ariaLabel ?? labels.microphone}
      onPressedChange={onListeningChange}
      // Listening can always stop, such as while the session reconnects
      disabled={disabled || (composerDisabled && !isListening)}
      aria-label={ariaLabel ?? error?.label ?? labels.microphone}
      icon={
        children ??
        (error
          ? icons.microphoneError
          : isListening
            ? (icons.stop ?? <ListeningIcon track={microphoneTrack} />)
            : icons.microphone)
      }
      className={cn(
        // A 44px hit area around the 36px button
        "text-muted-foreground hover:bg-accent hover:text-foreground h-9 min-w-9 self-end after:absolute after:-inset-1 after:content-['']",
        className
      )}
      {...props}
    />
  );
}
