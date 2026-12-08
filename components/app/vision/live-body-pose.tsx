import { type RefObject, useEffect, useRef } from 'react';
import { type OverlayResult, paintItems } from './paint';
import { advancePose, frameDifference, imagePyramid } from './pose-motion';

type Frame = ReturnType<typeof imagePyramid>;
type Anchor = { image: ImageBitmap; pose: OverlayResult; received: number };

export function LiveBodyPose({
  video,
  photo,
  pose,
}: {
  video: RefObject<HTMLVideoElement | null>;
  photo: Blob;
  pose: OverlayResult;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pending = useRef<Anchor | null>(null);

  useEffect(() => {
    let current = true;
    const received = performance.now();
    createImageBitmap(photo)
      .then((image) => {
        if (current) pending.current = { image, pose, received };
        else image.close();
      })
      .catch((err) => console.warn('Could not decode the body pose frame', err));
    return () => {
      current = false;
      pending.current?.image.close();
      pending.current = null;
    };
  }, [photo, pose]);

  useEffect(() => {
    const el = video.current,
      output = canvas.current;
    const ctx = output?.getContext('2d');
    const thumbnail = document.createElement('canvas');
    const pixels = thumbnail.getContext('2d', { willReadFrequently: true });
    if (!el || !output || !ctx || !pixels) return;

    const history: { time: number; frame: Frame }[] = [];
    let previous: Frame | undefined;
    let tracked: OverlayResult = {};
    let expires = 0;
    const capture = (source: HTMLVideoElement | ImageBitmap) => {
      pixels.drawImage(source, 0, 0, thumbnail.width, thumbnail.height);
      return imagePyramid(pixels.getImageData(0, 0, thumbnail.width, thumbnail.height));
    };

    const draw = (time: number) => {
      if (!el.videoWidth || !el.videoHeight) return;
      const scale = 256 / Math.max(el.videoWidth, el.videoHeight);
      const width = Math.max(1, Math.round(el.videoWidth * scale));
      const height = Math.max(1, Math.round(el.videoHeight * scale));
      if (width !== thumbnail.width || height !== thumbnail.height) {
        thumbnail.width = width;
        thumbnail.height = height;
        output.width = width * 3;
        output.height = height * 3;
        history.length = 0;
        previous = undefined;
        tracked = {};
      }
      const frame = capture(el);
      while (history.length && time - history[0].time > 1.2) history.shift();
      const anchor = pending.current;
      if (anchor) {
        pending.current = null;
        const aspect = anchor.image.width / anchor.image.height;
        try {
          tracked = {};
          if (Math.abs(aspect / (el.videoWidth / el.videoHeight) - 1) < 0.02) {
            previous = capture(anchor.image);
            tracked = anchor.pose;
            expires = anchor.received + 1200;
            // Catch up through nearby video frames. A direct jump from an older
            // JPEG to the live image can lose a rapidly moving wrist or ankle.
            let closest = history.length,
              best = frameDifference(previous, frame);
            for (let i = history.length - 1; i >= 0; --i) {
              const diff = frameDifference(previous, history[i].frame);
              if (diff < best) {
                closest = i;
                best = diff;
              }
            }
            for (const entry of history.slice(closest)) {
              tracked = advancePose(tracked, previous, entry.frame);
              previous = entry.frame;
            }
          }
        } finally {
          anchor.image.close();
        }
      }
      ctx.clearRect(0, 0, output.width, output.height);
      if (previous && tracked.items?.length && performance.now() < expires) {
        tracked = advancePose(tracked, previous, frame);
        paintItems(ctx, 'body', tracked);
      }
      previous = frame;
      // Keep recent grayscale images at up to about 12 Hz.
      if (!history.length || time - history[history.length - 1].time >= 0.08) {
        history.push({ time, frame });
        if (history.length > 15) history.shift();
      }
    };

    let handle: number;
    if (typeof el.requestVideoFrameCallback === 'function') {
      const onFrame: VideoFrameRequestCallback = (_, info) => {
        handle = el.requestVideoFrameCallback(onFrame);
        draw(info.mediaTime);
      };
      handle = el.requestVideoFrameCallback(onFrame);
      return () => el.cancelVideoFrameCallback(handle);
    }
    let lastTime = -1;
    const tick = () => {
      handle = requestAnimationFrame(tick);
      if (el.currentTime !== lastTime) {
        lastTime = el.currentTime;
        draw(lastTime);
      }
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [video]);

  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label="Live body pose"
      className="pointer-events-none absolute inset-0 size-full object-contain"
    />
  );
}
