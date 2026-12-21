import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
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
    <HoneLink
      team={team.id}
      section="ice"
      detail={q.data}
      staff={staff}
      className="calendar-next"
    >
      <HoneMark plus size={24} />
      <span>Open ice{multiple && ` · ${team.name}`}</span>
      <ChevronRight size={17} aria-hidden />
    </HoneLink>
  );
}
