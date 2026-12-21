import { ChevronRight } from "lucide-react";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { Crest } from "../../brand";
import { GameFigures, skaterLine } from "../../brand/game-figures";
import type { PlayerMe, PlayerProfile, PlayerTeam, StatsLine } from "./api";
import { GameDetailsLink, gamePlaceLink } from "./game-link";
import { dateShort, plural } from "./shared";

type Person = PlayerMe | PlayerProfile;

const total = (lines: StatsLine[]): StatsLine => {
  const sum = (pick: (line: StatsLine) => number) =>
    lines.reduce((all, line) => all + pick(line), 0);
  const saves = sum((line) => line.saves);
  const shotsAgainst = sum((line) => line.shotsAgainst);
  return {
    games: sum((line) => line.games),
    goals: sum((line) => line.goals),
    assists: sum((line) => line.assists),
    points: sum((line) => line.points),
    goalieGames: sum((line) => line.goalieGames),
    saves,
    shotsAgainst,
    goalsAgainst: sum((line) => line.goalsAgainst),
    savePct:
      lines.length === 1
        ? (lines[0]?.savePct ?? null)
        : shotsAgainst
          ? (saves / shotsAgainst).toFixed(3).replace(/^0/, "")
          : null,
    shutouts: sum((line) => line.shutouts),
  };
};

export const played = (line: StatsLine) =>
  line.games > 0 || line.goalieGames > 0;
const inGoal = (person: Person, line: StatsLine) =>
  person.kind === "goalie" ||
  (person.kind === null &&
    line.goalieGames > 0 &&
    line.goalieGames >= line.games);

export const compact = (person: Person, line: StatsLine) =>
  inGoal(person, line)
    ? `${line.goalieGames} in goal · ${line.savePct ?? "–"} · ${plural(line.shutouts, "shutout")}`
    : `${plural(line.games, "game")} · ${plural(line.goals, "goal")} · ${plural(line.assists, "assist")} · ${plural(line.points, "point")}`;

export function statsFor(person: Person, team?: PlayerTeam) {
  if (!person.personId) return null;
  const lines = person.stats
    .filter((entry) => !team || entry.teamId === team.id)
    .map((entry) => entry.line)
    .filter(played);
  return lines.length ? total(lines) : null;
}

export function Stats({ person, line }: { person: Person; line: StatsLine }) {
  return (
    <GameFigures
      items={
        inGoal(person, line)
          ? [
              {
                label:
                  line.goalieGames === 1 ? "Game in goal" : "Games in goal",
                value: line.goalieGames,
              },
              { label: "Save %", value: line.savePct ?? "–" },
              {
                label: line.shutouts === 1 ? "Shutout" : "Shutouts",
                value: line.shutouts,
              },
            ]
          : [
              { label: line.games === 1 ? "Game" : "Games", value: line.games },
              ...skaterLine(line.goals, line.assists, line.points),
            ]
      }
    />
  );
}

export function LastGames({
  games,
  clubs,
  zone = DEFAULT_TIMEZONE,
  origin,
}: {
  games: Person["lastGames"];
  clubs: PlayerTeam[];
  zone?: string;
  origin: "profile" | "home";
}) {
  if (!games.length) return null;
  const title = origin === "home" ? "Recent games" : "Last games";
  return (
    <section
      className={
        origin === "home" ? "profile-panel" : "profile-games profile-panel"
      }
    >
      <h2>{title}</h2>
      <ol className="profile-list" aria-label={title}>
        {games.map((game) => {
          const club =
            clubs.length > 1
              ? clubs.find((team) => team.id === game.teamId)
              : null;
          return (
            <li key={game.gameId}>
              <GameDetailsLink
                className="profile-last"
                origin={origin}
                gameId={game.gameId}
              >
                <Crest
                  team={{
                    name: game.opponent,
                    logoUrl: game.opponentLogo,
                    colour: game.opponentColor,
                  }}
                  size={32}
                  decorative
                />
                <span className="profile-last__vs">
                  <b>{game.opponent}</b>
                  <span>
                    {club && `${club.name} · `}
                    <time
                      dateTime={new Date(game.startsAt * 1000).toISOString()}
                    >
                      {dateShort(game.startsAt, zone)}
                    </time>
                  </span>
                </span>
                <span className="profile-last__score">
                  {game.score && <b>{game.score}</b>}
                  <span>
                    {game.goalie
                      ? plural(game.saves, "save")
                      : game.points
                        ? plural(game.points, "point")
                        : "No points"}
                  </span>
                </span>
                <ChevronRight aria-hidden size={18} />
              </GameDetailsLink>
              {gamePlaceLink({ id: game.gameId, rink: game.rink }, origin)}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
