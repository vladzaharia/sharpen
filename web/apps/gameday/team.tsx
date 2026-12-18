import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeft, ChevronsUpDown } from "lucide-react";
import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import { Crest, clubCrest } from "../../brand";
import {
  appsQuery,
  embedded,
  rememberServer,
  serversQuery,
} from "../../client";
import { accessLost } from "../../query-client";
import { stamp } from "../../team/format";
import { Empty, Failure, IconButton, Pending } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { ChoiceDialog } from "../choice-dialog";
import { rememberRun, runKey, storedRun } from "../run";
import { type Server, ServerChoices } from "../server-choice";
import { HeaderTeamLabel } from "../shell";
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
        to: gameId || view === "find-sub" ? "/apps/gameday" : ".",
        search: scopedSearch(search, guild, {
          ...(view === "calendar" && rallySelection(search)),
          team: next,
        }),
        replace: true,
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
  const players = directory.find((app) => app.id === "player")?.servers;
  const servers = Array.from(clubs.values(), (item) => ({
    ...item,
    identity: players?.find((player) => player.guildId === item.guildId)
      ?.identity,
  }));
  return { servers, loading: !embedded && apps.isLoading };
}

export function TeamSwitch({
  team,
  today,
  loading,
}: {
  team?: Team;
  today?: Today;
  loading: boolean;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const { guild, server } = useWorkspace();
  const directory = useRallyServers(today);
  const { teams, select } = useTeam(today?.teams, guild, today?.timeZone);
  if (loading || directory.loading) return null;
  const servers = directory.servers;
  const active = servers.find((item) => item.guildId === guild);
  const multiple = servers.some((item) => item.guildId !== guild);
  const current = active ?? server;
  const label = team ?? (current && { name: current.name, logo: current.icon });
  if (!multiple && teams.length < 2)
    return label && <HeaderTeamLabel team={label} />;

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={multiple ? "server-switch gd-server-switch" : "gd-team-chip"}
        aria-label={
          multiple
            ? ["Switch server", active?.name, team?.name]
                .filter(Boolean)
                .join(", ")
            : team
              ? `Team: ${team.name}`
              : "Choose team"
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {multiple ? (
          <>
            {label && <Crest team={clubCrest(label)} size={22} decorative />}
            <span>
              {active && team && active.name !== team.name && (
                <small>{active.name}</small>
              )}
              {label?.name ?? "Choose server"}
            </span>
            <ChevronsUpDown size={16} aria-hidden />
          </>
        ) : (
          label && <HeaderTeamLabel team={label} switchable />
        )}
      </button>
      {open && (
        <TeamPicker
          anchor={anchor}
          servers={multiple ? servers : []}
          today={today}
          team={team}
          select={select}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function TeamPicker({
  anchor,
  servers,
  today,
  team,
  select,
  close,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  servers: Server[];
  today?: Today;
  team?: Team;
  select: (team: string) => void;
  close: () => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const [choice, choose] = useState<string>();
  const [previous, returnTo] = useState<string>();
  const target = servers.find((item) => item.guildId === choice);
  const showServers = servers.length > 0 && !target;
  const away = target && target.guildId !== guild;
  // Recheck access on every visit, including Back and an immediate re-open.
  // A preview must not populate the active workspace's game cache.
  const preview = todayQuery(target?.guildId ?? guild);
  const read = useQuery({
    ...preview,
    queryKey: [...preview.queryKey, "team-picker"],
    enabled: !!away,
    staleTime: 0,
    gcTime: 0,
  });
  const pending =
    away && !read.isPaused && (read.isPending || !read.isFetchedAfterMount);
  const roster = away
    ? read.isSuccess &&
      read.isFetchedAfterMount &&
      !read.isPaused &&
      read.data.guildId === target.guildId &&
      (!today || read.data.viewer.discordId === today.viewer.discordId)
      ? read.data
      : undefined
    : today;
  function change(roster: Today, id: string) {
    close();
    if (roster.guildId === guild) {
      if (id !== team?.id) select(id);
      return;
    }
    // Choosing a server only previews its teams. Commit both choices together.
    rememberServer(roster.guildId);
    rememberRun(
      runKey("gameday", "team", roster.guildId),
      { teamId: id },
      roster.timeZone,
    );
    void navigate({
      to: "/apps/gameday",
      search: scopedSearch(search, roster.guildId, { team: id }),
      replace: true,
    });
  }
  return (
    <ChoiceDialog
      title={showServers ? "Switch server" : "Team"}
      anchor={anchor}
      end
      onClose={close}
      focusKey={showServers ? "servers" : pending ? "pending" : "teams"}
      heading={
        target && (
          <>
            <IconButton
              label="Back to servers"
              variant="quiet"
              onClick={() => {
                returnTo(choice);
                choose(undefined);
              }}
            >
              <ArrowLeft size={19} aria-hidden />
            </IconButton>
            <h1 className="gd-picker-name" title={target.name}>
              {target.name}
            </h1>
          </>
        )
      }
    >
      {showServers ? (
        <ServerChoices
          servers={servers}
          current={guild}
          onSelect={choose}
          drillDown
          returnTo={previous}
        />
      ) : pending ? (
        <Pending />
      ) : away && (read.isPaused || (read.error && !accessLost(read.error))) ? (
        <Failure
          error={new Error("Couldn’t load teams.")}
          retry={() => void read.refetch()}
        />
      ) : !roster?.teams.length ? (
        <Empty>No teams available.</Empty>
      ) : (
        <fieldset className="work-choice work-choice--list pick-list choice-list gd-team-choices">
          <legend className="sr-only">Team</legend>
          {roster.teams.map((item) => {
            // Managers can open teams without personal seat games.
            const next = roster.games
              .filter(
                (game) =>
                  game.teamId === item.id && game.status === "scheduled",
              )
              .sort((a, b) => a.startsAt - b.startsAt)[0];
            const current = !away && team?.id === item.id;
            return (
              <label className="work-option" key={item.id}>
                <input
                  type="radio"
                  name="team"
                  value={item.id}
                  checked={current}
                  onChange={() => change(roster, item.id)}
                  onClick={current ? close : undefined}
                />
                <Crest team={clubCrest(item)} size={32} decorative />
                <span className="work-option-label">
                  <strong>{item.name}</strong>
                  {next && (
                    <small>{stamp(next.startsAt, roster.timeZone)}</small>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
    </ChoiceDialog>
  );
}
