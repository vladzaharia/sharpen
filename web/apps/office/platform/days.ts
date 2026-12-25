import type { AppVersion } from "../../../../src/core/app-versions";
import {
  clock as clockOf,
  dayLabel,
  daysAway,
  moment,
} from "../../../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";

const now = () => Date.now() / 1000;
export const clock = (at: number) => clockOf(at / 1000);
/** "Today", then the date; the year only when it is not this one. */
export const day = (at: number) =>
  daysAway(at / 1000, now(), DEFAULT_TIMEZONE) === 0
    ? "Today"
    : dayLabel(at / 1000, now(), DEFAULT_TIMEZONE);
/** "Today 3:45 PM", "Mon 3:45 PM", then the date. */
export const lately = (at: number) => moment(at / 1000, now());

/** The same day inside a sentence: "Paused since today 3:45 PM". */
export const inside = (words: string) =>
  words.replace(/^(?:Today|Yesterday)\b/, (word) => word.toLowerCase());

export const newestWords = ({ system, newest, seenAt, typed }: AppVersion) => {
  if (newest === null)
    return system === "iOS"
      ? `Open the newest one on your iPhone while signed in`
      : "Unavailable";
  return seenAt
    ? `Build ${newest}, ${typed ? "entered" : "seen"} ${inside(day(seenAt))}`
    : `Build ${newest}`;
};
