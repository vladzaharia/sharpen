export type ServerClock = { serverSeconds: number; receivedAtMs: number };

/** Stamp the read once. Later local cache edits must not restart a cooldown. */
export function withServerClock<T extends { now: number }>(data: T) {
  return {
    ...data,
    serverClock: { serverSeconds: data.now, receivedAtMs: Date.now() },
  };
}

/** Device milliseconds are only for elapsed time since a read, never the game's start. */
export function serverNowMs(sample?: ServerClock, localMs = Date.now()) {
  return sample && Number.isFinite(sample.serverSeconds)
    ? sample.serverSeconds * 1000 + Math.max(0, localMs - sample.receivedAtMs)
    : localMs;
}
