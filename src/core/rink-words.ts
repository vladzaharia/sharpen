import {
  gameSheet,
  type RinkGuide,
  type RinkGuideId,
  rinkGuideFor,
} from "./rink-guides";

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

/** A locker room beside its rink or alone: "3", "LR3" and "Locker room 3" read "Room 3". */
export function roomName(raw: string) {
  const value = raw.trim();
  const match =
    /^(?:lr|(?:locker\s*)?room)\s*[-#:.]?\s*(\d{1,2}|[a-z])$/i.exec(value) ??
    /^(\d{1,2})$/.exec(value);
  return match ? `Room ${(match[1] ?? "").toUpperCase()}` : value;
}

/** A sheet that a schedule wrote behind the name of its rink. */
const SHEET = /[\s,]+(?=(?:rink|sheet|pad) (?:\d+|[a-d])$)/i;

/** Where a game is, wherever a person reads it: "Iceplex, Rink 2". */
export const placeWords = (rink: string, sheet?: string | null) =>
  shortRink(
    rinkGuideFor(rink, sheet),
    sheet?.trim() ? rink : rink.trim().replace(SHEET, ", "),
    sheet,
  );

/** A rink Sharpen knows, for someone who was told to go to `from`: the sheet
 * alone inside the same building. Every letter is from our own list, never the
 * game's text. */
export function movedRink(place: string, from?: string) {
  const guide = rinkGuideFor(place);
  if (!guide) return;
  const words = placeWords(place);
  if (words === from) return;
  const sheet = words.slice(SHORT[guide.id].length + 2);
  return sheet && rinkGuideFor(from)?.id === guide.id ? sheet : words;
}
