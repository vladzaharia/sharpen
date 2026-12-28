import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { CalendarDays, CalendarOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Poster } from "../../../packages/ui/src";
import { Button, buttonClass } from "../../../packages/ui/src/buttons";
import { ALL_SEASONS, DOWNLOAD_CALENDAR } from "../../../src/copy";
import { nativeClient } from "../../../src/core/native-client";
import { ApiError, embedded, endpoint } from "../../client";
import { NextPane, SeasonGames, seasonBare } from "../../parts/season/games";
import { Stall } from "../../parts/season/pictures";
import { teamField } from "../../parts/season/results";
import { playedSeasons, SeasonPick, thisNamed } from "../../parts/season/top";
import { LeadWaits } from "../../parts/season/waits";
import { playerPaths } from "../../routes";
import { needsSignal } from "../../shell/account/phone";
import { Failed, useFailedPaint } from "../../shell/failed";
import { DetailsPlace } from "../../shell/place";
import { useTop } from "../../shell/stage";
import { useCurrentPage } from "../../use-current-page";
import { scopedSearch, useWorkspace } from "../../workspace";
import { type GamesParams, gamesQuery, meQuery } from "./api";
import { PlayerPage } from "./app";
import { gamesParams, gamesSearch, keptResults } from "./game-search";
import { LeadGame, leadOf } from "./games-lead";
import { Upcoming } from "./games-upcoming";
import { usePlayerIdentity } from "./identity";
import { firstRead } from "./next/opening";
import { NoTeam } from "./no-team";
import { ALL_TEAMS } from "./preferred-team";
import { RegisterDialog } from "./register-sheet";
import { useOpenView, VIEWS } from "./season-frame";
import { clubSearch, GameClock, PlayerLoading, plural, useNow } from "./shared";
import { SkipGames } from "./skip-games";
import { profileTeams } from "./teams";

const ALL = ALL_TEAMS.id;

const UNREAD = {
  results: "results",
  leaders: "leaders",
  upcoming: "upcoming games",
};

export function GamesPage() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  const identity = usePlayerIdentity();
  const { ownTeam } = identity;
  const asked = gamesParams(search);
  // The leaders are of one team: the preferred one until another is picked. The server
  // opens on the first, whose list is read under its plain address.
  const params =
    asked.segment === "leaders" &&
    !asked.team &&
    ownTeam &&
    ownTeam.id === identity.preferredTeamId &&
    ownTeam.id !== identity.data?.teams[0]?.id
      ? { ...asked, team: ownTeam.id }
      : asked;
  const { segment, team, season } = params;
  const open = useOpenView(team);
  const [skipping, setSkipping] = useState(false);
  const [registering, setRegistering] = useState(false);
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
  // Without a team or a game the page is about the person, whose teams may wait for a role.
  const alone =
    !!data &&
    !games.isError &&
    !teams.length &&
    !data.games.length &&
    !data.leaders;
  const me = useQuery({ ...meQuery(guild), enabled: leaders || alone });
  const asking = alone && firstRead(me);
  const person = alone && !asking ? me.data : undefined;
  const teamless =
    alone && !asking && !(person && profileTeams(person).length > 0);
  const seasons = segment === "upcoming" ? [] : (known.current?.seasons ?? []);
  // Two leagues name the season they play in two ways.
  const apart = results && !team && teams.length > 1 && seasons.length > 1;
  const pickedSeason =
    season ?? (apart ? "" : (data?.season ?? seasons[0]?.id));
  // Old bookmarks can outlive a membership or a season. Recover once from
  // a rejected filter. The next read remains scoped to the current viewer.
  const missingTeam =
    team &&
    ((games.error instanceof ApiError && games.error.status === 400) ||
      (data && !teams.some((entry) => entry.id === team)));
  // The season list is taken from this read only once the results are drawn.
  const missingSeason =
    data &&
    !ahead &&
    season &&
    season !== ALL_SEASONS &&
    !seasons.some((entry) => entry.id === season);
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
  const shown =
    results && !asking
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
  // Without a signal a first read never starts, so nothing is on its way.
  const stuck = !data && games.isPaused;
  const error = games.error ?? (stuck ? new Error("You are offline.") : null);
  const waiting =
    (games.isPending && !stuck) ||
    ahead ||
    asking ||
    !!missingTeam ||
    !!missingSeason;
  const failed = !!error;
  const bare =
    results || !waiting
      ? !(failed && !results) && seasonBare(segment, results ? shown : data)
      : false;
  const mine = me.data?.teams.find(({ id }) => id === data?.leaders?.teamId);
  // The next game leads the games to come, on the color of its own team.
  const now = useNow(data?.serverClock);
  const next =
    segment === "upcoming" && !waiting && !failed && data
      ? leadOf(data.games, now)
      : undefined;
  const color = leaders
    ? mine?.color
    : segment === "upcoming"
      ? next?.teamColor
      : teams.length === 1 || picked !== ALL
        ? shown?.games.find((game) => !game.guest)?.teamColor
        : undefined;
  const skip = (segment === "upcoming" ? data : coming.data)?.skip ?? [];
  // The phone apps keep the calendar themselves, and Discord's window takes no file.
  const download =
    segment === "upcoming" &&
    !embedded &&
    !nativeClient(navigator.userAgent) &&
    !!data?.games.some(
      (game) =>
        game.state !== "postponed" &&
        (!game.guest ||
          game.guest.state === "accepted" ||
          teams.some((entry) => entry.id === game.teamId)),
    );
  // Before a view is in, it stands on the color it will have, or on none where only the read can say.
  const own = identity.teams;
  const opened =
    own?.find(({ id }) => id === team) ??
    (leaders ? ownTeam : own?.length === 1 ? own[0] : undefined);
  const expected =
    opened?.color ??
    (segment === "upcoming" && !opened
      ? me.data?.nextGame?.teamColor
      : undefined);
  // Results and Leaders wait on slate at least, so the page never starts black.
  const early =
    expected || results || leaders ? teamField(expected) : undefined;
  // Every view stands on its team's color, and one without games on steel.
  const lost = useFailedPaint();
  const unread = failed && !waiting && (leaders || !(shown || data));
  const field = unread
    ? lost
    : failed || (results ? shown : !waiting && !(leaders && firstRead(me)))
      ? teamless
        ? "accent"
        : teamField(bare ? undefined : color)
      : early;
  useTop(field ?? null);
  // With no game played and none ahead the page has said it: no second panel repeats it.
  const beside =
    results &&
    !unread &&
    (waiting ||
      coming.isError ||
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
      <SeasonGames
        segment={segment}
        field={field}
        holds
        tabs={{
          label: "Games",
          options: VIEWS,
          value: segment,
          onChange: (next) =>
            next === "me" || next === "team"
              ? open(next)
              : select({ ...params, segment: next }),
        }}
        line={
          <>
            <SeasonPick
              seasons={
                // Two leagues' own names stay, under the one entry for both.
                results
                  ? playedSeasons(
                      apart ? seasons : thisNamed(seasons),
                      apart,
                      ALL_SEASONS,
                    )
                  : thisNamed(seasons)
              }
              all={false}
              season={pickedSeason}
              onPick={(next) => select({ ...params, season: next })}
            />
            {segment === "upcoming" && !!data?.games.length && (
              <p className="calendar-results__season">
                <span>{plural(data.games.length, "game")}</span>
              </p>
            )}
          </>
        }
        action={
          skip.length > 0 &&
          segment === "upcoming" && (
            <button type="button" onClick={() => setSkipping(true)}>
              <CalendarOff aria-hidden /> Skip games
            </button>
          )
        }
        read={{
          data: games.data,
          error,
          retry: () => void games.refetch(),
        }}
        failed={
          <Failed
            under
            scene="unread"
            what={UNREAD[segment]}
            error={error}
            retry={() => void games.refetch()}
          />
        }
        shown={shown}
        waiting={waiting}
        bare={bare}
        team={
          teamless
            ? (person?.name ?? "")
            : club === "All teams"
              ? undefined
              : club
        }
        {...(teamless && { nothing: ["No team", "yet"], art: <Stall /> })}
        colors={mine?.jerseyColors?.home}
        lead={
          segment === "upcoming" &&
          !failed &&
          (next && data ? (
            <GameClock value={data.serverClock}>
              <LeadGame
                key={next.id}
                game={next}
                now={now}
                teams={teams.length > 1 && picked === ALL}
              />
            </GameClock>
          ) : waiting ? (
            <LeadWaits />
          ) : (
            <Poster lines={["No games", "coming up"]} />
          ))
        }
        empty={
          person && !person.registered ? (
            <Button variant="primary" onClick={() => setRegistering(true)}>
              Register
            </Button>
          ) : (
            <Link
              className={buttonClass({ variant: "primary" })}
              to={playerPaths.schedule}
              search={clubSearch(guild)}
            >
              Calendar
            </Link>
          )
        }
      >
        {segment === "upcoming" && !bare && !failed && (
          <div className="calendar-results__list player-games">
            {waiting ? (
              <PlayerLoading hero={false} />
            ) : (
              data && (
                <GameClock value={data.serverClock}>
                  <Upcoming data={data} now={now} lead={next} />
                  {download && (
                    <a
                      className={`${buttonClass({ variant: "quiet" })} player-games__download`}
                      href={endpoint("/api/player/calendar.ics", guild).href}
                      onClick={needsSignal("Downloads need a signal")}
                    >
                      <CalendarDays aria-hidden /> {DOWNLOAD_CALENDAR}
                    </a>
                  )}
                </GameClock>
              )
            )}
          </div>
        )}
        {person && <NoTeam me={person} />}
        <DetailsPlace />
      </SeasonGames>
      {beside && (
        <NextPane
          hold={waiting}
          waiting={waiting}
          read={{
            data: coming.data,
            error: coming.error,
            retry: () => void coming.refetch(),
          }}
          action={
            <Link
              className={buttonClass({ variant: "quiet" })}
              to={playerPaths.schedule}
              search={clubSearch(guild)}
            >
              Calendar
            </Link>
          }
        />
      )}
      {registering && person && (
        <RegisterDialog me={person} onClose={() => setRegistering(false)} />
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
