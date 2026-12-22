/** After the last press, before a layer that stands on its foot takes its new height. */
export const REST_MS = 420;
/** The second press of two, and how far apart its two ends may lie. */
export const ECHO_MS = 380;
export const ECHO_PX = 24;

export type Press = { at: number; x: number; y: number };

/** Whether a press is the second of two on the same place, made at `now`. */
export function isEcho(first: Press, now: number, x: number, y: number) {
  return (
    now - first.at <= ECHO_MS && Math.hypot(x - first.x, y - first.y) <= ECHO_PX
  );
}

/** A move that turns round half way takes less time, never under half. */
export function revealMs(from: number, to: number, calm: boolean) {
  return (calm ? 200 : 260) * Math.max(0.5, Math.abs(to - from));
}
