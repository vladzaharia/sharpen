import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { sideOfRink } from "../../../rinks/browse";
import { EventRink } from "../../../rinks/event";
import {
  displayRoom,
  GuideLabel,
  type RoomContext,
  RoomReport,
} from "../../../rinks/report";
import { SideLink } from "../../../shell/area";
import { Task } from "../../../shell/side";
import { rallyRoom, type ScreenProps } from "../frame";

/** The words for the room, or nothing when nobody could tell where it is. */
export function roomWords(
  { rink, lockerRoom }: Pick<ScreenProps["game"], "rink" | "lockerRoom">,
  context: RoomContext,
) {
  const label = displayRoom(context)?.label || lockerRoom;
  if (label) return /^\d/.test(label) ? `Room ${label}` : label;
  return displayRoom(context) || rinkGuideFor(rink) ? "Locker room" : undefined;
}

/** The room on the map of the rink, with the way to say that it is another one. */
export function RoomTask({
  props: { game, guild },
  onClose,
}: {
  props: ScreenProps;
  onClose: () => void;
}) {
  const context = rallyRoom(game, guild);
  const guide = rinkGuideFor(game.rink);
  return (
    <Task title="Locker room" paint="black" onClose={onClose}>
      {guide ? (
        <EventRink
          rink={game.rink}
          compact
          game={{
            room: displayRoom(context),
            report: <RoomReport context={context} />,
            link: (
              <SideLink
                side={sideOfRink(game.rink) ?? ""}
                className="button button--secondary"
              >
                <GuideLabel />
              </SideLink>
            ),
          }}
        />
      ) : (
        <div className="rally-game__room">
          <strong>{roomWords(game, context)}</strong>
          <RoomReport context={context} />
        </div>
      )}
    </Task>
  );
}
