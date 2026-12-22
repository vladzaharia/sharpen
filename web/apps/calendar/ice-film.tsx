import { useQuery } from "@tanstack/react-query";
import { ListRow } from "../../../packages/ui/src";
import type { IceSession, MyTeam } from "../../../src/player/views";
import { useWorkspace } from "../../workspace";
import { HoneLink } from "../hone/entry";
import { iceQuery } from "../hone/ice/api";
import { openIceId } from "../hone/ice/model";
import { HoneMark } from "../hone/mark";

export function IceFilmLink({
  team,
  staff,
  session,
  multiple,
}: {
  team: Pick<MyTeam, "id" | "name">;
  staff: boolean;
  session: IceSession;
  multiple: boolean;
}) {
  const { guild } = useWorkspace();
  const q = useQuery({
    ...iceQuery({ guild, team: team.id, staff }, false),
    refetchInterval: false,
    select: (value) => openIceId(team.id, session, value),
  });
  if (!q.isFetchedAfterMount || q.error || !q.data) return null;
  return (
    <ListRow
      lead={<HoneMark plus size={24} />}
      name={`Open ice${multiple ? ` · ${team.name}` : ""}`}
      open={
        <HoneLink team={team.id} section="ice" detail={q.data} staff={staff}>
          {null}
        </HoneLink>
      }
    />
  );
}
