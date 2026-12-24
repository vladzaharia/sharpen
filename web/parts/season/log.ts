import type {
  PlayerGameRow,
  PlayerMe,
  PlayerProfile,
  StatsLine,
} from "../../apps/player/api";
import { scoreOf } from "../../apps/player/next/words";

type LastGame = PlayerProfile["lastGames"][number];
type SeasonLine = PlayerMe["stats"][number];

/** One game a player was in, the same from either read. */
export type SeasonGame = {
  id: string;
  teamId: string;
  startsAt: number;
  zone: string;
  opponent: { name: string; logoUrl: string | null; colour?: string };
  goalie: boolean;
  goals: number;
  assists: number;
  points: number;
  saves: number;
  goalsAgainst: number;
  /** "Won 4–2", or null while there is no score. */
  score: string | null;
  mvp: boolean;
  /** Read with the results. The last games of a person come without it. */
  row?: PlayerGameRow;
};

export const inGoal = (
  kind: PlayerMe["kind"],
  line: Pick<StatsLine, "games" | "goalieGames">,
) =>
  kind === "goalie" ||
  (kind === null && line.goalieGames > 0 && line.goalieGames >= line.games);

export const hasPlayed = (line: Pick<StatsLine, "games" | "goalieGames">) =>
  line.games > 0 || line.goalieGames > 0;

/** Several teams in one line. The save percentage counts again from the shots. */
export function totalOf<Line extends StatsLine>(lines: Line[]): StatsLine {
  const sum = (key: Exclude<keyof StatsLine, "savePct">) =>
    lines.reduce((all, line) => all + line[key], 0);
  const saves = sum("saves");
  const shotsAgainst = sum("shotsAgainst");
  return {
    games: sum("games"),
    goals: sum("goals"),
    assists: sum("assists"),
    points: sum("points"),
    goalieGames: sum("goalieGames"),
    saves,
    shotsAgainst,
    goalsAgainst: sum("goalsAgainst"),
    savePct:
      lines.length === 1
        ? (lines[0]?.savePct ?? null)
        : percentOf(saves, shotsAgainst),
    shutouts: sum("shutouts"),
  };
}
const percentOf = (saves: number, shots: number) =>
  shots ? (saves / shots).toFixed(3).replace(/^0/, "") : null;

/** The season of one team, or of all. Null before the first game. */
export function lineOf(stats: PlayerProfile["stats"], teamId?: string) {
  const lines = stats
    .filter((entry) => !teamId || entry.teamId === teamId)
    .map(({ line }) => line)
    .filter(hasPlayed);
  return lines.length ? totalOf(lines) : null;
}

/** What the card says in one figure. */
export function figureOf(line: StatsLine, goalie: boolean) {
  if (goalie)
    return line.savePct
      ? { number: line.savePct, of: "save %" }
      : { number: String(line.saves), of: line.saves === 1 ? "save" : "saves" };
  return {
    number: String(line.points),
    of: line.points === 1 ? "point" : "points",
  };
}

function scoreWords(row: PlayerGameRow) {
  const score = scoreOf(row);
  if (!score) return null;
  const { home, away } = score;
  const word = home === away ? "Tied" : home > away ? "Won" : "Lost";
  return `${word} ${home}–${away}`;
}

/** The games I was in, oldest first. */
export const gamesOf = (
  rows: PlayerGameRow[],
  personId?: string | null,
): SeasonGame[] =>
  rows
    .flatMap((row) =>
      row.myLine
        ? [
            {
              id: row.id,
              teamId: row.teamId,
              startsAt: row.startsAt,
              zone: row.timeZone,
              opponent: {
                name: row.opponent,
                logoUrl: row.opponentTeamLogo ?? row.opponentLogo,
                colour: row.opponentColor ?? undefined,
              },
              goalie: row.myLine.goalie,
              goals: row.myLine.goals,
              assists: row.myLine.assists,
              points: row.myLine.points,
              saves: row.myLine.saves,
              goalsAgainst: row.myLine.goalsAgainst,
              score: scoreWords(row),
              mvp: !!personId && row.result?.mvpPersonId === personId,
              row,
            },
          ]
        : [],
    )
    .sort((a, b) => a.startsAt - b.startsAt);

/** The last games of a person, oldest first. */
export const lastGamesOf = (games: LastGame[], zone: string): SeasonGame[] =>
  games
    .map((game) => ({
      id: game.gameId,
      teamId: game.teamId,
      startsAt: game.startsAt,
      zone,
      opponent: {
        name: game.opponent,
        logoUrl: game.opponentLogo ?? null,
        colour: game.opponentColor ?? undefined,
      },
      goalie: game.goalie,
      goals: game.goals,
      assists: game.assists,
      points: game.points,
      saves: game.saves,
      goalsAgainst: game.goalsAgainst,
      score: game.score ?? null,
      mvp: false,
    }))
    .sort((a, b) => a.startsAt - b.startsAt);

/** The results do not say where this season began. Each team's line says how
 * many of the newest games belong to it. */
export function thisSeason(games: SeasonGame[], stats: SeasonLine[]) {
  const left = new Map(
    stats.map(({ teamId, line }) => [teamId, line.games + line.goalieGames]),
  );
  return games
    .toReversed()
    .filter(({ teamId }) => {
      const count = left.get(teamId) ?? 0;
      left.set(teamId, count - 1);
      return count > 0;
    })
    .toReversed();
}

/** A season nobody has added up yet. Shots are only known through goals and saves. */
export const lineFrom = (games: SeasonGame[]): StatsLine | null =>
  games.length
    ? totalOf(
        games.map((game) => {
          const shotsAgainst = game.goalie ? game.saves + game.goalsAgainst : 0;
          return {
            games: game.goalie ? 0 : 1,
            goalieGames: game.goalie ? 1 : 0,
            goals: game.goals,
            assists: game.assists,
            points: game.points,
            saves: game.saves,
            shotsAgainst,
            goalsAgainst: game.goalsAgainst,
            savePct: percentOf(game.saves, shotsAgainst),
            shutouts:
              game.goalie && !game.goalsAgainst && game.saves > 0 ? 1 : 0,
          };
        }),
      )
    : null;

/** The night to remember: most points, the later of two alike. In goal, most saves. */
export function bestAt(games: SeasonGame[]) {
  const worth = (game: SeasonGame) =>
    (game.goalie ? game.saves : game.points) + (game.mvp ? 0.5 : 0);
  let best = -1;
  games.forEach((game, index) => {
    const held = games[best];
    if (!held || worth(game) >= worth(held)) best = index;
  });
  return best;
}

/** Games in a row with a point, up to the last one. Two are no streak.
 * `played` is how many there were, where `games` are only the latest. */
export function streakOf(games: SeasonGame[], played = games.length) {
  const end = games.toReversed().findIndex((game) => game.points === 0);
  const count = end < 0 ? games.length : end;
  if (count < 3 || games.some(({ goalie }) => goalie)) return null;
  return {
    count,
    words:
      count === games.length && played <= count
        ? "Points in every game"
        : `${count} straight`,
  };
}

/** What the tallest bar stands for. A goalie's saves are drawn to the same scale. */
export function barsOf(games: SeasonGame[], goalie: boolean) {
  if (goalie) {
    const most = Math.max(1, ...games.map(({ saves }) => saves));
    return {
      max: 1,
      bars: games.map(({ saves }) => ({ goals: saves / most, assists: 0 })),
    };
  }
  return {
    max: Math.max(2, ...games.map(({ points }) => points)),
    bars: games.map(({ goals, assists }) => ({ goals, assists })),
  };
}

/** What I am asked to keep, over every team, or null while there is nothing. */
export function keptOf(stats: SeasonLine[]) {
  const sum = (pick: (entry: SeasonLine) => number) =>
    stats.reduce((all, entry) => all + pick(entry), 0);
  const kept = {
    answered: sum(({ reliability }) => reliability.answered),
    of: sum(({ reliability }) => reliability.of),
    noShows: sum(({ reliability }) => reliability.noShows),
    played: sum(({ reliability }) => reliability.played),
    pim: sum(({ line }) => line.pim),
  };
  return Object.values(kept).some(Boolean) ? kept : null;
}
