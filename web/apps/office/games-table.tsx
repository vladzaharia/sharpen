import { Link } from "@tanstack/react-router";
import { TrafficCone } from "lucide-react";
import { Crest, DataTable } from "../../../packages/ui/src";
import {
  AWAY,
  lockerRoomName,
  NO_GOALIE,
  OPPONENT_FALLBACK,
} from "../../../src/copy";
import { daysAway, monthDay, shortDay } from "../../../src/core/game-clock";
import type { Search } from "../../router";
import { Styles } from "../../shell/styles";
import { calledOffKey, dayLabel, monthLabel } from "../../team/format";
import { gameSearch } from "../../team/schedule";
import { scopedSearch, useWorkspace } from "../../workspace";
import { dayCellCss, TimeCell } from "./day-cell";
import {
  crestOf,
  type GamesView,
  type ListedGame,
  type ListedTeam,
  marksOf,
  opponentCrest,
  resultOf,
} from "./games-list";
import { lacksGoalie } from "./short";

/** When a game still to be played stood before it moved. */
const wasAt = (game: ListedGame) =>
  game.status === "scheduled" ? game.previous_starts_at : null;

/** "Fri 8": its month stands over it. Where it was before, struck through. */
function GameDay({
  at,
  was,
  now,
  zone,
}: {
  at: number;
  was: number | null;
  now: number;
  zone: string;
}) {
  const away = daysAway(at, now, zone);
  const moved = was !== null && daysAway(was, now, zone) !== away;
  return (
    <span className="office-day-cell" data-moved={moved || undefined}>
      {moved && (
        <s>
          <span className="sr-only">Moved from </span>
          <b>
            {monthLabel(was, zone) === monthLabel(at, zone)
              ? shortDay(was, zone)
              : monthDay(was, null, zone)}
          </b>
        </s>
      )}
      <span>
        <b>
          {away === 0 ? "Today" : away === 1 ? "Tomorrow" : shortDay(at, zone)}
        </b>
      </span>
    </span>
  );
}

function Opponent({
  game,
  team,
  opponent,
  next,
  timeZone,
  filters,
}: {
  game: ListedGame;
  team?: ListedTeam;
  opponent?: ListedTeam;
  next: boolean;
  timeZone: string;
  filters: Search;
}) {
  const { guild } = useWorkspace();
  const practice = game.kind === "practice";
  const name = practice
    ? "Practice"
    : opponent?.name || game.opponent || OPPONENT_FALLBACK;
  const rink = game.rink.trim();
  const arena = rink.includes(", ")
    ? rink.slice(0, rink.lastIndexOf(", ") + 2)
    : "";
  return (
    <span className="office-games__who">
      {practice ? (
        <TrafficCone aria-hidden className="office-games__cone" />
      ) : (
        <Crest
          team={opponentCrest(opponent, name, game.opponentLogo)}
          size={32}
          decorative
        />
      )}
      <span>
        <Link
          className="office-games__name"
          to="/games/$gameId"
          params={{ gameId: game.id }}
          search={gameSearch(filters, guild)}
          resetScroll={false}
          tabIndex={-1}
          data-tour={next ? "office-next-game" : undefined}
        >
          <span>{name}</span>
          <span className="sr-only">
            {" "}
            {dayLabel(game.starts_at, Date.now() / 1000, timeZone)}
          </span>
        </Link>
        <small>
          {marksOf(game).map((mark) => (
            <b key={mark.word} data-tone={mark.tone}>
              {game.problem === "held" && mark.tone === "warning" ? (
                <Link
                  className="office-games__change"
                  to="/league"
                  search={scopedSearch({}, guild, { part: "review" })}
                  onClick={(event) => event.stopPropagation()}
                >
                  {mark.word}
                </Link>
              ) : (
                mark.word
              )}
            </b>
          ))}
          {lacksGoalie(game) && (
            <b className="office-games__short" data-tone="danger">
              {NO_GOALIE}
            </b>
          )}
          {!practice && game.home === 0 && (
            <span className="office-games__road">{AWAY}</span>
          )}
          {team && <span className="office-games__club">{team.name}</span>}
          {rink && (
            <span className="office-games__rink">
              {arena && <span className="office-games__arena">{arena}</span>}
              {rink.slice(arena.length)}
            </span>
          )}
        </small>
      </span>
    </span>
  );
}

export function GamesTable({
  data,
  games,
  now,
  upcoming,
  nextId,
  current,
  filters,
  oneTeam: chosen,
  onOpen,
}: {
  data: GamesView;
  games: readonly ListedGame[];
  now: number;
  upcoming: boolean;
  nextId?: string;
  current?: string;
  filters: Search;
  /** One team is chosen: its name on each row says nothing. */
  oneTeam: boolean;
  onOpen: (gameId: string) => void;
}) {
  const teams = new Map(data.teams.map((item) => [item.id, item]));
  const oneTeam = chosen || new Set(games.map((game) => game.team_id)).size < 2;
  // Who is coming has its columns only when the read knows it.
  const seats = upcoming && games.some((game) => game.seats);
  return (
    <div
      className="office-games__table"
      data-teams={!oneTeam || undefined}
      data-played={!upcoming || undefined}
      data-seats={seats || undefined}
    >
      <Styles href={dayCellCss} />
      <DataTable
        label="Games"
        fold
        columns={[
          { key: "day", label: "Day" },
          { key: "time", label: "Time" },
          ...(oneTeam ? [] : [{ key: "team", label: "Team" }]),
          { key: "opponent", label: "Opponent" },
          { key: "rink", label: "Rink" },
          ...(seats
            ? [
                { key: "skaters", label: "Skaters" },
                { key: "goalie", label: "Goalie" },
              ]
            : upcoming
              ? []
              : [{ key: "score", label: "Score", num: true }]),
        ]}
        onOpen={(id) => onOpen(String(id))}
        rows={games.map((game) => {
          const team = teams.get(game.team_id);
          const off = calledOffKey(game.status);
          const score = resultOf(game);
          const rival = game.opponent_team_id
            ? teams.get(game.opponent_team_id)
            : undefined;
          return {
            id: game.id,
            name: `${
              game.kind === "practice"
                ? "Practice"
                : rival?.name || game.opponent || OPPONENT_FALLBACK
            }, ${dayLabel(game.starts_at, Date.now() / 1000, data.timeZone)}`,
            group: monthLabel(game.starts_at, data.timeZone),
            className: off ? "office-games__off" : undefined,
            current: game.id === current,
            cells: [
              <GameDay
                key="day"
                at={game.starts_at}
                was={wasAt(game)}
                now={now}
                zone={data.timeZone}
              />,
              <TimeCell
                key="time"
                at={game.starts_at}
                was={wasAt(game)}
                zone={data.timeZone}
              />,
              ...(oneTeam
                ? []
                : [
                    <span key="team" className="office-games__team">
                      <Crest
                        team={crestOf(team, team?.name ?? "Team")}
                        size={24}
                        decorative
                      />
                      <span>{team?.name}</span>
                    </span>,
                  ]),
              <Opponent
                key="opponent"
                game={game}
                team={oneTeam ? undefined : team}
                opponent={rival}
                next={game.id === nextId}
                timeZone={data.timeZone}
                filters={filters}
              />,
              <span key="rink" className="office-games__place">
                <span>
                  {[game.rink.trim(), lockerRoomName(game.locker_room)]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </span>,
              ...(seats
                ? [
                    <span key="skaters" className="office-games__seats">
                      {!game.seats ? null : game.seats.skaters === null ? (
                        <span className="office-games__unasked">Not asked</span>
                      ) : game.seats.most === null ? (
                        game.seats.skaters
                      ) : (
                        `${game.seats.skaters} of ${game.seats.most}`
                      )}
                    </span>,
                    <span key="goalie" className="office-games__seats">
                      {game.seats?.goalies.join(", ") ||
                        (game.seats && game.seats.skaters !== null ? (
                          <b data-tone="danger">{NO_GOALIE}</b>
                        ) : null)}
                    </span>,
                  ]
                : upcoming
                  ? []
                  : [
                      <span key="score" className="office-games__score">
                        {off || game.kind === "practice"
                          ? null
                          : (score ?? <b data-tone="warning">No score</b>)}
                      </span>,
                    ]),
            ],
          };
        })}
      />
    </div>
  );
}
