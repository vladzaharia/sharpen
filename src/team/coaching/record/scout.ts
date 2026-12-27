/**
 * What a scouting report reads of one side of a filmed game: figures of the whole team.
 * Nothing by player: the sums of a shift of one player are never read, nor a path or a
 * sweater number. A figure that rests on too little is not told.
 */
import { say } from "../../../../web/parts/season/figures";
import { counted, NOT_TOLD, SCOUT_FIGURES } from "../../../copy";
import { middle } from "./figures";
import type { Clock, Tally } from "./form";
import list from "./stats.json" with { type: "json" };

export type ScoutRow = {
  id: keyof typeof SCOUT_FIGURES;
  name: string;
  value: string;
  /** How much of the game it rests on. */
  rests: string;
};
/** Parts of one record, the tally as the job sent it: both sides, side a as shift 0. */
export type ScoutGame = { tally: Tally; clock: Clock | null };

/** Of play, in how much four of the side or more are seen, or nothing is told of it. */
const SIDE_SEEN = 0.25;
const SHAPE_SEEN = { spread: 0.1, length: 0.1, width: 0.1, gap: 0.05 };
const FACEOFFS = 6;

const stat = (id: string) => list.stats.find((one) => one.id === id);
const least = (id: string) => stat(id)?.least ?? Number.POSITIVE_INFINITY;
const add = (values: number[]) => values.reduce((a, b) => a + b, 0);
const ofPlay = (share: number) => `${say("share", share)} of play`;

function row(
  id: ScoutRow["id"],
  value: string | false,
  rests: string,
): ScoutRow {
  return { id, name: SCOUT_FIGURES[id], value: value || NOT_TOLD, rests };
}

/** The team rows of the tally: shift length, shape and who was set at the faceoffs. */
function counts(tally: Tally, side: "a" | "b"): ScoutRow[] {
  const team = side === "a" ? 0 : -1;
  const sum = (key: string) => {
    const at = tally.keys.indexOf(key);
    const rows = tally.rows.filter((r) => r[0] === team && r[2] === at);
    return {
      top: add(rows.map((r) => r[3])),
      bottom: add(rows.map((r) => r[4])),
    };
  };
  const bins = (key: string) => {
    const at = tally.keys.indexOf(key);
    const rows = tally.bins.filter((r) => r[0] === team && r[2] === at);
    return Array.from({ length: 16 }, (_, i) =>
      add(rows.map((r) => r[3][i] ?? 0)),
    );
  };
  const play = sum("play");
  const seen = play.bottom > 0 && play.top >= SIDE_SEEN * play.bottom;
  const share = (n: number) => (play.bottom ? n / play.bottom : 0);

  const shifts = bins("shift");
  const n = add(shifts);
  const shape = (id: keyof typeof SHAPE_SEEN, of: string) => {
    const counts = bins(id);
    const moments = add(counts);
    return row(
      id,
      seen &&
        moments >= least(of) &&
        share(moments) >= SHAPE_SEEN[id] &&
        say("feet", middle(counts, stat(of)?.steps ?? [])),
      ofPlay(share(moments)),
    );
  };
  const ready = sum("ready");
  return [
    row(
      "shift",
      seen &&
        n >= least("team_shift") &&
        say("seconds", middle(shifts, stat("team_shift")?.steps ?? [])),
      counted(n, "shift"),
    ),
    shape("spread", "spread"),
    shape("length", "long_wide"),
    shape("width", "long_wide"),
    shape("gap", "lines"),
    row(
      "ready",
      seen &&
        ready.bottom >= least("ready") &&
        say("share", ready.top / ready.bottom),
      `${counted(ready.bottom, "skater")} at faceoffs`,
    ),
  ];
}

/**
 * Where the faceoffs are, as the side sees the rink, in periods whose ends are known. A
 * share: the camera misses some, so a count of them is not the game's.
 */
function faceoffs(clock: Clock | null, side: "a" | "b"): ScoutRow[] {
  const zones = [0, 0, 0];
  for (const { to, dot } of clock?.stops ?? []) {
    // The period of the drop, the moment after the wait, as the tally takes it.
    const left = clock?.periods.find(
      (p) => to >= p.from - 1 && to < p.to,
    )?.left;
    if (dot === null || !left) continue;
    // Dots go from left to right: two at each end.
    const zone = dot < 2 ? 0 : dot > 6 ? 2 : 1;
    const at = left === side ? zone : 2 - zone;
    zones[at] = (zones[at] ?? 0) + 1;
  }
  const n = add(zones);
  return (["faceoffsOwn", "faceoffsNeutral", "faceoffsAttack"] as const).map(
    (id, i) =>
      row(
        id,
        n >= FACEOFFS && say("share", (zones[i] ?? 0) / n),
        counted(n, "faceoff"),
      ),
  );
}

export const scout = (game: ScoutGame, side: "a" | "b"): ScoutRow[] => [
  ...counts(game.tally, side),
  ...faceoffs(game.clock, side),
];
