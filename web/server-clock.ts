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

/** A response may have spent the end of a countdown in transit. Keep the
 * advancing sample only if that explains the difference. A phone correction
 * before the request must allow a fresh, even earlier, time to take over. */
export function clockAfterRead(
  seconds: number | undefined,
  sentAtMs: number,
  receivedAtMs: number,
  previous?: ServerClock,
) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return previous;
  if (previous && receivedAtMs >= previous.receivedAtMs) {
    const sent = Math.floor(serverNowMs(previous, sentAtMs) / 1000);
    const arrived = Math.floor(serverNowMs(previous, receivedAtMs) / 1000);
    if (
      (sentAtMs < previous.receivedAtMs && seconds <= previous.serverSeconds) ||
      (sent <= seconds && seconds < arrived)
    )
      return previous;
  }
  return { serverSeconds: seconds, receivedAtMs };
}
