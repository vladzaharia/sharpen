import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import type { LeagueSourceView } from "../../../../src/team/league/source-view";
import { Crest, emojiCrest } from "../../../brand";
import { ListRow, RowList } from "../../../ui";
import { scopedSearch, useWorkspace } from "../../../workspace";
import { FailedRead, LoadingRows } from "../states";
import { useTeams } from "../teams-data";
import { leagueQuery } from "./reads";

function nameOf(data: LeagueSourceView, id: string) {
  const sources = [
    ...data.sources,
    ...(data.linkSource ? [data.linkSource] : []),
  ];
  return sources.find((source) => source.id === id)?.name ?? "None";
}

/** The teams of the server, each with its role and the league it follows, and the way to add one.
 * Teams are changed on their own page, which opens beside setup so that nothing here is lost. */
export function TeamList() {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const teams = useTeams();
  const league = useQuery(leagueQuery(guild)).data;
  if (teams.isPending) return <LoadingRows what="teams" rows={3} />;
  if (teams.error)
    return (
      <FailedRead
        what="teams"
        error={teams.error}
        retry={() => void teams.refetch()}
      />
    );
  const roles = (ids: string[]) =>
    ids
      .flatMap((id) => {
        const role = teams.data.roles.find((item) => item.id === id);
        return role ? [`@${role.name}`] : [];
      })
      .join(", ");
  const follows = (id: string) => {
    const team = league?.teams.find((item) => item.id === id);
    if (!league || !team) return undefined;
    if (team.source === "none")
      return team.inherited ? "Server default · None" : "No league";
    return [
      team.inherited ? "Server default" : null,
      nameOf(league, team.source),
      team.linked,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <RowList label="Teams" cells={{ lead: true, fact: true }}>
      {teams.data.teams.map((team) => (
        <ListRow
          key={team.id}
          item={team.id}
          lead={<Crest team={emojiCrest(team)} size={22} decorative />}
          name={team.name}
          meta={roles(team.role_ids) || "No role"}
          fact={<span data-muted>{follows(team.id)}</span>}
        />
      ))}
      <ListRow
        lead={<Plus aria-hidden size={20} />}
        name="Add team"
        open={
          <Link
            to="/teams"
            search={scopedSearch(search, guild)}
            target="_blank"
            rel="noopener"
          />
        }
      />
    </RowList>
  );
}

/** What a team without its own league follows. It is changed in Settings, not here. */
export function ServerLeague() {
  const { guild } = useWorkspace();
  const query = useQuery(leagueQuery(guild));
  if (query.isPending) return <LoadingRows what="leagues" rows={3} />;
  if (query.error)
    return (
      <FailedRead
        what="leagues"
        error={query.error}
        retry={() => void query.refetch()}
      />
    );
  const data = query.data;
  if (!data.serverDefault) return null;
  return (
    <RowList label="Leagues" cells={{ fact: true }}>
      <ListRow
        name="Server default"
        fact={nameOf(data, data.serverDefault.choice)}
      />
    </RowList>
  );
}
