import {
  publicRinkPath,
  type RinkGuide,
  type RinkGuideId,
} from "../../src/core/rink-guides";
import type { TravelMode } from "./details/guide";
import type { Survey } from "./maps/model";

export function travelMode(site: string): TravelMode {
  if (site === "rail" || site.endsWith("bus")) return "transit";
  if (site === "foot") return "walk";
  if (site === "bike") return "bike";
  return "drive";
}

export function target(guide: RinkGuide) {
  if (guide.id === "angel" || guide.id === "everett")
    return `${guide.name}, Hewitt Ave & ${guide.id === "angel" ? "Oakes Ave" : "Broadway"}, Everett, WA 98201`;
  return ["lynnwood", "kent-valley", "showare"].includes(guide.id)
    ? `${guide.name}, ${guide.address}`
    : guide.address;
}
/** The address as Copy takes it: what leads, then the rest. */
export function printedAddress(guide: RinkGuide): [string, string] {
  const [first = "", ...rest] = target(guide).split(", ");
  return [first, rest.join(", ")];
}
export function mapDirections(
  guide: RinkGuide,
  mode: TravelMode,
  provider: "apple" | "google",
) {
  const dest = encodeURIComponent(target(guide));
  const route = {
    drive: "driving",
    transit: "transit",
    walk: "walking",
    bike: "bicycling",
  }[mode];
  return provider === "apple"
    ? `https://maps.apple.com/directions?destination=${dest}&mode=${mode === "bike" ? "cycling" : route}`
    : `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=${route}`;
}

/** The shared link may describe a travel option or a hockey program, never a
 * private room, a teammate, the contents of the bag or a pending action. */
export type GuideSection = "map" | "getting-here" | "hockey" | "services";
export type GuideNavigation = {
  section?: string;
  topic?: string;
  /** The place that is chosen in the building, as `Survey.places` names it. */
  place?: string;
  /** Another place, or none: the plan as it opens. */
  choose: (place?: string) => void;
  show: (page: GuideSection, topic?: string) => void;
  /** Leaves a sheet as Back does, so Back doesn't open it again. */
  close: () => void;
};

/** The sheet an address names, only one the rink has. */
export function publicSheet(guide: RinkGuide, value: string | null) {
  return value && /^[1-9]$/.test(value) && guide.sheets[Number(value) - 1]
    ? Number(value)
    : undefined;
}

/** The place an address asks for. A room has its number, which is on its door. */
export function placeAsked(params: URLSearchParams) {
  const room = params.get("room");
  return room && /^\d{1,2}$/.test(room)
    ? `l${Number(room)}`
    : (params.get("place") ?? undefined);
}

/** Only a place this rink has. */
export const placeIn = ({ places }: Survey, place?: string) =>
  place !== undefined && Object.hasOwn(places, place) ? place : undefined;

/** One place of a rink, to send to somebody. */
export function placePath(
  id: RinkGuideId,
  sheet: number | undefined,
  place: string,
) {
  const path = publicRinkPath(id, sheet);
  const room = /^l(\d+)$/.exec(place)?.[1];
  const asked = new URLSearchParams(room ? { room } : { place });
  return `${path}${path.includes("?") ? "&" : "?"}${asked}`;
}

/** A shared way here, with the sheet that is open. */
export function sharePath(
  id: RinkGuideId,
  sheet: number | undefined,
  mode: TravelMode,
  site: string,
) {
  const path = publicRinkPath(id, sheet);
  const join = path.includes("?") ? "&" : "?";
  return `${path}${join}section=getting-here&topic=${mode}.${site}`;
}

export function chosenSite(mode: TravelMode, survey: Survey) {
  if (mode === "transit") return survey.campus ? "rail" : "bus";
  if (mode === "drive") return survey.campus ? "3" : "lot";
  if (survey.campus) return mode === "walk" ? "drop" : "bike";
  return "foot";
}

export function tripFor(survey: Survey, topic?: string) {
  const match =
    typeof topic === "string" &&
    /^(drive|transit|walk|bike)\.([a-zA-Z0-9]+)$/.exec(topic);
  if (match) {
    const mode = match[1] as TravelMode,
      site = match[2];
    if (
      site &&
      Object.hasOwn(survey.trips, site) &&
      (travelMode(site) === mode || site === chosenSite(mode, survey))
    )
      return { mode, site };
  }
  return { mode: "drive" as const, site: chosenSite("drive", survey) };
}
