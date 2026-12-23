import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { NextPane, SeasonGames } from "../../../parts/season/games";
import { SeasonLinksProvider } from "../../../parts/season/links";
import { teamField } from "../../../parts/season/results";
import { SeasonPick } from "../../../parts/season/top";
import { useCurrentPage } from "../../../use-current-page";
import { scopedSearch } from "../../../workspace";
import { gamesQuery } from "../../player/api";
import { gamesParams, keptResults } from "../../player/game-search";
import { calendarLink } from "../calendar-search";
import { readFailure, retryRead } from "../data";
import { useFieldTop } from "../field-top";
import { useOnline, type ViewProps } from "../gameday";
import { rallySeasonLinks, SeasonTabs } from "../season-tabs";

export const title = "Season";

/** What the team did, and who did it. */
export default function Season({ team, guild }: ViewProps) {
  const online = useOnline();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  const segment = search.segment === "leaders" ? "leaders" : "results";
  const { season } = gamesParams({ ...search, segment });
  const leaders = segment === "leaders";
  const games = useQuery({
    ...gamesQuery(guild, {
      segment,
      team: team.id,
      ...(season && { season }),
    }),
    retry: retryRead,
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
  const seasons = last?.seasons ?? [];
  const pick = (next?: string, replace = false) =>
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
    if (missing && isCurrent()) pick(undefined, true);
  }, [missing]);
  const field = leaders ? "snow" : teamField(team.color ?? undefined);
  useFieldTop(field);
  const failure = (read: typeof games) =>
    read.error || (read.isPaused && !read.data)
      ? readFailure(read.error, online)
      : null;
  const error = failure(games);
  return (
    <SeasonLinksProvider value={rallySeasonLinks}>
      <SeasonGames
        className="rally-season"
        segment={segment}
        field={field}
        tabs={<SeasonTabs value={segment} />}
        line={
          seasons.length > 0 && (
            <SeasonPick
              seasons={seasons}
              all={!leaders}
              season={
                season ??
                (leaders ? (data?.season ?? seasons[0]?.id) : undefined)
              }
              onPick={pick}
            />
          )
        }
        read={{ data, error, retry: () => void games.refetch() }}
        shown={leaders ? null : keptResults(data, last, games.isPending)}
        waiting={(games.isPending && !error) || missing}
        team={team.name}
        colors={team.jerseyColors?.home}
      />
      {!leaders && (
        <NextPane
          read={{
            data: coming.data,
            error: failure(coming),
            retry: () => void coming.refetch(),
          }}
          action={
            <Link
              className={buttonClass({})}
              {...calendarLink({}, guild, team.id)}
            >
              Calendar
            </Link>
          }
        />
      )}
    </SeasonLinksProvider>
  );
}
