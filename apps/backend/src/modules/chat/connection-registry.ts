/**
 * Tracks the open chat sockets of each user, to enforce the per-user limit.
 * In-memory, single process (like the rate limiter).
 */
export class ConnectionRegistry {
  private readonly sockets = new Map<string, Set<string>>();

  /** Registers the socket unless the user already has `max` open. Synchronous, so it can't race. */
  tryAdd(userId: string, socketId: string, max: number): boolean {
    const open = this.sockets.get(userId) ?? new Set<string>();
    if (!open.has(socketId) && open.size >= max) return false;
    open.add(socketId);
    this.sockets.set(userId, open);
    return true;
  }

  remove(userId: string, socketId: string): void {
    const open = this.sockets.get(userId);
    if (!open) return;
    open.delete(socketId);
    if (open.size === 0) this.sockets.delete(userId);
  }

  count(userId: string): number {
    return this.sockets.get(userId)?.size ?? 0;
  }
}
