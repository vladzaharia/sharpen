import { Temporal } from "@js-temporal/polyfill";
import { clock, daysAway, monthDay } from "../../src/core/game-clock";

const savedWords = (at: number, now: number) => {
  const [then, today] = [at / 1000, now / 1000];
  const here = Temporal.Now.timeZoneId();
  return daysAway(then, today, here) === 0
    ? `Saved at ${clock(then, here)}.`
    : `Saved ${monthDay(then, today, here)}.`;
};

/** What the strip says, in two parts. */
export function signalWords(
  {
    on,
    savedAt,
    waiting,
    sent,
    still,
  }: {
    on: boolean;
    savedAt?: number;
    waiting: number;
    sent: number;
    still: boolean;
  },
  now = Date.now(),
): [string, string?] {
  if (on) return ["Back.", sent > 0 ? `${sent} sent.` : undefined];
  if (still) return ["Still no signal."];
  return [
    "No signal.",
    waiting
      ? `${waiting} to send.`
      : savedAt === undefined
        ? undefined
        : savedWords(savedAt, now),
  ];
}
