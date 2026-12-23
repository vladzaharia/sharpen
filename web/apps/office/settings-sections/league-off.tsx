import { useQuery } from "@tanstack/react-query";
import { fetchLeague } from "../../../team/league";
import { Notice } from "../../../ui";
import { useWorkspace } from "../../../workspace";

/** League updates the Worker's own setting holds off, whatever this server chose. */
export function LeagueOffNotice() {
  const { guild } = useWorkspace();
  const query = useQuery(fetchLeague(guild));
  return query.data?.connection.global === "off" ? (
    <Notice tone="warning">League updates are off</Notice>
  ) : null;
}
