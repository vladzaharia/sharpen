import type { RinkGuide } from "../../src/core/rink-guides";
import type { TravelMode } from "./details/guide";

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
