'use client';

import { useEffect, useMemo, useState } from 'react';
import { Track } from 'livekit-client';
import {
  ChevronDown,
  LoaderCircle,
  MonitorUp,
  ScanEye,
  Square,
  SwitchCamera,
  Tv,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  useAgent,
  useLocalParticipant,
  useLocalParticipantPermissions,
  useSessionContext,
  useSessionMessages,
  useTracks,
} from '@livekit/components-react';
import { AgentChatTranscript } from '@/components/agents-ui/agent-chat-transcript';
import { AgentControlBar } from '@/components/agents-ui/agent-control-bar';
import { AgentDisconnectButton } from '@/components/agents-ui/agent-disconnect-button';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/shadcn/utils';
import { InferenceRates } from './inference-rates';
import { IosAudioOutput, isIosDevice } from './ios-audio-output';
import { tvSources } from './live-tv';
import { ModelPanel, readSnapshot } from './model-panel';
import { type VideoSource, useVideoSourcePicker } from './use-video-source-picker';
import { VideoPreview } from './video-preview';

const sources: readonly VideoSource[] = ['Camera', 'Screen', ...tvSources];

export function VisionSession({ textOnly }: { textOnly: boolean }) {
  const session = useSessionContext();
  const { messages } = useSessionMessages(session);
  const agent = useAgent(session);
  const {
    localParticipant,
    cameraTrack,
    microphoneTrack,
    isCameraEnabled,
    isScreenShareEnabled,
    isMicrophoneEnabled,
  } = useLocalParticipant();
  const turnAttribute = agent.attributes?.['vision.turn'];
  const turn = useMemo(() => {
    if (!turnAttribute) return null;
    try {
      return JSON.parse(turnAttribute) as {
        active: string;
        id?: string;
        waiting: string[];
        count: number;
        endsAt: number;
      };
    } catch {
      return null;
    }
  }, [turnAttribute]);
  const permissions = useLocalParticipantPermissions();
  const myTurn =
    !!turn?.active && turn.active === localParticipant.sid && !!permissions?.canPublish;
  const turnId = turn?.id ?? String(turn?.endsAt);
  const [syncedPublisherTurn, setSyncedPublisherTurn] = useState<string | null>(null);
  const synced = !myTurn || syncedPublisherTurn === turnId;
  const position = turn ? turn.waiting.indexOf(localParticipant.sid) + 1 : 0;
  const [requestedTurn, setRequestedTurn] = useState(true);
  useEffect(() => {
    if (myTurn) setRequestedTurn(false);
  }, [myTurn]);
  const waitingBeyondPreview = !!turn && turn.count > turn.waiting.length && requestedTurn;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!turn?.endsAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [turn?.endsAt]);
  const remaining = Math.min(60, Math.max(0, Math.ceil(((turn?.endsAt ?? 0) - now) / 1000)));
  const tracks = useTracks([Track.Source.Camera, Track.Source.ScreenShare]);
  const shown = tracks.find(
    (ref) => ref.participant.sid === turn?.active && !ref.publication.isMuted
  );
  const publication = shown?.publication;
  const track = publication?.trackSid;
  const attribute = agent.attributes?.['vision.models'];
  const snapshot = useMemo(() => readSnapshot(attribute), [attribute]);
  const canInteract = Boolean(
    myTurn &&
      session.isConnected &&
      permissions?.canPublishData &&
      shown?.participant.isLocal &&
      track &&
      snapshot?.track === track
  );
  const canUseMic = canInteract && !textOnly;
  useEffect(() => {
    const mic = localParticipant.getTrackPublication(Track.Source.Microphone)?.audioTrack;
    if (!canUseMic && mic) {
      // Release the device even if the user previously muted this publication.
      mic.stop();
      void localParticipant.unpublishTrack(mic).catch(() => {});
    }
  }, [canUseMic, localParticipant, microphoneTrack, isMicrophoneEnabled]);

  const [chatOpen, setChatOpen] = useState(textOnly);
  const [modelsExpanded, setModelsExpanded] = useState(false);
  const [rates] = useState(() => new InferenceRates());
  useEffect(() => {
    rates.reset();
  }, [track, agent.identity, rates]);
  const activeModels = Object.entries(snapshot?.track === track ? (snapshot?.models ?? {}) : {})
    .filter(([, run]) => run.state === 'active')
    .sort(([a], [b]) => a.localeCompare(b));
  const modelNames = synced ? activeModels.map(([name]) => name).join(',') : '';
  const previewKey = JSON.stringify([
    track,
    agent.identity,
    turnId,
    synced,
    synced && activeModels.map(([name, run]) => [name, run.prompt]),
  ]);
  const activeSource = isCameraEnabled
    ? (tvSources.find((source) => source.name === cameraTrack?.trackName) ?? 'Camera')
    : isScreenShareEnabled
      ? 'Screen'
      : null;
  const { toggle, flipCamera, pending, error } = useVideoSourcePicker(
    session.room,
    activeSource,
    myTurn
  );
  const sourceLabel =
    tvSources.find((source) => source.name === publication?.trackName)?.name ??
    (publication?.source === Track.Source.ScreenShare ? 'Screen' : 'Camera');
  const selected = pending ?? activeSource;
  const selectedLabel = typeof selected === 'string' ? selected : selected?.name;
  const sendModelCommand = (
    command: { model: string; enabled: boolean; prompt: string } | { model: string; fps: number }
  ) => {
    if (!canInteract || !agent.identity || !track) throw new Error('Waiting for the video source.');
    return localParticipant.performRpc({
      destinationIdentity: agent.identity,
      method: 'vision.configure',
      payload: JSON.stringify({ track, ...command }),
    });
  };

  return (
    <section className="bg-background fixed inset-0 flex flex-col px-2 pt-[calc(env(safe-area-inset-top)+2.5rem)] pb-[max(.5rem,env(safe-area-inset-bottom))] sm:px-6 md:pt-20 md:pb-8">
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col">
        <header className="mb-2 flex shrink-0 items-baseline justify-between gap-3 md:mb-4">
          <h1 className="text-xl font-semibold tracking-tight sm:text-3xl">Realtime Video Agent</h1>
          <div className="flex items-center gap-2">
            {isIosDevice() && (
              <IosAudioOutput canUseMic={canUseMic} micOn={canUseMic && isMicrophoneEnabled} />
            )}
            <span
              role="status"
              className="text-muted-foreground flex items-center gap-2 font-mono text-[10px] tracking-wider uppercase"
            >
              <span
                className={cn('size-2 rounded-full bg-current', agent.isConnected && 'bg-primary')}
              />
              {turn && !turn.active ? 'Idle' : agent.state}
            </span>
          </div>
        </header>
        <div className="bg-muted mb-2 flex min-h-10 shrink-0 items-center justify-between gap-2 rounded-xl px-3 text-sm">
          <span role="status">
            {!turn
              ? 'Connecting to the queue…'
              : myTurn
                ? 'Your turn'
                : position
                  ? `Queue position ${position}`
                  : waitingBeyondPreview
                    ? 'In queue'
                    : 'Watching'}
            {turn?.active && (
              <span className="text-muted-foreground ml-2 tabular-nums">
                {turn.endsAt ? `${remaining}s left` : 'Unlimited admin turn'}
              </span>
            )}
          </span>
          {myTurn && turn?.id && !turn.endsAt && (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await localParticipant.setAttributes({ 'vision.endTurn': turnId });
                } catch {
                  toast.error('Could not end your turn. Try again.');
                }
              }}
            >
              End turn
            </Button>
          )}
          {turn &&
          !myTurn &&
          !position &&
          !waitingBeyondPreview &&
          turn.active !== localParticipant.sid ? (
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await localParticipant.setAttributes({
                    'vision.queueRequest': crypto.randomUUID(),
                  });
                  setRequestedTurn(true);
                } catch {
                  toast.error('Could not join the queue. Try again.');
                }
              }}
            >
              Join queue again
            </Button>
          ) : (
            turn && <span className="text-muted-foreground text-xs">{turn.count} waiting</span>
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto max-md:[container-type:size] md:grid md:grid-cols-[minmax(0,1fr)_19rem] md:grid-rows-[minmax(0,1fr)] md:content-stretch md:gap-4 md:overflow-hidden">
          <div className="flex min-w-0 shrink-0 flex-col gap-3 md:min-h-0">
            <div className="bg-card flex min-h-0 flex-col rounded-2xl border p-2 md:flex-1">
              {myTurn && (
                <div
                  aria-label="Video source"
                  className="flex items-center gap-1 pb-2 md:flex-wrap md:gap-1.5 md:px-1 md:pt-1 md:pb-2.5"
                >
                  <label className="bg-muted relative flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3 md:hidden">
                    <Video aria-hidden className="size-4 shrink-0" />
                    <select
                      aria-label="Video source"
                      value={selectedLabel ?? ''}
                      className="h-11 min-w-0 flex-1 appearance-none bg-transparent pr-5 text-base"
                      onChange={(event) => {
                        const source = sources.find(
                          (item) =>
                            (typeof item === 'string' ? item : item.name) === event.target.value
                        );
                        if (source) void toggle(source);
                      }}
                    >
                      <option value="" disabled>
                        Choose source
                      </option>
                      <option>Camera</option>
                      {typeof navigator.mediaDevices?.getDisplayMedia === 'function' && (
                        <option>Screen</option>
                      )}
                      <optgroup label="Live TV">
                        {tvSources.map(({ name }) => (
                          <option key={name}>{name}</option>
                        ))}
                      </optgroup>
                    </select>
                    <ChevronDown
                      aria-hidden
                      className="pointer-events-none absolute right-3 size-4"
                    />
                  </label>
                  {sources.map((source) => {
                    const isDevice = typeof source === 'string';
                    const isPending = pending === source;
                    const label = isDevice ? source : source.name;
                    const Icon = source === 'Camera' ? Video : source === 'Screen' ? MonitorUp : Tv;
                    return (
                      <Button
                        key={label}
                        variant={activeSource === source ? 'secondary' : 'ghost'}
                        size="sm"
                        className="hidden rounded-full md:inline-flex"
                        aria-pressed={activeSource === source}
                        aria-busy={isPending}
                        onClick={() => toggle(source)}
                      >
                        {isPending && !isDevice ? (
                          <LoaderCircle className="motion-safe:animate-spin" />
                        ) : (
                          <Icon />
                        )}
                        {isPending && isDevice ? `Cancel ${label}` : label}
                      </Button>
                    );
                  })}
                  {activeSource === 'Camera' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-11 rounded-lg md:h-8"
                      aria-label="Flip camera"
                      disabled={pending !== null}
                      onClick={flipCamera}
                    >
                      <SwitchCamera /> Flip
                    </Button>
                  )}
                  {selected && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 rounded-lg md:hidden"
                      aria-label={pending ? 'Cancel video source' : 'Stop sharing video'}
                      onClick={() => toggle(selected)}
                    >
                      {pending ? <LoaderCircle className="motion-safe:animate-spin" /> : <Square />}
                    </Button>
                  )}
                </div>
              )}
              {turn?.active && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-2">
                  {myTurn ? (
                    <div
                      role="group"
                      aria-label="Your video preview"
                      className="bg-muted flex gap-1 rounded-lg p-1"
                    >
                      {(
                        [
                          ['Live video', false],
                          ['Synced frames', true],
                        ] as const
                      ).map(([label, useSync]) => (
                        <Button
                          key={label}
                          type="button"
                          size="sm"
                          variant={synced === useSync ? 'default' : 'ghost'}
                          aria-pressed={synced === useSync}
                          onClick={() => setSyncedPublisherTurn(useSync ? turnId : null)}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <span className="text-sm font-medium">Synced frames</span>
                  )}
                  <span className="text-muted-foreground text-xs">
                    {myTurn
                      ? 'Your preview only. Viewers always see synced frames.'
                      : 'Each frame is shown with its inference results.'}
                  </span>
                </div>
              )}
              {error && (
                <p role="alert" className="text-destructive px-2 pb-2 text-xs">
                  {error}
                </p>
              )}
              <div className="bg-muted/60 relative overflow-hidden rounded-xl md:flex-1">
                {shown ? (
                  <VideoPreview
                    key={previewKey}
                    synced={synced}
                    modelNames={modelNames}
                    trackRef={shown}
                    agentIdentity={agent.identity}
                    rates={rates}
                  />
                ) : (
                  <div className="text-muted-foreground flex h-36 w-full flex-col items-center justify-center gap-3 bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-size-[16px_16px] md:h-full">
                    <ScanEye aria-hidden className="size-9 stroke-1" />
                    <p className="text-sm">
                      {myTurn
                        ? textOnly
                          ? 'Share video to chat with the agent.'
                          : 'Share video to use the microphone and chat.'
                        : 'Waiting for shared video'}
                    </p>
                  </div>
                )}
                {publication && (
                  <span className="pointer-events-none absolute top-2 left-2 hidden rounded-full bg-black/65 px-2.5 py-1 font-mono text-[10px] tracking-wider text-white uppercase md:block">
                    {sourceLabel}
                  </span>
                )}
              </div>
            </div>
            {(chatOpen || !canInteract) && (messages.length > 0 || agent.state === 'thinking') && (
              <div className="bg-card h-48 min-h-20 rounded-2xl border p-2 md:h-1/3">
                <AgentChatTranscript
                  messages={messages}
                  agentState={agent.state}
                  className="**:data-[slot=message-scroller-content]:p-2"
                />
              </div>
            )}
          </div>
          <ModelPanel
            key={track ?? 'idle'}
            expanded={modelsExpanded}
            onExpandedChange={setModelsExpanded}
            track={track}
            snapshot={snapshot}
            rates={rates}
            configure={(model, enabled, prompt) => sendModelCommand({ model, enabled, prompt })}
            setFps={(model, fps) => sendModelCommand({ model, fps })}
            canConfigure={canInteract}
            connected={session.connectionState === 'connected' && agent.isConnected}
          />
        </div>
        {canInteract ? (
          <AgentControlBar
            variant="livekit"
            className="mx-auto mt-2 w-full max-w-2xl shrink-0 md:mt-4"
            controls={{
              chat: true,
              leave: true,
              microphone: canUseMic,
              camera: false,
              screenShare: false,
            }}
            isChatOpen={chatOpen}
            onIsChatOpenChange={setChatOpen}
            isConnected={session.isConnected}
            disconnectLabel="Leave room"
          />
        ) : (
          <AgentDisconnectButton className="mx-auto mt-2" variant="outline">
            Leave room
          </AgentDisconnectButton>
        )}
      </div>
    </section>
  );
}
