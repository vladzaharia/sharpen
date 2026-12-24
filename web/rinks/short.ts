import {
  gameSheet,
  type RinkGuide,
  type RinkGuideId,
} from "../../src/core/rink-guides";

/** A rink as people say it, where a row has room for a few words. */
const SHORT: Record<RinkGuideId, string> = {
  iceplex: "Iceplex",
  kirkland: "Sno-King Kirkland",
  renton: "Sno-King Renton",
  snoqualmie: "Sno-King Snoqualmie",
  olympicview: "Olympicview",
  lynnwood: "Lynnwood",
  everett: "Everett, Community",
  angel: "Everett, Main",
  "kent-valley": "Kent Valley",
  showare: "ShoWare",
};

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ");

/** A rink and its sheet, each said once: "Sno-King Snoqualmie, Rink A". */
export function fullRink(rink: string, surface?: string | null) {
  const sheet = surface?.trim();
  return sheet && !` ${words(rink)} `.includes(` ${words(sheet)} `)
    ? `${rink}, ${sheet}`
    : rink;
}

/** The same place in as few words as tell it from every other. */
export function shortRink(
  guide: RinkGuide | undefined,
  rink: string,
  surface?: string | null,
) {
  if (!guide) return fullRink(rink, surface);
  const at =
    guide.sheets.length > 1 ? gameSheet(guide, rink, surface) : undefined;
  const sheet = at && guide.sheets[at - 1]?.split(" · ")[0];
  return [SHORT[guide.id], sheet].filter(Boolean).join(", ");
}
