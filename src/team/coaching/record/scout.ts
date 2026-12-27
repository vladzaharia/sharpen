/**
 * What a scouting report reads of one side of a filmed game: figures of the whole team.
 * Nothing by player: the sums of a shift of one player are never read, nor a path or a
 * sweater number. A figure that rests on too little is not told.
 */
import type { SCOUT_FIGURES } from "../../../copy";
import { middle } from "./figures";
import { type Clock, MINUTE, type Tally } from "./form";
import list from "./stats.json" with { type: "json" };

export type Figure = {
  id: keyof typeof SCOUT_FIGURES;
  /** Seconds, feet, or for faceoffs the shares at their end, neutral and our end. */
  value: number | [number, number, number];
  /** How many minutes of film it rests on. */
  minutes: number;
};
/** One opponent as a Captain's page gets it. */
export type TeamSkating = { id: string } & (
  | { state: "no_film" | "sides" }
  | {
      state: "figures";
      name: string;
      game: { at: number; vs: string };
      theirs: Figure[];
      ours?: Figure[];
    }
);
/** Parts of one record, the tally as the job sent it: both sides, side a as shift 0. */
export type ScoutRecord = { tally: Tally; clock: Clock | null };
/** One game and the side in it that is counted. `row`: that team's shift in the tally. */
export type SideOf = ScoutRecord & { side: "a" | "b"; row?: 0 | -1 };

/** Of play, in how much four of the side or more are seen, or nothing is told of it. */
const SIDE_SEEN = 0.25;
const SHAPE_SEEN = { length: 0.1, width: 0.1, gap: 0.05 };
const FACEOFFS = 6;

const stat = (id: string) => list.stats.find((one) => one.id === id);
const least = (id: string) => stat(id)?.least ?? Number.POSITIVE_INFINITY;
const add = (values: number[]) => values.reduce((a, b) => a + b, 0);
const minutesOf = (moments: number) => Math.round(moments / MINUTE);
const teamRow = ({ side, row }: SideOf) => row ?? (side === "a" ? 0 : -1);

/** The team rows of the tallies: shift length and shape. */
function counts(games: SideOf[]): Figure[] {
  const rowsOf = <R extends [number, number, number, ...unknown[]]>(
    game: SideOf,
    rows: R[],
    key: string,
  ) => {
    const at = game.tally.keys.indexOf(key);
    return rows.filter((r) => r[0] === teamRow(game) && r[2] === at);
  };
  const play = games.flatMap((g) => rowsOf(g, g.tally.rows, "play"));
  const told = add(play.map((r) => r[3]));
  const all = add(play.map((r) => r[4]));
  if (!all || told < SIDE_SEEN * all) return [];
  const bins = (key: string) => {
    const rows = games.flatMap((g) => rowsOf(g, g.tally.bins, key));
    return Array.from({ length: 16 }, (_, i) =>
      add(rows.map((r) => r[3][i] ?? 0)),
    );
  };
  const out: Figure[] = [];
  const shifts = bins("shift");
  if (add(shifts) >= least("team_shift"))
    out.push({
      id: "shift",
      value: Math.round(middle(shifts, stat("team_shift")?.steps ?? [])),
      minutes: minutesOf(told),
    });
  for (const [id, of] of [
    ["gap", "lines"],
    ["length", "long_wide"],
    ["width", "long_wide"],
  ] as const) {
    const counts = bins(id);
    const moments = add(counts);
    if (moments >= least(of) && moments >= SHAPE_SEEN[id] * all)
      out.push({
        id,
        value: Math.round(middle(counts, stat(of)?.steps ?? [])),
        minutes: minutesOf(moments),
      });
  }
  return out;
}

/**
 * Where the faceoffs are, from the reader's side, in periods whose ends are known. A
 * share: the camera misses some, so a count of them is not the game's. For our own team
 * the reader is that side; for an opponent the reader plays against it.
 */
function faceoffs(games: SideOf[], ours: boolean): Figure[] {
  // At the side's own end, neutral, at the other end.
  const zones: [number, number, number] = [0, 0, 0];
  let moments = 0;
  for (const { clock, side, tally, row } of games) {
    let counted = false;
    for (const { to, dot } of clock?.stops ?? []) {
      // The period of the drop, the moment after the wait, as the tally takes it.
      const left = clock?.periods.find(
        (p) => to >= p.from - 1 && to < p.to,
      )?.left;
      if (dot === null || !left) continue;
      // Dots go from left to right: two at each end.
      const zone = dot < 2 ? 0 : dot > 6 ? 2 : 1;
      zones[(left === side ? zone : 2 - zone) as 0 | 1 | 2]++;
      counted = true;
    }
    if (!counted) continue;
    const at = tally.keys.indexOf("play");
    const team = teamRow({ clock, side, tally, row });
    moments += add(
      tally.rows.filter((r) => r[0] === team && r[2] === at).map((r) => r[4]),
    );
  }
  const n = add(zones);
  if (n < FACEOFFS) return [];
  const [own, neutral, other] = zones.map(
    (z) => Math.round((100 * z) / n) / 100,
  ) as [number, number, number];
  return [
    {
      id: "faceoffs",
      value: ours ? [other, neutral, own] : [own, neutral, other],
      minutes: minutesOf(moments),
    },
  ];
}

/** The figures of a whole team over these games. One that rests on too little is left out. */
export const scout = (games: SideOf[], ours = false): Figure[] => [
  ...counts(games),
  ...faceoffs(games, ours),
];
