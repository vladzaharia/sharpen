import type { Paint } from "../../../../packages/ui/src/paint";
import { OPPONENT_FALLBACK } from "../../../../src/copy";
import { daysAway, dayWord } from "../../../../src/core/game-clock";
import { lateMark } from "../../../../src/core/results";
import { awayZone } from "../../calendar/dates";
import type { Hero, PlayerGameRow } from "../api";
import {
  clock,
  dayInWords,
  dayKey,
  myLineWords,
  plural,
  weekdayLong,
} from "../shared";

export { dayInWords, dayWord };

/** The digits and the half of the day, for the clock face. */
export function timeParts(seconds: number, zone: string) {
  const [time = "", suffix] = clock(seconds, zone).split(/\s+/u);
  return { time, suffix: suffix as "AM" | "PM" | undefined };
}

/** The parts of an hour at the rink, with its zone when the reader's is another. */
export const rinkParts = (seconds: number, zone: string) => ({
  ...timeParts(seconds, zone),
  zone: awayZone(seconds, zone),
});
/** "7:15 PM", and "7:15 PM PT" for a reader in another zone. */
export const rinkClock = (seconds: number, zone: string) =>
  [clock(seconds, zone), awayZone(seconds, zone)].filter(Boolean).join(" ");

/** "2 h 45 min", "12 min", "3 days". Rounded up, so it never says 0. From two days on, the days
 * are those of the calendar where the thing happens: Tuesday is three days from Saturday. */
export function leftWords(seconds: number, now: number, zone: string) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return plural(daysAway(now + seconds, now, zone), "day");
  const rest = minutes % 60;
  return [hours && `${hours} h`, rest && `${rest} min`]
    .filter(Boolean)
    .join(" ");
}

/** When to set off, the same on Next and on the game. */
export const leaveWords = (leave: number, now: number, zone: string) =>
  leave > now ? `Leave in ${leftWords(leave - now, now, zone)}` : "Leave now";

/** Whether the way to the rink is behind me: roll call has me, or it is past the time to arrive. */
export const there = (game: PlayerGameRow, arrive: number, now: number) =>
  !!game.here || now >= arrive;

export const opponentOf = (game: PlayerGameRow) =>
  game.opponent.trim() || OPPONENT_FALLBACK;
export const isPractice = (game: PlayerGameRow) => game.kind === "practice";
/** What a waiting line calls the game: whom it is against, for a sub whose team it is. */
export const nameOf = (game: PlayerGameRow) =>
  isPractice(game) ? "Practice" : game.guest ? game.teamName : opponentOf(game);

/** The question of a game that waits for me, and its day: the same words on
 * Next and in Notices. */
export function askWords(
  game: PlayerGameRow,
  now: number,
  ask: "sub" | "moved" | "answer",
) {
  const day = dayWord(game.startsAt, now, game.timeZone);
  const fact = `${day} ${clock(game.startsAt, game.timeZone)}`;
  if (ask === "sub") return { name: "Can you sub?", fact };
  if (ask === "moved") return { name: "New time, in or out?", fact };
  return { name: `${nameOf(game)}, in or out?`, fact: day };
}

export { benchWords as whoWords } from "../game/who-words";

/** Whether nobody stands in the net of a game that is still ahead. */
export const openNet = ({ counts, lineup }: Hero) =>
  counts?.goalies.in === 0 && !lineup?.goalie && lineup?.label !== "G1";

/** Nothing for me on the sheet. As long as a goal has no name, that is not said. */
export const noPoints = (line: PlayerGameRow["myLine"] | undefined) =>
  !!line && !line.goalie && !line.goals && !line.assists;

/** What the end of a game says at poster size, and beside it. */
export function finalWords(game: PlayerGameRow, now: number) {
  const { result, myLine, timeZone, startsAt } = game;
  if (isPractice(game))
    return { lede: "Last practice", lines: [dayWord(startsAt, now, timeZone)] };
  const scored = result?.goalsFor != null && result.goalsAgainst != null;
  if (result?.forfeit) {
    const won = scored && Number(result.goalsFor) > Number(result.goalsAgainst);
    const lost =
      scored && Number(result.goalsFor) < Number(result.goalsAgainst);
    return {
      lede: won ? "Won by" : lost ? "Lost by" : undefined,
      lines: ["Forfeit"],
    };
  }
  if (!scored)
    return {
      lede: weekdayLong(startsAt, timeZone),
      lines: ["Final"],
      say: "No score reported",
    };
  const mine = game.guest || noPoints(myLine) ? null : myLineWords(myLine);
  return { lines: mine ? mine.split(", ") : ["Final"] };
}
export const scoreOf = ({ result }: PlayerGameRow) =>
  result?.goalsFor != null && result.goalsAgainst != null && !result.forfeit
    ? { home: result.goalsFor, away: result.goalsAgainst }
    : null;

/** "Won 5–3" with whom: "Beat Wolves 5–3", "Lost to Wolves 2–3 OT". */
export function finalLine(game: PlayerGameRow) {
  const score = scoreOf(game);
  const who = opponentOf(game);
  if (isPractice(game)) return "Practice";
  if (!score) return `${who}, ${game.result?.forfeit ? "forfeit" : "final"}`;
  const { home, away } = score;
  const digits = [`${home}–${away}`, lateMark(game.result?.decidedIn)]
    .filter(Boolean)
    .join(" ");
  return home === away
    ? `Tied ${who} ${digits}`
    : `${home > away ? "Beat" : "Lost to"} ${who} ${digits}`;
}

export const teamPaint = (color?: string | null): Paint =>
  color && /^#[\da-f]{6}$/i.test(color) ? { team: color } : "steel";

/** Two blocks that lie on one another never share a paint. */
export function apart(paint: Paint, above: Paint | undefined): Paint {
  if (JSON.stringify(paint) !== JSON.stringify(above)) return paint;
  if (typeof paint === "object") return { ...paint, deep: true };
  return paint === "steel" ? "snow" : "steel";
}

export const sameDay = (a: number, b: number, zone: string) =>
  dayKey(a, zone) === dayKey(b, zone);
