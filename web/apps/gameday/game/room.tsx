import { lockerRoomName } from "../../../../src/copy";
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { sideOfRink } from "../../../rinks/browse";
import { EventRink } from "../../../rinks/event";
import {
  displayRoom,
  GuideLabel,
  type RoomContext,
  RoomReport,
} from "../../../rinks/report";
import { roomOrigin } from "../../../rinks/room";
import { SideLink } from "../../../shell/area";
import { Task } from "../../../shell/side";
import { rallyRoom, type ScreenProps } from "../frame";

/** The words for the room, or nothing when nobody could tell where it is. */
export function roomWords(
  { rink, lockerRoom }: Pick<ScreenProps["game"], "rink" | "lockerRoom">,
  context: RoomContext,
) {
  const label = displayRoom(context)?.label || lockerRoom;
  if (label) return lockerRoomName(label);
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
  const room = displayRoom(context);
  const label = room?.label || game.lockerRoom;
  // Who says it is this room, or where to look while nobody does.
  const source = room?.label
    ? roomOrigin(room)
    : room && (guide?.checkIn ?? "Check the screens.");
  const report = (
    <>
      {source && <p aria-live="polite">{source}</p>}
      <RoomReport context={context} />
    </>
  );
  return (
    <Task title="Locker room" paint="snow" onClose={onClose}>
      {label && (
        <p className="rally-game__room">
          {/^\d/.test(label) && <span>Room </span>}
          <b data-short={label.length < 4 || undefined}>{label}</b>
        </p>
      )}
      {guide ? (
        <EventRink
          rink={game.rink}
          compact
          game={{
            room: displayRoom(context),
            report,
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
        <div className="rally-game__report">{report}</div>
      )}
    </Task>
  );
}
