import { DoorOpen, Monitor, Shirt } from "lucide-react";
import { useId, useState } from "react";
import type { RinkGuide } from "../../src/core/rink-guides";
import {
  type Drawing,
  media,
  type Pin,
  stopAt,
  type Trace,
} from "./maps/model";
import { roomDestination, roomMarker, sheetDestination } from "./maps/rooms";
import { surveys } from "./maps/surveys";
import { currentRoomName, type DisplayRoom } from "./room";

function rinkLabel(guide: RinkGuide, pin: Pin) {
  if (guide.id === "iceplex")
    return (
      <span>
        <span className="rg-preview-prefix">Rink </span>
        {pin.id.slice(1)}
      </span>
    );
  if (guide.id === "everett" || guide.id === "angel")
    return pin.id === "r2" ? (
      "Arena"
    ) : (
      <span>
        Comm<span className="rg-preview-prefix">unity</span>
      </span>
    );
  if (guide.id === "renton")
    return (
      <span>
        {pin.id === "r2" ? "Small" : "Large"}
        <span className="rg-preview-prefix"> Ice</span>
      </span>
    );
  if (guide.sheets.length === 1)
    return (
      <span>
        Ice<span className="rg-preview-prefix"> rink</span>
      </span>
    );
  return pin.text.replace(/ (NHL|200 × 100 ft)$/, "");
}

/** On the smaller plan keep only the destinations that matter to this visit.
 * Use the original survey coordinates, including when a route is unknown. */
function Route({ drawing, trace }: { drawing: Drawing; trace?: Trace }) {
  const id = useId().replace(/:/g, "");
  if (!trace) return null;
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${drawing.width} ${drawing.height}`}>
      <defs>
        <marker
          id={id}
          markerUnits="userSpaceOnUse"
          markerWidth={24}
          markerHeight={24}
          refX={12}
          refY={12}
        >
          <circle
            cx="12"
            cy="12"
            r="10"
            fill="var(--map-route)"
            stroke="#102328"
            strokeWidth={3}
          />
          <circle cx="12" cy="12" r="4" fill="#102328" />
        </marker>
      </defs>
      <g
        transform={drawing.transform}
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {typeof trace === "string" ? (
          <>
            <path d={trace} stroke="#102328" strokeWidth={10} />
            <path
              d={trace}
              stroke="var(--map-route)"
              strokeWidth={5.5}
              strokeDasharray="5 10"
              markerStart={`url(#${id})`}
              markerEnd={`url(#${id})`}
            />
          </>
        ) : (
          <circle
            cx={trace[0]}
            cy={trace[1]}
            r="8"
            fill="#102328"
            stroke="var(--map-route)"
            strokeWidth="4"
          />
        )}
      </g>
    </svg>
  );
}

export default function Preview({
  guide,
  sheet,
  room,
  game,
}: {
  guide: RinkGuide;
  sheet?: number;
  room?: DisplayRoom;
  game: boolean;
}) {
  const { id } = guide;
  const survey = surveys[id];
  const drawing = survey.floor.wide;
  const { width, height, pins, image } = drawing;
  const door = survey.doors[0];
  const pad = sheetDestination(guide, sheet);
  const locker = room && roomDestination(id, survey, room.label);
  const [pick, select] = useState(locker || pad || door);
  const place = stopAt(survey.places, pick);
  const instruction =
    pick === door ? place.way.steps[0]?.[1] : place.way.steps.at(-1)?.[1];
  // The adjacent event details already name the assigned room and sheet.
  // Use the map to locate them. Other targets still show their own name.
  const locator =
    pick === locker && /^l\d+$/.test(pick)
      ? place.hint
      : pick === pad
        ? id === "iceplex"
          ? place.way.steps[0]?.[0]
          : place.hint
        : undefined;
  const roomPin = locker && roomMarker(id, locker);
  const selected = roomMarker(id, pick);
  const markers = pins.filter(
    (p) => p.style === "rink" || p.id === door || p.id === roomPin,
  );
  const roomPins = markers.filter((pin) => pin.id === roomPin);
  // At thumbnail size, prioritize the assigned door or screen when its
  // touch target would cover the entrance. The full guide keeps both.
  const crowded = (pin: Pin) =>
    pin.id === door &&
    roomPins.some(
      (other) =>
        other !== pin &&
        Math.hypot(pin.x - other.x, pin.y - other.y) < width * 0.2,
    );
  return (
    <figure className="rg-preview" aria-label={`${guide.name} map`}>
      <div
        className="rg-preview-plan"
        style={{ aspectRatio: `${width} / ${height}` }}
      >
        {image && <img src={media(image)} alt="" draggable={false} />}
        <Route drawing={drawing} trace={place.way.path} />
        {markers.map((pin) => {
          const ice = pin.style === "rink";
          const assignment = pin.id === roomPin && pin.id !== door;
          const target = assignment && locker ? locker : pin.id;
          const name =
            assignment && room
              ? currentRoomName(room)
              : stopAt(survey.places, target).name;
          return (
            <button
              key={`${pin.id}-${pin.x}`}
              type="button"
              aria-pressed={pin.id === selected}
              aria-label={assignment && !room?.label ? pin.label || name : name}
              data-place={pin.id}
              data-near-room={crowded(pin) || undefined}
              data-other-screen={
                (roomPins.length > 1 &&
                  assignment &&
                  pin !== roomPins[sheet === 3 ? 1 : 0]) ||
                undefined
              }
              data-sheet={pad === pin.id || undefined}
              data-ice={ice || undefined}
              style={{
                left: `clamp(var(--edge), ${(pin.x / width) * 100}%, 100% - var(--edge))`,
                top: `clamp(var(--edge), ${(pin.y / height) * 100}%, 100% - var(--edge))`,
                width: ice ? `${(pin.width / width) * 100}%` : undefined,
                height: ice ? `${(pin.height / height) * 100}%` : undefined,
              }}
              onClick={() => select(target)}
            >
              {ice ? (
                rinkLabel(guide, pin)
              ) : assignment ? (
                pin.style === "room" ? (
                  pin.text
                ) : room?.label ? (
                  <Shirt />
                ) : (
                  <Monitor />
                )
              ) : (
                <DoorOpen />
              )}
            </button>
          );
        })}
      </div>
      <figcaption className="rg-preview-caption" aria-live="polite">
        {game && locator ? (
          <strong>{locator}</strong>
        ) : game || !instruction ? (
          <>
            <strong>{place.name}</strong>
            {place.hint && <span> · {place.hint}</span>}
          </>
        ) : (
          instruction
        )}
      </figcaption>
    </figure>
  );
}
