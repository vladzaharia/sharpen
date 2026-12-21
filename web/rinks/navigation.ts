import type { RinkGuide } from "../../src/core/rink-guides";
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
export type GuideSection = "map" | "arrival" | "hockey" | "services";
export type GuideNavigation = {
  section?: string;
  topic?: string;
  show: (page: GuideSection, topic?: string) => void;
};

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
