'use client';

import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { Streamdown } from 'streamdown';
import { type AgentState, type ReceivedMessage } from '@livekit/components-react';
import { AgentChatIndicator } from '@/components/agents-ui/agent-chat-indicator';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker';
import { Message, MessageContent } from '@/components/ui/message';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from '@/components/ui/message-scroller';

/**
 * Props for the AgentChatTranscript component.
 */
export interface AgentChatTranscriptProps
  extends ComponentProps<'div'>,
    ComponentProps<typeof MessageScrollerProvider>,
    ComponentProps<typeof MessageScrollerViewport>,
    ComponentProps<typeof MessageScrollerContent> {
  /**
   * Whether to automatically scroll to the bottom of the transcript when new messages are added.
   * Sending a message also jumps to the bottom, even if the reader had scrolled up, unless
   * `scrollAnchor` already anchors local messages.
   * @defaultValue true
   */
  autoScroll?: boolean;
  /**
   * Which messages to use as scroll anchors when auto-scrolling.
   * `true` and `'any'` anchor every message; `false` leaves messages unanchored.
   * `'user'` anchors local messages; `'other'` anchors non-local messages.
   * @defaultValue false
   */
  scrollAnchor?: boolean | 'user' | 'other' | 'any';
  /**
   * The scroll button render function
   */
  scrollButtonRender?: ComponentProps<typeof MessageScrollerButton>['render'];
  /**
   * The scroll button behavior
   */
  scrollButtonBehavior?: ComponentProps<typeof MessageScrollerButton>['behavior'];
  /**
   * The scroll button direction
   */
  scrollButtonDirection?: ComponentProps<typeof MessageScrollerButton>['direction'];
  /**
   * The current state of the agent. When 'thinking', displays a loading indicator.
   */
  agentState?: AgentState;
  /**
   * Array of messages to display in the transcript.
   * @defaultValue []
   */
  messages?: ReceivedMessage[];
  /** Text the transcript shows and announces. */
  labels?: Partial<AgentChatTranscriptLabels>;
  /**
   * Additional CSS class names to apply to the conversation container.
   */
  className?: string;
}

/**
 * Text the transcript shows and announces. Pass any of these to `AgentChatTranscript`'s `labels`
 * to translate or reword them.
 */
export interface AgentChatTranscriptLabels {
  /** Beside the indicator while the agent is thinking. */
  thinking: string;
  /** What screen readers hear for someone else's new message. Gets the text and the message. */
  messageAnnouncement: (text: string, message: ReceivedMessage) => string;
}

export const defaultAgentChatTranscriptLabels: AgentChatTranscriptLabels = {
  thinking: 'Thinking...',
  messageAnnouncement: (text, { from }) =>
    `${(from && !from.isAgent && (from.name || from.identity)) || 'Agent'}: ${text}`,
};

/** Fills in defaults for any label that's missing or `undefined`, such as an untranslated one. */
function withDefaultLabels(
  labels: Partial<AgentChatTranscriptLabels> = {}
): AgentChatTranscriptLabels {
  return {
    thinking: labels.thinking ?? defaultAgentChatTranscriptLabels.thinking,
    messageAnnouncement:
      labels.messageAnnouncement ?? defaultAgentChatTranscriptLabels.messageAnnouncement,
  };
}

/** How long a message must stop changing before it's announced, so streams aren't read piecemeal. */
const ANNOUNCE_SETTLE_MS = 1000;

/** The longest an unfinished link or code span waits before it's announced anyway. */
const ANNOUNCE_MAX_HOLD_MS = 3000;

/** How long each announcement node stays, so repeated text is still a new addition. */
const ANNOUNCEMENT_LIFETIME_MS = 7000;

/**
 * A heuristic to tell loaded history, such as a restored conversation, from new messages: three or
 * more arriving in one update aren't announced.
 */
const HISTORY_BATCH_SIZE = 3;

/**
 * Strips Markdown punctuation that would be read aloud. Leaves lone symbols like `5 * 3`. Link text
 * can't hold `[`, so a long run of `[` stays fast. A link's URL can hold one level of `()`.
 */
function toSpokenText(markdown: string) {
  return markdown
    .replace(/^\s*```.*$/gm, '')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!?\[([^[\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/(\*\*|__|~~)(?=\S)([^\n]*?\S)\1/g, '$2')
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Keys transcripts by segment, since each update arrives with a new ID. */
function announcementKey(message: ReceivedMessage) {
  return message.attributes?.['lk.segment_id'] ?? message.id;
}

/** Whether Markdown stops partway through a link or code span. */
function hasUnfinishedMarkdown(markdown: string) {
  return (
    // An open `[` with no `]` after it. Index checks, not regexes, so long input stays fast.
    markdown.lastIndexOf('[') > markdown.lastIndexOf(']') ||
    // A `](` with no `)` after it
    markdown.lastIndexOf('](') > markdown.lastIndexOf(')') ||
    (markdown.match(/`/g)?.length ?? 0) % 2 === 1
  );
}

interface TrackedMessage {
  /** The message's text the last time it changed. */
  seen: string;
  /** When it last changed. */
  changedAt: number;
  /** The spoken text announced so far. */
  announced: string;
  /** Whether the sender has been named. */
  named: boolean;
  /** When it started waiting for unfinished Markdown. */
  heldSince?: number;
}

/**
 * Which messages are announced: not your own, and not transcripts of audio
 * (`lk.transcribed_track_id`), which the voice already said aloud. Text replies from an agent with
 * its audio off have no track, so they're announced. History is skipped separately, below.
 */
function shouldAnnounce(message: ReceivedMessage) {
  const isOwn = message.from?.isLocal;
  const isTranscribedAudio = Boolean(message.attributes?.['lk.transcribed_track_id']);
  return !isOwn && !isTranscribedAudio;
}

/**
 * Announces others' messages once each stops changing. A continued message announces only what's
 * new; a rewritten one, all of it. Skips transcripts of audio and history: what's on screen at
 * mount, messages that arrive together, and messages placed before known ones.
 *
 * How it fits together: https://github.com/livekit/components-js/blob/main/packages/shadcn/components/agents-ui/agent-chat-transcript.md
 */
function useMessageAnnouncement(messages: ReceivedMessage[], labels: AgentChatTranscriptLabels) {
  const remoteMessages = messages.filter(shouldAnnounce);
  const [tracked] = useState(
    () =>
      new Map<string, TrackedMessage>(
        remoteMessages.map((message) => [announcementKey(message), asHistory(message)])
      )
  );
  const [announcements, setAnnouncements] = useState<{ key: number; text: string }[]>([]);
  const nextKeyRef = useRef(0);
  const removalTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  const latestRef = useRef({ remoteMessages, labels });
  useEffect(() => {
    latestRef.current = { remoteMessages, labels };
  });
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Changes only when a message arrives or its text changes, not on every render
  const changeKey = remoteMessages
    .map((message) => `${announcementKey(message)}\u0000${message.message}`)
    .join('\u0001');

  useEffect(() => {
    const announceSettled = () => {
      const { remoteMessages, labels } = latestRef.current;
      const now = Date.now();
      const parts: string[] = [];
      let nextCheckAt = Infinity;

      for (const message of remoteMessages) {
        const entry = tracked.get(announcementKey(message));
        const spoken = toSpokenText(message.message);
        if (!entry || spoken === entry.announced) continue;

        const settlesAt = entry.changedAt + ANNOUNCE_SETTLE_MS;
        if (now < settlesAt) {
          nextCheckAt = Math.min(nextCheckAt, settlesAt);
          continue;
        }
        if (hasUnfinishedMarkdown(message.message)) {
          entry.heldSince ??= now;
          const releasesAt = entry.heldSince + ANNOUNCE_MAX_HOLD_MS;
          if (now < releasesAt) {
            nextCheckAt = Math.min(nextCheckAt, releasesAt);
            continue;
          }
        }

        const continues = spoken.startsWith(entry.announced);
        const text = continues ? spoken.slice(entry.announced.length).trim() : spoken;
        if (text) {
          parts.push(continues && entry.named ? text : labels.messageAnnouncement(text, message));
        }
        entry.announced = spoken;
        entry.named = true;
        entry.heldSince = undefined;
      }

      if (parts.length > 0) {
        const key = ++nextKeyRef.current;
        setAnnouncements((previous) => [...previous, { key, text: parts.join(' ') }]);
        const removalTimer = setTimeout(() => {
          removalTimersRef.current.delete(removalTimer);
          setAnnouncements((previous) => previous.filter((item) => item.key !== key));
        }, ANNOUNCEMENT_LIFETIME_MS);
        removalTimersRef.current.add(removalTimer);
      }
      if (nextCheckAt !== Infinity) {
        timerRef.current = setTimeout(announceSettled, nextCheckAt - now);
      }
    };

    const { remoteMessages } = latestRef.current;
    const now = Date.now();
    const unknown = remoteMessages.filter((message) => !tracked.has(announcementKey(message)));
    let lastKnownIndex = -1;
    remoteMessages.forEach((message, index) => {
      if (tracked.has(announcementKey(message))) lastKnownIndex = index;
    });

    remoteMessages.forEach((message, index) => {
      const key = announcementKey(message);
      const entry = tracked.get(key);
      if (!entry) {
        const isHistory = unknown.length >= HISTORY_BATCH_SIZE || index < lastKnownIndex;
        tracked.set(
          key,
          isHistory
            ? asHistory(message)
            : { seen: message.message, changedAt: now, announced: '', named: false }
        );
      } else if (entry.seen !== message.message) {
        entry.seen = message.message;
        entry.changedAt = now;
      }
    });

    // Wake when the first waiting message settles
    let firstSettlesAt = Infinity;
    for (const message of remoteMessages) {
      const entry = tracked.get(announcementKey(message));
      if (entry && toSpokenText(message.message) !== entry.announced) {
        firstSettlesAt = Math.min(firstSettlesAt, entry.changedAt + ANNOUNCE_SETTLE_MS);
      }
    }
    clearTimeout(timerRef.current);
    if (firstSettlesAt !== Infinity) {
      timerRef.current = setTimeout(announceSettled, Math.max(0, firstSettlesAt - now));
    }
  }, [changeKey, tracked]);

  useEffect(() => {
    const removalTimers = removalTimersRef.current;
    return () => {
      clearTimeout(timerRef.current);
      removalTimers.forEach(clearTimeout);
    };
  }, []);

  return announcements;
}

/** Tracks a message as already read, so it isn't announced. */
function asHistory(message: ReceivedMessage): TrackedMessage {
  return {
    seen: message.message,
    changedAt: 0,
    announced: toSpokenText(message.message),
    named: false,
  };
}

function ScrollToEndOnLocalMessage({ messages }: { messages: ReceivedMessage[] }) {
  const { scrollToEnd } = useMessageScroller();
  const lastMessage = messages.at(-1);
  const lastLocalMessageId = lastMessage?.from?.isLocal ? lastMessage.id : undefined;
  // Seeded with the current message so mounting doesn't scroll; `defaultScrollPosition` covers that
  const handledMessageIdRef = useRef(lastLocalMessageId);

  useEffect(() => {
    if (!lastLocalMessageId || lastLocalMessageId === handledMessageIdRef.current) return;
    handledMessageIdRef.current = lastLocalMessageId;
    scrollToEnd();
  }, [lastLocalMessageId, scrollToEnd]);

  return null;
}

/**
 * A chat transcript component that displays a conversation between the user and agent.
 * Shows messages with timestamps and origin indicators, plus a thinking indicator
 * when the agent is processing.
 *
 * @extends ComponentProps<'div'>, ComponentProps<typeof MessageScrollerProvider>, ComponentProps<typeof MessageScrollerViewport>, ComponentProps<typeof MessageScrollerContent>
 *
 *
 * @example
 * ```tsx
 * <AgentChatTranscript
 *   agentState={agentState}
 *   messages={chatMessages}
 * />
 * ```
 */
export function AgentChatTranscript({
  scrollAnchor,
  autoScroll = true,
  scrollMargin,
  scrollEdgeThreshold,
  preserveScrollOnPrepend,
  scrollPreviousItemPeek,
  defaultScrollPosition = 'last-anchor',
  scrollButtonRender,
  scrollButtonBehavior,
  scrollButtonDirection,
  spacerClassName,
  agentState,
  messages = [],
  labels: labelsProp,
  className,
  ...props
}: AgentChatTranscriptProps) {
  const labels = withDefaultLabels(labelsProp);
  const anchorsLocalMessages =
    scrollAnchor === true || scrollAnchor === 'any' || scrollAnchor === 'user';
  const announcements = useMessageAnnouncement(messages, labels);

  return (
    <MessageScrollerProvider
      autoScroll={autoScroll}
      scrollMargin={scrollMargin}
      defaultScrollPosition={defaultScrollPosition}
      scrollEdgeThreshold={scrollEdgeThreshold}
      scrollPreviousItemPeek={scrollPreviousItemPeek}
    >
      {autoScroll && !anchorsLocalMessages && <ScrollToEndOnLocalMessage messages={messages} />}
      <MessageScroller className={className} {...props}>
        <MessageScrollerViewport preserveScrollOnPrepend={preserveScrollOnPrepend}>
          <MessageScrollerContent
            spacerClassName={spacerClassName}
            aria-busy={agentState === 'thinking'}
            // The list is a log, which announces as it grows; the region below does instead
            aria-live="off"
          >
            {messages.map((receivedMessage) => {
              const { id, timestamp, from, message } = receivedMessage;
              const time = new Date(timestamp);
              const isUser = from?.isLocal;
              const locale = typeof navigator !== 'undefined' ? navigator.language : 'en-US';
              const title = time.toLocaleTimeString(locale, { timeStyle: 'full' });
              let _scrollAnchor = false;

              if (
                scrollAnchor === true ||
                scrollAnchor === 'any' ||
                (scrollAnchor === 'user' && isUser) ||
                (scrollAnchor === 'other' && !isUser)
              ) {
                _scrollAnchor = true;
              }

              return (
                <MessageScrollerItem key={id} messageId={id} scrollAnchor={_scrollAnchor}>
                  <Message align={isUser ? 'end' : 'start'} title={title}>
                    <MessageContent>
                      <Bubble
                        align={isUser ? 'end' : 'start'}
                        variant={isUser ? 'secondary' : 'ghost'}
                      >
                        <BubbleContent>
                          {/* Typed text, not Markdown, so its line breaks stay as written */}
                          {isUser ? (
                            <div className="whitespace-pre-wrap">{message}</div>
                          ) : (
                            <Streamdown>{message}</Streamdown>
                          )}
                        </BubbleContent>
                      </Bubble>
                    </MessageContent>
                  </Message>
                </MessageScrollerItem>
              );
            })}

            {/* Agent is thinking indicator */}
            {agentState === 'thinking' && (
              <MessageScrollerItem>
                <Marker role="status">
                  <MarkerIcon>
                    <AgentChatIndicator size="sm" />
                  </MarkerIcon>
                  <MarkerContent className="shimmer">{labels.thinking}</MarkerContent>
                </Marker>
              </MessageScrollerItem>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>

        {/* Scroll to bottom button */}
        <MessageScrollerButton
          variant="outline"
          className="rounded-full"
          render={scrollButtonRender}
          behavior={scrollButtonBehavior}
          direction={scrollButtonDirection}
        />

        {/* Inside the scroller, so it doesn't affect the parent's layout */}
        <div role="log" aria-live="polite" aria-relevant="additions" className="sr-only">
          {announcements.map(({ key, text }) => (
            <div key={key}>{text}</div>
          ))}
        </div>
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
