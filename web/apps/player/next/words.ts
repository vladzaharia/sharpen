import type { Paint } from "../../../../packages/ui/src/paint";
import { NO_GOALIE, OPPONENT_FALLBACK } from "../../../../src/copy";
import type { Hero, PlayerGameRow } from "../api";
import {
  clock,
  dayKey,
  dayNumber,
  myLineWords,
  plural,
  relativeDay,
  weekday,
  weekdayLong,
} from "../shared";

/** The digits and the half of the day, for the clock face. */
export function timeParts(seconds: number, zone: string) {
  const [time = "", suffix] = clock(seconds, zone).split(/\s+/u);
  return { time, suffix: suffix as "AM" | "PM" | undefined };
}

const EVENING = 17;
const hourOf = (seconds: number, zone: string) =>
  Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hour: "numeric",
      hourCycle: "h23",
    }).format(seconds * 1000),
  );

const NEAR = 6 * 86_400;
/** "Tonight", "Today", "Tomorrow", "Sun" while only one can be meant, else "Wed 23". */
export function dayWord(seconds: number, now: number, zone: string) {
  const day = relativeDay(seconds, now, zone);
  if (day === "Today")
    return hourOf(seconds, zone) >= EVENING ? "Tonight" : day;
  if (day === "Tomorrow") return day;
  return seconds > now && seconds - now < NEAR
    ? weekday(seconds, zone)
    : `${weekday(seconds, zone)} ${dayNumber(seconds, zone)}`;
}
/** The day inside a sentence: "tonight", "Wednesday". */
export function dayInWords(seconds: number, now: number, zone: string) {
  const word = dayWord(seconds, now, zone);
  return /^To/.test(word) ? word.toLowerCase() : weekdayLong(seconds, zone);
}

/** "2 h 45 min", "12 min", "3 days". Rounded up, so it never says 0. */
export function leftWords(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return plural(Math.floor(hours / 24), "day");
  const rest = minutes % 60;
  return [hours && `${hours} h`, rest && `${rest} min`]
    .filter(Boolean)
    .join(" ");
}

/** When to set off, the same on Next and on the game. */
export const leaveWords = (leave: number, now: number) =>
  leave > now ? `Leave in ${leftWords(leave - now)}` : "Leave now";

export const opponentOf = (game: PlayerGameRow) =>
  game.opponent.trim() || OPPONENT_FALLBACK;
export const isPractice = (game: PlayerGameRow) => game.kind === "practice";
/** What a waiting line calls the game: whom it is against, for a sub whose team it is. */
export const nameOf = (game: PlayerGameRow) =>
  isPractice(game) ? "Practice" : game.guest ? game.teamName : opponentOf(game);

export function whoWords(counts: Hero["counts"], open = false) {
  if (!counts) return null;
  const { skaters, goalies } = counts;
  return [
    plural(skaters.in, "skater"),
    goalies.in
      ? plural(goalies.in, "goalie")
      : open
        ? NO_GOALIE.toLowerCase()
        : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Whether nobody stands in the net of a game that is still ahead. */
export const openNet = ({ counts, lineup }: Hero) =>
  counts?.goalies.in === 0 && !lineup?.goalie && lineup?.label !== "G1";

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
  const mine = game.guest ? null : myLineWords(myLine);
  return { lines: mine ? mine.split(", ") : ["Final"] };
}
export const scoreOf = ({ result }: PlayerGameRow) =>
  result?.goalsFor != null && result.goalsAgainst != null && !result.forfeit
    ? { home: result.goalsFor, away: result.goalsAgainst }
    : null;

/** "Won 5–3" with whom: "Beat Wolves 5–3". */
export function finalLine(game: PlayerGameRow) {
  const score = scoreOf(game);
  const who = opponentOf(game);
  if (isPractice(game)) return "Practice";
  if (!score) return `${who}, ${game.result?.forfeit ? "forfeit" : "final"}`;
  const { home, away } = score;
  const digits = `${home}–${away}`;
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
