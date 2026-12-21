import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { SelectField } from "../../../packages/ui/src";
import { playerPaths } from "../../routes";
import { Empty, Failure, Pending } from "../../ui";
import { usePageDefaults } from "../../use-page-search";
import { scopedSearch, useWorkspace } from "../../workspace";
import { Hone } from "../hone";
import { honeTitle } from "../hone/mark";
import { meQuery } from "./api";
import { PlayerApp } from "./app";

export function HonePage() {
  const { guild } = useWorkspace();
  const identity = useQuery(meQuery(guild));
  // The next URL can clear honeVisit before its page loads. Don't mount a
  // fresh coaching workspace (or read the default team's film) on the way out.
  const here = useLocation({
    select: (location) =>
      location.pathname.replace(/\/$/, "") === playerPaths.hone,
  });
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const teams = identity.data?.guildId === guild ? identity.data.teams : [];
  const active = search.team
    ? teams.find((t) => t.id === search.team)
    : teams[0];
  usePageDefaults({ guild, team: active?.id });
  const picker = teams.length > 1 && (
    <SelectField
      label="Team"
      hideLabel
      options={teams.map((t) => ({ value: t.id, label: t.name }))}
      value={active?.id ?? ""}
      onValueChange={(team) =>
        void navigate({
          to: playerPaths.hone,
          search: scopedSearch(search, guild, { team }),
        })
      }
    />
  );
  return (
    <PlayerApp
      title={honeTitle(active?.hone)}
      team={active}
      customHeading
      fullBleed
    >
      {!here ? null : identity.error ? (
        <Failure error={identity.error} retry={() => void identity.refetch()} />
      ) : identity.isPending ? (
        <Pending />
      ) : active ? (
        <Hone team={active.id} guild={guild} staff={false} picker={picker} />
      ) : (
        <Empty action={picker || undefined}>No team selected.</Empty>
      )}
    </PlayerApp>
  );
}
