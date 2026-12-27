import {
  isSkaterSlot,
  onIce,
  sameSpot,
  slotKind,
  slotLine,
} from "../../../../src/team/lineup-slots";
import { rinkPositionForSlot } from "../../../brand";
import { plural } from "../../../team/format";
import type { LineupGroup, LineupRow } from "../lineup-model";

export type Position = "LW" | "C" | "RW" | "LD" | "RD" | "G";
/** A place of a line: where it is on the ice, or its number in a line without positions. */
export type Spot = LineupRow & { at: Position | null; mark: string };
export type Line = { number: number; name: string; spots: Spot[] };
export type Board = {
  lines: Line[];
  goalies: Spot[];
  spares: LineupRow[];
  unplaced: LineupRow[];
  scratched: LineupRow[];
  /** Lines of numbers have no places on the ice. */
  numbered: boolean;
};

const ACROSS: (Position | null)[] = ["LW", "C", "RW", "LD", "RD", "G"];
const PLACE: Record<Position, string> = {
  LW: "Left wing",
  C: "Center",
  RW: "Right wing",
  LD: "Left defense",
  RD: "Right defense",
  G: "Goal",
};

/** Every place of the lineup, as the ice and the benches show them. */
export function boardOf(groups: LineupGroup[]): Board {
  const rows = groups.flatMap((group) => group.rows);
  const spots = rows
    .filter(({ slot }) => onIce(slot))
    .map((row): Spot => {
      const at = (rinkPositionForSlot(row.slot) ?? null) as Position | null;
      return { ...row, at, mark: at ?? row.slot.replace(/^.*\D/, "") };
    });
  const skaters = spots.filter(({ slot }) => slotKind(slot) !== "goal");
  const numbers = [...new Set(skaters.map(({ slot }) => slotLine(slot)))];
  const kind = (is: string) => rows.filter(({ slot }) => slotKind(slot) === is);
  return {
    lines: numbers
      .sort((a, b) => a - b)
      .map((number) => {
        const line = skaters.filter(({ slot }) => slotLine(slot) === number);
        const forwards = line.some(({ slot }) => slotKind(slot) === "line");
        return {
          number,
          name: `${forwards ? "Line" : "Pair"} ${number}`,
          spots: line.sort(
            (a, b) =>
              ACROSS.indexOf(a.at) - ACROSS.indexOf(b.at) ||
              a.slot.localeCompare(b.slot),
          ),
        };
      }),
    goalies: spots.filter(({ slot }) => slotKind(slot) === "goal"),
    spares: kind("spare"),
    unplaced: kind("unplaced"),
    scratched: kind("scratch"),
    numbered: rows.some(({ slot }) => isSkaterSlot(slot)),
  };
}

/** "Left wing", "Line 2": a place in words. */
export function placeWords({ slot, at, mark }: Spot) {
  if (at === "G") return { place: "Goal", line: "" };
  const pair = slotKind(slot) === "pair";
  return {
    place: at ? PLACE[at] : `Skater ${mark}`,
    line: `${pair ? "Pair" : "Line"} ${slotLine(slot)}`,
  };
}
export const spotName = (spot: Spot) => {
  const { place, line } = placeWords(spot);
  if (spot.at === "LD") return `${line}, left side`;
  if (spot.at === "RD") return `${line}, right side`;
  return line ? `${line}, ${place.toLowerCase()}` : place;
};

/**
 * What to send when somebody is put on a place. The server fills a place on
 * the ice and sends whoever stood there to where the other came from, so a
 * press on a spare is the spare going in.
 */
export function moveFor(
  from: string,
  to: string,
  taken: (slot: string) => boolean,
): { from: string; to: string } | null {
  if (sameSpot(from, to)) return null;
  if (to === "spare" || to === "scratch")
    return slotKind(from) === to ? null : { from, to };
  if (onIce(to)) return { from, to };
  if (onIce(from) && taken(to)) return { from: to, to: from };
  const kind = slotKind(to);
  return (kind === "spare" || kind === "scratch") && slotKind(from) !== kind
    ? { from, to: kind }
    : null;
}

/** "Moe to Line 2", said once the move is made; somebody who stood there took the other place. */
export function movedWords(name: string, to: string, other?: string | null) {
  if (other) return `${name} and ${other} swapped`;
  if (to === "spare") return `${name} is a spare`;
  if (to === "scratch") return `${name} is scratched`;
  const kind = slotKind(to);
  if (kind === "goal") return `${name} is in goal`;
  return `${name} to ${kind === "pair" ? "Pair" : "Line"} ${slotLine(to)}`;
}

export type Swap = { place: string; out: string | null; in: string | null };
/** What players will be told: every place on the ice whose player is another one than last published. */
export function swapsOf(
  board: Board,
  published: { slot: string; personId: string | null }[],
): Swap[] {
  const was = new Map(published.map((one) => [one.slot, one.personId]));
  const spots = [
    ...board.goalies,
    ...board.lines.flatMap(({ spots }) => spots),
  ];
  return spots.flatMap((spot) => {
    const before = was.get(spot.slot) ?? null;
    if (before === spot.personId) return [];
    if (
      isSkaterSlot(spot.slot) &&
      published.some(
        (one) =>
          one.personId === spot.personId && sameSpot(one.slot, spot.slot),
      )
    )
      return [];
    return [{ place: spotName(spot), out: before, in: spot.personId }];
  });
}

export type Quiet = { personId: string; place: string };
const QUIET: Partial<Record<ReturnType<typeof slotKind>, string>> = {
  spare: "Spare",
  scratch: "Scratch",
};
/** Who changed places without a place on the ice changing hands: each has a line of its own. */
export function quietOf(
  board: Board,
  published: { slot: string; personId: string | null }[],
  swaps: Swap[],
): Quiet[] {
  const told = new Set(swaps.flatMap((swap) => [swap.out, swap.in]));
  const now = new Map(
    [
      ...board.goalies,
      ...board.lines.flatMap(({ spots }) => spots),
      ...board.spares,
      ...board.scratched,
    ].flatMap(({ slot, personId }) =>
      personId ? [[personId, slotKind(slot)] as const] : [],
    ),
  );
  const was = new Map(
    published.flatMap(({ slot, personId }) =>
      personId ? [[personId, slotKind(slot)] as const] : [],
    ),
  );
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((personId) => {
    const kind = now.get(personId);
    if (told.has(personId) || kind === was.get(personId)) return [];
    // From one place on the ice to another is a swap, or no news.
    if (kind && !QUIET[kind]) return [];
    return [{ personId, place: (kind && QUIET[kind]) ?? "Not in the lineup" }];
  });
}

/** The line along the benches: what the team sees now. */
export function statusOf({
  roster,
  opens,
  at,
}: {
  roster: { state: string; staged: number } | null;
  opens: string | null;
  at: string | null;
}): { text: string; open: boolean } {
  if (opens) return { text: `Lineup edits open ${opens}`, open: true };
  if (!roster) return { text: "No lineup yet", open: true };
  if (roster.state !== "published") return { text: "Draft", open: true };
  const said = at ? `Published ${at}` : "Published";
  return {
    text: roster.staged
      ? `${said}, ${plural(roster.staged, "change")} since`
      : said,
    open: false,
  };
}

export type Next =
  | "build"
  | "publish"
  | "update"
  | "goalie"
  | "skater"
  | "lineups"
  | "roll"
  | "after";
/** The one thing the bar asks for. */
export function nextOf(it: {
  enabled: boolean;
  beforeStart: boolean;
  roster: { state: string; staged: number } | null;
  board: Board;
  /** Roll call is taken: what is left is Wrap-up. */
  rolled?: boolean;
}): Next {
  const on = it.rolled ? "after" : "roll";
  if (!it.enabled) return it.beforeStart ? "lineups" : on;
  if (!it.beforeStart) return on;
  if (!it.roster) return "build";
  if (it.roster.state !== "published") return "publish";
  if (it.roster.staged) return "update";
  if (it.board.goalies.some(({ personId }) => !personId)) return "goalie";
  if (it.board.lines.some(({ spots }) => spots.some((s) => !s.personId)))
    return "skater";
  return on;
}
