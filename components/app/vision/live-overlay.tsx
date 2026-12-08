import { type RefObject, useEffect, useRef } from 'react';
import { type OverlayResult, paint } from './paint';

export type LiveOverlaySource = {
  result: OverlayResult;
  redraw?: () => void;
};

export function LiveOverlay({
  model,
  source,
  video,
}: {
  model: string;
  source: LiveOverlaySource;
  video: RefObject<HTMLVideoElement | null>;
}) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = video.current;
    const target = host.current;
    if (!el || !target) return;
    let active = true;
    let painting = false;
    let dirty = false;
    let spare: HTMLCanvasElement | null = null;

    async function redraw() {
      dirty = true;
      if (painting || !el || !target) return;
      painting = true;
      try {
        // A mask may still be decoding. Finish that draw, then take the newest
        // result so a fast producer cannot build up a queue or starve playback.
        while (active && dirty && el.videoWidth && el.videoHeight) {
          dirty = false;
          const scale = Math.min(1, 960 / Math.max(el.videoWidth, el.videoHeight));
          const width = Math.max(1, Math.round(el.videoWidth * scale));
          const height = Math.max(1, Math.round(el.videoHeight * scale));
          const canvas: HTMLCanvasElement = spare ?? document.createElement('canvas');
          spare = canvas;
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== height) canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.clearRect(0, 0, width, height);
          try {
            await paint(ctx, model, source.result);
          } catch (err) {
            console.warn('Could not draw model result', err);
            continue;
          }
          if (!active) return;
          spare = target.firstElementChild as HTMLCanvasElement | null;
          target.replaceChildren(canvas);
        }
      } finally {
        painting = false;
      }
    }

    source.redraw = redraw;
    el.addEventListener('resize', redraw);
    void redraw();
    return () => {
      active = false;
      delete source.redraw;
      el.removeEventListener('resize', redraw);
    };
  }, [model, source, video]);

  return (
    <div
      ref={host}
      role="img"
      aria-label={`Live ${model} annotations`}
      className="pointer-events-none absolute inset-0 [&>canvas]:size-full [&>canvas]:object-contain"
    />
  );
}
