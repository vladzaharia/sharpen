import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CalendarClock, CalendarDays, Plus } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Button, Group } from "../../../packages/ui/src";
import {
  counted,
  MODULE_NAMES,
  NO_GOALIE,
  SERVER_PAUSED,
} from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { officeAccess } from "../../../src/core/office";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { Crest, clubCrest } from "../../brand";
import {
  get,
  type ManagerSettings,
  settingsQuery,
  workspaceKey,
} from "../../client";
import { QueryFailure } from "../../dashboard";
import { accessRefused } from "../../query-client";
import { useSessionClock } from "../../session-clock";
import { Place } from "../../shell/place";
import { Styles } from "../../shell/styles";
import { Empty, Failure } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarDay } from "../calendar/dates";
import { booked } from "../sharpening/session-status";
import { Fixes } from "./fix";
import { AddGame } from "./game-forms";
import gamesCss from "./games.css?url";
import type { GamesView } from "./games-list";
import { jobCount, weekGroup, weekTitle } from "./jobs";
import { type Lane, Lanes, weekDays } from "./lanes";
import { ModulesSection } from "./module-switch";
import { lacksGoalie } from "./short";
import { useOfficeJobs } from "./use-jobs";
import css from "./week.css?url";
import type { Week } from "./week-games";

export type WeekGame = Week["games"][number];
export type WeekTeam = Week["teams"][number];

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
  const [adding, setAdding] = useState(false);
  // What the form needs, read once it is asked for.
  const form = useQuery({
    queryKey: [...workspaceKey(guild), "team-games", "add"],
    queryFn: ({ signal }) =>
      get<GamesView>("/api/team/games", { guild, signal }),
    enabled: adding,
  });
  const access = officeAccess(scope);
  const reads = !!guild && access.home;
  const {
    home,
    history,
    games,
    work,
    league,
    review,
    server,
    teams,
    sharpening,
    syncs,
    jobs,
    answered,
    counting,
  } = useOfficeJobs();
  const settings = useQuery({
    ...settingsQuery(guild),
    enabled: reads && access.server,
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
  if (server?.modulesOn === 0)
    return (
      <Frame title="What’s on">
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
                {scope.administrator ? "Choose what’s on" : "Settings"}
              </Link>
            }
          >
            Nothing is on
          </Empty>
        )}
      </Frame>
    );

  const sessions = (work.data?.sessions ?? []).filter(
    (session) => !session.cancelled,
  );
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
  if (home.data.openIce)
    lanes.push({
      id: "ice",
      name: "Open ice",
      mark: <CalendarDays size={24} aria-hidden />,
      items: home.data.openIce
        .filter((time) => soon(time.at))
        .map((time) => ({
          id: time.id,
          at: time.at,
          name: time.name,
          under: time.rink,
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
  // A read that can add a job, or the pause notice, would push the week down: all are waited for.
  if (counting || (reads && access.server && settings.isLoading))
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
      {access.server && history.isError && (
        <QueryFailure
          error={history.error}
          retry={() => void history.refetch()}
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
              {group.games && !!games.data?.teams.length && (
                <Button
                  disabled={form.isFetching}
                  onClick={() => setAdding(true)}
                >
                  <Plus aria-hidden />
                  Add
                </Button>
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
      {adding && form.isError && (
        <QueryFailure error={form.error} retry={() => void form.refetch()} />
      )}
      {adding && form.data && (
        <>
          <Styles href={gamesCss} />
          <AddGame
            data={form.data}
            initialTeam={form.data.teams[0]?.id ?? ""}
            onClose={() => {
              setAdding(false);
              void games.refetch();
            }}
          />
        </>
      )}
    </Frame>
  );
}
