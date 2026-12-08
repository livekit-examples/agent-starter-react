import assert from 'node:assert/strict';
import test from 'node:test';
import { InferenceRates } from '../components/app/vision/inference-rates.ts';

test('averages timed results per model over the FPS window and clears stale latency', () => {
  const rates = new InferenceRates();
  rates.record('objects', 0, 120);
  assert.deepEqual(rates.metrics('objects', 0), { fps: 0, latencyMs: 120 });
  rates.record('objects', 100, 80);
  rates.record('objects', 200); // Earlier workers only report FPS.
  rates.record('body', 200, 300);
  assert.deepEqual(rates.metrics('objects', 200), { fps: 10, latencyMs: 100 });
  assert.equal(rates.metrics('body', 200).latencyMs, 300);
  assert.deepEqual(rates.metrics('objects', 5000), { fps: 0.4, latencyMs: 80 });
  assert.deepEqual(rates.metrics('objects', 5200), { fps: 0, latencyMs: null });
  rates.reset('body');
  assert.equal(rates.metrics('body', 5200).latencyMs, null);
});
