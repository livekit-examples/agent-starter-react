const WINDOW_MS = 5000;

type Sample = { time: number; latencyMs?: number };

// Record each delivered model result once, including results with no detections.
export class InferenceRates {
  private runs = new Map<string, { start: number; samples: Sample[] }>();

  record(model: string, now = performance.now(), latencyMs?: number) {
    const run = this.runs.get(model) ?? { start: now, samples: [] };
    run.samples = run.samples.filter((sample) => sample.time > now - WINDOW_MS);
    run.samples.push({ time: now, latencyMs });
    this.runs.set(model, run);
  }

  metrics(model: string, now = performance.now()) {
    const run = this.runs.get(model);
    const samples = run?.samples.filter((sample) => sample.time > now - WINDOW_MS) ?? [];
    const elapsed = run ? now - run.start : 0;
    // During warmup the first result starts the clock.
    const count = elapsed < WINDOW_MS ? Math.max(0, samples.length - 1) : samples.length;
    const fps = elapsed > 0 ? (count * 1000) / Math.min(elapsed, WINDOW_MS) : 0;
    let totalMs = 0;
    let timed = 0;
    for (const { latencyMs } of samples) {
      if (typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs >= 0) {
        totalMs += latencyMs;
        timed++;
      }
    }
    return { fps, latencyMs: timed ? totalMs / timed : null };
  }

  reset(model?: string) {
    if (model === undefined) this.runs.clear();
    else this.runs.delete(model);
  }
}
