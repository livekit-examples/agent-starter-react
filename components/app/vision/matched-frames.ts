// A sample and its independently streamed model replies can arrive in either order.
type Entry<T> = {
  firstSeen: number;
  photo?: Blob;
  models?: string[];
  results: Map<string, T | null>;
};

export type MatchedFrame<T> = { id: number; photo: Blob; results: Map<string, T> };

export class MatchedFrames<T> {
  private entries = new Map<number, Entry<T>>();
  private discardedThrough = 0;
  // Only a blocked frame with a newer sample behind it can advance on a timeout.
  nextCheckAt = Infinity;

  private deadline(entry: Entry<T>) {
    // A newer sample, or even a newer reply from this model, can arrive before
    // this reply. Explicit drops release it immediately. Bound the wait on loss.
    return entry.firstSeen + (entry.photo ? 8000 : 600);
  }

  private entry(id: number, now: number) {
    if (!Number.isSafeInteger(id) || id <= 0) return;
    const existing = this.entries.get(id);
    if (existing) return existing;
    if (id <= this.discardedThrough) return;
    const entry: Entry<T> = { firstSeen: now, results: new Map() };
    this.entries.set(id, entry);
    if (this.entries.size > 48) {
      const [oldest, second] = [...this.entries.keys()].sort((a, b) => a - b);
      // Preserve the frame waiting on slow inference, shedding intervening samples.
      const drop = now < this.deadline(this.entries.get(oldest)!) ? second : oldest;
      this.entries.delete(drop);
      this.discardedThrough = Math.max(this.discardedThrough, drop);
    }
    return this.entries.get(id);
  }

  addPhoto(id: number, photo: Blob, models: string[], now = performance.now()) {
    const entry = this.entry(id, now);
    if (!entry) return;
    Object.assign(entry, { photo, models });
  }

  addResult(id: number, model: string, result: T | null, now = performance.now()) {
    this.entry(id, now)?.results.set(model, result);
  }

  take(now = performance.now()): MatchedFrame<T> | undefined {
    this.nextCheckAt = Infinity;
    const ids = [...this.entries.keys()].sort((a, b) => a - b);
    for (const id of ids) {
      const entry = this.entries.get(id)!;
      const { photo, models, results } = entry;
      const complete = photo && models?.length && models.every((model) => results.has(model));
      if (!complete) {
        if (id === ids.at(-1)) return;
        const deadline = this.deadline(entry);
        if (now < deadline) {
          this.nextCheckAt = deadline;
          return;
        }
      }
      this.entries.delete(id);
      this.discardedThrough = Math.max(this.discardedThrough, id);
      if (!photo || !models) continue;
      const matched = models.filter((model) => results.get(model) != null);
      if (matched.length)
        return { id, photo, results: new Map(matched.map((m) => [m, results.get(m)!])) };
    }
  }
}
