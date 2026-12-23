import type { PlayerGames } from "../../apps/player/api";

export type LeaderStat = "goals" | "assists" | "points";
export type LeaderLine = NonNullable<PlayerGames["leaders"]>["points"][number];

const SHOWN = 5;

const called = ({ mine, name }: LeaderLine) => (mine ? "You" : name);

/** Who shares the lead, or nothing when it is one person's alone. */
export const tieWords = (tied: LeaderLine[]) => {
  if (tied.length < 2) return undefined;
  if (tied.length > 2) return `${tied.length} tied at`;
  const [first, second] = [...tied].sort(
    (a, b) => Number(!!b.mine) - Number(!!a.mine),
  );
  return first && second && `${called(first)} and ${called(second)} lead`;
};

/** Skaters by one stat, then by fewer games, then by name. The short list keeps my own row, wherever it stands. */
export function leaderRows(
  skaters: LeaderLine[],
  by: LeaderStat,
  all: boolean,
) {
  const sorted = [...skaters].sort(
    (a, b) =>
      b[by] - a[by] || a.games - b.games || a.name.localeCompare(b.name),
  );
  const top = sorted[0];
  const best = top?.[by] ?? 0;
  return {
    top,
    best,
    tied: best > 0 ? sorted.filter((line) => line[by] === best) : [],
    rows: all
      ? sorted
      : sorted.filter((line, index) => index < SHOWN || line.mine),
    more: sorted.length > SHOWN,
  };
}
