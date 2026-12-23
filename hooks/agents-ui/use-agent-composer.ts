import {
  type ReactNode,
  type RefObject,
  createContext,
  useCallback,
  useContext,
  useState,
} from 'react';
import { type LocalAudioTrack } from 'livekit-client';
import { type TrackReferenceOrPlaceholder } from '@livekit/components-react';

export interface UseAgentComposerProps {
  /**
   * Sends the message. The text stays in the composer, which can't send again until this finishes.
   * It clears when this resolves and stays when it rejects, and `onError` is called.
   */
  onSend: (message: string) => void | Promise<void>;
  /** The text in the composer, when controlled. */
  value?: string;
  /** The initial text in the composer, when uncontrolled. */
  defaultValue?: string;
  /** Called whenever the text changes. */
  onValueChange?: (value: string) => void;
  /** Prevents sending. */
  disabled?: boolean;
  /** Called when `onSend` rejects, such as to show a toast. */
  onError?: (error: unknown) => void;
}

export interface UseAgentComposerReturn {
  value: string;
  setValue: (value: string) => void;
  /** Sends the current text, if `canSubmit` is true, and clears it once it's sent. */
  submit: () => void;
  /** Whether the current text can be sent. */
  canSubmit: boolean;
  /** Whether a message is sending. Nothing else can be sent until it finishes. */
  sending: boolean;
  disabled: boolean;
}

/**
 * Headless state for a message composer. While a message sends, `sending` is true and `canSubmit`
 * is false. The text clears once the message is sent, and stays if it fails, so nothing is lost.
 *
 * @example
 * ```tsx
 * const { send } = useChat();
 * const { value, setValue, submit, canSubmit } = useAgentComposer({ onSend: send });
 * ```
 */
export function useAgentComposer({
  onSend,
  value: valueProp,
  defaultValue = '',
  onValueChange,
  disabled = false,
  onError,
}: UseAgentComposerProps): UseAgentComposerReturn {
  const [uncontrolledValue, setUncontrolledValue] = useState(defaultValue);
  const isControlled = valueProp !== undefined;
  const value = isControlled ? valueProp : uncontrolledValue;
  const [sending, setSending] = useState(false);

  const setValue = useCallback(
    (next: string) => {
      if (!isControlled) setUncontrolledValue(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange]
  );

  const message = value.trim();
  const canSubmit = !disabled && !sending && message.length > 0;

  const submit = useCallback(() => {
    if (!canSubmit) return;

    setSending(true);
    Promise.resolve()
      .then(() => onSend(message))
      .then(
        () => setValue(''),
        (error: unknown) => onError?.(error)
      )
      .finally(() => setSending(false));
  }, [canSubmit, message, onSend, onError, setValue]);

  return { value, setValue, submit, canSubmit, sending, disabled };
}

/**
 * Text the composer shows and announces. Pass any of these to `AgentComposer`'s `labels` to
 * translate or reword them.
 */
export interface AgentComposerLabels {
  /** The input's accessible name. */
  message: string;
  /** The input's placeholder. */
  placeholder: string;
  /** The input's placeholder while the microphone is on. */
  listening: string;
  /** The input's placeholder while the session connects. */
  connecting: string;
  /** The send button's tooltip and accessible name. */
  send: string;
  /** The send button's tooltip and accessible name while a message sends. */
  sending: string;
  /** The microphone button's tooltip and accessible name, whether it's on or off. */
  microphone: string;
  /** The microphone button's name when access is blocked. */
  microphoneBlocked: string;
  /** The tooltip under `microphoneBlocked`, saying how to allow access. */
  microphoneBlockedHint: string;
  /** The microphone button's name when there's no microphone. */
  microphoneNotFound: string;
  /** The tooltip under `microphoneNotFound`, saying what to do. */
  microphoneNotFoundHint: string;
  /** The microphone button's name when the microphone can't start for another reason. */
  microphoneUnavailable: string;
  /** The tooltip under `microphoneUnavailable`, saying how to retry. */
  microphoneUnavailableHint: string;
}

/**
 * Icons the composer's buttons show. Pass any of these to `AgentComposer`'s `icons` to replace
 * them.
 */
export interface AgentComposerIcons {
  /** The send button. */
  send: ReactNode;
  /** The send button while a message sends. */
  sending: ReactNode;
  /** The microphone button. */
  microphone: ReactNode;
  /** The microphone button while listening. Replaces the live bars, or the stop icon without a track. */
  stop?: ReactNode;
  /** The microphone button when the microphone is blocked or unavailable. */
  microphoneError: ReactNode;
}

/** What `AgentComposer` shares with its parts. */
export interface AgentComposerContextValue extends UseAgentComposerReturn {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  labels: AgentComposerLabels;
  icons: AgentComposerIcons;
  connecting: boolean;
  isListening?: boolean;
  onListeningChange?: (isListening: boolean) => void;
  isMicrophonePending?: boolean;
  microphoneError?: unknown;
  microphoneTrack?: LocalAudioTrack | TrackReferenceOrPlaceholder;
}

export const AgentComposerContext = createContext<AgentComposerContextValue | null>(null);

export function useAgentComposerContext(component: string) {
  const context = useContext(AgentComposerContext);
  if (!context) {
    throw new Error(`${component} must be used inside AgentComposer`);
  }
  return context;
}
