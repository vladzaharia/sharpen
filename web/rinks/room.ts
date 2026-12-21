import { lockerRoomName, POSTED_BY_RINK } from "../../src/copy";
import type { TeamRoom } from "../../src/team/rink/room";

/** Guest schedules can locate a door without exposing a member or a report. */
export type DisplayRoom = Pick<TeamRoom, "label"> &
  Partial<Pick<TeamRoom, "source" | "reportedBy">>;

export function roomOrigin(room: DisplayRoom) {
  switch (room.source) {
    case "official":
      return POSTED_BY_RINK;
    case "schedule":
      return "Team schedule";
    case "team":
      return room.reportedBy
        ? `Shared by ${room.reportedBy}`
        : "Shared by a teammate";
    default:
      return "";
  }
}
export const currentRoomName = (room: DisplayRoom) =>
  room.label ? lockerRoomName(room.label) : "Check the screens";

// Match the active game screen while someone can still share a room.
// The calendar's own query enforces its current viewer, team and range.
export function roomRefresh(room?: TeamRoom) {
  return room?.canReport ? 20_000 : false;
}

/** A clock boundary can arrive before the next read of the game. */
export function calendarRoom(room: TeamRoom | undefined, active: boolean) {
  if (active || !room) return room;
  if (room.source === "team" || !room.label) return;
  return { ...room, canReport: false };
}
