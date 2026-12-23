import { queryOptions, useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CalendarClock } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { Group } from "../../../packages/ui/src";
import {
  counted,
  MODULE_NAMES,
  NO_GOALIE,
  SERVER_PAUSED,
} from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { officeAccess, officeAttention } from "../../../src/core/office";
import type { overviewGames } from "../../../src/team/overview-games";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { Crest, clubCrest } from "../../brand";
import {
  dashboardQuery,
  get,
  type ManagerSettings,
  officeHomeQuery,
  settingsQuery,
  syncHistoryQuery,
  workspaceKey,
} from "../../client";
import { QueryFailure } from "../../dashboard";
import { ListRow, RowList } from "../../list";
import { syncOverview } from "../../office-home";
import { accessRefused } from "../../query-client";
import { useSessionClock } from "../../session-clock";
import { Place } from "../../shell/place";
import { Styles } from "../../shell/styles";
import { stamp } from "../../team/format";
import { Empty, Failure } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarDay } from "../calendar/dates";
import { booked } from "../sharpening/session-status";
import { Fixes } from "./fix";
import { jobCount, officeJobs, readsOf, weekGroup, weekTitle } from "./jobs";
import { type Lane, Lanes, weekDays } from "./lanes";
import { fetchLeague } from "./league-changes";
import { ModulesSection } from "./module-switch";
import { playersQuery } from "./players-query";
import { Quiet } from "./quiet";
import { lacksGoalie } from "./short";
import css from "./week.css?url";

type Week = ReturnType<typeof overviewGames>;
export type WeekGame = Week["games"][number];
export type WeekTeam = Week["teams"][number];

/** The coming games of every team, with who is in and whose post failed. */
export const weekGamesQuery = (guild: string) =>
  queryOptions({
    queryKey: [...workspaceKey(guild), "team-overview-games"],
    queryFn: ({ signal }) =>
      get<Week>("/api/team/overview-games", { guild, signal }),
  });

function Frame({
  title,
  fact,
  children,
}: {
  title: string;
  fact?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <Styles href={css} />
      <Place id="/dashboard" title={title} fact={fact} paint="black" low wide>
        <div className="office-week">{children}</div>
      </Place>
    </>
  );
}

const bones = (widths: number[], className: string) => (
  <div className={className}>
    {widths.map((width) => (
      <span key={width} style={{ inlineSize: `${width}%` }} />
    ))}
  </div>
);

/** The page before its first answer: its groups, without a word of what is in them. */
function Ghost() {
  return (
    <div role="status" aria-label="Loading">
      <div aria-hidden="true">
        {bones([46, 58, 38], "office-week__ghost")}
        {bones([72, 64, 80], "office-week__ghost office-week__ghost--lanes")}
      </div>
    </div>
  );
}

/** The games of the last seven days: the score, or that none is in. */
function LastWeek({
  games,
  teams,
  zone,
  link,
}: {
  games: Week["last"];
  teams: WeekTeam[];
  zone: string;
  link: ReturnType<typeof scopedSearch>;
}) {
  return (
    <RowList label="Last week" cells={{ lead: true, fact: true, last: true }}>
      {games.map((game) => {
        const team = teams.find((item) => item.id === game.teamId);
        const { goalsFor: us, goalsAgainst: them } = game;
        const scored = us !== null && them !== null;
        const word = !scored
          ? "Played"
          : us > them
            ? "Beat"
            : us < them
              ? "Lost to"
              : "Tied";
        const extra = game.decidedIn === "REG" ? null : game.decidedIn;
        return (
          <ListRow
            key={game.id}
            lead={team && <Crest team={clubCrest(team)} size={28} decorative />}
            name={`${word} ${game.opponent}`}
            meta={[team?.name, stamp(game.startsAt, zone)]
              .filter(Boolean)
              .join(" · ")}
            fact={
              scored
                ? [`${us}–${them}`, extra].filter(Boolean).join(" ")
                : "No score"
            }
            tone={scored ? undefined : "warning"}
            open={
              <Link
                to="/games/$gameId"
                params={{ gameId: game.id }}
                search={link}
              />
            }
          />
        );
      })}
    </RowList>
  );
}

/** The skaters coming and whether a goalie is in. */
function Seats({ game }: { game: WeekGame }) {
  if (!game.seats) return null;
  const { skaters, goalies } = game.seats;
  if (skaters === null) return "Not asked";
  return (
    <>
      {counted(skaters, "skater")},{" "}
      {lacksGoalie(game) ? (
        <b data-tone="danger">{NO_GOALIE}</b>
      ) : (
        counted(goalies.length, "goalie")
      )}
    </>
  );
}

/** Front Office's first page: what waits for a decision, then the week. */
export function OfficeWeek() {
  const scope = useWorkspace();
  const { guild } = scope;
  const search = useSearch({ strict: false });
  const link = scopedSearch(search, guild);
  const access = officeAccess(scope);
  const home = useQuery(officeHomeQuery(scope));
  const history = useQuery(syncHistoryQuery(scope));
  const reads = !!guild && access.home;
  const games = useQuery({
    ...weekGamesQuery(guild),
    enabled: reads && access.teams,
  });
  const work = useQuery({
    ...dashboardQuery(guild),
    enabled: reads && access.sharpening,
  });
  const settings = useQuery({
    ...settingsQuery(guild),
    enabled: reads && access.server,
  });
  const server = access.server ? home.data?.server : undefined;
  const teams = access.teams ? server?.teams : undefined;
  const sharpening = access.sharpening ? home.data?.sharpening : undefined;
  const ice = access.ice ? server?.ice : undefined;
  const due = officeAttention({
    server: server && { ...server, teams },
    sharpening,
  });
  const syncs = useMemo(
    () =>
      history.isError ? undefined : history.data && syncOverview(history.data),
    [history.data, history.isError],
  );
  const failed = syncs?.sources.some((row) => row.status === "Failed") ?? false;
  const league = useQuery({
    ...fetchLeague(guild),
    enabled: reads && access.teams && (!!due.held || failed),
  });
  const review = useQuery({
    ...playersQuery(guild, "", "review"),
    enabled: reads && access.teams,
  });
  const zone = home.data?.timeZone;
  const now = useSessionClock([], zone, league.data?.serverClock, true);
  const today = calendarDay(now, zone ?? DEFAULT_TIMEZONE);
  const again = () => {
    void home.refetch();
    if (access.server) void history.refetch();
    if (access.teams) void games.refetch();
    if (access.teams) void review.refetch();
    if (access.sharpening) void work.refetch();
    if (league.isEnabled) void league.refetch();
  };

  if (!access.home)
    return (
      <Frame title="Front Office">
        <Empty
          action={
            <Link
              className="button button--secondary"
              to={scope.scheduler ? "/sessions" : "/apps"}
              search={link}
            >
              {scope.scheduler ? "Sessions" : "My apps"}
            </Link>
          }
        >
          Staff access required
        </Empty>
      </Frame>
    );
  if (access.server && history.isError && accessRefused(history.error))
    return (
      <Frame title="Front Office">
        <QueryFailure
          error={history.error}
          retry={() => void history.refetch()}
        />
      </Frame>
    );
  if (!home.data || !zone || home.isError)
    return home.isError ? (
      <Frame title="Front Office">
        <Failure
          error={
            accessRefused(home.error)
              ? home.error
              : new Error("Couldn’t load Front Office.")
          }
          retry={again}
        />
      </Frame>
    ) : (
      <Frame title="To fix">
        <Ghost />
      </Frame>
    );

  const manager =
    settings.data?.scope === "manager"
      ? (settings.data as ManagerSettings)
      : undefined;
  const paused = manager?.paused ?? false;
  const strip = paused && (
    <p className="office-week__paused" role="status">
      {SERVER_PAUSED}
    </p>
  );
  const quiet = (
    <Quiet
      data={home.data}
      syncs={syncs}
      history={
        history.isError ? (
          <QueryFailure
            error={history.error}
            retry={() => void history.refetch()}
          />
        ) : undefined
      }
      reading={history.isPending}
    />
  );
  if (server?.modulesOn === 0)
    return (
      <Frame title="Modules">
        {strip}
        {scope.administrator && manager ? (
          <ModulesSection data={manager} />
        ) : (
          <Empty
            action={
              <Link
                className="button button--primary"
                to="/settings"
                search={link}
              >
                {scope.administrator ? "Choose modules" : "Settings"}
              </Link>
            }
          >
            No modules
          </Empty>
        )}
        {quiet}
      </Frame>
    );

  const sessions = (work.data?.sessions ?? []).filter(
    (session) => !session.cancelled,
  );
  const jobs = officeJobs({
    ringsUnknown: sharpening?.lowRings === null,
    unavailable: server?.unavailable ?? [],
    syncs: syncs?.sources ?? [],
    games: games.data?.games.filter((game) => game.postFailed) ?? [],
    failedPanels: due.failedPanels,
    held: due.held,
    changes: league.data?.held,
    review: review.data?.players.map((row) =>
      [row.name, row.number].filter(Boolean).join(" "),
    ),
    requests: due.requests,
    asked: work.data?.requests,
    lowRings: due.lowRings ?? 0,
    noTeams: teams?.count === 0,
    noSessions:
      !!work.data && !work.data.sessions.length && sharpening?.completed === 0,
    noRinks: ice?.rinks === null,
  });

  const days = weekDays(today);
  const soon = (at: number) => days.includes(calendarDay(at, zone));
  const lanes: Lane[] = (games.data?.teams ?? []).map((team) => ({
    id: team.id,
    name: team.name,
    mark: <Crest team={clubCrest(team)} size={30} decorative />,
    items: (games.data?.games ?? [])
      .filter((game) => game.teamId === team.id && soon(game.startsAt))
      .map((game) => ({
        id: game.id,
        at: game.startsAt,
        name: game.opponent || "Practice",
        mark:
          game.kind === "practice" ? undefined : (
            <Crest
              team={clubCrest({
                name: game.opponent,
                logo: game.opponentLogo,
                color: game.opponentColor,
              })}
              size={20}
              decorative
            />
          ),
        under: <Seats game={game} />,
        moved:
          league.data?.held.find(
            (row) =>
              row.kind === "edited" &&
              row.field === "time" &&
              row.team === team.name &&
              row.opponent === game.opponent &&
              row.startsAt === game.startsAt,
          )?.leagueAt ?? undefined,
        open: (
          <Link
            to="/games/$gameId"
            params={{ gameId: game.id }}
            search={link}
          />
        ),
      })),
  }));
  if (access.sharpening && work.data)
    lanes.push({
      id: "sharpening",
      name: MODULE_NAMES.sharpening,
      mark: <CalendarClock size={24} aria-hidden />,
      items: sessions
        .filter((session) => soon(session.startsAt))
        .map((session) => ({
          id: session.id,
          at: session.startsAt,
          name: session.description || MODULE_NAMES.sharpening,
          under: booked(session),
          open: (
            <Link
              to="/events/$eventId"
              params={{ eventId: session.id }}
              search={link}
            />
          ),
        })),
    });
  const waiting =
    (access.teams && games.isPending) || (access.sharpening && work.isPending);
  const lost =
    access.teams && games.isError
      ? games
      : access.sharpening && work.isError
        ? work
        : undefined;
  const answered = readsOf([
    access.server && history,
    access.teams && games,
    access.sharpening && work,
  ]);
  // A read that can add a job, or the pause notice, would push the week down: all are waited for.
  if (
    answered === "reading" ||
    (reads && access.teams && review.isLoading) ||
    (reads && access.server && settings.isLoading) ||
    league.isLoading
  )
    return (
      <Frame title={weekTitle(jobs, answered)}>
        {strip}
        <Ghost />
      </Frame>
    );
  const group = weekGroup(
    moduleOn(scope, "team") && access.teams,
    teams?.count,
    access.sharpening,
  );
  const empty = !lanes.some((lane) => lane.items.length);
  return (
    <Frame title={weekTitle(jobs, answered)} fact={jobCount(jobs) || undefined}>
      {strip}
      {!!jobs.length && (
        <Fixes
          jobs={jobs}
          teams={games.data?.teams ?? []}
          league={league.data}
          zone={zone}
          paused={paused}
          busy={home.isFetching}
          retry={() => void home.refetch()}
          done={again}
        />
      )}
      {group.shown && (
        <Group
          name="This week"
          action={
            <>
              {group.games && (
                <Link
                  className="button button--secondary"
                  to="/games"
                  search={link}
                >
                  All games
                </Link>
              )}
              {access.sharpening && (
                <Link
                  className="button button--secondary"
                  to="/sessions"
                  search={link}
                >
                  Sessions
                </Link>
              )}
            </>
          }
          none={!waiting && !lost && empty ? group.none : undefined}
        >
          {lost && (
            <QueryFailure
              error={lost.error}
              retry={() => void lost.refetch()}
            />
          )}
          {waiting && !lost ? (
            <div role="status" aria-label="Loading">
              {bones(
                [72, 64, 80],
                "office-week__ghost office-week__ghost--lanes",
              )}
            </div>
          ) : (
            !empty && (
              <Lanes lanes={lanes} today={today} now={now} zone={zone} />
            )
          )}
        </Group>
      )}
      {access.teams && !!games.data?.last?.length && teams?.count !== 0 && (
        <Group name="Last week">
          <LastWeek
            games={games.data.last}
            teams={games.data.teams}
            zone={zone}
            link={link}
          />
        </Group>
      )}
      {quiet}
    </Frame>
  );
}
