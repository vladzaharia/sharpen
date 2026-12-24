import { Crest } from "../../../packages/ui/src";
import { wearOf } from "../../../packages/ui/src/wear";
import { bestAt, type SeasonGame } from "../../parts/season/log";
import { outcomeOf, recordOf } from "../calendar/record";
import type { StatsLine } from "./api";
import { GameDetailsLink } from "./game-link";
import { monthDay, plural } from "./shared";

const zero = (value: number) => (value ? undefined : true);

function scoreOf({ row, score }: SeasonGame) {
  const digits = score?.replace(/^\S+ /, "");
  if (!digits) return null;
  const outcome = row && outcomeOf(row);
  const letter = { won: "W", lost: "L", overtime: "OTL", tied: "T" };
  return `${outcome ? `${letter[outcome]} ` : ""}${digits}`;
}

/** The back of the card: every game I was in, the newest first. */
export function SeasonBack({
  games,
  line,
  goalie,
}: {
  games: SeasonGame[];
  line: StatsLine;
  goalie: boolean;
}) {
  const best = games[bestAt(games)];
  const rows = games.flatMap(({ row }) => (row ? [row] : []));
  const columns = goalie
    ? ([
        ["SV", "Saves", "saves"],
        ["GA", "Goals against", "goalsAgainst"],
      ] as const)
    : ([
        ["G", "Goals", "goals"],
        ["A", "Assists", "assists"],
        ["P", "Points", "points"],
      ] as const);
  return (
    <table className="stride-season__card-log">
      <caption className="sr-only">Game by game</caption>
      <thead>
        <tr>
          <th scope="col">Game</th>
          <th scope="col">Score</th>
          {columns.map(([short, long]) => (
            <th scope="col" key={short}>
              <abbr title={long}>{short}</abbr>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {games.toReversed().map((game) => (
          <tr
            key={game.id}
            data-wear={wearOf(game.id)}
            data-best={game === best || undefined}
            data-lost={/^Lost/.test(game.score ?? "") || undefined}
          >
            <th scope="row">
              <GameDetailsLink origin="profile" gameId={game.id}>
                <Crest team={game.opponent} size={26} decorative />
                <span>{game.opponent.name}</span>
                <small>{monthDay(game.startsAt, game.zone)}</small>
              </GameDetailsLink>
            </th>
            <td>{scoreOf(game)}</td>
            {columns.map(([short, , key]) => (
              <td key={short} data-zero={zero(game[key])}>
                <b>{game[key]}</b>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">
            {plural(goalie ? line.goalieGames : line.games, "game")}
          </th>
          <td>{recordOf(rows)?.digits}</td>
          {columns.map(([short, , key]) => (
            <td key={short}>{line[key]}</td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}
