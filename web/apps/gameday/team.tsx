import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo, useState } from "react";
import { Crest } from "../../brand";
import { Sheet } from "../../ui";
import { scopedSearch } from "../../workspace";
import { rememberRun, runKey, storedRun } from "../run";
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
  const search = useSearch({ strict: false }) as { team?: string };
  const navigate = useNavigate();
  const { view } = useParams({ strict: false });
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
        to: view === "find-sub" ? "/apps/gameday" : ".",
        search: scopedSearch(search, guild, { team: next }),
        replace: true,
      } as never);
    },
    [guild, key, navigate, search, timeZone, view],
  );
  return { team: list.find((item) => item.id === id), teams: list, select };
}

/** The team in the header; with more than one team it opens the pick list. One team has no switch. */
export function TeamSwitch({
  team,
  teams,
  onSelect,
}: {
  team: Team | undefined;
  teams: Team[];
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!team || teams.length < 2) return null;
  return (
    <>
      <button
        type="button"
        className="gd-team-chip"
        aria-label={`Team: ${team.name}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Crest
          team={{ name: team.name, logoUrl: team.logo }}
          size={22}
          decorative
        />
        <span aria-hidden>{team.name}</span>
      </button>
      {open && (
        <Sheet
          title="Team"
          onClose={() => setOpen(false)}
          className="sheet--setup"
        >
          <fieldset className="work-choice work-choice--list pick-list">
            <legend className="sr-only">Team</legend>
            {teams.map((item) => (
              <label className="work-option" key={item.id}>
                <input
                  type="radio"
                  name="team"
                  value={item.id}
                  checked={team.id === item.id}
                  onChange={() => {
                    onSelect(item.id);
                    setOpen(false);
                  }}
                />
                <span className="work-option-label gd-team-option">
                  <Crest
                    team={{ name: item.name, logoUrl: item.logo }}
                    size={48}
                    decorative
                  />
                  <strong>{item.name}</strong>
                </span>
              </label>
            ))}
          </fieldset>
        </Sheet>
      )}
    </>
  );
}
