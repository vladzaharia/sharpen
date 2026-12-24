import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef } from "react";
import { Button, Poster, Sweater } from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { SEASON } from "../../../../src/copy";
import { NextPane, SeasonGames } from "../../../parts/season/games";
import { SeasonLinksProvider } from "../../../parts/season/links";
import { lookOf } from "../../../parts/season/look";
import { teamField } from "../../../parts/season/results";
import { SeasonPick } from "../../../parts/season/top";
import { Pending } from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { scopedSearch } from "../../../workspace";
import { gamesQuery } from "../../player/api";
import { gamesParams, keptResults } from "../../player/game-search";
import { calendarLink } from "../calendar-search";
import { playersQuery, readFailure, retryRead } from "../data";
import { useFieldTop } from "../field-top";
import { useOnline, type ViewProps } from "../gameday";
import { privateGameUnavailable } from "../ops";
import { RosterFrame } from "../roster";
import { firstName } from "../roster-words";
import { ALL_SEASONS, rallySeasonLinks, useSeasonTabs } from "../season-tabs";

export const title = SEASON;

/** The dark sweater, as on a player's page; without one the color the results have. */
const fieldOf = (team: ViewProps["team"]) =>
  team.jerseyColors?.home
    ? lookOf(team, false).hero
    : teamField(team.color ?? undefined);

/** A season without games: the sweater that waits for one, and the way on. */
function NoGames({
  team,
  guild,
  line,
  that,
  children,
}: Pick<ViewProps, "team" | "guild"> & {
  line: ReactNode;
  /** An earlier season, not the one that is still to start. */
  that: boolean;
  children: ReactNode;
}) {
  const { data } = useQuery({
    ...playersQuery(guild, team.id),
    retry: retryRead,
  });
  const me = data?.groups
    .flatMap(({ players }) => players)
    .find(({ personId }) => personId === data.viewer?.personId);
  return (
    <RosterFrame title={title} tab="results" paint="steel" line={line}>
      <div className="stride-season__none">
        <Sweater
          number={me?.number ?? ""}
          name={me && firstName(me.name)}
          label={me && [me.name, me.number].filter(Boolean).join(", ")}
          colors={lookOf(team, false).dark}
        />
        <Poster as="h2" lines={["No games", that ? "that season" : "yet"]} />
        <div className="stride-season__stand">{children}</div>
      </div>
    </RosterFrame>
  );
}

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
  const none = !leaders && !!data && !missing && !data.games.length;
  const tabs = useSeasonTabs(segment);
  const past = !!season && !!current && season !== current.id;
  const field = leaders ? "snow" : none ? "steel" : fieldOf(team);
  useFieldTop(field);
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
    leaders ? "Couldn’t load leaders." : "Couldn’t load results.",
  );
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
  const calendar = (big?: "big") => (
    <Link
      className={buttonClass(
        big ? { variant: "primary", size: big, wide: true } : {},
      )}
      {...calendarLink({}, guild, team.id)}
    >
      Calendar
    </Link>
  );
  if (none)
    return (
      <NoGames team={team} guild={guild} line={line} that={past}>
        {past ? (
          <Button variant="primary" size="big" wide onClick={() => open()}>
            {current?.name}
          </Button>
        ) : (
          calendar("big")
        )}
      </NoGames>
    );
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
        shown={leaders ? null : keptResults(data, last, games.isPending)}
        waiting={(games.isPending && !error) || missing}
        team={team.name}
        colors={team.jerseyColors?.home}
      />
      {!leaders && (
        <NextPane
          read={{
            data: coming.data,
            error: failure(coming, "Couldn’t load games."),
            retry: () => void coming.refetch(),
          }}
          hold
          action={calendar()}
        />
      )}
    </SeasonLinksProvider>
  );
}
