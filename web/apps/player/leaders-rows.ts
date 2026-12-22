import type { PlayerGames } from "./api";

export type LeaderStat = "goals" | "assists" | "points";
export type LeaderLine = NonNullable<PlayerGames["leaders"]>["points"][number];

const SHOWN = 5;

/** Skaters by one stat. The short list keeps my own row, wherever it stands. */
export function leaderRows(
  skaters: LeaderLine[],
  by: LeaderStat,
  all: boolean,
) {
  const sorted = [...skaters].sort(
    (a, b) =>
      b[by] - a[by] ||
      b.points - a.points ||
      b.goals - a.goals ||
      a.games - b.games ||
      a.name.localeCompare(b.name),
  );
  const top = sorted[0];
  return {
    top,
    best: top?.[by] ?? 0,
    rows: all
      ? sorted
      : sorted.filter((line, index) => index < SHOWN || line.mine),
    more: sorted.length > SHOWN,
  };
}
