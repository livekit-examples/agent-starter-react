import type HlsPlayer from 'hls.js';
import { type LocalParticipant, Track } from 'livekit-client';

export const tvSources = [
  {
    name: 'Seattle Street Cam',
    playlist: 'https://61e0c5d388c2e.streamlock.net/live/2_Pike_NS.stream/playlist.m3u8',
    width: 1920,
    height: 1080,
    fps: 30,
  },
  {
    name: 'Penguin Cam',
    playlist: 'https://zssd-penguin.hls.camzonecdn.com/CamzoneStreams/zssd-penguin/Playlist.m3u8',
    width: 1280,
    height: 720,
    fps: 30,
  },
  {
    name: 'DW English',
    playlist: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/master.m3u8',
    width: 1920,
    height: 1080,
    fps: 25,
  },
] as const;

export type TvSource = (typeof tvSources)[number];

// The caller owns one camera publication. Keep that same source for the TV feed
// so both the agent subscription and the preview follow it.
export async function publishLiveTV(
  participant: LocalParticipant,
  { name, playlist, width, height, fps }: TvSource,
  controller: AbortController,
  onPublished: () => void
) {
  const { signal } = controller;
  const stopped = new Promise<void>((resolve) =>
    signal.addEventListener('abort', () => resolve(), { once: true })
  );
  const fail = (message: string) => controller.abort(new Error(message));
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = 'anonymous';
  video.onerror = () => fail(`${name} could not play the live feed. Try starting it again.`);
  video.onended = () => fail(`The ${name} feed ended.`);
  const playing = new Promise<void>((resolve) =>
    video.addEventListener('playing', () => resolve(), { once: true })
  );
  const play = () =>
    video.play().catch((err) => fail(`${name} could not start playback: ${err.message}`));
  const timeout = setTimeout(() => fail(`${name} took too long to start. Try again.`), 30000);
  let hls: HlsPlayer | undefined;
  let drawTimer: ReturnType<typeof setInterval> | undefined;
  let track: MediaStreamTrack | undefined;
  let publishing: ReturnType<LocalParticipant['publishTrack']> | undefined;
  try {
    signal.throwIfAborted();
    // Chromium can report native HLS support but fail on a live rendition.
    // hls.js handles rendition changes and retries transient segment failures.
    const hlsModule = await Promise.race([import('hls.js').catch(() => null), stopped]);
    signal.throwIfAborted();
    const Hls = hlsModule && hlsModule.default;
    if (Hls?.isSupported()) {
      hls = new Hls();
      hls.on(Hls.Events.ERROR, (_, error) => {
        if (error.fatal) fail(`${name} playback failed (${error.details}). Try again.`);
      });
      hls.once(Hls.Events.MANIFEST_PARSED, play);
      hls.loadSource(playlist);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = playlist;
      void play();
    } else throw new Error(`This browser cannot play the ${name} stream.`);
    await Promise.race([playing, stopped]);
    signal.throwIfAborted();

    // A video-only canvas track works with both native HLS and MediaSource,
    // and keeps the same track when the player changes rendition.
    const canvas = document.createElement('canvas');
    // Keep the output size stable as the player adapts to available bandwidth.
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('This browser could not capture the live feed.');
    let drawnTime = -1;
    const draw = () => {
      if (
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.currentTime !== drawnTime
      ) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        drawnTime = video.currentTime;
      }
    };
    draw();
    [track] = canvas.captureStream(fps).getVideoTracks();
    drawTimer = setInterval(draw, 1000 / fps);
    publishing = participant.publishTrack(track, {
      source: Track.Source.Camera,
      name,
    });
    await Promise.race([publishing, stopped]);
    clearTimeout(timeout);
    signal.throwIfAborted();
    onPublished();
    await stopped;
    signal.throwIfAborted();
  } finally {
    clearTimeout(timeout);
    clearInterval(drawTimer);
    video.onerror = video.onended = null;
    hls?.destroy();
    video.pause();
    video.removeAttribute('src');
    video.load();
    track?.stop();
    // A hang-up can happen while LiveKit is negotiating the publication.
    const publication = await publishing?.catch(() => undefined);
    if (publication?.track) await participant.unpublishTrack(publication.track);
  }
}
