import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { playerPaths } from "../../routes";
import { Empty, Failure, Pending } from "../../ui";
import { usePageDefaults } from "../../use-page-search";
import { scopedSearch, useWorkspace } from "../../workspace";
import { Hone } from "../hone";
import { honeTitle } from "../hone/mark";
import { meQuery } from "./api";
import { PlayerApp } from "./app";
import { preferredTeam } from "./quick-settings";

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
  const me =
    identity.isSuccess && identity.data.guildId === guild
      ? identity.data
      : undefined;
  const teams = me?.teams ?? [];
  const active = search.team
    ? teams.find((t) => t.id === search.team)
    : (preferredTeam(me) ?? teams[0]);
  usePageDefaults({ guild, team: active?.id });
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
        <Hone team={active.id} guild={guild} staff={false} />
      ) : (
        <Empty
          action={
            <Link
              className="button button--secondary"
              to={teams.length ? playerPaths.hone : playerPaths.profile}
              search={scopedSearch(search, guild, { team: teams[0]?.id })}
            >
              {teams[0]?.name ?? "My profile"}
            </Link>
          }
        >
          No team selected.
        </Empty>
      )}
    </PlayerApp>
  );
}
