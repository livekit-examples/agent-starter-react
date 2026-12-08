import assert from 'node:assert/strict';
import test from 'node:test';
import { MatchedFrames } from '../components/app/vision/matched-frames.ts';

const image = (id) => new Blob([String(id)]);

test('pairs each sampled image with all and only its own requested model results', () => {
  const frames = new MatchedFrames();
  frames.addResult(1, 'boxes', 'first boxes', 0);
  frames.addPhoto(2, image(2), ['boxes'], 5);
  const first = image(1);
  frames.addPhoto(1, first, ['boxes', 'masks'], 10);
  frames.addResult(2, 'boxes', 'second boxes', 15);
  assert.equal(frames.take(20), undefined);
  frames.addResult(1, 'unrequested', '?', 25);
  frames.addResult(1, 'masks', 'first masks', 30);
  assert.deepEqual(frames.take(30), {
    id: 1,
    photo: first,
    results: new Map([
      ['boxes', 'first boxes'],
      ['masks', 'first masks'],
    ]),
  });
  assert.deepEqual([...frames.take(35).results], [['boxes', 'second boxes']]);
});

test('a dropped reply does not block later frames or reappear out of order', () => {
  const frames = new MatchedFrames();
  frames.addPhoto(10, image(10), ['masks'], 0);
  frames.addResult(11, 'boxes', [], 50);
  frames.addPhoto(11, image(11), ['boxes', 'masks'], 60);
  frames.addResult(11, 'masks', [], 65);
  assert.equal(frames.take(60), undefined);
  assert.equal(frames.take(800), undefined);
  frames.addResult(10, 'masks', null, 810);
  assert.equal(frames.take(810).id, 11);
  frames.addResult(10, 'masks', [], 900);
  frames.addPhoto(10, image(10), ['masks'], 920);
  assert.equal(frames.take(1000), undefined);
});

test('retains a slow isolated sample and bounds incomplete samples during sustained loss', () => {
  const frames = new MatchedFrames();
  frames.addPhoto(1, image(1), ['caption'], 0);
  assert.equal(frames.take(15000), undefined);
  frames.addResult(1, 'caption', 'late caption', 15100);
  assert.equal(frames.take(15100).id, 1);
  for (let id = 2; id < 90; id++) frames.addPhoto(id, image(id), ['caption'], 6100);
  frames.addResult(3, 'caption', 'evicted', 6200);
  assert.equal(frames.take(7000), undefined);
  frames.addResult(89, 'caption', 'current', 7100);
  assert.equal(frames.take(15000).id, 89);
});

test('a slow model can finish on its original image while a fast model fills the buffer', () => {
  const frames = new MatchedFrames();
  frames.addPhoto(1, image(1), ['boxes', 'decision'], 0);
  frames.addResult(1, 'boxes', 'first', 50);
  for (let id = 2; id < 72; id++) {
    frames.addPhoto(id, image(id), ['boxes'], id * 33);
    frames.addResult(id, 'boxes', id, id * 33 + 2);
    assert.equal(frames.take(id * 33 + 2), undefined);
  }
  frames.addResult(1, 'decision', 'yes', 2500);
  assert.deepEqual(
    [...frames.take(2500).results],
    [
      ['boxes', 'first'],
      ['decision', 'yes'],
    ]
  );
  assert.ok(frames.take(2600).id > 2);
});

test('a stalled model times out and only completed results are painted on that image', () => {
  const frames = new MatchedFrames();
  frames.addPhoto(10, image(10), ['boxes', 'masks'], 0);
  frames.addResult(10, 'boxes', 'box', 90);
  frames.addPhoto(11, image(11), ['boxes'], 200);
  frames.addResult(11, 'boxes', 'later', 240);
  assert.deepEqual([...frames.take(8100).results], [['boxes', 'box']]);
  assert.equal(frames.take(8200).id, 11);
});

test('out-of-order replies stay on their own images even after the newer result arrives', () => {
  const frames = new MatchedFrames();
  for (const id of [1, 2, 3]) frames.addPhoto(id, image(id), ['highlight'], 0);
  frames.addResult(3, 'highlight', 'third mask', 80);
  frames.addResult(2, 'highlight', null, 90);
  assert.equal(frames.take(900), undefined);
  frames.addResult(1, 'highlight', 'first mask', 1000);
  assert.deepEqual([...frames.take(1000).results.values()], ['first mask']);
  assert.deepEqual([...frames.take(1001).results.values()], ['third mask']);
});

test('requests a wakeup only when a timeout can release a subsequent sample', () => {
  const frames = new MatchedFrames();
  frames.addResult(1, 'boxes', 'first', 10);
  assert.equal(frames.take(20), undefined);
  assert.equal(frames.nextCheckAt, Infinity);

  frames.addPhoto(2, image(2), ['boxes'], 30);
  frames.addResult(2, 'boxes', 'second', 40);
  assert.equal(frames.take(50), undefined);
  assert.equal(frames.nextCheckAt, 610);

  frames.addPhoto(1, image(1), ['boxes', 'masks'], 60);
  assert.equal(frames.take(70), undefined);
  assert.equal(frames.nextCheckAt, 8010);
  assert.equal(frames.take(8010).id, 1);
  assert.equal(frames.take(8010).id, 2);
  assert.equal(frames.nextCheckAt, Infinity);
});
