import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CalendarClock, CalendarDays } from "lucide-react";
import { type ReactNode, useState } from "react";
import { AddButton, Group } from "../../../packages/ui/src";
import {
  counted,
  MODULE_NAMES,
  NO_GOALIE,
  SERVER_PAUSED,
  THIS_WEEK,
  UPCOMING,
} from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { officeAccess } from "../../../src/core/office";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { Crest, clubCrest } from "../../brand";
import { get, type ManagerSettings, workspaceKey } from "../../client";
import { accessRefused } from "../../query-client";
import { useSessionClock } from "../../session-clock";
import { Place } from "../../shell/place";
import { Sign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { News } from "../../tour/news";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarDay } from "../calendar/dates";
import { booked } from "../sharpening/session-status";
import { Fixes } from "./fix";
import { AddGame } from "./game-forms";
import gamesCss from "./games.css?url";
import type { GamesView } from "./games-list";
import { weekFact, weekGroup } from "./jobs";
import { type Lane, Lanes, weekDays } from "./lanes";
import { ModulesSection } from "./module-switch";
import { lacksGoalie } from "./short";
import { EmptyPage, FailedRead, LoadingRows } from "./states";
import { useOfficeJobs } from "./use-jobs";
import css from "./week.css?url";
import type { Week } from "./week-games";

export type WeekGame = Week["games"][number];
export type WeekTeam = Week["teams"][number];

function Frame({ fact, children }: { fact?: ReactNode; children: ReactNode }) {
  return (
    <>
      <Styles href={css} />
      <Place
        id="/dashboard"
        title={THIS_WEEK}
        sign={<Sign of="week" />}
        fact={fact}
        paint="black"
        low
        wide
      >
        <div className="office-week">{children}</div>
      </Place>
    </>
  );
}

/** A number stays on the line of its word. */
const whole = (words: string) => words.replace(" ", "\u00a0");

/** The skaters coming and whether a goalie is in. */
function Seats({ game }: { game: WeekGame }) {
  if (!game.seats) return null;
  const { skaters, goalies } = game.seats;
  if (skaters === null) return "Not asked";
  return (
    <>
      {whole(counted(skaters, "skater"))},{" "}
      {lacksGoalie(game) ? (
        <b data-tone="danger">{whole(NO_GOALIE)}</b>
      ) : (
        whole(counted(goalies.length, "goalie"))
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
    settings,
    games,
    work,
    league,
    review,
    server,
    teams,
    jobs,
    answered,
    counting,
  } = useOfficeJobs();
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
      <Frame>
        <EmptyPage
          sign={<Sign of="week" />}
          action={
            <Link
              className="button button--primary"
              to={scope.scheduler ? "/sessions" : "/apps"}
              search={link}
            >
              {scope.scheduler ? "Sessions" : "My apps"}
            </Link>
          }
        >
          Staff access required
        </EmptyPage>
      </Frame>
    );
  if (access.server && history.isError && accessRefused(history.error))
    return (
      <Frame>
        <FailedRead
          what="sync history"
          error={history.error}
          retry={() => void history.refetch()}
        />
      </Frame>
    );
  if (!home.data || !zone || home.isError)
    return home.isError ? (
      <Frame>
        <FailedRead what="this week" error={home.error} retry={again} />
      </Frame>
    ) : (
      <Frame>
        <LoadingRows what="this week" />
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
      <Frame>
        {strip}
        {scope.administrator && manager ? (
          <ModulesSection data={manager} />
        ) : (
          <EmptyPage
            sign={<Sign of="week" />}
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
          </EmptyPage>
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
        away: game.home === false,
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
            <Link to="/sessions" search={{ ...link, session: session.id }} />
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
      <Frame>
        {strip}
        <LoadingRows what="this week" />
      </Frame>
    );
  const group = weekGroup(
    moduleOn(scope, "team") && access.teams,
    teams?.count,
    access.sharpening,
  );
  const empty = !lanes.some((lane) => lane.items.length);
  return (
    <Frame fact={weekFact(jobs, answered)}>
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
        <FailedRead
          strip
          what="sync history"
          error={history.error}
          retry={() => void history.refetch()}
        />
      )}
      {group.shown && (
        <Group
          name={UPCOMING}
          action={
            group.games &&
            !!games.data?.teams.length && (
              <AddButton
                disabled={form.isFetching}
                onClick={() => setAdding(true)}
              >
                Add game
              </AddButton>
            )
          }
          none={!waiting && !lost && empty ? group.none : undefined}
        >
          {lost && (
            <FailedRead
              strip
              what="the week"
              error={lost.error}
              retry={() => void lost.refetch()}
            />
          )}
          {waiting && !lost ? (
            <div role="status" aria-label="Loading">
              <LoadingRows what="games" rows={3} />
            </div>
          ) : (
            !empty && (
              <Lanes
                lanes={lanes.filter((lane) => lane.items.length)}
                today={today}
                now={now}
                zone={zone}
              />
            )
          )}
          <p className="office-week__all">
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
          </p>
        </Group>
      )}
      {adding && form.isError && (
        <FailedRead
          strip
          what="teams"
          error={form.error}
          retry={() => void form.refetch()}
        />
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
      <News app="office" guild={guild} />
    </Frame>
  );
}
