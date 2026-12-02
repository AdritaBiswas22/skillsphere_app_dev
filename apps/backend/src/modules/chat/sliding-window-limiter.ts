/**
 * In-memory sliding-window rate limiter: at most `limit` hits per `windowMs`
 * for each key (e.g. a user id). Single-process only - when the API runs on
 * several servers this moves to Redis (planned with BullMQ).
 */
export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Records one hit if allowed. When refused, says how long until the next one is allowed. */
  consume(
    key: string,
  ): { allowed: true } | { allowed: false; retryAfterMs: number } {
    const now = this.now();
    const recent = this.prune(key, now);
    if (recent.length >= this.limit) {
      return {
        allowed: false,
        retryAfterMs: Math.max(1, recent[0] + this.windowMs - now),
      };
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.sweep(now);
    return { allowed: true };
  }

  private prune(key: string, now: number): number[] {
    const recent = (this.hits.get(key) ?? []).filter(
      (t) => t > now - this.windowMs,
    );
    if (recent.length === 0) this.hits.delete(key);
    return recent;
  }

  /** Drops keys whose hits are all outside the window (keeps memory bounded). */
  private sweep(now: number): void {
    // Deleting the current key while iterating a Map is safe.
    for (const key of this.hits.keys()) this.prune(key, now);
  }
}
