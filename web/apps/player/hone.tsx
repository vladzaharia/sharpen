import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { TRAINING } from "../../../src/copy";
import { levelOf, trainingName } from "../../../src/shell/level";
import { playerPaths } from "../../routes";
import { SideLink } from "../../shell/area";
import { Empty, Failure, Pending } from "../../ui";
import { usePageDefaults } from "../../use-page-search";
import { scopedSearch, useWorkspace } from "../../workspace";
import { Hone } from "../hone";
import { meQuery } from "./api";
import { PlayerPage } from "./app";
import { preferredTeam } from "./preferred-team";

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
  const level = levelOf(active);
  const title = level ? trainingName(level) : TRAINING;
  // Without a signal the read waits rather than fails.
  const stuck = identity.isPending && identity.isPaused;
  usePageDefaults({ guild, team: active?.id });
  return (
    // Which training this is comes with the person, so it has no name before them.
    <PlayerPage
      title={identity.isPending && !stuck ? "" : title}
      team={active}
      kind="own"
    >
      {!here ? null : identity.error || stuck ? (
        <Failure
          error={identity.error ?? new Error("Training unavailable offline.")}
          retry={() => void identity.refetch()}
        />
      ) : identity.isPending ? (
        <Pending />
      ) : active ? (
        <Hone team={active.id} guild={guild} staff={false} />
      ) : (
        <Empty
          heading={title}
          action={
            teams[0] ? (
              <Link
                className="button button--secondary"
                to={playerPaths.hone}
                search={scopedSearch(search, guild, { team: teams[0].id })}
              >
                {teams[0].name}
              </Link>
            ) : (
              <SideLink side="profile" className="button button--secondary">
                My profile
              </SideLink>
            )
          }
        >
          No team selected.
        </Empty>
      )}
    </PlayerPage>
  );
}
