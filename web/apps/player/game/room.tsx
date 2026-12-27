import { useQueryClient } from "@tanstack/react-query";
import { Poster } from "../../../../packages/ui/src";
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { roomName } from "../../../../src/core/rink-words";
import { displayRoom, RoomReport } from "../../../rinks/report";
import { calendarRoom } from "../../../rinks/room";
import { Task } from "../../../shell/side";
import { SHARED } from "../../page-actions";
import { type PlayerGame, playerKey, type Read } from "../api";
import { useView } from "./view";

/** What the reporting of a room and the guide of a rink need to know. */
export function roomContext(data: Read<PlayerGame>, now = Date.now() / 1000) {
  return {
    guild: data.guildId,
    gameId: data.game.id,
    team: data.game.teamName,
    csrf: data.csrf,
    // A read kept past the game must not show the team's room or offer to share it.
    room: calendarRoom(data.room, now < data.game.endsAt),
    scheduleRoom:
      data.game.guest?.state === "accepted" &&
      (data.lockerRoom ||
        data.game.state === "scheduled" ||
        data.game.state === "started")
        ? data.lockerRoom
        : undefined,
    refresh: [playerKey(data.guildId)],
  };
}
export const roomOf = (data: Read<PlayerGame>) =>
  displayRoom(roomContext(data));

/** The locker room, and a way to say that it is another one. */
export function Room({ onClose }: { onClose(): void }) {
  const { data } = useView();
  const client = useQueryClient();
  const context = roomContext(data);
  const room = displayRoom(context);
  const where = !room?.label && rinkGuideFor(data.game.rink)?.checkIn;
  return (
    <Task
      {...SHARED}
      title="Locker room"
      paint="accent"
      onClose={() => {
        void client.invalidateQueries({ queryKey: playerKey(data.guildId) });
        onClose();
      }}
    >
      <div className="stride-game-before__room">
        <Poster lines={[roomName(room?.label ?? "") || "Not posted yet"]} />
        {where && <p>{where}</p>}
        <RoomReport context={context} />
      </div>
    </Task>
  );
}
