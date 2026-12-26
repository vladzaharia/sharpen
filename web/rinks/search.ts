import type { RinkGuide } from "../../src/core/rink-guides";
import type { TravelMode } from "./details/guide";
import type { Survey } from "./maps/model";
import { roomDestination } from "./maps/rooms";
import { travelMode } from "./navigation";
import { roomNumber } from "./words";

const NUMBER = /^(?:(?:lr|locker\s*room|room)\s*)?#?\s*(\d{1,2})$/;
const MODES: Record<TravelMode, string> = {
  drive: "parking drive",
  transit: "transit",
  walk: "walk bike",
  bike: "bike",
};

const LOCKER = "locker rooms";

/** What a search inside one rink leaves: locker rooms, places and, once something is
 * written, the ways there. A number the rink has no room for is lost. Whoever looks for
 * parking gets the lots before the doors beside them, and a lot that is both a place
 * and a way there stands once. */
export function found(guide: RinkGuide, survey: Survey, wanted: string) {
  const text = wanted.toLowerCase().trim();
  const number = NUMBER.exec(text)?.[1];
  const match = number ? roomDestination(guide.id, survey, number) : undefined;
  const lost = !!number && !match?.startsWith("l");
  const staff = guide.id === "angel" ? "arena" : "desk";
  const has = (...parts: (string | undefined)[]) => {
    const all = parts.join(" ").toLowerCase();
    return text.split(/\s+/).every((word) => all.includes(word));
  };
  const all = Object.entries(survey.places);
  // Three letters in, "par" is parking. A word with more to it is a place's own.
  const parking = /^(?:par(?:k(?:ing)?)?|lots?|cars?|parking lots?)$/.test(
    text,
  );
  const trips =
    text && !number
      ? Object.entries(survey.trips).filter(([key, trip]) =>
          has(
            trip.name,
            trip.hint,
            MODES[travelMode(key)],
            survey.places[trip.entrance]?.name,
          ),
        )
      : [];
  // "Locker rooms" asks for all of them, whatever each is called.
  const asked =
    !number && (!text || (text.length > 2 && LOCKER.includes(text)));
  const kept = all.filter(([key, { name, hint, terms }]) =>
    number
      ? key === match
      : (asked && !!roomNumber(key)) || has(name, hint, terms),
  );
  const unknown = asked && !all.some(([key]) => roomNumber(key));
  return {
    lost,
    staff,
    parking,
    /** The rooms are asked for, and none of this rink are known. */
    unknown,
    rooms: lost
      ? []
      : kept
          .filter(([key]) => roomNumber(key))
          .sort(([a], [b]) => Number(roomNumber(a)) - Number(roomNumber(b))),
    places: lost
      ? all.filter(([key]) => key === staff)
      : kept.filter(
          ([key, { name }]) =>
            !roomNumber(key) &&
            // The corridor stands with the desk, where the rooms would be.
            !(unknown && key === "corridor") &&
            !trips.some(([, trip]) => trip.name === name),
        ),
    trips,
  };
}
