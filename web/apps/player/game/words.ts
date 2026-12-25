import type { WhosIn } from "../../../../src/team/whos-in";
import type { Hero, PlayerGame, PlayerGameRow } from "../api";
import { dayWord, leftWords, whoWords } from "../next/words";
import { monthDay, plural, weekday } from "../shared";

/** The game could not be read, whether anything of it stands or not. */
export const GAME_FAILED = "Couldn’t load this game";

/** "Tonight, Thu Dec 17", "Sun Dec 13". */
export function dayLine(
  { startsAt, timeZone }: Pick<PlayerGameRow, "startsAt" | "timeZone">,
  now: number,
) {
  const day = `${weekday(startsAt, timeZone)} ${monthDay(startsAt, timeZone)}`;
  const word = dayWord(startsAt, now, timeZone);
  return /^To/.test(word) ? `${word}, ${day}` : day;
}
/** How long until the puck drops, or that it has. */
export const untilLine = (startsAt: number, now: number) =>
  now >= startsAt ? "On now" : `in ${leftWords(startsAt - now)}`;

/** "11 skaters, 1 goalie", or "Full bench, 2 goalies" when no seat is left. */
export function benchWords(counts: Hero["counts"]) {
  const words = whoWords(counts);
  if (!counts?.skaters.max || counts.skaters.in < counts.skaters.max)
    return words;
  const { goalies } = counts;
  return goalies.in
    ? `Full bench, ${plural(goalies.in, "goalie")}`
    : "Full bench";
}

/** "L2" is "Line 2", "D1" is "Pair 1". */
export function unitName(label: string) {
  const [, kind, place] = /^([LD])(\d+)$/.exec(label) ?? [];
  return kind ? `${kind === "L" ? "Line" : "Pair"} ${place}` : label;
}

type Lineup = NonNullable<PlayerGame["lineup"]>;
export type Seat = Lineup["goalies"][number];
/** The lines as they skate: each forward line with the pair of the same place. */
export function shifts({ lines }: Lineup) {
  const places = new Map<number, { line?: Seat[]; pair?: Seat[] }>();
  for (const { label, slots } of lines) {
    const [, kind, place] = /^([LD])(\d+)$/.exec(label) ?? [];
    if (!kind || !slots.length) continue;
    const shift = places.get(Number(place)) ?? {};
    shift[kind === "L" ? "line" : "pair"] = slots;
    places.set(Number(place), shift);
  }
  return [...places]
    .sort(([a], [b]) => a - b)
    .map(([place, shift]) => ({
      place,
      ...shift,
      mine: [...(shift.line ?? []), ...(shift.pair ?? [])].some(
        ({ mine }) => mine,
      ),
    }));
}
/** The goalie who starts, and who waits behind. */
export const goaliesOf = ({ goalies }: Lineup) =>
  [...goalies].sort((a, b) => (a.slot ?? "G9").localeCompare(b.slot ?? "G9"));

const POSITIONS: Record<string, string> = {
  LW: "Left wing",
  C: "Center",
  RW: "Right wing",
  W: "Wing",
  LD: "Left defense",
  RD: "Right defense",
  D: "Defense",
  G: "Goalie",
};
/** A position as written beside a name, and as read out. A skater with none set has none. */
export function positionWords(code: string) {
  const full = POSITIONS[code];
  return full ? { short: code, full } : undefined;
}
/** Which goalie starts, when the lineup says. */
export const startWords = (slot: string | null | undefined) =>
  slot ? (slot === "G1" ? "Starter" : "Backup") : undefined;

type Key = WhosIn["groups"][number]["key"];
const GROUPS: [string, Key[]][] = [
  ["Goalie", ["goalies"]],
  ["Centers", ["C"]],
  ["Wings", ["W"]],
  ["Defense", ["D"]],
  ["Skaters", ["any"]],
  ["Waitlist", ["waitlist", "goalieWaitlist"]],
  ["Maybe", ["maybe"]],
  ["No reply", ["none"]],
  ["Out", ["out"]],
];
export const replyGroups = ({ groups }: WhosIn) =>
  GROUPS.map(([name, keys]) => ({
    name,
    rows: groups
      .filter(({ key }) => keys.includes(key))
      .flatMap(({ key, rows }) =>
        rows.map((row) => ({ ...row, goalie: key === "goalieWaitlist" })),
      ),
  })).filter(({ rows }) => rows.length > 0);

/** Who to watch: the one with the most goals among those who have any. */
export function threat(
  skaters: NonNullable<PlayerGame["opponent"]>["skaters"],
) {
  const [best] = [...skaters].sort(
    (a, b) => b.goals - a.goals || b.points - a.points || a.games - b.games,
  );
  return best?.goals ? best : undefined;
}
