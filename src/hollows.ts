import images from "./hollow-images.json" with { type: "json" };
import { ringStatus } from "./ring-status";

// Sparx US product variants verified 2026-12-07:
// https://sparxhockey.com/products/1-2-radius-ring
// https://sparxhockey.com/products/3-8-fire-ring
// FLAT is a preparation ring, not a finishing hollow, and is excluded from bookings.
const radii = [
  "1/4",
  "5/16",
  "3/8",
  "7/16",
  "1/2",
  "9/16",
  "5/8",
  "11/16",
  "3/4",
  "13/16",
  "7/8",
  "15/16",
  "1",
  "1-1/8",
  "1-1/4",
  "1-1/2",
  "1-3/4",
];
const fire = ["3/8", "1/2", "5/8", "3/4"];
export const HOLLOW_GUIDE_URL =
  "https://sparxhockey.com/pages/choose-your-grinding-ring";
export const FIRE_GUIDE_URL =
  "https://help.sparxhockey.com/en-US/radius-vs-fire-rings-469562";
const fireGlide: Record<string, string> = {
  "3/8": "9/16",
  "1/2": "11/16",
  "5/8": "13/16",
  "3/4": "15/16",
};
export const HOLLOW_CATALOG = [
  ...radii.map((size, index) => ({
    id: `radius-${size.replaceAll("/", "_")}`,
    label: `${size}"`,
    kind: "Radius",
    guide: {
      position: index,
      bite: `${size}″ radius`,
      glide: `${size}″ radius`,
      summary:
        index === 0
          ? "Deepest radius; favors bite."
          : index === radii.length - 1
            ? "Shallowest radius; favors glide."
            : index < 4
              ? "More bite, less glide than 1/2″."
              : index === 4
                ? "Most common starting hollow."
                : "More glide, less bite than 1/2″.",
      source: HOLLOW_GUIDE_URL,
    },
  })),
  ...fire.map((size) => ({
    id: `fire-${size.replaceAll("/", "_")}`,
    label: `${size}" FIRE`,
    kind: "FIRE",
    guide: {
      position: radii.indexOf(size),
      bite: `${size}″ radius`,
      glide: `${fireGlide[size]}″ radius`,
      summary: "Flat bottom with radius edges.",
      source: FIRE_GUIDE_URL,
    },
  })),
];
export function hollowGuideLines(id: string): string[] {
  const hollow = HOLLOW_CATALOG.find((entry) => entry.id === id);
  if (!hollow) return [];
  const guide = hollow.guide;
  return hollow.kind === "FIRE"
    ? [`Bite **${guide.bite}** · Glide **${guide.glide}**`, guide.summary]
    : [
        `Bite ${radii.length - guide.position} of ${radii.length}`,
        guide.summary,
      ];
}
export const INITIAL_HOLLOWS = [
  "fire-3_8",
  "radius-1_2",
  "fire-1_2",
  "radius-5_8",
];
export function hollowLabel(id: string): string {
  return HOLLOW_CATALOG.find((hollow) => hollow.id === id)?.label ?? id;
}
/** The size as people read it: `5/8″`. */
export const hollowSize = (id: string) => hollowLabel(id).replace('"', "″");
export function playerHollow(profile: {
  preferred_hollow: string | null;
  current_hollow: string | null;
}) {
  return profile.preferred_hollow ?? profile.current_hollow;
}
export const COMMON_HOLLOWS = [
  "radius-1_2",
  "radius-5_8",
  "fire-1_2",
  "radius-3_8",
  "radius-7_16",
  "radius-9_16",
];
export const RING_CYCLE_CAPACITY = 320;
export function bookable(
  hollow: Pick<HollowStock, "enabled" | "cycles_used" | "cycle_capacity">,
): boolean {
  return (
    Boolean(hollow.enabled) &&
    ringStatus(
      hollow.cycle_capacity - hollow.cycles_used,
      hollow.cycle_capacity,
      0,
    ) !== "empty"
  );
}
export function commonHollowIds(stock: HollowStock[]): string[] {
  const available = new Set(stock.filter(bookable).map((hollow) => hollow.id));
  return [
    ...new Set(
      COMMON_HOLLOWS.map((id) => {
        const alternate = id.replace(/^radius-/, "fire-");
        return id.startsWith("radius-") &&
          !available.has(id) &&
          available.has(alternate)
          ? alternate
          : id;
      }),
    ),
  ];
}
export function hollowImage(id: string): string {
  return (images as Record<string, string>)[id] ?? "";
}
export type HollowStock = {
  id: string;
  enabled: number;
  uses: number;
  ring_uses: number;
  cycles_used: number;
  cycle_capacity: number;
  generation: number;
  installed_at: number;
};
