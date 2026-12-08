import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import dynamic from 'next/dynamic';
import { RoomEvent } from 'livekit-client';
import { type TrackReference, VideoTrack, useRoomContext } from '@livekit/components-react';
import type { InferenceRates } from './inference-rates';
import { LiveOverlay, type LiveOverlaySource } from './live-overlay';
import { type MatchedFrame, MatchedFrames } from './matched-frames';
import { type OverlayResult, paint } from './paint';

const LiveBodyPose = dynamic(() => import('./live-body-pose').then((mod) => mod.LiveBodyPose));

type Decision = { question: string; answer: 'Yes' | 'No'; probability_yes: number };
type Result = OverlayResult | Decision | string;

function isDecision(result: Result | undefined): result is Decision {
  return (
    typeof result === 'object' &&
    result !== null &&
    'probability_yes' in result &&
    Number.isFinite(result.probability_yes) &&
    result.probability_yes >= 0 &&
    result.probability_yes <= 1 &&
    typeof result.question === 'string' &&
    (result.answer === 'Yes' || result.answer === 'No')
  );
}
const percent = new Intl.NumberFormat('en-US', {
  style: 'percent',
  minimumIntegerDigits: 2,
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

type Layer = { result: Result; photo?: Blob };
type DisplayLayer = Layer | { graphic: LiveOverlaySource };

async function paintFrame(frame: MatchedFrame<Result>, canvas: HTMLCanvasElement) {
  const url = URL.createObjectURL(frame.photo);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (canvas.width !== image.naturalWidth) canvas.width = image.naturalWidth;
    if (canvas.height !== image.naturalHeight) canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable.');
    ctx.drawImage(image, 0, 0);
    const text: Result[] = [];
    // Draw full-image masks first so boxes and keypoints stay legible.
    const entries = [...frame.results].sort(
      ([, a], [, b]) =>
        Number(typeof b === 'object' && 'mask' in b) - Number(typeof a === 'object' && 'mask' in a)
    );
    for (const [model, result] of entries) {
      if (typeof result === 'string' || isDecision(result)) text.push(result);
      else await paint(ctx, model, result);
    }
    return text;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function VideoPreview({
  trackRef,
  agentIdentity,
  synced,
  modelNames,
  rates,
}: {
  trackRef: TrackReference;
  agentIdentity?: string;
  synced: boolean;
  modelNames: string;
  rates: InferenceRates;
}) {
  const room = useRoomContext();
  const track = trackRef.publication.trackSid;
  const video = useRef<HTMLVideoElement>(null);
  const [layers, setLayers] = useState<Map<string, DisplayLayer>>(() => new Map());

  const output = useRef<HTMLDivElement>(null);
  const [captions, setCaptions] = useState<Result[] | null>(null);

  useEffect(() => {
    let current = true;
    let generation = 0;
    const active = new Set(modelNames.split(',').filter(Boolean));
    let frames = new MatchedFrames<Result>();
    let drawing = false;
    let nextPaint = 0;
    let alarm = Infinity;
    let player: ReturnType<typeof setTimeout>;
    let spare: HTMLCanvasElement | null = null;
    let captionKey: string | undefined;

    function resetOutput() {
      const host = output.current;
      if (host) {
        host.replaceChildren();
        delete host.dataset.frame;
        delete host.dataset.models;
      }
      captionKey = undefined;
      setCaptions(null);
    }
    function schedule(at = performance.now()) {
      const due = Math.max(at, nextPaint);
      if (!current || drawing || due >= alarm) return;
      clearTimeout(player);
      alarm = due;
      player = setTimeout(present, Math.max(0, due - performance.now()));
    }
    let expire: ReturnType<typeof setTimeout>;
    async function present() {
      alarm = Infinity;
      const frame = frames.take();
      if (!frame) {
        schedule(frames.nextCheckAt);
        return;
      }
      nextPaint = performance.now() + 1000 / 30;
      const version = generation;
      drawing = true;
      try {
        const canvas = spare ?? document.createElement('canvas');
        const text = await paintFrame(frame, canvas);
        const host = output.current;
        if (!current || generation !== version || !host) return;
        spare = host.firstElementChild as HTMLCanvasElement | null;
        host.replaceChildren(canvas);
        host.dataset.frame = String(frame.id);
        host.dataset.models = [...frame.results.keys()].join(',');
        const key = JSON.stringify(text);
        if (captionKey !== key) {
          captionKey = key;
          // Commit new captions before the browser can display the matching pixels.
          flushSync(() => setCaptions(text));
        }
        clearTimeout(expire);
        expire = setTimeout(resetOutput, 15000);
      } catch (err) {
        console.warn('Could not draw the analyzed frame', err);
      } finally {
        drawing = false;
        if (current) schedule();
      }
    }
    const latest = new Map<string, number>();
    const clearedThrough = new Map<string, number>();
    const liveLayers = new Map<string, DisplayLayer>();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    // Only body pose needs the exact sampled pixels for motion tracking.
    const bodies = new Map<number, { result?: Result; photo?: Blob }>();
    function bodyPart(frame: number, part: { result?: Result; photo?: Blob }) {
      if (frame <= (latest.get('body') ?? 0)) return;
      const pair = { ...bodies.get(frame), ...part };
      bodies.set(frame, pair);
      if (bodies.size > 8) bodies.delete(Math.min(...bodies.keys()));
      if (pair.result && pair.photo) {
        show('body', frame, { result: pair.result, photo: pair.photo });
        for (const key of bodies.keys()) if (key <= frame) bodies.delete(key);
      }
    }
    function clear(model: string) {
      clearTimeout(timers.get(model));
      timers.delete(model);
      if (liveLayers.delete(model)) setLayers(new Map(liveLayers));
    }
    function show(model: string, frame: number, layer: Layer) {
      latest.set(model, frame);
      const { result } = layer;
      if (model !== 'body' && typeof result === 'object' && !isDecision(result)) {
        const previous = liveLayers.get(model);
        if (previous && 'graphic' in previous) {
          previous.graphic.result = result;
          previous.graphic.redraw?.();
        } else {
          liveLayers.set(model, { graphic: { result } });
          setLayers(new Map(liveLayers));
        }
      } else {
        liveLayers.set(model, layer);
        setLayers(new Map(liveLayers));
      }
      clearTimeout(timers.get(model));
      timers.set(
        model,
        setTimeout(() => clear(model), 15000)
      );
    }
    room.registerByteStreamHandler('vision.frame', async (reader, sender) => {
      const attrs = reader.info.attributes;
      if (sender.identity !== agentIdentity || attrs?.track !== track) return;
      try {
        const frame = Number(attrs.frame);
        const models: string[] = JSON.parse(attrs.models);
        const selected = models.filter((model) => active.has(model));
        const needsPhoto = synced ? selected.length > 0 : models.includes('body');
        const version = generation;
        const chunks = await reader.readAll();
        if (current && generation === version && needsPhoto && Number.isSafeInteger(frame)) {
          const photo = new Blob(
            chunks.map((chunk) => new Uint8Array(chunk)),
            { type: 'image/jpeg' }
          );
          if (synced) {
            frames.addPhoto(frame, photo, selected);
            schedule();
          } else bodyPart(frame, { photo });
        }
      } catch (err) {
        console.warn('Could not read the analyzed frame', err);
      }
    });
    room.registerTextStreamHandler('vision.overlay', async (reader, sender) => {
      if (sender.identity !== agentIdentity) return;
      try {
        const version = generation;
        const p = JSON.parse(await reader.readAll());
        if (!current || generation !== version || p.track !== track) return;
        if (p.dropped === true) {
          if (synced && active.has(p.model)) {
            frames.addResult(p.frame, p.model, null);
            schedule();
          }
          return;
        }
        if (!Number.isSafeInteger(p.seq)) return;
        const watermark = latest.get(p.model) ?? 0;
        if (p.result == null) {
          if (p.seq <= watermark) return;
          latest.set(p.model, p.seq);
          clearedThrough.set(p.model, p.seq);
          rates.reset(p.model);
          clear(p.model);
          return;
        }
        if (!Number.isSafeInteger(p.frame) || p.frame <= (clearedThrough.get(p.model) ?? 0)) return;
        if (synced && active.has(p.model)) {
          frames.addResult(p.frame, p.model, p.result);
          schedule();
        }
        rates.record(p.model, performance.now(), p.latencyMs);
        if (p.frame <= watermark) return;
        if (synced) latest.set(p.model, p.frame);
        else if (p.model === 'body') bodyPart(p.frame, { result: p.result });
        else show(p.model, p.frame, { result: p.result });
      } catch (err) {
        console.warn('Could not read video overlay', err);
      }
    });
    const reconnect = () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      generation++;
      frames = new MatchedFrames<Result>();
      clearTimeout(expire);
      clearTimeout(player);
      alarm = Infinity;
      nextPaint = 0;
      resetOutput();
      latest.clear();
      clearedThrough.clear();
      bodies.clear();
      rates.reset();
      liveLayers.clear();
      setLayers(new Map());
    };
    room.on(RoomEvent.Reconnecting, reconnect);
    return () => {
      current = false;
      clearTimeout(expire);
      clearTimeout(player);
      for (const timer of timers.values()) clearTimeout(timer);
      bodies.clear();
      room.off(RoomEvent.Reconnecting, reconnect);
      room.unregisterByteStreamHandler('vision.frame');
      room.unregisterTextStreamHandler('vision.overlay');
    };
  }, [room, track, agentIdentity, rates, synced, modelNames]);

  return (
    <figure className="relative w-full overflow-hidden rounded-xl bg-black md:h-full">
      {synced ? (
        <>
          <div
            ref={output}
            role="img"
            aria-label="Video frame synchronized with inference"
            hidden={captions === null}
            className="w-full md:h-full [&>canvas]:block [&>canvas]:max-h-[max(10rem,calc(100cqh-6rem))] [&>canvas]:w-full [&>canvas]:object-contain md:[&>canvas]:h-full md:[&>canvas]:max-h-none"
          />
          {captions?.map((result) => (
            <ResultText key={typeof result} result={result} />
          ))}
          {captions === null && (
            <div
              role="status"
              className="grid min-h-32 place-items-center px-4 text-center text-sm text-white/80 md:h-full"
            >
              {modelNames ? 'Waiting for an analyzed frame…' : 'Waiting for an active model'}
            </div>
          )}
        </>
      ) : (
        <>
          <VideoTrack
            ref={video}
            trackRef={trackRef}
            muted
            playsInline
            aria-label="Published video"
            className="block h-auto max-h-[max(10rem,calc(100cqh-4.5rem))] w-full object-contain md:h-full md:max-h-none"
          />
          {Array.from(layers, ([model, layer]) => {
            if ('graphic' in layer)
              return <LiveOverlay key={model} model={model} source={layer.graphic} video={video} />;
            const { result, photo } = layer;
            if (model === 'body' && typeof result === 'object' && !isDecision(result))
              return photo && result.items?.length ? (
                <LiveBodyPose key={model} video={video} photo={photo} pose={result} />
              ) : null;
            return <ResultText key={model} result={result} />;
          })}
        </>
      )}
    </figure>
  );
}

function ResultText({ result }: { result: Result }) {
  return (
    <>
      {isDecision(result) && (
        <div
          aria-label="Realtime decision result"
          className="pointer-events-none absolute top-2 right-2 z-10 max-w-[65%] rounded-lg bg-black/80 px-3 py-2 text-white"
        >
          <p className="line-clamp-2 text-xs text-white/85" title={result.question}>
            {result.question}
          </p>
          <p className="mt-0.5 text-sm font-semibold">
            <span className="inline-block w-[3ch]">{result.answer}</span>
            <span className="ml-2 font-mono text-[10px] font-normal text-white/80">
              <span className="inline-block w-[6ch] text-right tabular-nums">
                {percent.format(result.probability_yes)}
              </span>{' '}
              chance of yes
            </span>
          </p>
        </div>
      )}
      {typeof result === 'string' && (
        <figcaption className="absolute inset-x-3 bottom-3 z-10 mx-auto w-fit rounded-md bg-black/75 px-3 py-1.5 text-center text-sm text-white">
          {result}
        </figcaption>
      )}
    </>
  );
}
