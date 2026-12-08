import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Room, Track, TrackEvent } from 'livekit-client';
import { Volume2 } from 'lucide-react';
import { useTracks } from '@livekit/components-react';

export function isIosDevice() {
  return (
    typeof navigator !== 'undefined' &&
    (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  );
}

// Device IDs are opaque. Auto-select only an explicitly named built-in speaker.
// Safari's localized labels are also available in the manual picker.
const builtInSpeaker =
  /^(?:(?:iphone|ipad|built[- ]in|internal)\s+)?(?:loudspeakers?|speakers?|speakerphone)$/i;
const systemHelp =
  'Open Control Center, tap the playback destination, and choose this iPhone or iPad.';

export function IosAudioOutput({ canUseMic, micOn }: { canUseMic: boolean; micOn: boolean }) {
  const refs = useTracks(
    [Track.Source.Microphone, Track.Source.ScreenShareAudio, Track.Source.Unknown],
    {
      onlySubscribed: true,
      updateOnlyOn: [],
    }
  );
  const tracks = useMemo(
    () =>
      refs.flatMap(({ participant, publication }) =>
        !participant.isLocal && publication.audioTrack ? [publication.audioTrack] : []
      ),
    [refs]
  );
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selected, setSelected] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const triedSpeaker = useRef(false);
  const switching = useRef(false);
  const canRoute = typeof HTMLMediaElement.prototype.setSinkId === 'function';

  useEffect(() => {
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } })
      .audioSession;
    if (!audioSession) return;
    const previous = audioSession.type;
    // Leave capture available before the publisher taps the microphone button.
    const next = micOn ? 'play-and-record' : canUseMic ? 'auto' : 'playback';
    try {
      audioSession.type = next;
    } catch {
      return; // Embedded browsers can restrict audio session configuration.
    }
    return () => {
      if (audioSession.type === next) audioSession.type = previous;
    };
  }, [canUseMic, micOn]);

  useEffect(() => {
    if (!canRoute || !navigator.mediaDevices?.enumerateDevices) return;
    let request = 0;
    async function refresh() {
      const current = ++request;
      try {
        // Watching the room must never prompt for microphone access.
        const available = await Room.getLocalDevices('audiooutput', false);
        if (current === request)
          setOutputs(available.filter((d) => d.deviceId && d.deviceId !== 'default' && d.label));
      } catch {
        if (current === request) setOutputs([]);
      }
    }
    void refresh();
    navigator.mediaDevices.addEventListener('devicechange', refresh);
    return () => {
      request++;
      navigator.mediaDevices.removeEventListener('devicechange', refresh);
    };
  }, [canRoute, micOn]);

  const choose = useCallback(
    async (id: string) => {
      if (switching.current) return;
      triedSpeaker.current = true;
      switching.current = true;
      setPending(true);
      setError('');
      try {
        // LiveKit's output switch skips Safari, even when WebKit exposes setSinkId.
        const elements = tracks.flatMap((track) => track.attachedElements);
        const results = await Promise.allSettled(elements.map((el) => el.setSinkId(id)));
        if (results.some((r) => r.status === 'rejected')) {
          await Promise.allSettled(
            elements.map((el, i) =>
              results[i].status === 'fulfilled' ? el.setSinkId(selected) : undefined
            )
          );
          throw new Error();
        }
        setSelected(id);
      } catch {
        setError('Could not switch audio output. ' + systemHelp);
      } finally {
        switching.current = false;
        setPending(false);
      }
    },
    [tracks, selected]
  );

  useEffect(() => {
    if (!canRoute || !triedSpeaker.current || pending) return;
    let live = true;
    // Apply the preference to new subscriptions and after iOS reconfigures capture.
    function route(element: HTMLMediaElement) {
      void element.setSinkId(selected).catch(() => {
        if (live) setError('Could not switch audio output. ' + systemHelp);
      });
    }
    for (const track of tracks) {
      track.on(TrackEvent.ElementAttached, route);
      track.attachedElements.forEach(route);
    }
    return () => {
      live = false;
      for (const track of tracks) track.off(TrackEvent.ElementAttached, route);
    };
  }, [tracks, canRoute, canUseMic, micOn, pending, selected]);

  useEffect(() => {
    if (pending || error || !outputs.length) return;
    if (selected && selected !== 'default' && !outputs.some((d) => d.deviceId === selected)) {
      void choose('');
      return;
    }
    if (triedSpeaker.current) return;
    const speaker = outputs.find((d) => builtInSpeaker.test(d.label.trim()));
    if (speaker) void choose(speaker.deviceId);
  }, [choose, outputs, pending, selected, error]);

  return (
    <details className="relative shrink-0">
      <summary className="bg-muted focus-visible:outline-ring flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 text-xs font-medium [&::-webkit-details-marker]:hidden">
        <Volume2 aria-hidden className="size-4" /> Audio output
      </summary>
      <div className="bg-popover text-popover-foreground absolute right-0 z-30 mt-1 w-64 max-w-[85vw] space-y-2 rounded-xl border p-3 text-sm shadow-md">
        {canRoute && outputs.length > 0 && (
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Play audio through</span>
            <select
              className="border-input bg-background h-10 w-full rounded-md border px-2 text-base"
              value={outputs.some((d) => d.deviceId === selected) ? selected : ''}
              disabled={pending}
              onChange={(e) => void choose(e.currentTarget.value)}
            >
              <option value="">System default</option>
              {outputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {error ? (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">{systemHelp}</p>
        )}
      </div>
    </details>
  );
}
