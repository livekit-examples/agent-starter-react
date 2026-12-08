import assert from 'node:assert/strict';
import test from 'node:test';
import { advancePose, imagePyramid } from '../components/app/vision/pose-motion.ts';

const width = 192;
const height = 128;
const joints = [
  [45, 45],
  [62, 62],
  [45, 82],
  [128, 42],
  [145, 60],
  [128, 83],
];
const pose = {
  items: [joints.slice(0, 3), joints.slice(3)].map((group) => ({
    kpts_xy: group.map(([x, y]) => [x / width, y / height]),
  })),
};

// Two independently moving figures with a textured patch around each joint.
function position(i, step) {
  const [x, y] = joints[i];
  return [x + step * (i < 3 ? 3 : -2), y + (i === 1 ? 2 * step : 0)];
}
function picture(step, background = 45, visible = true) {
  const data = new Uint8ClampedArray(width * height * 4).fill(background);
  if (visible)
    joints.forEach((_, i) => {
      const [x, y] = position(i, step);
      for (let dy = -6; dy <= 6; dy++) {
        for (let dx = -6; dx <= 6; dx++) {
          const value = 145 + 75 * Math.cos(dx * 0.55 + i) * Math.sin(dy * 0.6);
          const start = ((y + dy) * width + x + dx) * 4;
          data.fill(value, start, start + 3);
        }
      }
    });
  return imagePyramid({ width, height, data });
}

test('joints follow intervening video frames without another model result', () => {
  let result = pose;
  let previous = picture(0);
  for (let step = 1; step <= 4; step++) {
    const frame = picture(step);
    result = advancePose(result, previous, frame);
    const points = result.items.flatMap((item) => item.kpts_xy);
    assert.equal(points.length, joints.length);
    for (const [i, [x, y]] of points.entries()) {
      const [wantX, wantY] = position(i, step);
      assert.ok(
        Math.hypot(x * width - wantX, y * height - wantY) < 1.5,
        `joint ${i} on frame ${step}`
      );
    }
    previous = frame;
  }
});

test('drops old joints on a shot change or when the person disappears', () => {
  const source = picture(0);
  for (const background of [45, 200]) {
    assert.deepEqual(advancePose(pose, source, picture(0, background, false)).items, []);
  }
});
