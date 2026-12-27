import { useQueryClient } from "@tanstack/react-query";
import { Button, Poster } from "../../../../packages/ui/src";
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { roomName } from "../../../../src/core/rink-words";
import { sideOfRink } from "../../../rinks/browse";
import { displayRoom, RoomReport } from "../../../rinks/report";
import { calendarRoom } from "../../../rinks/room";
import { useSide } from "../../../shell/area";
import { Task } from "../../../shell/side";
import { SHARED } from "../../page-actions";
import { type PlayerGame, playerKey, type Read } from "../api";
import { useView } from "./view";

/** The schedule's room. A guest who has accepted is also told there is none yet. */
function scheduleRoom({ game, lockerRoom }: Read<PlayerGame>, now: number) {
  if (!game.guest)
    return now < game.endsAt ? (lockerRoom ?? undefined) : undefined;
  return game.guest.state === "accepted" &&
    (lockerRoom || game.state === "scheduled" || game.state === "started")
    ? lockerRoom
    : undefined;
}

/** What the reporting of a room and the guide of a rink need to know. */
export function roomContext(data: Read<PlayerGame>, now = Date.now() / 1000) {
  return {
    guild: data.guildId,
    gameId: data.game.id,
    team: data.game.teamName,
    csrf: data.csrf,
    // A read kept past the game must not show the team's room or offer to share it.
    room: calendarRoom(data.room, now < data.game.endsAt),
    scheduleRoom: scheduleRoom(data, now),
    refresh: [playerKey(data.guildId)],
  };
}
export const roomOf = (data: Read<PlayerGame>) =>
  displayRoom(roomContext(data));

/** The locker room, and a way to say that it is another one. */
export function Room({ onClose }: { onClose(): void }) {
  const { data } = useView();
  const client = useQueryClient();
  const side = useSide();
  const map = sideOfRink(data.game.rink);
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
        {room?.label && map && (
          <Button wide onClick={() => side.open(map)}>
            Show on the map
          </Button>
        )}
        <RoomReport context={context} />
      </div>
    </Task>
  );
}
