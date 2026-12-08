const PNG_PREFIX = 'data:image/png;base64,';

function crc32(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

function pngChunk(name: string, data: Uint8Array) {
  const bytes = new Uint8Array(12 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(name), 4);
  bytes.set(data, 8);
  view.setUint32(8 + data.length, crc32(bytes.subarray(4, 8 + data.length)));
  return bytes;
}

function palette(highlight: boolean) {
  const colors = new Uint8Array(256 * 3);
  const rgba = new Uint8Array(256 * 4);
  for (let id = 0; id < 256; id++) {
    colors[3 * id] = highlight ? 255 : (56 + id * 67) % 256;
    colors[3 * id + 1] = (120 + id * 41) % 256;
    colors[3 * id + 2] = highlight ? 60 : 230;
    rgba.set(colors.subarray(3 * id, 3 * id + 3), 4 * id);
    rgba[4 * id + 3] = id ? 105 : 0;
  }
  return { chunk: pngChunk('PLTE', colors), pixels: new Uint32Array(rgba.buffer) };
}

const segmentsPalette = palette(false);
const highlightPalette = palette(true);
const transparency = pngChunk('tRNS', new Uint8Array(256).fill(105, 1));

export function maskPalette(model: string) {
  return model === 'highlight' ? highlightPalette : segmentsPalette;
}

// In an 8-bit grayscale PNG, each scanline byte can also serve as a palette index.
// Keep the compressed pixels untouched. Other encodings or color metadata use
// the canvas decoder so their original red-channel ID semantics are preserved.
export function indexedMask(dataUrl: string, model: string): Blob | null {
  if (!dataUrl.startsWith(PNG_PREFIX)) return null;
  const binary = atob(dataUrl.slice(PNG_PREFIX.length));
  if (
    binary.length < 45 ||
    !binary.startsWith('\x89PNG\r\n\x1a\n\0\0\0\rIHDR') ||
    binary.charCodeAt(24) !== 8 ||
    binary.charCodeAt(25) !== 0 ||
    binary.slice(37, 41) !== 'IDAT'
  )
    return null;

  const png = new Uint8Array(binary.length);
  for (let i = 0; i < png.length; i++) png[i] = binary.charCodeAt(i);
  png[25] = 3; // Indexed color
  new DataView(png.buffer).setUint32(29, crc32(png.subarray(12, 29)));
  return new Blob([png.subarray(0, 33), maskPalette(model).chunk, transparency, png.subarray(33)], {
    type: 'image/png',
  });
}
