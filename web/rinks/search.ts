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

/** What a search inside one rink leaves: locker rooms, places and, once something is
 * written, the ways there. A number the rink has no room for is lost. */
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
  const kept = all.filter(([key, { name, hint, terms }]) =>
    number ? key === match : has(name, hint, terms),
  );
  return {
    lost,
    staff,
    rooms: lost
      ? []
      : kept
          .filter(([key]) => roomNumber(key))
          .sort(([a], [b]) => Number(roomNumber(a)) - Number(roomNumber(b))),
    places: lost
      ? all.filter(([key]) => key === staff)
      : kept.filter(([key]) => !roomNumber(key)),
    trips:
      text && !number
        ? Object.entries(survey.trips).filter(([key, trip]) =>
            has(
              trip.name,
              trip.hint,
              MODES[travelMode(key)],
              survey.places[trip.entrance]?.name,
            ),
          )
        : [],
  };
}
