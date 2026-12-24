import {
  ANSWER_WORDS,
  GOALIE_WAITLIST,
  NO_REPLY,
  POSITION_NAMES,
  RANK_NAMES,
  SCRATCH,
  SUB,
  WAITLIST,
} from "../../src/copy";
import type { readGame } from "../../src/team/games";
import { isSkaterSlot } from "../../src/team/lineup-slots";

type Read = ReturnType<typeof readGame>;
export type RosterRow = Read["roster"][number];
export type Lineup = NonNullable<Read["lineup"]>;
type Counts = Read["counts"];

const GROUPS = [
  ["in", ANSWER_WORDS.in],
  ["waiting", WAITLIST],
  ["waiting-goalie", GOALIE_WAITLIST],
  ["maybe", ANSWER_WORDS.maybe],
  ["out", ANSWER_WORDS.out],
  ["none", NO_REPLY],
] as const;

/** Places are numbered per seat: skaters and goalies each have a first in line. */
const goalieWaiter = (row: RosterRow) => row.position === "G";

/** People grouped by answer in the order the totals appear. A group nobody is in is left out. */
export function answerGroups(roster: readonly RosterRow[]) {
  return GROUPS.flatMap(([answer, label]) => {
    const rows = roster.filter((row) =>
      answer === "waiting"
        ? row.answer === "waiting" && !goalieWaiter(row)
        : answer === "waiting-goalie"
          ? row.answer === "waiting" && goalieWaiter(row)
          : row.answer === answer,
    );
    // A waitlist reads in the order people are waiting.
    if (answer.startsWith("waiting"))
      rows.sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
    return rows.length > 0 ? [{ answer, label, rows }] : [];
  });
}

/** In, Waitlist and No reply match Game Day. Maybe and Out come from the rows.
 * Reconfirming a moved game keeps the seat, with no standing answer. */
export function headcountOf(
  roster: readonly RosterRow[],
  counts: Pick<Counts, "in" | "noReply" | "waitlist">,
) {
  const count = (answer: RosterRow["answer"]) =>
    roster.filter((row) => row.answer === answer).length;
  return {
    in: counts.in,
    waitlist: counts.waitlist.skaters + counts.waitlist.goalies,
    maybe: count("maybe"),
    out: count("out"),
    noReply: counts.noReply,
  };
}

export const roleOf = (row: RosterRow) =>
  [
    row.position ? POSITION_NAMES[row.position] : null,
    row.mark ? RANK_NAMES[row.mark] : null,
    row.kind === "sub" ? SUB : row.kind === "guest" ? "Guest" : null,
  ]
    .filter(Boolean)
    .join(", ");

export type LineupGroup = {
  key: string;
  title: string;
  /** A line or pair is a fixed row of places, a gap shown where a place is open. */
  places: { slot: string; role: string | null; personId: string | null }[];
};

const SEATS: Record<string, readonly [string, string | null][]> = {
  line: [
    ["W1", POSITION_NAMES.W],
    ["C", POSITION_NAMES.C],
    ["W2", POSITION_NAMES.W],
  ],
  pair: [
    ["L", POSITION_NAMES.D],
    ["R", POSITION_NAMES.D],
  ],
};

/** The published lineup by line, pair, goalies and the rest. */
export function lineupGroups(lineup: Lineup): LineupGroup[] {
  const groups: LineupGroup[] = [];
  const rest = (key: string, title: string, kind: string) => {
    const slots = lineup.lines
      .filter((line) => line.kind === kind)
      .flatMap((line) => line.slots);
    if (slots.length)
      groups.push({
        key,
        title,
        places: slots.map((slot) => ({
          slot: slot.slot,
          role: slot.label,
          personId: slot.personId,
        })),
      });
  };
  for (const line of lineup.lines) {
    if (line.slots.some((s) => isSkaterSlot(s.slot))) {
      groups.push({
        key: `line${line.number}`,
        title: `Line ${line.number}`,
        places: line.slots.map((s) => ({
          slot: s.slot,
          role: "",
          personId: s.personId,
        })),
      });
      continue;
    }
    const seats = SEATS[line.kind];
    if (!seats) continue;
    groups.push({
      key: `${line.kind}${line.number}`,
      title: `${line.kind === "line" ? "Line" : "Pair"} ${line.number}`,
      places: seats.map(([suffix, role]) => {
        const slot = line.slots.find((item) => item.slot.endsWith(suffix));
        return {
          slot:
            slot?.slot ??
            `${line.kind === "line" ? "L" : "P"}${line.number}${suffix}`,
          role,
          personId: slot?.personId ?? null,
        };
      }),
    });
  }
  rest("goal", "Goalies", "goal");
  rest("spare", "Spares", "spare");
  rest("unplaced", "Not placed", "unplaced");
  rest("scratch", SCRATCH, "scratch");
  return groups;
}
