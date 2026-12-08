import { useEffect, useRef, useState } from 'react';
import {
  type LocalTrack,
  type Room,
  RoomEvent,
  Track,
  type VideoCaptureOptions,
} from 'livekit-client';
import { type TvSource, publishLiveTV } from './live-tv';

export type VideoSource = 'Camera' | 'Screen' | TvSource;

export function useVideoSourcePicker(room: Room, active: VideoSource | null, enabled: boolean) {
  const [pending, setPending] = useState<VideoSource | null>(null);
  const [error, setError] = useState('');
  const request = useRef<{ target: VideoSource | null; controller: AbortController } | null>(null);
  const queue = useRef(Promise.resolve());
  const participant = room.localParticipant;

  useEffect(() => {
    // Cancel a pending capture when this turn ends or the room disconnects.
    const cancel = () => {
      request.current?.controller.abort();
      request.current = null;
    };
    room.on(RoomEvent.Disconnected, cancel);
    return () => {
      room.off(RoomEvent.Disconnected, cancel);
      cancel();
    };
  }, [room, enabled]);

  useEffect(() => {
    if (enabled) return;
    for (const publication of participant.trackPublications.values()) {
      if (publication.track)
        void participant.unpublishTrack(publication.track, true).catch(() => {});
    }
    setPending(null);
    setError('');
  }, [participant, enabled]);

  // A replacement publication must wait for in-flight publication and teardown.
  function enqueue(action: () => Promise<void>) {
    const result = queue.current.then(action);
    queue.current = result.catch(() => {});
    return result;
  }

  async function toggle(source: VideoSource) {
    if (!enabled) return;
    const selected = request.current ? request.current.target : active;
    const target = selected === source ? null : source;
    request.current?.controller.abort();
    const controller = new AbortController();
    const { signal } = controller;
    request.current = { target, controller };
    setPending(target);
    setError('');

    const stopped = enqueue(async () => {
      if (signal.aborted) return;
      if (participant.isScreenShareEnabled) await participant.setScreenShareEnabled(false);
      const camera = participant.getTrackPublication(Track.Source.Camera)?.track;
      if (camera) await participant.unpublishTrack(camera, true);
    });

    let device: LocalTrack | undefined;
    const releaseDevice = () => device?.stop();
    signal.addEventListener('abort', releaseDevice, { once: true });
    try {
      // Open the native screen picker inside the click gesture, before awaiting teardown.
      // Keep permission prompts outside the publication queue so another click can supersede one.
      if (target === 'Screen') {
        [device] = await participant.createScreenTracks({ audio: false });
        if (signal.aborted) return;
      }
      await stopped;
      if (!target || signal.aborted) return;
      if (target === 'Camera') {
        [device] = await participant.createTracks({ video: true, audio: false });
      }
      if (signal.aborted) return;

      await enqueue(async () => {
        if (signal.aborted) return;
        if (typeof target !== 'string') {
          await publishLiveTV(participant, target, controller, () => setPending(null));
          return;
        }
        if (!device || device.mediaStreamTrack.readyState === 'ended') {
          throw new Error(`The ${target.toLowerCase()} capture ended before it could be shared.`);
        }
        await participant.publishTrack(device);
        if (signal.aborted) await participant.unpublishTrack(device, true);
        device = undefined;
      });
    } catch (err) {
      if (
        request.current?.controller === controller &&
        !(err instanceof Error && err.name === 'AbortError')
      ) {
        setError(err instanceof Error ? err.message : 'Could not change the video source.');
      }
    } finally {
      signal.removeEventListener('abort', releaseDevice);
      releaseDevice();
      if (request.current?.controller === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }

  async function flipCamera() {
    const camera = participant.getTrackPublication(Track.Source.Camera)?.videoTrack;
    if (active !== 'Camera' || !camera || request.current) return;
    const controller = new AbortController();
    request.current = { target: 'Camera', controller };
    setPending('Camera');
    setError('');

    try {
      await enqueue(async () => {
        const previous = camera.mediaStreamTrack.getSettings();
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (controller.signal.aborted) return;
        const cameras = devices.filter((device) => device.kind === 'videoinput' && device.deviceId);
        const index = cameras.findIndex((device) => device.deviceId === previous.deviceId);
        const other = cameras.length > 1 ? cameras[(index + 1) % cameras.length] : undefined;
        if (!previous.facingMode && cameras.length === 1 && index === 0) {
          throw new Error('This device has only one available camera.');
        }
        const resolution = room.options.videoCaptureDefaults?.resolution;
        const restart = (options: VideoCaptureOptions) =>
          camera.restartTrack({ resolution, ...options });
        const opposite = previous.facingMode === 'environment' ? 'user' : 'environment';

        try {
          if (!previous.facingMode && other) {
            await restart({ deviceId: { exact: other.deviceId } });
          } else {
            await restart({ facingMode: opposite });
            // Some browsers treat facingMode as a preference and return the same camera.
            if (
              previous.deviceId &&
              camera.mediaStreamTrack.getSettings().deviceId === previous.deviceId
            ) {
              if (!other) throw new Error('No other camera is available.');
              if (!controller.signal.aborted)
                await restart({ deviceId: { exact: other.deviceId } });
            }
          }
        } catch (err) {
          // On iOS the SDK releases the old camera before opening the new one.
          if (!controller.signal.aborted && camera.mediaStreamTrack.readyState === 'ended') {
            try {
              await restart(previous.deviceId ? { deviceId: { exact: previous.deviceId } } : {});
            } catch {
              await participant.unpublishTrack(camera, true);
            }
          }
          throw err;
        }
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : 'Could not flip the camera.');
      }
    } finally {
      if (request.current?.controller === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }

  return { toggle, flipCamera, pending, error };
}
