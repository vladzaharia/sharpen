import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { Button } from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { SEASON } from "../../../../src/copy";
import { FilmSeason } from "../../../parts/season/film";
import { NextPane, SeasonGames, seasonBare } from "../../../parts/season/games";
import { SeasonLinksProvider } from "../../../parts/season/links";
import { lookOf } from "../../../parts/season/look";
import { teamField } from "../../../parts/season/results";
import { SeasonPick } from "../../../parts/season/top";
import { Failed, useFailedPaint } from "../../../shell/failed";
import { useTop } from "../../../shell/stage";
import { Pending } from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { scopedSearch } from "../../../workspace";
import { gamesQuery } from "../../player/api";
import { gamesParams, keptResults } from "../../player/game-search";
import { calendarLink } from "../calendar-search";
import { readFailure, retryRead } from "../data";
import { useOnline, type ViewProps } from "../gameday";
import { privateGameUnavailable } from "../ops";
import { ALL_SEASONS, rallySeasonLinks, useSeasonTabs } from "../season-tabs";

export const title = SEASON;

/** The dark sweater, as on a player's page; without one the color the results have. */
const fieldOf = (team: ViewProps["team"]) =>
  team.jerseyColors?.home
    ? lookOf(team, false).hero
    : teamField(team.color ?? undefined);

/** What the team did, and who did it. */
export default function Season({ team, guild }: ViewProps) {
  const online = useOnline();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  const segment = search.segment === "leaders" ? "leaders" : "results";
  const leaders = segment === "leaders";
  const { season: chosen } = gamesParams({ ...search, segment });
  // The results open on the season the menu counts, which the leaders name.
  const first = useQuery({
    ...gamesQuery(guild, { segment: "leaders", team: team.id }),
    retry: retryRead,
    enabled: !leaders && !chosen,
  });
  const naming = !leaders && !chosen && first.isPending;
  const season =
    chosen === ALL_SEASONS
      ? undefined
      : (chosen ?? (leaders ? undefined : first.data?.season || undefined));
  const games = useQuery({
    ...gamesQuery(guild, {
      segment,
      team: team.id,
      ...(season && { season }),
      ...(!leaders && { surface: "gameday" }),
    }),
    retry: retryRead,
    enabled: !naming,
  });
  const { data } = games;
  const coming = useQuery({
    ...gamesQuery(guild, { segment: "upcoming", team: team.id }),
    retry: retryRead,
    enabled: !leaders,
  });
  // The seasons outlive a load. Another team starts without them.
  const known = useRef({ team: team.id, data });
  if (data || known.current.team !== team.id)
    known.current = { team: team.id, data };
  const last = known.current.data;
  const seasons = (last ?? first.data)?.seasons ?? [];
  const open = (next?: string, replace = false) =>
    void navigate({
      to: ".",
      search: scopedSearch(search, guild, {
        team: team.id,
        ...(leaders && { segment }),
        ...(next && { season: next }),
      }),
      replace,
      resetScroll: false,
    });
  // An old bookmark can outlive its season.
  const missing =
    !!data && !!season && !data.seasons?.some(({ id }) => id === season);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for a season that is gone.
  useEffect(() => {
    if (missing && isCurrent()) open(undefined, true);
  }, [missing]);
  const current = seasons[0];
  const bare = !missing && !games.isError && seasonBare(segment, data);
  const tabs = useSeasonTabs(segment);
  const past = !!season && !!current && season !== current.id;
  const failure = (read: typeof games, words: string) => {
    if (!read.error && (!read.isPaused || read.data)) return null;
    // The server's own word stays when it says who may read.
    return online && !privateGameUnavailable(read.error)
      ? new Error(words)
      : readFailure(read.error, online);
  };
  const read = naming ? first : games;
  const error = failure(
    read,
    leaders ? "Couldn’t load leaders" : "Couldn’t load results",
  );
  const waiting = (games.isPending && !error) || missing;
  const shown = leaders ? null : keptResults(data, last, games.isPending);
  const lost = useFailedPaint();
  const unread = !!error && !waiting && (leaders || !(shown || data));
  const field = unread ? lost : bare ? "steel" : fieldOf(team);
  // Nothing of this team was read yet.
  const blank = waiting && !shown && !last;
  useTop(blank ? "accent" : field);
  const line = seasons.length > 0 && (
    <SeasonPick
      seasons={seasons}
      all={!leaders}
      season={
        season ?? (leaders ? (data?.season ?? seasons[0]?.id) : undefined)
      }
      onPick={(next = ALL_SEASONS) => open(next)}
    />
  );
  const calendar = (variant?: "primary") => (
    <Link
      className={buttonClass({ variant })}
      {...calendarLink({}, guild, team.id)}
    >
      Calendar
    </Link>
  );
  if (blank) return <Pending page />;
  return (
    <SeasonLinksProvider value={rallySeasonLinks}>
      <SeasonGames
        className="rally-season"
        segment={segment}
        field={field}
        tabs={tabs}
        line={line}
        ghosts={<Pending />}
        read={{ data, error, retry: () => void read.refetch() }}
        failed={
          <Failed
            under
            scene="broke"
            what={segment}
            error={read.error}
            retry={() => void read.refetch()}
          />
        }
        shown={shown}
        waiting={waiting}
        between={
          // Captains and Alternates with Hone+, of one season.
          team.hone === "plus" &&
          !leaders &&
          !unread &&
          !missing &&
          chosen !== ALL_SEASONS && (
            <FilmSeason
              key={`${team.id}/${season}`}
              app="gameday"
              about="team"
              guild={guild}
              team={team.id}
              season={season}
              onFilm={data ? data.onFilm : shown?.onFilm}
              waiting={!data}
            />
          )
        }
        team={team.name}
        colors={team.jerseyColors?.home}
        bare={bare}
        nothing={past && !leaders ? ["No games", "that season"] : undefined}
        empty={
          past ? (
            <Button variant="primary" onClick={() => open()}>
              {current?.name}
            </Button>
          ) : (
            calendar("primary")
          )
        }
      />
      {!leaders && !(bare && !coming.data?.games.length) && (
        <NextPane
          read={{
            data: coming.data,
            error: failure(coming, "Couldn’t load upcoming games"),
            retry: () => void coming.refetch(),
          }}
          hold
          action={calendar()}
        />
      )}
    </SeasonLinksProvider>
  );
}
