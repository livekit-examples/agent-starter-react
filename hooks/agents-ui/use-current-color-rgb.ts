import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';

const PROBE_STYLE: CSSProperties = {
  // Browsers report a color mixed in sRGB as `color(srgb r g b)`, with 0–1 channels, whatever
  // format the color itself is in. Browsers without `color-mix()` drop this and report the text
  // color as `rgb(r, g, b)` instead, with 0–255 channels, which covers hex and named colors.
  color: 'color-mix(in srgb, currentColor 100%, transparent)',
};

const clamp = (channel: number) => Math.min(Math.max(channel, 0), 1);

/** Parses a computed color into 0–1 sRGB channels, or returns undefined for other formats */
function parseComputedColor(color: string) {
  const srgb = color.match(/^color\(srgb ([-\d.e]+) ([-\d.e]+) ([-\d.e]+)/);
  // Colors outside sRGB, such as a vivid `oklch()`, have channels outside 0–1
  if (srgb) return srgb.slice(1).map((channel) => clamp(Number(channel)));

  const rgb = color.match(/^rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)/);
  if (rgb) return rgb.slice(1).map((channel) => clamp(Number(channel) / 255));

  return undefined;
}

/**
 * Reads the current text color as the 0–1 RGB a shader uniform needs, and reads it again whenever
 * it changes, such as with the theme. Any CSS color works, including theme variables.
 *
 * Render `<span {...probeProps} />` inside the element whose text color you want. Until the first
 * read, `rgb` is `fallback`.
 *
 * `settled` turns true a frame after mount. By then a theme that the app applies in an effect,
 * such as next-themes without a server render, has taken hold. Hide what you draw until then, so it
 * never shows the color from before the theme.
 */
export function useCurrentColorRgb(fallback: number[]) {
  const probeRef = useRef<HTMLSpanElement>(null);
  const [rgb, setRgb] = useState(fallback);
  const [settled, setSettled] = useState(false);

  useLayoutEffect(() => {
    const probe = probeRef.current;
    if (!probe) return;

    // Fires `transitionend` whenever the color changes. Important, so it outlasts the
    // `transition: none !important` that theme switchers such as next-themes add
    const transitionOn = () => probe.style.setProperty('transition', 'color 1ms', 'important');
    transitionOn();

    const read = () => {
      const channels = parseComputedColor(getComputedStyle(probe).color);
      if (!channels) return;
      setRgb((prev) => (prev.every((channel, idx) => channel === channels[idx]) ? prev : channels));
    };

    // Keeps the probe's transition from reaching `onTransitionEnd` handlers around it
    const onTransitionEnd = (event: TransitionEvent) => {
      event.stopPropagation();
      read();
    };

    read();
    probe.addEventListener('transitionend', onTransitionEnd);

    // Reads the color the theme has reached by the first frame, with the transition off so the
    // read gets the new color instead of the start of a transition to it
    const frame = requestAnimationFrame(() => {
      probe.style.setProperty('transition', 'none', 'important');
      read();
      transitionOn();
      setSettled(true);
    });

    return () => {
      cancelAnimationFrame(frame);
      probe.removeEventListener('transitionend', onTransitionEnd);
    };
  }, []);

  return {
    probeProps: {
      ref: probeRef,
      'aria-hidden': true,
      className: 'absolute',
      style: PROBE_STYLE,
    },
    rgb,
    settled,
  };
}
