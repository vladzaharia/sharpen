import { lockerRoomName } from "../../src/copy";
import type { TeamRoom } from "../../src/team/rink/room";

/** Guest schedules can locate a door without exposing a member or a report. */
export type DisplayRoom = Pick<TeamRoom, "label"> &
  Partial<Pick<TeamRoom, "source" | "reportedBy">>;

export function roomOrigin(room: DisplayRoom) {
  switch (room.source) {
    case "official":
      return "Posted by the rink";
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
