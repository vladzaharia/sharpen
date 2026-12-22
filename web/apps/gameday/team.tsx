import { useQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { Bell, BookOpen, CalendarSync, Settings } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo } from "react";
import { RULEBOOK } from "../../../src/copy";
import {
  appsQuery,
  embedded,
  rememberServer,
  serversQuery,
} from "../../client";
import { appWindow } from "../../hosts";
import { accessRefused } from "../../query-client";
import { stamp } from "../../team/format";
import { Empty, Failure, Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AccountCenter, TeamChoices } from "../account-center";
import { usePhone } from "../device/context";
import { menu } from "../device/phone";
import { rememberRun, runKey, storedRun } from "../run";
import type { Server } from "../server-choice";
import { AppSignOut } from "../shell";
import { rallySelection } from "./calendar-search";
import { todayQuery } from "./data";
import type { Today } from "./ops";

type Team = Today["teams"][number];

/**
 * The team Game Day shows: `team=` in the address, else the one picked last
 * (remembered for the day, as the app remembers a run), else the first of the person's teams.
 */
export function useTeam(
  teams: Team[] | undefined,
  guild: string,
  timeZone?: string,
) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { view, gameId } = useParams({ strict: false });
  const key = runKey("gameday", "team", guild);
  const list = useMemo(() => teams ?? [], [teams]);
  const remembered = useMemo(
    () =>
      list.length
        ? storedRun(
            key,
            (target) =>
              list.find(
                (team) => team.id === (target as { teamId?: string })?.teamId,
              )?.id,
            timeZone,
          )
        : undefined,
    [key, list, timeZone],
  );
  // Never silently substitute a different team for a shared link.
  const id = search.team ?? remembered ?? list[0]?.id;
  const select = useCallback(
    (next: string) => {
      rememberRun(key, { teamId: next }, timeZone);
      void navigate({
        // A seat belongs to one game. Choose the next game from the new team's Home.
        replace: true,
        to: gameId || view === "find-sub" ? "/apps/gameday" : ".",
        search: scopedSearch(search, guild, {
          ...(view === "calendar" && rallySelection(search)),
          team: next,
        }),
      } as never);
    },
    [guild, key, navigate, search, timeZone, view, gameId],
  );
  return { team: list.find((item) => item.id === id), teams: list, select };
}

/** The launcher lists captain seats. Managers may also open teams on a
 * server where they have no seat. Use the live staff grant and team list,
 * never a Stride membership alone, to include those servers. */
function useRallyServers(today?: Today) {
  const { guild, server } = useWorkspace();
  const apps = useQuery(appsQuery());
  // Workspace already reads the staff roles before mounting Rally.
  const staff = useQuery({ ...serversQuery(), enabled: false });
  const directory = apps.isSuccess && !embedded ? apps.data.apps : [];
  const clubs = new Map<string, Server>();
  const seats = directory.find((app) => app.id === "gameday")?.servers;
  const managed = directory.find((app) => app.id === "dashboard")?.servers;
  for (const item of seats ?? []) clubs.set(item.guildId, item);
  for (const item of managed ?? []) {
    if (
      staff.isSuccess &&
      item.teams?.length &&
      staff.data.servers.some(
        (entry) => entry.id === item.guildId && entry.manager,
      )
    )
      clubs.set(item.guildId, item);
  }
  // The server may be absent from a partial directory even after today's read succeeded.
  if (
    server &&
    today?.guildId === guild &&
    today.teams.length &&
    !clubs.has(guild)
  )
    clubs.set(guild, {
      guildId: guild,
      name: server.name,
      icon: server.icon ?? null,
    });
  const players = apps.isSuccess
    ? apps.data.apps.find((app) => app.id === "player")?.servers
    : undefined;
  const servers = Array.from(clubs.values(), (item) => ({
    ...item,
    identity: players?.find((player) => player.guildId === item.guildId)
      ?.identity,
  }));
  return {
    servers,
    identity: players?.find((item) => item.guildId === guild)?.identity,
  };
}

function nextGame(today: Today, team: string) {
  const next = today.games
    .filter((game) => game.teamId === team && game.status === "scheduled")
    .sort((a, b) => a.startsAt - b.startsAt)[0];
  return next && stamp(next.startsAt, today.timeZone);
}

function RallySettings({ team, today }: { team: Team; today?: Today }) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const phone = usePhone();
  const device =
    today?.canPlanTrips && phone?.native && !phone.unavailable
      ? phone
      : undefined;
  function action(label: string, Icon: typeof Bell, preference?: string) {
    return (
      <Link
        className="account-action"
        to="/apps/gameday/team/$view"
        params={{ view: "settings" }}
        replace
        search={scopedSearch(search, guild, { team: team.id, preference })}
        onClick={preference ? () => phone?.refresh() : undefined}
      >
        <Icon size={20} aria-hidden />
        {label}
      </Link>
    );
  }
  return (
    <>
      {device?.supports("calendar") &&
        action(menu.calendar, CalendarSync, "calendar")}
      {(device?.supports("alerts") || device?.supports("reminders")) &&
        action(menu.alerts, Bell, "alerts")}
      <Link
        className="account-action"
        to="/apps/gameday/team/$view"
        params={{ view: "rules" }}
        search={scopedSearch(search, guild, { team: team.id })}
        replace
      >
        <BookOpen size={20} aria-hidden />
        {RULEBOOK}
      </Link>
      {action("Settings", Settings)}
    </>
  );
}

export function RallyAccount({
  team,
  today,
  loading,
  refused,
}: {
  team?: Team;
  today?: Today;
  loading: boolean;
  refused: boolean;
}) {
  const { guild } = useWorkspace();
  const { servers, identity } = useRallyServers(today);
  const { teams, select } = useTeam(today?.teams, guild, today?.timeZone);
  const roster =
    !loading && !refused && today?.guildId === guild ? today : undefined;
  const choices = {
    current: team,
    choices: roster ? teams : [],
    select,
    next: (id: string) => roster && nextGame(roster, id),
  };
  return (
    <AccountCenter
      app="gameday"
      name={identity?.name}
      number={identity?.number}
      servers={loading || refused ? [] : servers}
      teams={!refused ? choices : undefined}
      preview={(target, close, report) =>
        target.guildId === guild ? (
          <TeamChoices {...choices} close={close} />
        ) : (
          <TeamPreview
            key={target.guildId}
            report={report}
            target={target}
            today={roster}
            close={close}
          />
        )
      }
    >
      {team ? (
        <RallySettings team={team} today={roster} />
      ) : (
        !loading && appWindow() && <AppSignOut />
      )}
    </AccountCenter>
  );
}

function TeamPreview({
  report,
  target,
  today,
  close,
}: {
  report: (pending: boolean) => void;
  target: Server;
  today?: Today;
  close: () => void;
}) {
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  // Recheck access on every visit, including Back and an immediate re-open.
  // A preview must not populate the active workspace's game cache.
  const preview = todayQuery(target.guildId);
  const read = useQuery({
    ...preview,
    queryKey: [...preview.queryKey, "team-picker"],
    staleTime: 0,
    gcTime: 0,
  });
  const pending =
    !read.isPaused && (read.isPending || !read.isFetchedAfterMount);
  useLayoutEffect(() => report(pending), [pending, report]);
  const roster =
    read.isSuccess &&
    read.isFetchedAfterMount &&
    !read.isPaused &&
    read.data.guildId === target.guildId &&
    (!today || read.data.viewer.discordId === today.viewer.discordId)
      ? read.data
      : undefined;
  function change(roster: Today, id: string) {
    // Choosing a server only previews its teams. Commit both choices together.
    rememberServer(roster.guildId);
    rememberRun(
      runKey("gameday", "team", roster.guildId),
      { teamId: id },
      roster.timeZone,
    );
    void navigate({
      to: "/apps/gameday",
      replace: true,
      search: scopedSearch(search, roster.guildId, { team: id }),
    });
  }
  if (pending) return <Pending />;
  if (read.isPaused || (read.error && !accessRefused(read.error)))
    return (
      <Failure
        error={new Error("Couldn’t load teams.")}
        retry={() => void read.refetch()}
      />
    );
  if (!roster?.teams.length) return <Empty>No teams available.</Empty>;
  return (
    <TeamChoices
      choices={roster.teams}
      select={(id) => change(roster, id)}
      next={(id) => nextGame(roster, id)}
      close={close}
    />
  );
}
