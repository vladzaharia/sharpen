import { Temporal } from "@js-temporal/polyfill";
import {
  appealDeadlineStatus,
  appealSent,
  servedCount,
} from "../../../src/copy";
import { dayOfDate } from "../../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { dateLabel } from "../../team/format";

type Ruling = {
  games: number | null;
  openEnded: boolean;
  served: number;
  appealSentOn: string | null;
  appealDeadline: string | null;
};

/** How far it has run: "1 of 3 served", or "1 served" when its length is open. */
export const tally = ({ games, openEnded, served }: Ruling) =>
  openEnded || !games ? servedCount(served) : `${served} of ${games} served`;

/** One mark for each game of a suspension of a known length, the served ones first. */
export const ticks = ({ games, openEnded, served }: Ruling) =>
  openEnded || !games
    ? []
    : Array.from({ length: games }, (_, index) => index < served);

/** What there is to say of an appeal. `soon` while there is still time for one. */
export function appealLine(
  { appealSentOn, appealDeadline }: Ruling,
  today: string,
) {
  if (appealSentOn)
    return {
      text: appealSent(
        dateLabel(appealSentOn, Temporal.Now.plainDateISO(DEFAULT_TIMEZONE)),
      ),
      soon: false,
    };
  if (!appealDeadline) return null;
  const { passed, label } = appealDeadlineStatus(appealDeadline, today);
  return {
    text: passed ? label : `Appeal by ${weekDate(appealDeadline)}`,
    soon: !passed,
  };
}

/** The coming games a suspension covers. With an open length only the next two are named. */
export const sitsOut = <G extends { kind: string }>(
  coming: G[],
  remaining: number | null,
) =>
  coming
    .filter(({ kind }) => kind === "game" || kind === "playoff")
    .slice(0, remaining ?? 2);

/** A title on two lines of about the same length. */
export function halves(title: string) {
  const words = title.trim().split(/\s+/);
  if (words.length < 2) return words;
  let best = 1;
  const over = (at: number) =>
    Math.max(
      words.slice(0, at).join(" ").length,
      words.slice(at).join(" ").length,
    );
  for (let at = 2; at < words.length; at++)
    if (over(at) < over(best)) best = at;
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

/** Who sits on which side of the table: the far side first, never fewer than five places. */
export function seating<G extends { answer: "in" | "maybe" | "out" }>(
  answers: G[],
) {
  const guests = [
    ...answers.filter(({ answer }) => answer === "in"),
    ...answers.filter(({ answer }) => answer === "maybe"),
  ];
  const half = Math.ceil(guests.length / 2);
  return {
    seats: Math.max(5, half),
    far: guests.slice(0, half),
    near: guests.slice(half),
  };
}

/** A date with its weekday, "Fri Dec 11". */
export const weekDate = (date: string) =>
  dayOfDate(date, Temporal.Now.plainDateISO(DEFAULT_TIMEZONE));
