import { lockerRoomName } from "../../src/copy";
import type { TeamRoom } from "../../src/team/rink/room";

export function roomOrigin(room: TeamRoom) {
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
export const currentRoomName = (room: TeamRoom) =>
  room.label ? lockerRoomName(room.label) : "Check the screens";
