import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  Bell,
  BookOpen,
  CalendarSync,
  CircleAlert,
  Settings,
} from "lucide-react";
import { type ReactElement, useEffect } from "react";
import { RULEBOOK } from "../../../src/copy";
import { usePhone } from "../../apps/device/context";
import { menu } from "../../apps/device/phone";
import { todayQuery } from "../../apps/gameday/data";
import type { Today } from "../../apps/gameday/ops";
import { useTeam } from "../../apps/gameday/team";
import { rememberRun, runKey } from "../../apps/run";
import {
  appsQuery,
  embedded,
  rememberServer,
  serversQuery,
} from "../../client";
import { appWindow } from "../../hosts";
import { accessRefused } from "../../query-client";
import { scopedSearch, useWorkspace } from "../../workspace";
import type { Server } from "../apps";
import { AccountCenter } from "./center";
import { TeamStripes } from "./choices";
import {
  AccountPageDoor,
  DoorFace,
  door,
  PhoneDoor,
  ProfileDoor,
  SignOutDoor,
} from "./doors";
import { Doors, GhostStripes, Lost } from "./parts";
import { nextUp } from "./words";

type Team = Today["teams"][number];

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
  if (!next) return;
  const { day, time } = nextUp(
    next.startsAt,
    Date.now() / 1000,
    today.timeZone,
  );
  return (
    <time dateTime={new Date(next.startsAt * 1000).toISOString()}>
      {day}
      <br />
      {time}
    </time>
  );
}

function RallyLink({
  team,
  view,
  sign,
  name,
  preference,
  row,
}: {
  team: Team;
  view: "settings" | "rules";
  sign: ReactElement;
  name: string;
  preference?: string;
  /** A row of the phone's tray, not a door. */
  row?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const phone = usePhone();
  return (
    <Link
      className={row ? undefined : door}
      to="/apps/gameday/team/$view"
      params={{ view }}
      replace
      search={scopedSearch(search, guild, { team: team.id, preference })}
      onClick={preference ? () => phone?.refresh() : undefined}
    >
      {row ? (
        <>
          {sign}
          {name}
        </>
      ) : (
        <DoorFace sign={sign} name={name} />
      )}
    </Link>
  );
}

/** What only the installed Rally does on this phone. */
function usePhoneLinks(team?: Team, today?: Today) {
  const phone = usePhone();
  const device =
    team && today?.canPlanTrips && phone?.native && !phone.unavailable
      ? phone
      : undefined;
  if (!team || !device) return;
  const alerts = device.supports("alerts") || device.supports("reminders");
  const calendar = device.supports("calendar");
  if (!alerts && !calendar) return;
  return (
    <>
      {alerts && (
        <RallyLink
          row
          team={team}
          view="settings"
          preference="alerts"
          sign={<Bell aria-hidden />}
          name={menu.alerts}
        />
      )}
      {calendar && (
        <RallyLink
          row
          team={team}
          view="settings"
          preference="calendar"
          sign={<CalendarSync aria-hidden />}
          name={menu.calendar}
        />
      )}
    </>
  );
}

export function RallyAccount({
  team,
  today,
  loading,
  refused,
  onRetry,
}: {
  team?: Team;
  today?: Today;
  loading: boolean;
  refused: boolean;
  /** Only when the teams could not be read. */
  onRetry?: () => void;
}) {
  const { guild } = useWorkspace();
  const { servers, identity } = useRallyServers(today);
  const { teams, select } = useTeam(today?.teams, guild, today?.timeZone);
  const roster =
    !loading && !refused && today?.guildId === guild ? today : undefined;
  const phone = usePhoneLinks(team, roster);
  const stripes = roster && !!teams.length && (
    <TeamStripes
      current={team}
      choices={teams}
      next={(id) => nextGame(roster, id)}
      onChoose={(id) => {
        if (id !== team?.id) select(id);
      }}
    />
  );
  const empty = !loading && !team && !stripes;
  return (
    <AccountCenter
      name={identity?.name}
      number={identity?.number}
      servers={loading || refused ? [] : servers}
      team={team}
      phone={phone}
      preview={(target, back) =>
        target.guildId === guild && roster ? (
          <TeamStripes
            current={team}
            choices={teams}
            next={(id) => nextGame(roster, id)}
            onChoose={(id) => {
              if (id !== team?.id) select(id);
              back();
            }}
          />
        ) : (
          <TeamPreview key={target.guildId} target={target} today={roster} />
        )
      }
    >
      {onRetry && <Lost what="Couldn’t load teams." onRetry={onRetry} />}
      {stripes && !team && (
        <h2 className="shell-account__heading">Choose team</h2>
      )}
      {stripes}
      <Doors>
        {team && (
          <>
            <RallyLink
              team={team}
              view="rules"
              sign={<BookOpen />}
              name={RULEBOOK}
            />
            <RallyLink
              team={team}
              view="settings"
              sign={<Settings />}
              name="Settings"
            />
          </>
        )}
        {(embedded || (identity && !appWindow())) && <ProfileDoor />}
        <AccountPageDoor rally={{ team: team?.id }} />
        {empty && <SignOutDoor />}
        <PhoneDoor more={!!phone} />
      </Doors>
    </AccountCenter>
  );
}

function TeamPreview({ target, today }: { target: Server; today?: Today }) {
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
  const roster =
    read.isSuccess &&
    read.isFetchedAfterMount &&
    !read.isPaused &&
    read.data.guildId === target.guildId &&
    (!today || read.data.viewer.discordId === today.viewer.discordId)
      ? read.data
      : undefined;
  // The tray holds focus on its heading while the teams are on the way, then
  // hands it to them, unless the reader has moved it somewhere else.
  const loaded = !!roster;
  useEffect(() => {
    if (!loaded) return;
    const at = document.activeElement;
    // A pressed Try again leaves with the failure and takes focus with it.
    if (at !== document.body && at?.tagName !== "H2") return;
    document
      .querySelector<HTMLButtonElement>(
        ".shell-account__tray .shell-account__stripes button",
      )
      ?.focus({ preventScroll: true });
  }, [loaded]);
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
  if (pending) return <GhostStripes />;
  if (read.isPaused || (read.error && !accessRefused(read.error)))
    return (
      <p className="shell-account__fail" role="alert">
        <span>
          <CircleAlert size={20} aria-hidden />
          Couldn’t load teams.
        </span>
        <button
          type="button"
          className="button button--secondary"
          onClick={() => void read.refetch()}
        >
          Try again
        </button>
      </p>
    );
  if (!roster?.teams.length)
    return <p className="shell-account__fail">No teams available.</p>;
  return (
    <TeamStripes
      choices={roster.teams}
      next={(id) => nextGame(roster, id)}
      onChoose={(id) => change(roster, id)}
    />
  );
}
