import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { CalendarOff, CalendarX2, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Failure,
  Group,
  Menu,
  MenuItem,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { ApiError } from "../../client";
import { playerPaths } from "../../routes";
import { DetailsPlace } from "../../shell/place";
import { Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { useCurrentPage } from "../../use-current-page";
import { scopedSearch, useWorkspace } from "../../workspace";
import { recordOf } from "../calendar/record";
import { ComingGames, ResultList, SeasonRecord } from "../calendar/results";
import styles from "../calendar/results.css?url";
import strips from "../calendar/schedule.css?url";
import { type GamesParams, gamesQuery } from "./api";
import { PlayerPage } from "./app";
import { gamesParams, gamesSearch, keptResults } from "./game-search";
import { Leaders } from "./games-leaders";
import { Upcoming } from "./games-upcoming";
import { firstRead } from "./next/opening";
import { teamPaint } from "./next/words";
import { NoGames } from "./no-games";
import { ALL_TEAMS } from "./preferred-team";
import { useOpenView } from "./season-frame";
import { SeasonSwitch, VIEWS } from "./season-switch";
import { clubSearch, GameClock, PlayerLoading, plural } from "./shared";
import { SkipGames } from "./skip-games";

const ALL = ALL_TEAMS.id;

export function GamesPage() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  const params = gamesParams(search);
  const { segment, team, season } = params;
  const open = useOpenView(team);
  const [skipping, setSkipping] = useState(false);
  const select = (selection: GamesParams, replace = false) => {
    if (
      selection.segment === segment &&
      selection.team === team &&
      selection.season === season
    )
      return;
    void navigate({
      to: playerPaths.games,
      search: scopedSearch(search, guild, gamesSearch(selection)),
      replace,
      resetScroll: false,
    });
  };
  // A segment, team or season has its own list: nothing carries over while it loads.
  const games = useQuery(gamesQuery(guild, params));
  const data = games.data;
  // Beside the results stand the games to come, so both are read.
  const results = segment === "results";
  const coming = useQuery({
    ...gamesQuery(guild, { segment: "upcoming", ...(team && { team }) }),
    enabled: results,
  });
  // The games to come decide how wide the results stand: both are drawn together.
  const ahead = results && firstRead(coming);
  // The team list outlives a load, so the control bar keeps its shape.
  const known = useRef<typeof data>(undefined);
  if (known.current && known.current.guildId !== guild)
    known.current = undefined;
  if (data && !ahead) known.current = data;
  const teams = (data ?? known.current)?.teams ?? [];
  const leaders = segment === "leaders";
  const seasons = segment === "upcoming" ? [] : (known.current?.seasons ?? []);
  const pickedSeason =
    season ?? (leaders ? (data?.season ?? seasons[0]?.id) : null) ?? ALL;
  // Old bookmarks can outlive a membership or a season. Recover once from
  // a rejected filter. The next read remains scoped to the current viewer.
  const missingTeam =
    team &&
    ((games.error instanceof ApiError && games.error.status === 400) ||
      (data && !teams.some((entry) => entry.id === team)));
  // The season list is taken from this read only once the results are drawn.
  const missingSeason =
    data && !ahead && season && !seasons.some((entry) => entry.id === season);
  useEffect(() => {
    if ((!missingTeam && !missingSeason) || !isCurrent()) return;
    void navigate({
      to: playerPaths.games,
      replace: true,
      search: (current) =>
        scopedSearch(
          current,
          guild,
          gamesSearch({ segment, team: missingTeam ? undefined : team }),
        ),
    });
  }, [missingTeam, missingSeason, isCurrent, navigate, guild, segment, team]);
  // A team that left the list (or a new server) falls back to all.
  const picked = team && teams.some((entry) => entry.id === team) ? team : ALL;
  const selected =
    teams.find((entry) => entry.id === picked) ??
    (leaders
      ? (teams.find((entry) => entry.id === data?.leaders?.teamId) ?? teams[0])
      : undefined);
  const shown = results
    ? keptResults(
        ahead ? undefined : data,
        known.current,
        ahead || games.isPending,
      )
    : null;
  const club =
    picked === ALL
      ? teams.length === 1
        ? teams[0]?.name
        : "All teams"
      : selected?.name;
  const color =
    teams.length === 1 || picked !== ALL
      ? shown?.games.find((game) => !game.guest)?.teamColor
      : undefined;
  const skip = (segment === "upcoming" ? data : coming.data)?.skip ?? [];
  const away = skip.filter((game) => game.away).length;
  const seasonNames = [
    ...(leaders ? [] : [{ id: ALL, name: "All seasons" }]),
    ...seasons,
  ];
  // The results take their team's color: before they are in, the page has none.
  const field = results
    ? shown || games.isError
      ? teamField(color)
      : undefined
    : leaders
      ? "snow"
      : "black";
  useTop(field ?? null);
  if (
    data &&
    !games.isError &&
    !teams.length &&
    !data.games.length &&
    !data.leaders
  )
    return (
      <PlayerPage title="Games" sign="games">
        <NoGames teams={teams} />
      </PlayerPage>
    );
  const waiting = games.isPending || ahead || missingTeam || missingSeason;
  // With no game played and none ahead the page has said it: no second panel repeats it.
  const beside =
    results &&
    (coming.isError ||
      (!!coming.data &&
        (coming.data.games.length > 0 || !!shown?.games.length)));
  return (
    <PlayerPage
      title={VIEWS.find(({ value }) => value === segment)?.label ?? ""}
      kind="bare"
      paint={field}
      team={selected}
      teamPicker={
        teams.length
          ? {
              current: selected ?? (teams.length === 1 ? teams[0] : ALL_TEAMS),
              choices:
                leaders || teams.length === 1 ? teams : [ALL_TEAMS, ...teams],
              select: (next) =>
                select(
                  { segment, team: next === ALL ? undefined : next },
                  true,
                ),
            }
          : undefined
      }
      teamLoading={games.isLoading && !known.current}
    >
      <Styles href={strips} />
      <Styles href={styles} />
      <div className="calendar-results">
        <div
          className="calendar-results__hero"
          data-record={results || undefined}
          data-leaders={leaders || undefined}
          data-alone={(!leaders && !beside) || undefined}
          {...(field && paintProps(field))}
          data-dress={
            results && shown && !recordOf(shown.games) ? "" : undefined
          }
        >
          <SeasonSwitch
            label="Games"
            view={segment}
            onChange={(next) =>
              next === "me" || next === "team"
                ? open(next)
                : select({ ...params, segment: next })
            }
            line={
              <>
                {leaders && seasons.length === 1 && (
                  <p className="calendar-results__season">
                    <span className="sr-only">Season, </span>
                    {seasons[0]?.name}
                  </p>
                )}
                {seasons.length > (leaders ? 1 : 0) && (
                  <Menu
                    label="Season"
                    align="start"
                    trigger={
                      <button
                        type="button"
                        className="calendar-results__season"
                      >
                        <span className="sr-only">Season, </span>
                        {
                          seasonNames.find(({ id }) => id === pickedSeason)
                            ?.name
                        }
                        <ChevronDown aria-hidden />
                      </button>
                    }
                  >
                    {seasonNames.map(({ id, name }) => (
                      <MenuItem
                        key={id}
                        onClick={() =>
                          select({
                            ...params,
                            season: id === ALL ? undefined : id,
                          })
                        }
                      >
                        {name}
                      </MenuItem>
                    ))}
                  </Menu>
                )}
                {segment === "upcoming" && !!data?.games.length && (
                  <p className="calendar-results__season">
                    {plural(data.games.length, "game")}
                  </p>
                )}
              </>
            }
            action={
              segment === "upcoming" &&
              skip.length > 0 && (
                <button type="button" onClick={() => setSkipping(true)}>
                  <CalendarOff aria-hidden /> Skip games
                </button>
              )
            }
          />
          {results && games.isError && (
            <div className="calendar-results__failed">
              <Failure error={games.error} retry={() => void games.refetch()} />
            </div>
          )}
          {results && shown && (
            <div
              className="calendar-results__kept"
              data-waiting={waiting || undefined}
            >
              <SeasonRecord games={shown.games} team={club ?? "All teams"} />
              {!shown.games.length && (
                <Link
                  className={`calendar-results__action ${buttonClass({ variant: "primary" })}`}
                  to={playerPaths.schedule}
                  search={clubSearch(guild)}
                >
                  Calendar
                </Link>
              )}
            </div>
          )}
        </div>
        {results ? (
          shown ? (
            shown.games.length > 0 && (
              <div
                className="calendar-results__list calendar-results__kept"
                data-waiting={waiting || undefined}
                aria-busy={waiting || undefined}
                inert={waiting || undefined}
              >
                <ResultList games={shown.games} teams={club === "All teams"} />
              </div>
            )
          ) : (
            waiting && (
              <div className="calendar-results__list">
                <PlayerLoading hero={false} />
              </div>
            )
          )
        ) : leaders ? (
          <Leaders
            data={waiting || games.isError ? undefined : games.data}
            failed={
              !waiting &&
              games.isError && (
                <Failure
                  error={games.error}
                  retry={() => void games.refetch()}
                />
              )
            }
          />
        ) : (
          <div className="calendar-results__list player-games">
            {waiting ? (
              <PlayerLoading hero={false} />
            ) : games.isError ? (
              <Failure error={games.error} retry={() => void games.refetch()} />
            ) : (
              <GameClock value={games.data.serverClock}>
                <Upcoming data={games.data} />
              </GameClock>
            )}
          </div>
        )}
        <DetailsPlace />
      </div>
      {beside && (
        <Touches of="results" title="Next" paint="black" waiting={!!waiting}>
          {coming.data ? (
            <ComingGames
              games={coming.data.games}
              now={coming.data.now}
              guild={guild}
              action={
                <Link
                  className={buttonClass({})}
                  to={playerPaths.schedule}
                  search={clubSearch(guild)}
                >
                  Calendar
                </Link>
              }
            >
              {skip.length > 0 && (
                <Group name="Away" fact={away ? plural(away, "game") : "None"}>
                  <Button wide onClick={() => setSkipping(true)}>
                    <CalendarX2 aria-hidden />
                    Skip games
                  </Button>
                </Group>
              )}
            </ComingGames>
          ) : (
            <Failure error={coming.error} retry={() => void coming.refetch()} />
          )}
        </Touches>
      )}
      {skipping && skip.length > 0 && !leaders ? (
        <SkipGames
          games={skip}
          rows={(segment === "upcoming" ? data : coming.data)?.games ?? []}
          teams={data?.teams ?? []}
          team={picked}
          onClose={() => setSkipping(false)}
        />
      ) : null}
    </PlayerPage>
  );
}

/** The dark companion of a team's color. Several teams share none. */
const teamField = (color?: string): Paint => {
  const paint = teamPaint(color);
  return typeof paint === "object" ? { ...paint, deep: true } : paint;
};
