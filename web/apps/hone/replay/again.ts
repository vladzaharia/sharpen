// Again: the last seconds once more at half speed, then on as before.
import type { Window } from "./timeline";

const reach = 5;
export const againSpeed = 0.5;

/** What is played again from here. Nothing when the film has only begun. */
export function againFrom(now: number, first: number): Window | undefined {
  const start = Math.max(first, now - reach);
  return now - start < 0.5 ? undefined : { start, end: now };
}

/** It lasts until the film is back where it was asked for. A pause ends it, and so does
 * whoever takes the film somewhere else. The first picture may stand a little earlier. */
export const isAgain = (
  { start, end }: Window,
  { seconds, playing }: { seconds: number; playing: boolean },
) => playing && seconds > start - 0.25 && seconds < end;

/** How much of it is still to come, from 1 down to 0. */
export const againLeft = ({ start, end }: Window, now: number) =>
  Math.max(0, Math.min(1, (end - now) / (end - start)));
