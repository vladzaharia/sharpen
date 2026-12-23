import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { CalendarX2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Failure, Group } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { ApiError } from "../../client";
import { Leaders } from "../../parts/season/leaders";
import {
  ComingGames,
  ResultList,
  SeasonRecord,
  teamField,
} from "../../parts/season/results";
import { SeasonPick } from "../../parts/season/top";
import { playerPaths } from "../../routes";
import { DetailsPlace } from "../../shell/place";
import { Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { useCurrentPage } from "../../use-current-page";
import { scopedSearch, useWorkspace } from "../../workspace";
import styles from "../calendar/results.css?url";
import strips from "../calendar/schedule.css?url";
import { type GamesParams, gamesQuery, meQuery } from "./api";
import { PlayerPage } from "./app";
import { gamesParams, gamesSearch, keptResults } from "./game-search";
import { Upcoming } from "./games-upcoming";
import { NoGames } from "./no-games";
import { ALL_TEAMS } from "./preferred-team";
import { useOpenView, VIEWS } from "./season-frame";
import { clubSearch, GameClock, PlayerLoading, plural } from "./shared";
import { SkipGames } from "./skip-games";

// Upcoming has a tab only while it is shown: the menu leads to it.
const UPCOMING = { value: "upcoming" as const, label: "Upcoming" };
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
  // The team list outlives a load, so the control bar keeps its shape.
  const known = useRef(data);
  if (data || known.current?.guildId !== guild) known.current = data;
  const teams = (data ?? known.current)?.teams ?? [];
  // Beside the results stand the games to come, so both are read.
  const results = segment === "results";
  const coming = useQuery({
    ...gamesQuery(guild, { segment: "upcoming", ...(team && { team }) }),
    enabled: results,
  });
  const leaders = segment === "leaders";
  const me = useQuery({ ...meQuery(guild), enabled: leaders });
  const seasons = segment === "upcoming" ? [] : (known.current?.seasons ?? []);
  const pickedSeason =
    season ?? (leaders ? (data?.season ?? seasons[0]?.id) : undefined);
  // Old bookmarks can outlive a membership or a season. Recover once from
  // a rejected filter. The next read remains scoped to the current viewer.
  const missingTeam =
    team &&
    ((games.error instanceof ApiError && games.error.status === 400) ||
      (data && !teams.some((entry) => entry.id === team)));
  const missingSeason =
    data && season && !seasons.some((entry) => entry.id === season);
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
    ? keptResults(data, known.current, games.isPending)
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
  const field = results ? teamField(color) : leaders ? "snow" : "black";
  useTop(field);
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
  const waiting = games.isPending || missingTeam || missingSeason;
  return (
    <PlayerPage
      title={
        VIEWS.find(({ value }) => value === segment)?.label ?? UPCOMING.label
      }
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
          {...paintProps(field)}
        >
          <div className="calendar-results__hero-slab">
            <Slab
              views
              label="Games"
              options={segment === "upcoming" ? [UPCOMING, ...VIEWS] : VIEWS}
              value={segment}
              onChange={(next) =>
                next === "me" || next === "team"
                  ? open(next)
                  : select({ ...params, segment: next })
              }
            />
          </div>
          {(seasons.length > 0 || segment === "upcoming") && (
            <div className="calendar-results__hero-line">
              <SeasonPick
                seasons={seasons}
                all={!leaders}
                season={pickedSeason}
                onPick={(next) => select({ ...params, season: next })}
              />
              {segment === "upcoming" && skip.length > 0 && (
                <Button onClick={() => setSkipping(true)}>Skip games</Button>
              )}
            </div>
          )}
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
            </div>
          )}
        </div>
        {results ? (
          shown ? (
            <div
              className="calendar-results__list calendar-results__kept"
              data-waiting={waiting || undefined}
              aria-busy={waiting || undefined}
              inert={waiting || undefined}
            >
              <ResultList games={shown.games} teams={club === "All teams"} />
            </div>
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
            colors={
              me.data?.teams.find(({ id }) => id === data?.leaders?.teamId)
                ?.jerseyColors?.home
            }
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
      {results && (coming.data || coming.isError) && (
        <Touches of="results" title="Next" paint="black">
          {coming.data ? (
            <ComingGames
              games={coming.data.games}
              now={coming.data.now}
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
