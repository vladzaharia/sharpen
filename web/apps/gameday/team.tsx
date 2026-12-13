import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";
import { Crest, clubCrest } from "../../brand";
import { appsQuery, embedded, rememberServer } from "../../client";
import { stamp } from "../../team/format";
import { Sheet } from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import { rememberRun, runKey, storedRun } from "../run";
import { ServerChoice } from "../server-choice";
import { HeaderTeamLabel } from "../shell";
import { rallySelection } from "./calendar-search";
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

/** The selected team owns the game. Switching servers starts over at that server’s Home. */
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
  const { guild, server } = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const { data, isLoading } = useQuery(appsQuery());
  const { teams, select } = useTeam(today?.teams, guild, today?.timeZone);
  // A provisional server button would become a different action under the pointer.
  if (loading || (isLoading && (!team || teams.length < 2))) return null;
  const grants =
    data?.apps.find((item) => item.id === "gameday")?.servers ?? [];
  const registrations = data?.apps.find(
    (item) => item.id === "player",
  )?.servers;
  const servers = grants.map((item) => ({
    ...item,
    identity: registrations?.find((club) => club.guildId === item.guildId)
      ?.identity,
  }));
  const selected = servers.find((item) => item.guildId === guild);
  const switchable = !embedded && selected && servers.length > 1;
  const change = (id: string) => {
    setOpen(false);
    rememberServer(id);
    void navigate({
      to: "/apps/gameday",
      search: scopedSearch(search, id),
      replace: true,
    });
  };
  const club = selected?.name
    ? { name: selected.name, logo: selected.icon }
    : (team ?? (server && { name: server.name, logo: server.icon }));
  if (!team || teams.length < 2) {
    const label = club && <HeaderTeamLabel team={club} />;
    return switchable ? (
      <ServerChoice
        servers={servers}
        selected={selected}
        label={label}
        onChange={change}
      />
    ) : (
      label
    );
  }
  return (
    <>
      <button
        type="button"
        className="gd-team-chip"
        aria-label={`Team: ${team.name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <HeaderTeamLabel team={team} switchable />
      </button>
      {open && (
        <Sheet
          title="Team"
          onClose={() => setOpen(false)}
          className="sheet--setup"
        >
          <fieldset className="work-choice work-choice--list pick-list">
            <legend className="sr-only">Team</legend>
            {teams.map((item) => {
              // A manager's list may contain teams without any personal seat games.
              const next = today?.games
                .filter(
                  (game) =>
                    game.teamId === item.id && game.status === "scheduled",
                )
                .sort((a, b) => a.startsAt - b.startsAt)[0];
              return (
                <label className="work-option" key={item.id}>
                  <input
                    type="radio"
                    name="team"
                    value={item.id}
                    checked={team.id === item.id}
                    onChange={() => {
                      select(item.id);
                      setOpen(false);
                    }}
                  />
                  <Crest team={clubCrest(item)} size={32} decorative />
                  <span className="work-option-label">
                    <strong>{item.name}</strong>
                    {next && today && (
                      <small>{stamp(next.startsAt, today.timeZone)}</small>
                    )}
                  </span>
                </label>
              );
            })}
          </fieldset>
          {switchable ? (
            <div className="gd-server">
              <ServerChoice
                servers={servers}
                selected={selected}
                onChange={change}
              />
            </div>
          ) : (
            server && <p className="game-line">{server.name}</p>
          )}
        </Sheet>
      )}
    </>
  );
}
