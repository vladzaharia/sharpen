import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { TRAINING } from "../../../src/copy";
import { levelOf, trainingName } from "../../../src/shell/level";
import { playerPaths } from "../../routes";
import { usePageDefaults } from "../../use-page-search";
import { scopedSearch, useWorkspace } from "../../workspace";
import { Hone } from "../hone";
import { Reading, Standing, Unread } from "../hone/hub/states";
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
  usePageDefaults({ guild, team: active?.id });
  return (
    <PlayerPage title={title} team={active} kind="own">
      {!here ? null : identity.error ? (
        <Unread
          error={identity.error}
          name={title}
          retry={() => void identity.refetch()}
        />
      ) : identity.isPending ? (
        <Reading />
      ) : active ? (
        <Hone
          team={active.id}
          guild={guild}
          staff={false}
          name={title}
          color={active.color || undefined}
        />
      ) : (
        <Standing lines={["No team", "selected"]}>
          {teams.length ? (
            teams.map((team, i) => (
              <Link
                key={team.id}
                className={`button button--big ${i ? "button--secondary" : "button--primary"}`}
                to={playerPaths.hone}
                search={scopedSearch(search, guild, { team: team.id })}
              >
                {team.name}
              </Link>
            ))
          ) : (
            <Link
              className="button button--big button--primary"
              to={playerPaths.profile}
              search={scopedSearch(search, guild, { team: undefined })}
            >
              My profile
            </Link>
          )}
        </Standing>
      )}
    </PlayerPage>
  );
}
