import jsfeat from 'jsfeat';
import type { OverlayResult } from './paint';

export function imagePyramid(pixels: Pick<ImageData, 'data' | 'width' | 'height'>) {
  const { data, width, height } = pixels;
  const pyramid = new jsfeat.pyramid_t(3);
  pyramid.allocate(width, height, jsfeat.U8C1_t);
  jsfeat.imgproc.grayscale(data, width, height, pyramid.data[0]);
  pyramid.build(pyramid.data[0], true);
  return pyramid;
}

type Frame = ReturnType<typeof imagePyramid>;

// Reject an occluded joint even if the flow converges on a similar edge.
function patchMatches(from: Frame, to: Frame, x: number, y: number, nx: number, ny: number) {
  const { cols, rows, data } = from.data[0];
  const inBounds = (px: number, py: number) => px >= 3 && px < cols - 3 && py >= 3 && py < rows - 3;
  if (!inBounds(x, y) || !inBounds(nx, ny)) return false;
  const origin = Math.round(y) * cols + Math.round(x);
  const dest = Math.round(ny) * cols + Math.round(nx);
  let sum = 0;
  for (let row = -2; row <= 2; ++row) {
    for (let col = -2; col <= 2; ++col) {
      const offset = row * cols + col;
      sum += Math.abs(data[origin + offset] - to.data[0].data[dest + offset]);
    }
  }
  return sum / 25 < 28;
}

// Compare a sparse grid of luminance samples to find the frame the model saw.
// Local video and the remote JPEG have different clocks and compression.
export function frameDifference(a: Frame, b: Frame) {
  const left = a.data[0],
    right = b.data[0];
  if (left.cols !== right.cols || left.rows !== right.rows) return Infinity;
  let error = 0,
    count = 0;
  for (let y = 2; y < left.rows; y += 5) {
    for (let x = 2; x < left.cols; x += 5) {
      const i = y * left.cols + x;
      error += Math.abs(left.data[i] - right.data[i]);
      count++;
    }
  }
  return error / Math.max(1, count);
}

export function advancePose(pose: OverlayResult, from: Frame, to: Frame): OverlayResult {
  const items = pose.items ?? [];
  const { cols: w, rows: h } = from.data[0];
  const points = items.flatMap((item) => item.kpts_xy ?? []);
  if (!points.length || frameDifference(from, to) > 32) return { items: [] };
  const xy = Float32Array.from(points.flatMap(([x, y]) => [x * w, y * h]));
  const next = new Float32Array(xy.length),
    back = new Float32Array(xy.length);
  const forwardOK = new Uint8Array(points.length),
    backwardOK = new Uint8Array(points.length);
  jsfeat.optical_flow_lk.track(from, to, xy, next, points.length, 13, 12, forwardOK);
  jsfeat.optical_flow_lk.track(to, from, next, back, points.length, 13, 12, backwardOK);

  let index = 0;
  return {
    items: items.flatMap((item) => {
      const scores: number[] = [];
      const dx: number[] = [],
        dy: number[] = [];
      const joints = (item.kpts_xy ?? []).map(([x, y], j): [number, number] => {
        const i = index++,
          k = 2 * i;
        // A joint must track back to its starting position within two thumbnail pixels.
        const tracked =
          forwardOK[i] &&
          backwardOK[i] &&
          Math.hypot(back[k] - xy[k], back[k + 1] - xy[k + 1]) < 2 &&
          patchMatches(from, to, xy[k], xy[k + 1], next[k], next[k + 1]);
        const score = tracked ? (item.kpts_score?.[j] ?? 1) : 0;
        scores.push(score);
        if (score < 0.5) return [x, y];
        const nx = next[k] / w,
          ny = next[k + 1] / h;
        dx.push(nx - x);
        dy.push(ny - y);
        return [nx, ny];
      });
      if (dx.length < 3) return [];
      let box = item.bbox_xywh;
      if (box) {
        // Follow the person's median joint motion when drawing the detector's box.
        const mid = Math.floor(dx.length / 2);
        box = [
          box[0] + dx.sort((a, b) => a - b)[mid],
          box[1] + dy.sort((a, b) => a - b)[mid],
          box[2],
          box[3],
        ];
      }
      return [{ ...item, bbox_xywh: box, kpts_xy: joints, kpts_score: scores }];
    }),
  };
}
